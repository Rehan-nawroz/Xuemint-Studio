import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { CloudPage, CloudProvider } from '../src/cloud/types.js';
import { CloudAuthError } from '../src/cloud/oauth.js';
import type { OAuthExchange, OAuthStart } from '../src/cloud/types.js';
import { boot, call, createProject, stop, type Boot } from './helpers.js';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

type Fake = {
  provider: CloudProvider;
  exchangeInput: OAuthExchange | null;
  startInput: OAuthStart | null;
  refreshCount: number;
  revokeCount: number;
  listTokens: string[];
  mode: 'ok' | 'list-auth' | 'refresh-auth';
  expiryMs: number;
};

function fake(): Fake {
  const state: Fake = {
    exchangeInput: null,
    startInput: null,
    refreshCount: 0,
    revokeCount: 0,
    listTokens: [],
    mode: 'ok',
    expiryMs: 3_600_000,
    provider: {
      definition: {
        id: 'fake',
        label: 'Example drive',
        docsUrl: 'https://example.com/apps',
        secretHint: 'Paste the app secret.',
      },
      authorizeUrl(input) {
        state.startInput = input;
        const url = new URL('https://example.com/authorize');
        url.searchParams.set('state', input.state);
        url.searchParams.set('client_id', input.client.clientId);
        url.searchParams.set('redirect_uri', input.redirectUri);
        url.searchParams.set('code_challenge', input.codeChallenge);
        return url.toString();
      },
      async exchange(input) {
        state.exchangeInput = input;
        return {
          tokens: {
            accessToken: 'access-one',
            refreshToken: 'refresh-one',
            expiresAt: Date.now() + state.expiryMs,
            scopes: ['read'],
          },
          account: 'ada@example.com',
        };
      },
      async refresh() {
        state.refreshCount += 1;
        if (state.mode === 'refresh-auth') throw new CloudAuthError();
        return { accessToken: 'access-two', refreshToken: 'refresh-two', expiresAt: Date.now() + 3_600_000, scopes: [] };
      },
      async revoke() {
        state.revokeCount += 1;
      },
      async list(input): Promise<CloudPage> {
        state.listTokens.push(input.accessToken);
        if (state.mode === 'list-auth') throw new CloudAuthError();
        return {
          items: [
            {
              id: 'file-1',
              name: 'Still.png',
              kind: 'image',
              size: 68,
              modifiedAt: '2026-01-01T00:00:00.000Z',
              sourceUrl: 'https://example.com/file-1',
            },
          ],
          next: null,
        };
      },
      async download(input) {
        expect(input.file.id).toBe('file-1');
        return new Response(new Uint8Array(PNG), { headers: { 'content-type': 'image/png' } });
      },
    },
  };
  return state;
}

let target: Boot | undefined;

afterEach(async () => {
  vi.restoreAllMocks();
  if (target !== undefined) await stop(target);
  target = undefined;
});

