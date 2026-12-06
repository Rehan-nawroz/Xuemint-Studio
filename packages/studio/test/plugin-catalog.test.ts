import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ZipFile } from 'yazl';
import { boot, call, stop, type Boot } from './helpers.js';

const commit = 'a'.repeat(40);
const manifest = {
  schemaVersion: 1,
  id: 'title-pack',
  name: 'Title Pack',
  version: '1.0.0',
  description: 'Titles for films.',
  main: 'index.mjs',
  category: 'text',
  permissions: ['project.write'],
  actions: [{ id: 'apply', title: 'Apply a title', handler: 'run', effects: ['write'], scope: 'project' }],
};
const catalog = {
  schemaVersion: 1,
  plugins: [
    {
      id: 'title-pack',
      name: 'Title Pack',
      version: '1.0.0',
      description: 'Titles for films.',
      publisher: { name: 'Rehan Nawroz', github: 'Rehan-nawroz' },
      license: 'MIT',
      licensePath: 'plugins/title-pack/LICENSE',
      category: 'text',
      path: 'plugins/title-pack',
      readme: 'plugins/title-pack/README.md',
      icon: 'plugins/title-pack/icon.svg',
      screenshots: [],
      permissions: ['project.write'],
      minAppVersion: '0.0.0',
    },
  ],
};

async function archive(): Promise<Buffer> {
  const file = new ZipFile();
  const root = `xuemint-plugins-${commit}`;
  file.addBuffer(Buffer.from(JSON.stringify(manifest)), `${root}/plugins/title-pack/plugin.json`);
  file.addBuffer(Buffer.from('export function activate() { return { handlers: { run() { return {}; } } }; }\n'), `${root}/plugins/title-pack/index.mjs`);
  file.end();
  const chunks: Buffer[] = [];
  for await (const chunk of file.outputStream) chunks.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(chunks);
}

function json(value: unknown): Response {
  return new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
}

function fixtureFetch(): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === 'https://api.github.com/repos/Rehan-nawroz/xuemint-plugins') {
      return json({ default_branch: 'main', license: { spdx_id: 'MIT' }, html_url: 'https://github.com/Rehan-nawroz/xuemint-plugins' });
    }
    if (url.endsWith('/commits/main')) return json({ sha: commit, commit: { committer: { date: '2026-01-01T00:00:00Z' } } });
    if (url.includes('/plugins.json')) return new Response(JSON.stringify(catalog));
    if (url.endsWith('/plugin.json')) return new Response(JSON.stringify(manifest));
    if (url.endsWith('/README.md')) return new Response('# Title Pack\n\nAdds a title.');
    if (url.endsWith('/LICENSE')) return new Response('MIT');
    if (url.endsWith('/icon.svg')) return new Response('<svg/>', { headers: { 'content-type': 'image/svg+xml; charset=utf-8' } });
    if (url.includes('codeload.github.com')) return new Response(await archive(), { headers: { 'content-type': 'application/zip' } });
    return new Response('missing', { status: 404 });
  }) as typeof fetch;
}

let target: Boot;

beforeEach(async () => {
  target = await boot({ pluginCatalog: { fetch: fixtureFetch() } });
});

afterEach(async () => {
  await stop(target);
});

describe('the Studio plugin catalog', () => {
  it('serves the catalog, a detail page and proxied images', async () => {
    const listed = await call(target, 'GET', 'api/plugin-catalog');
    expect(listed.status).toBe(200);
    expect(listed.body.catalog.plugins[0]).toMatchObject({ id: 'title-pack', path: 'plugins/title-pack' });
    expect(listed.body.installed).toEqual([]);

    const detail = await call(target, 'GET', 'api/plugin-catalog/title-pack');
    expect(detail.status).toBe(200);
    expect(detail.body.plugin).toMatchObject({ verified: true, readme: expect.stringContaining('Adds a title') });

    const asset = await call(target, 'GET', `api/plugin-catalog/asset?repo=Rehan-nawroz/xuemint-plugins&commit=${commit}&path=plugins/title-pack/icon.svg`);
    expect(asset.status).toBe(200);
    expect(asset.headers.get('content-type')).toBe('image/svg+xml');
    expect(asset.headers.get('content-security-policy')).toContain('sandbox');
  });

  it('installs, reports and updates a catalog plugin', async () => {
    const installed = await call(target, 'POST', 'api/plugin-catalog/title-pack/install');
    expect(installed.status).toBe(201);
    expect(installed.body.listed).toMatchObject({ id: 'title-pack', status: 'disabled' });
    expect(installed.body.entry.remote.verified).toBe(true);

    const unchanged = await call(target, 'POST', 'api/plugin-catalog/title-pack/update');
    expect(unchanged.status).toBe(200);
    expect(unchanged.body).toMatchObject({ updated: false, commit });
  });

  it('previews an unverified source without installing it', async () => {
    const preview = await call(target, 'POST', 'api/plugin-catalog/github/preview', {
      url: 'https://github.com/Rehan-nawroz/xuemint-plugins/tree/main/plugins/title-pack',
    });
    expect(preview.status).toBe(200);
    expect(preview.body.preview).toMatchObject({ repository: 'Rehan-nawroz/xuemint-plugins', verified: true, path: 'plugins/title-pack' });
    expect((await call(target, 'GET', 'api/plugins')).body.plugins).toEqual([]);
  });

  it('rejects an incomplete asset request', async () => {
    const asset = await call(target, 'GET', 'api/plugin-catalog/asset?repo=Rehan-nawroz/xuemint-plugins');
    expect(asset.status).toBe(400);
    expect(asset.body.error.code).toBe('INVALID_ARGS');
  });
});
