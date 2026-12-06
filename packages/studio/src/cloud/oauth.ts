import { XuemintError } from '@xuemint/schema';
import { z } from 'zod';

/** The provider rejected the grant; keeping the stored account would only repeat the failure. */
export class CloudAuthError extends Error {
  constructor(message = 'The connected account needs to be linked again.') {
    super(message);
    this.name = 'CloudAuthError';
  }
}

export type OAuthTokens = {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number;
  scopes: string[];
};

const TokenReplySchema = z
  .object({
    access_token: z.string().min(1).max(20_000),
    refresh_token: z.string().min(1).max(20_000).optional(),
    expires_in: z.number().finite().positive().max(31_536_000).optional(),
    scope: z.string().max(4000).optional(),
  })
  .passthrough();

export type OAuthTokenInput = {
  tokenUrl: string;
  params: URLSearchParams;
  fetchImpl: typeof fetch;
};

/** Exchange or refresh a token with a provider and keep only the fields the Studio needs. */
export async function requestOAuthToken(input: OAuthTokenInput): Promise<OAuthTokens> {
  let response: Response;
  try {
    response = await input.fetchImpl(input.tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: input.params.toString(),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new XuemintError('INVALID_ARGS', 'The sign-in service could not be reached. Try again.');
  }
  if (response.status === 400 || response.status === 401 || response.status === 403) {
    throw new CloudAuthError();
  }
  if (!response.ok) {
    throw new XuemintError('INVALID_ARGS', `The sign-in service answered with ${response.status}.`);
  }
  let raw: unknown;
  try {
    raw = await response.json();
  } catch {
    throw new XuemintError('INVALID_ARGS', 'The sign-in service returned an unreadable reply.');
  }
  const parsed = TokenReplySchema.safeParse(raw);
  if (!parsed.success) throw new XuemintError('INVALID_ARGS', 'The sign-in service did not return an access token.');
  return {
    accessToken: parsed.data.access_token,
    refreshToken: parsed.data.refresh_token ?? null,
    expiresAt: Date.now() + (parsed.data.expires_in ?? 3600) * 1000,
    scopes: parsed.data.scope === undefined ? [] : parsed.data.scope.split(/\s+/).filter((scope) => scope !== ''),
  };
}