it('connects one account with PKCE, lists and imports a file, and disconnects', async () => {
  const drive = fake();
  target = await boot({ cloudProviders: [drive.provider] });
  await createProject(target);

  const before = await call(target, 'GET', 'api/cloud');
  expect(before.status).toBe(200);
  expect(before.body.providers[0]).toMatchObject({ id: 'fake', configured: false, account: null });

  const noConfig = await call(target, 'POST', 'api/cloud/fake/start');
  expect(noConfig.status).toBe(400);

  const configured = await call(target, 'PUT', 'api/cloud/fake/config', {
    clientId: 'client-123',
    clientSecret: 'secret-456',
  });
  expect(configured.status).toBe(200);
  expect(configured.body.providers[0].configured).toBe(true);
  expect(configured.text).not.toContain('secret-456');

  const started = await call(target, 'POST', 'api/cloud/fake/start');
  expect(started.status).toBe(200);
  const authorize = new URL(started.body.url);
  const state = authorize.searchParams.get('state') ?? '';
  const challenge = authorize.searchParams.get('code_challenge') ?? '';
  expect(state).not.toBe('');
  expect(started.text).not.toContain('secret-456');
  expect(drive.startInput).toMatchObject({
    redirectUri: `${target.studio.url}oauth/callback`,
    client: { clientId: 'client-123', clientSecret: 'secret-456' },
  });

  const badState = await fetch(`${target.studio.url}oauth/callback?state=wrong&code=abc`);
  expect(badState.status).toBe(400);
  expect(drive.exchangeInput).toBeNull();

  const completed = await fetch(`${target.studio.url}oauth/callback?state=${encodeURIComponent(state)}&code=code-1`, {
    redirect: 'manual',
  });
  expect(completed.status).toBe(200);
  expect(drive.exchangeInput?.code).toBe('code-1');
  expect(createHash('sha256').update(drive.exchangeInput!.codeVerifier).digest('base64url')).toBe(challenge);

  const replay = await fetch(`${target.studio.url}oauth/callback?state=${encodeURIComponent(state)}&code=code-1`);
  expect(replay.status).toBe(400);

  const connected = await call(target, 'GET', 'api/cloud');
  expect(connected.body.providers[0].account).toMatchObject({ label: 'ada@example.com' });
  expect(connected.text).not.toContain('access-one');
  expect(connected.text).not.toContain('refresh-one');
  expect(connected.text).not.toContain('secret-456');

  const files = await call(target, 'GET', 'api/cloud/fake/files');
  expect(files.status).toBe(200);
  expect(files.body.items[0]).toMatchObject({ id: 'file-1', name: 'Still.png', kind: 'image' });

  const imported = await call(target, 'POST', 'api/projects/trip/cloud/fake/file-1');
  expect(imported.status).toBe(201);
  expect(imported.body.asset).toMatchObject({ origin: 'cloud', credit: 'Example drive · ada@example.com' });

  const project = await call(target, 'GET', 'api/projects/trip');
  expect(project.body.project.assets[0]).toMatchObject({ origin: 'cloud', sourceUrl: 'https://example.com/file-1' });

  const disconnected = await call(target, 'DELETE', 'api/cloud/fake');
  expect(disconnected.status).toBe(204);
  expect(drive.revokeCount).toBe(1);
  const after = await call(target, 'GET', 'api/cloud');
  expect(after.body.providers[0].account).toBeNull();
});

it('refreshes an expiring token once and drops a revoked account', async () => {
  const drive = fake();
  drive.expiryMs = 0;
  target = await boot({ cloudProviders: [drive.provider] });
  await createProject(target);
  await call(target, 'PUT', 'api/cloud/fake/config', { clientId: 'client-123' });
  const started = await call(target, 'POST', 'api/cloud/fake/start');
  const state = new URL(started.body.url).searchParams.get('state') ?? '';
  await fetch(`${target.studio.url}oauth/callback?state=${encodeURIComponent(state)}&code=code-1`);

  await Promise.all([
    call(target, 'GET', 'api/cloud/fake/files'),
    call(target, 'GET', 'api/cloud/fake/files'),
  ]);
  expect(drive.refreshCount).toBe(1);
  expect(drive.listTokens).toEqual(['access-two', 'access-two']);

  drive.mode = 'list-auth';
  const denied = await call(target, 'GET', 'api/cloud/fake/files');
  expect(denied.status).toBe(400);
  expect(denied.body.error.message).toMatch(/expired/i);
  const status = await call(target, 'GET', 'api/cloud');
  expect(status.body.providers[0].account).toBeNull();
});

it('cancels a pending sign-in when the provider reports an error', async () => {
  const drive = fake();
  target = await boot({ cloudProviders: [drive.provider] });
  await call(target, 'PUT', 'api/cloud/fake/config', { clientId: 'client-123' });
  const started = await call(target, 'POST', 'api/cloud/fake/start');
  const state = new URL(started.body.url).searchParams.get('state') ?? '';

  const cancelled = await fetch(`${target.studio.url}oauth/callback?state=${encodeURIComponent(state)}&error=access_denied`);
  expect(cancelled.status).toBe(400);
  const retry = await fetch(`${target.studio.url}oauth/callback?state=${encodeURIComponent(state)}&code=code-1`);
  expect(retry.status).toBe(400);
  expect(drive.exchangeInput).toBeNull();
});

