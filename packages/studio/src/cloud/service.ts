import { createHash, randomBytes } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileSecrets, type SecretStore } from '@mintdit/agent';
import type { ProjectStore } from '@mintdit/core';
import { MintditError, type Asset } from '@mintdit/schema';
import { z } from 'zod';
import { CloudAuthError, type OAuthTokens } from './oauth.js';
import { receiveCloudFile } from './transfer.js';
import type { CloudFile, CloudProvider, CloudProviderDefinition } from './types.js';

const CLIENT_SCHEMA = z
  .object({
    clientId: z.string().trim().min(1).max(500),
    clientSecret: z.string().trim().min(1).max(500).nullable(),
  })
  .strict();

const ACCOUNT_SCHEMA = z
  .object({
    accessToken: z.string().min(1).max(20_000),
    refreshToken: z.string().min(1).max(20_000).nullable(),
    expiresAt: z.number().finite().positive(),
    account: z.string().min(1).max(300),
    scopes: z.array(z.string().max(1000)).max(100),
    connectedAt: z.number().finite().positive(),
  })
  .strict();

type ClientConfig = z.infer<typeof CLIENT_SCHEMA>;
type StoredAccount = z.infer<typeof ACCOUNT_SCHEMA>;
type Pending = { provider: string; state: string; verifier: string; redirectUri: string; createdAt: number };
type CachedFile = { file: CloudFile; at: number };
type Session = { provider: CloudProvider; client: ClientConfig; account: StoredAccount; accessToken: string };

const PENDING_TTL_MS = 10 * 60_000;
const CACHE_TTL_MS = 15 * 60_000;

export type CloudProviderView = CloudProviderDefinition & {
  configured: boolean;
  account: { label: string; connectedAt: number } | null;
};

export type CloudServiceOptions = {
  root: string;
  providers: readonly CloudProvider[];
  fetchImpl?: typeof fetch;
};

function authFailure(): MintditError {
  return new MintditError('INVALID_ARGS', 'The connected account expired. Connect it again.');
}

function parseStored<T>(schema: z.ZodType<T>, raw: string, what: string): T {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new MintditError('INVALID_ARGS', `The saved ${what} is unreadable. Disconnect the account and connect it again.`);
  }
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    throw new MintditError('INVALID_ARGS', `The saved ${what} is incomplete. Disconnect the account and connect it again.`);
  }
  return parsed.data;
}

/** OAuth state, account storage, token refresh, listings, and imports for cloud drives. */
export class CloudService {
  private readonly providers = new Map<string, CloudProvider>();
  private readonly secrets: SecretStore;
  private readonly fetchImpl: typeof fetch;
  private readonly pendingByProvider = new Map<string, Pending>();
  private readonly pendingByState = new Map<string, Pending>();
  private readonly cachedFiles = new Map<string, CachedFile>();
  private readonly refreshes = new Map<string, Promise<StoredAccount>>();

