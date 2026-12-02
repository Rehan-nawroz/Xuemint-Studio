import { MintditError } from '@mintdit/schema';
import { z } from 'zod';
import { CloudAuthError, requestOAuthToken, type OAuthTokens } from './oauth.js';
import { cloudExtension, cloudKindFromName } from './media.js';
import type { CloudFile, CloudPage, CloudProvider } from './types.js';

const AUTH_URL = 'https://www.dropbox.com/oauth2/authorize';
const TOKEN_URL = 'https://api.dropboxapi.com/oauth2/token';
const API_URL = 'https://api.dropboxapi.com/2';
const CONTENT_URL = 'https://content.dropboxapi.com/2';
const MAX_PAGES = 4;

const EntrySchema = z
  .object({
    '.tag': z.string().max(30),
    id: z.string().min(1).max(300).optional(),
    name: z.string().min(1).max(1000),
    size: z.number().finite().nonnegative().optional(),
    server_modified: z.string().max(60).optional(),
    preview_url: z.string().max(4000).optional(),
  })
  .passthrough();

const ListSchema = z
  .object({
    entries: z.array(EntrySchema).max(2000),
    cursor: z.string().min(1).max(20_000),
    has_more: z.boolean(),
  })
  .passthrough();

const AccountSchema = z
  .object({
    name: z.object({ display_name: z.string().min(1).max(300) }).passthrough().optional(),
    email: z.string().min(1).max(320).optional(),
  })
  .passthrough();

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

async function tokenRequest(params: URLSearchParams, fetchImpl: typeof fetch): Promise<OAuthTokens> {
  return requestOAuthToken({ tokenUrl: TOKEN_URL, params, fetchImpl });
}

async function labelFor(accessToken: string, fetchImpl: typeof fetch): Promise<string> {
  try {
    const response = await fetchImpl(`${API_URL}/users/get_current_account`, {
      method: 'POST',
      headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return 'Connected drive';
    const parsed = AccountSchema.safeParse(await response.json());
    if (!parsed.success) return 'Connected drive';
    return parsed.data.name?.display_name ?? parsed.data.email ?? 'Connected drive';
  } catch {
    return 'Connected drive';
  }
}

function mediaFiles(entries: z.infer<typeof ListSchema>['entries']): CloudFile[] {
  const files: CloudFile[] = [];
  for (const entry of entries) {
    if (entry['.tag'] !== 'file' || entry.id === undefined) continue;
    if (cloudExtension(entry.name) === null) continue;
    const kind = cloudKindFromName(entry.name);
    if (kind === null) continue;
    files.push({
      id: entry.id,
      name: entry.name,
      kind,
      size: entry.size ?? 0,
      modifiedAt: entry.server_modified ?? '',
      sourceUrl: safeSourceUrl(entry.preview_url),
    });
  }
  return files;
}

async function call(
  path: string,
  accessToken: string,
  body: unknown,
  fetchImpl: typeof fetch,
): Promise<Response> {
  let response: Response;
  try {
    response = await fetchImpl(`${API_URL}${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new MintditError('INVALID_ARGS', 'The drive could not be reached. Try again.');
  }
  if (response.status === 401) throw new CloudAuthError();
  return response;
}

export const dropboxProvider: CloudProvider = {
  definition: {
    id: 'dropbox',
    label: 'Dropbox',
    docsUrl: 'https://www.dropbox.com/developers/apps',
    secretHint: 'The app secret from the same Dropbox app. It stays on this machine.',
  },

  authorizeUrl(input) {
    const url = new URL(AUTH_URL);
    url.searchParams.set('client_id', input.client.clientId);
    url.searchParams.set('redirect_uri', input.redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('token_access_type', 'offline');
    url.searchParams.set('state', input.state);
    url.searchParams.set('code_challenge', input.codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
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
    const response = await fetchImpl(`${API_URL}/auth/token/revoke`, {
      method: 'POST',
      headers: { authorization: `Bearer ${input.accessToken}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok && response.status !== 401) {
      throw new MintditError('INVALID_ARGS', `The sign-in service answered with ${response.status}.`);
    }
  },

  async list(input, fetchImpl): Promise<CloudPage> {
    let path = '/files/list_folder';
    let body: Record<string, unknown> = { path: '', recursive: true, include_deleted: false, limit: 100 };
    if (input.cursor !== null) {
      path = '/files/list_folder/continue';
      body = { cursor: input.cursor };
    }
    const items: CloudFile[] = [];
    let next: string | null = null;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const response = await call(path, input.accessToken, body, fetchImpl);
      if (!response.ok) {
        if (response.status === 409) {
          throw new MintditError('INVALID_ARGS', 'That folder listing expired. Load the cloud drive again.');
        }
        throw new MintditError('INVALID_ARGS', `The drive listing failed with status ${response.status}.`);
      }
      const parsed = ListSchema.safeParse(await response.json());
      if (!parsed.success) throw new MintditError('INVALID_ARGS', 'The drive returned a listing the Studio could not read.');
      items.push(...mediaFiles(parsed.data.entries));
      next = parsed.data.has_more ? parsed.data.cursor : null;
      if (next === null || items.length >= 100) break;
      path = '/files/list_folder/continue';
      body = { cursor: next };
    }
    return { items, next };
  },

  async download(input, fetchImpl) {
    let response: Response;
    try {
      response = await fetchImpl(`${CONTENT_URL}/files/download`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${input.accessToken}`,
          'Dropbox-API-Arg': JSON.stringify({ path: input.file.id }),
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(10 * 60_000),
      });
    } catch {
      throw new MintditError('INVALID_ARGS', 'The drive could not be reached. Try again.');
    }
    if (response.status === 401) throw new CloudAuthError();
    if (response.status === 409 || response.status === 404) {
      throw new MintditError('INVALID_ARGS', 'That file is no longer in the drive.');
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (location === null) throw new MintditError('INVALID_ARGS', 'The drive did not return the file.');
      let target: URL;
      try {
        target = new URL(location);
      } catch {
        throw new MintditError('INVALID_ARGS', 'The drive did not return a usable file address.');
      }
      const host = target.hostname.toLowerCase();
      if (
        target.protocol !== 'https:' ||
        target.username !== '' ||
        target.password !== '' ||
        !(host.endsWith('.dropboxusercontent.com') || host.endsWith('.dropbox.com'))
      ) {
        throw new MintditError('INVALID_ARGS', 'The drive redirected the file somewhere the Studio will not follow.');
      }
      try {
        response = await fetchImpl(target, {
          redirect: 'follow',
          signal: AbortSignal.timeout(10 * 60_000),
        });
      } catch {
        throw new MintditError('INVALID_ARGS', 'The drive could not be reached. Try again.');
      }
      if (response.status === 401 || response.status === 403) throw new CloudAuthError();
    }
    if (!response.ok) throw new MintditError('INVALID_ARGS', `The file could not be downloaded (status ${response.status}).`);
    return response;
  },
};