it('stores the client and account secrets only in the Studio secrets file', async () => {
  const drive = fake();
  target = await boot({ cloudProviders: [drive.provider] });
  await createProject(target);
  await call(target, 'PUT', 'api/cloud/fake/config', { clientId: 'client-123', clientSecret: 'secret-456' });
  const started = await call(target, 'POST', 'api/cloud/fake/start');
  const state = new URL(started.body.url).searchParams.get('state') ?? '';
  await fetch(`${target.studio.url}oauth/callback?state=${encodeURIComponent(state)}&code=code-1`);

  const secrets = JSON.parse(await readFile(join(target.root, '.xuemint', 'secrets.json'), 'utf8')) as {
    values: Record<string, string>;
  };
  expect(JSON.parse(secrets.values['cloud-fake-client']!)).toEqual({ clientId: 'client-123', clientSecret: 'secret-456' });
  expect(JSON.parse(secrets.values['cloud-fake-account']!)).toMatchObject({
    accessToken: 'access-one',
    refreshToken: 'refresh-one',
    account: 'ada@example.com',
  });
  const settings = await readFile(join(target.root, '.xuemint', 'settings.json'), 'utf8').catch(() => '');
  expect(settings).not.toContain('access-one');
});

it('drops an account when the refresh grant is rejected', async () => {
  const drive = fake();
  drive.expiryMs = 0;
  target = await boot({ cloudProviders: [drive.provider] });
  await createProject(target);
  await call(target, 'PUT', 'api/cloud/fake/config', { clientId: 'client-123' });
  const started = await call(target, 'POST', 'api/cloud/fake/start');
  const state = new URL(started.body.url).searchParams.get('state') ?? '';
  await fetch(`${target.studio.url}oauth/callback?state=${encodeURIComponent(state)}&code=code-1`);

  drive.mode = 'refresh-auth';
  const denied = await call(target, 'GET', 'api/cloud/fake/files');
  expect(denied.status).toBe(400);
  expect(drive.refreshCount).toBe(1);
  const status = await call(target, 'GET', 'api/cloud');
  expect(status.body.providers[0].account).toBeNull();
});

it('disconnects even when revoking the token fails', async () => {
  const drive = fake();
  drive.provider.revoke = async () => {
    throw new Error('offline');
  };
  target = await boot({ cloudProviders: [drive.provider] });
  await call(target, 'PUT', 'api/cloud/fake/config', { clientId: 'client-123' });
  const started = await call(target, 'POST', 'api/cloud/fake/start');
  const state = new URL(started.body.url).searchParams.get('state') ?? '';
  await fetch(`${target.studio.url}oauth/callback?state=${encodeURIComponent(state)}&code=code-1`);

  const disconnected = await call(target, 'DELETE', 'api/cloud/fake');
  expect(disconnected.status).toBe(204);
  const status = await call(target, 'GET', 'api/cloud');
  expect(status.body.providers[0].account).toBeNull();
});

it('rejects a sign-in started too long ago', async () => {
  const drive = fake();
  target = await boot({ cloudProviders: [drive.provider] });
  await call(target, 'PUT', 'api/cloud/fake/config', { clientId: 'client-123' });
  const started = await call(target, 'POST', 'api/cloud/fake/start');
  const state = new URL(started.body.url).searchParams.get('state') ?? '';
  const later = Date.now() + 11 * 60_000;
  vi.spyOn(Date, 'now').mockReturnValue(later);

  const expired = await fetch(`${target.studio.url}oauth/callback?state=${encodeURIComponent(state)}&code=code-1`);
  expect(expired.status).toBe(400);
  expect(drive.exchangeInput).toBeNull();
});

it('rejects an import whose listing is no longer cached', async () => {
  const drive = fake();
  target = await boot({ cloudProviders: [drive.provider] });
  await createProject(target);
  await call(target, 'PUT', 'api/cloud/fake/config', { clientId: 'client-123' });
  const started = await call(target, 'POST', 'api/cloud/fake/start');
  const state = new URL(started.body.url).searchParams.get('state') ?? '';
  await fetch(`${target.studio.url}oauth/callback?state=${encodeURIComponent(state)}&code=code-1`);

  const missing = await call(target, 'POST', 'api/projects/trip/cloud/fake/file-1');
  expect(missing.status).toBe(400);
  expect(missing.body.error.message).toMatch(/expired/i);
});