  constructor(options: CloudServiceOptions) {
    for (const provider of options.providers) {
      if (this.providers.has(provider.definition.id)) {
        throw new MintditError('INVALID_ARGS', `The cloud provider "${provider.definition.id}" is listed twice.`);
      }
      this.providers.set(provider.definition.id, provider);
    }
    this.secrets = fileSecrets(join(options.root, '.mintdit', 'secrets.json'));
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  private provider(id: string): CloudProvider {
    const provider = this.providers.get(id);
    if (provider === undefined) throw new MintditError('INVALID_ARGS', 'That cloud provider is not available.');
    return provider;
  }

  private configRef(id: string): string {
    return `cloud-${id}-client`;
  }

  private accountRef(id: string): string {
    return `cloud-${id}-account`;
  }

  private async readClient(id: string): Promise<ClientConfig | null> {
    this.provider(id);
    const raw = await this.secrets.get(this.configRef(id));
    if (raw === undefined) return null;
    return parseStored(CLIENT_SCHEMA, raw, 'cloud application');
  }

  private async readAccount(id: string): Promise<StoredAccount | null> {
    this.provider(id);
    const raw = await this.secrets.get(this.accountRef(id));
    if (raw === undefined) return null;
    return parseStored(ACCOUNT_SCHEMA, raw, 'cloud account');
  }

  private async saveAccount(id: string, account: StoredAccount): Promise<void> {
    await this.secrets.set(this.accountRef(id), JSON.stringify(account));
  }

  private async removeAccount(id: string): Promise<void> {
    await this.secrets.delete(this.accountRef(id));
    for (const key of this.cachedFiles.keys()) {
      if (key.startsWith(`${id}:`)) this.cachedFiles.delete(key);
    }
  }

  private prunePending(): void {
    const now = Date.now();
    for (const pending of this.pendingByProvider.values()) {
      if (now - pending.createdAt <= PENDING_TTL_MS) continue;
      this.pendingByProvider.delete(pending.provider);
      this.pendingByState.delete(pending.state);
    }
  }

  async listProviders(): Promise<CloudProviderView[]> {
    const views: CloudProviderView[] = [];
    for (const provider of this.providers.values()) {
      const [client, account] = await Promise.all([
        this.readClient(provider.definition.id).catch(() => null),
        this.readAccount(provider.definition.id).catch(() => null),
      ]);
      views.push({
        ...provider.definition,
        configured: client !== null,
        account: account === null ? null : { label: account.account, connectedAt: account.connectedAt },
      });
    }
    return views;
  }

  async configure(id: string, input: { clientId: string; clientSecret?: string | null }): Promise<void> {
    this.provider(id);
    const parsed = CLIENT_SCHEMA.safeParse({
      clientId: input.clientId,
      clientSecret: input.clientSecret === undefined || input.clientSecret === '' ? null : input.clientSecret,
    });
    if (!parsed.success) throw new MintditError('INVALID_ARGS', 'Enter the client ID and secret from the provider application.');
    const existing = await this.readClient(id).catch(() => null);
    await this.secrets.set(this.configRef(id), JSON.stringify(parsed.data));
    if (existing !== null && existing.clientId !== parsed.data.clientId) await this.removeAccount(id);
    const pending = this.pendingByProvider.get(id);
    if (pending !== undefined) {
      this.pendingByProvider.delete(id);
      this.pendingByState.delete(pending.state);
    }
  }

  async start(id: string, redirectUri: string): Promise<string> {
    const provider = this.provider(id);
    const client = await this.readClient(id);
    if (client === null) throw new MintditError('INVALID_ARGS', 'Add this provider\'s OAuth client ID before connecting.');
    this.prunePending();
    const previous = this.pendingByProvider.get(id);
    if (previous !== undefined) this.pendingByState.delete(previous.state);
    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(48).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const pending: Pending = { provider: id, state, verifier, redirectUri, createdAt: Date.now() };
    this.pendingByProvider.set(id, pending);
    this.pendingByState.set(state, pending);
    return provider.authorizeUrl({ client, redirectUri, state, codeChallenge: challenge });
  }

  /** Drop a pending sign-in without exchanging a code. */
  cancel(state: string): void {
    const pending = this.pendingByState.get(state);
    if (pending === undefined) return;
    this.pendingByState.delete(state);
    if (this.pendingByProvider.get(pending.provider) === pending) this.pendingByProvider.delete(pending.provider);
  }

  async callback(state: string, code: string): Promise<{ provider: string; account: string }> {
    this.prunePending();
    const pending = this.pendingByState.get(state);
    if (pending === undefined) throw new MintditError('INVALID_ARGS', 'That sign-in request expired. Start the connection again.');
    this.pendingByState.delete(state);
    if (this.pendingByProvider.get(pending.provider) === pending) this.pendingByProvider.delete(pending.provider);
    if (code.length === 0 || code.length > 4000) throw new MintditError('INVALID_ARGS', 'The provider did not return an authorization code.');
    const provider = this.provider(pending.provider);
    const client = await this.readClient(pending.provider);
    if (client === null) throw new MintditError('INVALID_ARGS', 'The cloud application is no longer configured.');
    const existing = await this.readAccount(pending.provider).catch(() => null);
    let result: { tokens: OAuthTokens; account: string };
    try {
      result = await provider.exchange(
        {
          client,
          redirectUri: pending.redirectUri,
          state: pending.state,
          codeChallenge: createHash('sha256').update(pending.verifier).digest('base64url'),
          code,
          codeVerifier: pending.verifier,
        },
        this.fetchImpl,
      );
    } catch (error) {
      if (error instanceof CloudAuthError) throw authFailure();
      throw error;
    }
    const account: StoredAccount = {
      accessToken: result.tokens.accessToken,
      refreshToken: result.tokens.refreshToken ?? existing?.refreshToken ?? null,
      expiresAt: result.tokens.expiresAt,
      account: result.account.trim().slice(0, 300) || 'Connected drive',
      scopes: result.tokens.scopes.slice(0, 100),
      connectedAt: Date.now(),
    };
    await this.saveAccount(pending.provider, account);
    return { provider: pending.provider, account: account.account };
  }

  async disconnect(id: string): Promise<void> {
    this.provider(id);
    const pending = this.pendingByProvider.get(id);
    if (pending !== undefined) {
      this.pendingByProvider.delete(id);
      this.pendingByState.delete(pending.state);
    }
    const account = await this.readAccount(id).catch(() => null);
    if (account !== null) {
      try {
        await this.provider(id).revoke({ accessToken: account.accessToken }, this.fetchImpl);
      } catch {
        // A drive that cannot revoke right now is still removed from this machine.
      }
    }
    await this.removeAccount(id);
  }

  private async refreshAccount(id: string, account: StoredAccount, client: ClientConfig): Promise<StoredAccount> {
    const active = this.refreshes.get(id);
    if (active !== undefined) return active;
    const task = (async (): Promise<StoredAccount> => {
      if (account.refreshToken === null) {
        await this.removeAccount(id);
        throw authFailure();
      }
      let tokens: OAuthTokens;
      try {
        tokens = await this.provider(id).refresh({ client, refreshToken: account.refreshToken }, this.fetchImpl);
      } catch (error) {
        if (error instanceof CloudAuthError) {
          await this.removeAccount(id);
          throw authFailure();
        }
        if (error instanceof MintditError) throw error;
        throw new MintditError('INVALID_ARGS', 'The account could not be refreshed. Check the connection and try again.');
      }
      const next: StoredAccount = {
        ...account,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken ?? account.refreshToken,
        expiresAt: tokens.expiresAt,
        scopes: tokens.scopes.length === 0 ? account.scopes : tokens.scopes,
      };
      await this.saveAccount(id, next);
      return next;
    })();
    this.refreshes.set(id, task);
    try {
      return await task;
    } finally {
      this.refreshes.delete(id);
    }
  }

  private async session(id: string, forceRefresh = false): Promise<Session> {
    const provider = this.provider(id);
    const [client, account] = await Promise.all([this.readClient(id), this.readAccount(id)]);
    if (client === null || account === null) throw new MintditError('INVALID_ARGS', 'Connect a cloud drive before browsing it.');
    const current = forceRefresh || account.expiresAt <= Date.now() + 60_000 ? await this.refreshAccount(id, account, client) : account;
    return { provider, client, account: current, accessToken: current.accessToken };
  }

  private async withAccount<T>(id: string, work: (session: Session) => Promise<T>): Promise<T> {
    const current = await this.session(id);
    try {
      return await work(current);
    } catch (error) {
      if (!(error instanceof CloudAuthError)) throw error;
      const refreshed = await this.refreshAccount(id, current.account, current.client);
      try {
        return await work({ ...current, account: refreshed, accessToken: refreshed.accessToken });
      } catch (retry) {
        if (retry instanceof CloudAuthError) {
          await this.removeAccount(id);
          throw authFailure();
        }
        throw retry;
      }
    }
  }

  async files(id: string, cursor: string | null): Promise<{ items: CloudFile[]; next: string | null }> {
    if (cursor !== null && (cursor.length === 0 || cursor.length > 20_000)) {
      throw new MintditError('INVALID_ARGS', 'That folder listing expired. Load the cloud drive again.');
    }
    const page = await this.withAccount(id, (session) => session.provider.list({ accessToken: session.accessToken, cursor }, this.fetchImpl));
    const now = Date.now();
    for (const [key, entry] of this.cachedFiles) {
      if (now - entry.at > CACHE_TTL_MS) this.cachedFiles.delete(key);
    }
    for (const file of page.items) this.cachedFiles.set(`${id}:${file.id}`, { file, at: now });
    return { items: page.items, next: page.next };
  }

  async import(
    id: string,
    fileId: string,
    store: ProjectStore,
    incomingDir: string,
  ): Promise<Asset> {
    if (fileId.length === 0 || fileId.length > 500) throw new MintditError('INVALID_ARGS', 'That file reference is not valid.');
    const cached = this.cachedFiles.get(`${id}:${fileId}`);
    if (cached === undefined || Date.now() - cached.at > CACHE_TTL_MS) {
      throw new MintditError('INVALID_ARGS', 'That file listing expired. Load the cloud drive again.');
    }
    const session = await this.session(id);
    let response: Response;
    try {
      response = await session.provider.download({ accessToken: session.accessToken, file: cached.file }, this.fetchImpl);
    } catch (error) {
      if (error instanceof CloudAuthError) {
        const refreshed = await this.refreshAccount(id, session.account, session.client);
        try {
          response = await session.provider.download({ accessToken: refreshed.accessToken, file: cached.file }, this.fetchImpl);
        } catch (retry) {
          if (retry instanceof CloudAuthError) {
            await this.removeAccount(id);
            throw authFailure();
          }
          throw retry;
        }
      } else {
        throw error;
      }
    }
    const received = await receiveCloudFile(response, incomingDir, cached.file.name);
    try {
      return await store.importAsset(received.path, undefined, {
        origin: 'cloud',
        ...(cached.file.sourceUrl === null ? {} : { sourceUrl: cached.file.sourceUrl }),
        license: 'Connected account',
        credit: `${this.provider(id).definition.label} · ${session.account.account}`,
      });
    } finally {
      await rm(received.path, { force: true });
    }
  }
}
