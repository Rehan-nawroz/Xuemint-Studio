import type { CloudKind } from './media.js';
import type { OAuthTokens } from './oauth.js';

export type OAuthClient = { clientId: string; clientSecret: string | null };

export type CloudProviderDefinition = {
  id: string;
  label: string;
  /** Where the user registers an OAuth client for this provider. */
  docsUrl: string;
  /** Shown beside the client secret field. */
  secretHint: string;
};

export type OAuthStart = {
  client: OAuthClient;
  redirectUri: string;
  state: string;
  codeChallenge: string;
};

export type OAuthExchange = OAuthStart & { code: string; codeVerifier: string };

export type OAuthRefresh = { client: OAuthClient; refreshToken: string };

export type CloudFile = {
  id: string;
  name: string;
  kind: CloudKind;
  size: number;
  modifiedAt: string;
  sourceUrl: string | null;
};

export type CloudPage = { items: CloudFile[]; next: string | null };

export type CloudProvider = {
  definition: CloudProviderDefinition;
  authorizeUrl(input: OAuthStart): string;
  exchange(input: OAuthExchange, fetchImpl: typeof fetch): Promise<{ tokens: OAuthTokens; account: string }>;
  refresh(input: OAuthRefresh, fetchImpl: typeof fetch): Promise<OAuthTokens>;
  revoke(input: { accessToken: string }, fetchImpl: typeof fetch): Promise<void>;
  list(input: { accessToken: string; cursor: string | null }, fetchImpl: typeof fetch): Promise<CloudPage>;
  download(input: { accessToken: string; file: CloudFile }, fetchImpl: typeof fetch): Promise<Response>;
};
