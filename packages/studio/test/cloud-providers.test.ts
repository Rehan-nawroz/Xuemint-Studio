import { describe, expect, it, vi } from 'vitest';
import { driveProvider } from '../src/cloud/drive.js';
import { dropboxProvider } from '../src/cloud/dropbox.js';
import { CloudAuthError } from '../src/cloud/oauth.js';

const client = { clientId: 'client-123', clientSecret: 'secret-456' };
const start = {
  client,
  redirectUri: 'http://127.0.0.1:4321/oauth/callback',
  state: 'state-1',
  codeChallenge: 'challenge-1',
};

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
}

describe('Drive connector', () => {
  it('builds a PKCE authorization request with offline access', () => {
    const url = new URL(driveProvider.authorizeUrl(start));
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(url.searchParams.get('client_id')).toBe('client-123');
    expect(url.searchParams.get('code_challenge')).toBe('challenge-1');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('state')).toBe('state-1');
    expect(url.searchParams.get('access_type')).toBe('offline');
    expect(url.searchParams.get('scope')).toContain('drive.readonly');
  });

  it('exchanges a code and reads the account label', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('https://oauth2.googleapis.com/token')) {
        return json({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600, scope: 'drive.readonly' });
      }
      return json({ email: 'ada@example.com' });
    });
    const result = await driveProvider.exchange({ ...start, code: 'code-1', codeVerifier: 'verifier-1' }, fetchImpl);
    expect(result.account).toBe('ada@example.com');
    expect(result.tokens).toMatchObject({ accessToken: 'access-1', refreshToken: 'refresh-1' });
    const tokenCall = fetchImpl.mock.calls[0]!;
    const body = new URLSearchParams(String((tokenCall[1] as RequestInit | undefined)?.body));
    expect(body.get('grant_type')).toBe('authorization_code');
    expect(body.get('code_verifier')).toBe('verifier-1');
    expect(body.get('client_secret')).toBe('secret-456');
  });

  it('lists only supported media and keeps the next page', async () => {
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      expect(url.searchParams.get('q')).toContain('mimeType contains');
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer access-1');
      return json({
        nextPageToken: 'page-2',
        files: [
          { id: 'img-1', name: 'Still.PNG', mimeType: 'image/png', size: '2048', modifiedTime: '2026-01-01T00:00:00Z', webViewLink: 'https://drive.google.com/file/d/img-1/view' },
          { id: 'doc-1', name: 'Notes.txt', mimeType: 'text/plain', size: '10' },
          { id: 'vid-1', name: 'Clip', mimeType: 'video/mp4', size: '9000' },
        ],
      });
    };
    const page = await driveProvider.list({ accessToken: 'access-1', cursor: null }, fetchImpl as typeof fetch);
    expect(page.next).toBe('page-2');
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({ id: 'img-1', kind: 'image', size: 2048 });
  });

  it('turns a network failure into a retryable message', async () => {
    const fetchImpl = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    await expect(driveProvider.list({ accessToken: 'access-1', cursor: null }, fetchImpl)).rejects.toThrow(
      /could not be reached/i,
    );
  });

  it('turns an expired grant into an authorization failure', async () => {
    await expect(
      driveProvider.list({ accessToken: 'old', cursor: null }, (async () => json({}, 401)) as typeof fetch),
    ).rejects.toBeInstanceOf(CloudAuthError);
  });
});

describe('Dropbox connector', () => {
  it('builds an offline PKCE authorization request', () => {
    const url = new URL(dropboxProvider.authorizeUrl(start));
    expect(url.origin + url.pathname).toBe('https://www.dropbox.com/oauth2/authorize');
    expect(url.searchParams.get('token_access_type')).toBe('offline');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('state')).toBe('state-1');
  });

  it('lists media recursively and skips unsupported names', async () => {
    const requestBodies: Array<Record<string, unknown>> = [];
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      requestBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      if (requestBodies.length === 1) {
        return json({
          entries: [
            { '.tag': 'file', id: 'id:one', name: 'Still.jpg', size: 100, server_modified: '2026-01-01T00:00:00Z' },
            { '.tag': 'file', id: 'id:two', name: 'notes.pdf', size: 20 },
            { '.tag': 'folder', id: 'id:folder', name: 'Clips' },
            { '.tag': 'file', id: 'id:three', name: 'Voice.ogg', size: 300 },
          ],
          cursor: 'cursor-2',
          has_more: true,
        });
      }
      return json({ entries: [], cursor: 'cursor-3', has_more: false });
    });
    const page = await dropboxProvider.list({ accessToken: 'access-1', cursor: null }, fetchImpl as typeof fetch);
    expect(requestBodies[0]).toMatchObject({ recursive: true });
    expect(requestBodies[1]).toMatchObject({ cursor: 'cursor-2' });
    expect(page.items.map((file) => file.id)).toEqual(['id:one', 'id:three']);
    expect(page.next).toBeNull();
  });

  it('refuses a download redirect outside the provider', async () => {
    const fetchImpl = (async () =>
      new Response(null, { status: 302, headers: { location: 'https://evil.example/file.png' } })) as typeof fetch;
    await expect(
      dropboxProvider.download(
        {
          accessToken: 'access-1',
          file: { id: 'id:one', name: 'Still.png', kind: 'image', size: 1, modifiedAt: '', sourceUrl: null },
        },
        fetchImpl,
      ),
    ).rejects.toThrow(/will not follow/i);
  });

  it('follows a download redirect on a provider media host', async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      if (calls === 1) {
        return new Response(null, { status: 302, headers: { location: 'https://dl.dropboxusercontent.com/2/files/download/abc' } });
      }
      return new Response('png', { status: 200, headers: { 'content-type': 'image/png' } });
    }) as typeof fetch;
    const response = await dropboxProvider.download(
      {
        accessToken: 'access-1',
        file: { id: 'id:one', name: 'Still.png', kind: 'image', size: 1, modifiedAt: '', sourceUrl: null },
      },
      fetchImpl,
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('png');
  });
});
