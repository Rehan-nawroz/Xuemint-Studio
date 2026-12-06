import { describe, expect, it } from 'vitest';
import { GithubClient, parseGithubUrl } from '../src/index.js';

const commit = 'a'.repeat(40);

function json(value: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json', ...headers } });
}

function repositoryJson(): Record<string, unknown> {
  return {
    default_branch: 'main',
    html_url: 'https://github.com/Rehan-nawroz/xuemint-plugins',
    description: 'Official plugins',
    license: { spdx_id: 'MIT' },
  };
}

function commitJson(): Record<string, unknown> {
  return { sha: commit, commit: { committer: { date: '2026-01-02T03:04:05Z' } } };
}

describe('GitHub URLs', () => {
  it('normalizes a repository and an optional tree folder', () => {
    expect(parseGithubUrl('https://github.com/a/b')).toEqual({ owner: 'a', repo: 'b' });
    expect(parseGithubUrl('https://github.com/a/b.git/')).toEqual({ owner: 'a', repo: 'b' });
    expect(parseGithubUrl('https://github.com/a/b/tree/main/plugins/title-pack')).toEqual({
      owner: 'a',
      repo: 'b',
      ref: 'main',
      path: 'plugins/title-pack',
    });
    expect(parseGithubUrl('https://github.com/a/b/tree/main')).toEqual({ owner: 'a', repo: 'b', ref: 'main' });
  });

  it('refuses credentials, other hosts, queries and escaping paths', () => {
    for (const input of [
      'http://github.com/a/b',
      'https://gitlab.com/a/b',
      'https://user:pass@github.com/a/b',
      'https://github.com/a/b?tab=readme',
      'https://github.com/a/b/tree/main/../other',
      'https://github.com/a/b/tree/main/plugins/%2E%2E/other',
      'https://github.com/a/b/blob/main/plugin.json',
    ]) {
      expect(() => parseGithubUrl(input)).toThrowError();
    }
  });
});

describe('the GitHub client', () => {
  it('resolves the repository and the commit of the requested branch', async () => {
    const calls: string[] = [];
    const client = new GithubClient({
      fetch: async (input) => {
        calls.push(String(input));
        return calls.length === 1 ? json(repositoryJson()) : json(commitJson());
      },
    });
    await expect(client.repository({ owner: 'Rehan-nawroz', repo: 'xuemint-plugins' })).resolves.toEqual({
      owner: 'Rehan-nawroz',
      repo: 'xuemint-plugins',
      defaultBranch: 'main',
      commit,
      commitDate: '2026-01-02T03:04:05Z',
      htmlUrl: 'https://github.com/Rehan-nawroz/xuemint-plugins',
      description: 'Official plugins',
      license: 'MIT',
    });
    expect(calls).toEqual([
      'https://api.github.com/repos/Rehan-nawroz/xuemint-plugins',
      'https://api.github.com/repos/Rehan-nawroz/xuemint-plugins/commits/main',
    ]);
  });

  it('reads a file at the pinned commit', async () => {
    let seen = '';
    const client = new GithubClient({
      fetch: async (input) => {
        seen = String(input);
        return new Response('{"schemaVersion":1}', { headers: { 'content-type': 'application/json' } });
      },
    });
    await expect(client.readText({ owner: 'a', repo: 'b' }, commit, 'plugins.json')).resolves.toBe('{"schemaVersion":1}');
    expect(seen).toBe(`https://raw.githubusercontent.com/a/b/${commit}/plugins.json`);
  });

  it('turns 404 into not found and a rate limit into a remote error', async () => {
    const missing = new GithubClient({ fetch: async () => new Response('', { status: 404 }) });
    await expect(missing.readText({ owner: 'a', repo: 'b' }, commit, 'plugin.json')).rejects.toMatchObject({ code: 'PLUGIN_NOT_FOUND' });
    const limited = new GithubClient({
      fetch: async () => new Response('', { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1700000000' } }),
    });
    await expect(limited.repository({ owner: 'a', repo: 'b' })).rejects.toMatchObject({
      code: 'PLUGIN_REMOTE',
      details: { reset: '1700000000' },
    });
  });

  it('refuses a redirect to a host outside GitHub', async () => {
    const client = new GithubClient({
      fetch: async () => new Response(null, { status: 302, headers: { location: 'https://example.com/file' } }),
    });
    await expect(client.readText({ owner: 'a', repo: 'b' }, commit, 'plugin.json')).rejects.toMatchObject({ code: 'PLUGIN_REMOTE' });
  });

  it('downloads the repository archive at the pinned commit and enforces the cap', async () => {
    let seen = '';
    const client = new GithubClient({
      fetch: async (input) => {
        seen = String(input);
        return new Response(Buffer.from('zip'));
      },
    });
    await expect(client.archive({ owner: 'a', repo: 'b' }, commit)).resolves.toEqual(Buffer.from('zip'));
    expect(seen).toBe(`https://codeload.github.com/a/b/zip/${commit}`);
    const huge = new GithubClient({ fetch: async () => new Response(Buffer.alloc(2 * 1024 * 1024 + 1)) });
    await expect(huge.readText({ owner: 'a', repo: 'b' }, commit, 'README.md', 1024)).rejects.toMatchObject({ code: 'PLUGIN_LIMIT' });
  });
});
