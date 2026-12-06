import { XuemintError } from '@xuemint/schema';
import { z } from 'zod';
import { CloudAuthError, requestOAuthToken, type OAuthTokens } from './oauth.js';
import { cloudKindFromName } from './media.js';
import type { CloudFile, CloudPage, CloudProvider } from './types.js';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const FILES_URL = 'https://www.googleapis.com/drive/v3/files';
const USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
const MEDIA_QUERY = "(mimeType contains 'image/' or mimeType contains 'video/' or mimeType contains 'audio/') and trashed = false";

const FileSchema = z
  .object({
    id: z.string().min(1).max(500),
    name: z.string().min(1).max(1000),
    mimeType: z.string().min(1).max(300),
    size: z.string().max(40).optional(),
    modifiedTime: z.string().max(60).optional(),
    webViewLink: z.string().max(4000).optional(),
  })
  .passthrough();

const PageSchema = z
  .object({
    files: z.array(FileSchema).max(1000).optional(),
    nextPageToken: z.string().max(2000).optional(),
  })
  .passthrough();

const UserSchema = z.object({ email: z.string().min(1).max(320) }).passthrough();

function safeSourceUrl(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return null;
    return url.toString();
  } catch {
    return null;
  }
}

function fileId(raw: string): string {
  if (!/^[A-Za-z0-9_-]{1,300}$/.test(raw)) throw new XuemintError('INVALID_ARGS', 'That file reference is not valid.');
  return raw;
}

async function tokenRequest(params: URLSearchParams, fetchImpl: typeof fetch): Promise<OAuthTokens> {
  return requestOAuthToken({ tokenUrl: TOKEN_URL, params, fetchImpl });
}

async function labelFor(accessToken: string, fetchImpl: typeof fetch): Promise<string> {
  try {
    const response = await fetchImpl(USERINFO_URL, {
      headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return 'Connected drive';
    const parsed = UserSchema.safeParse(await response.json());
    return parsed.success ? parsed.data.email : 'Connected drive';
  } catch {
    return 'Connected drive';
  }
}

export const driveProvider: CloudProvider = {
  definition: {
    id: 'drive',
    label: 'Google Drive',
    docsUrl: 'https://console.cloud.google.com/apis/credentials',
    secretHint: 'The client secret from the same OAuth application. It stays on this machine.',
  },

  authorizeUrl(input) {
    const url = new URL(AUTH_URL);
    url.searchParams.set('client_id', input.client.clientId);
    url.searchParams.set('redirect_uri', input.redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', ['openid', 'email', DRIVE_SCOPE].join(' '));
    url.searchParams.set('state', input.state);
    url.searchParams.set('code_challenge', input.codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
    url.searchParams.set('access_type', 'offline');
    url.searchParams.set('prompt', 'consent');
    return url.toString();
  },

  async exchange(input, fetchImpl) {
    const params = new URLSearchParams({
      grant_type: 'authorization_code',
      code: input.code,
      redirect_uri: input.redirectUri,
      client_id: input.client.clientId,
      code_verifier: input.codeVerifier,
    });
    if (input.client.clientSecret !== null) params.set('client_secret', input.client.clientSecret);
    const tokens = await tokenRequest(params, fetchImpl);
    return { tokens, account: await labelFor(tokens.accessToken, fetchImpl) };
  },

  refresh(input, fetchImpl) {
    const params = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: input.refreshToken,
      client_id: input.client.clientId,
    });
    if (input.client.clientSecret !== null) params.set('client_secret', input.client.clientSecret);
    return tokenRequest(params, fetchImpl);
  },

  async revoke(input, fetchImpl) {
    const params = new URLSearchParams({ token: input.accessToken });
    const response = await fetchImpl(REVOKE_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok && response.status !== 400) {
      throw new XuemintError('INVALID_ARGS', `The sign-in service answered with ${response.status}.`);
    }
  },

  async list(input, fetchImpl): Promise<CloudPage> {
    const url = new URL(FILES_URL);
    url.searchParams.set('q', MEDIA_QUERY);
    url.searchParams.set('fields', 'nextPageToken,files(id,name,mimeType,size,modifiedTime,webViewLink)');
    url.searchParams.set('pageSize', '80');
    url.searchParams.set('orderBy', 'modifiedTime desc');
    url.searchParams.set('spaces', 'drive');
    if (input.cursor !== null) url.searchParams.set('pageToken', input.cursor);
    let response: Response;
    try {
      response = await fetchImpl(url, {
        headers: { authorization: `Bearer ${input.accessToken}`, accept: 'application/json' },
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new XuemintError('INVALID_ARGS', 'The drive could not be reached. Try again.');
    }
    if (response.status === 401 || response.status === 403) throw new CloudAuthError();
    if (!response.ok) throw new XuemintError('INVALID_ARGS', `The drive listing failed with status ${response.status}.`);
    const parsed = PageSchema.safeParse(await response.json());
    if (!parsed.success) throw new XuemintError('INVALID_ARGS', 'The drive returned a listing the Studio could not read.');
    const items: CloudFile[] = [];
    for (const file of parsed.data.files ?? []) {
      const kind = file.mimeType.startsWith('image/')
        ? 'image'
        : file.mimeType.startsWith('video/')
          ? 'video'
          : file.mimeType.startsWith('audio/')
            ? 'audio'
            : null;
      if (kind === null) continue;
      if (cloudKindFromName(file.name) === null) continue;
      const size = Number(file.size ?? '0');
      items.push({
        id: file.id,
        name: file.name,
        kind,
        size: Number.isFinite(size) && size > 0 ? size : 0,
        modifiedAt: file.modifiedTime ?? '',
        sourceUrl: safeSourceUrl(file.webViewLink),
      });
    }
    return { items, next: parsed.data.nextPageToken ?? null };
  },

  async download(input, fetchImpl) {
    const url = new URL(`${FILES_URL}/${encodeURIComponent(fileId(input.file.id))}`);
    url.searchParams.set('alt', 'media');
    let response: Response;
    try {
      response = await fetchImpl(url, {
        headers: { authorization: `Bearer ${input.accessToken}` },
        redirect: 'follow',
        signal: AbortSignal.timeout(10 * 60_000),
      });
    } catch {
      throw new XuemintError('INVALID_ARGS', 'The drive could not be reached. Try again.');
    }
    if (response.status === 401 || response.status === 403) throw new CloudAuthError();
    if (response.status === 404) throw new XuemintError('INVALID_ARGS', 'That file is no longer in the drive.');
    if (!response.ok) throw new XuemintError('INVALID_ARGS', `The file could not be downloaded (status ${response.status}).`);
    return response;
  },
};
