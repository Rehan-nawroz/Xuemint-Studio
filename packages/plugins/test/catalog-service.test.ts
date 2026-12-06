import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { XuemintError } from '@xuemint/schema';
import { ZipFile } from 'yazl';
import { PluginCatalogService, PluginHost, type GithubClient, type GithubRepository, type GithubTarget } from '../src/index.js';

const plugin = {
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
  screenshots: ['plugins/title-pack/screenshots/overview.png'],
  permissions: ['project.write'],
  minAppVersion: '0.0.0',
};

class FakeGithub {
  commit = 'a'.repeat(40);
  repositoryError: Error | undefined;
  catalogText = JSON.stringify({ schemaVersion: 1, plugins: [plugin] });
  repositoryCalls = 0;
  textCalls: string[] = [];
  readmeError: Error | undefined;
  files: Record<string, string> = {};
  archiveBytes: Buffer | undefined;
  license: string | null = 'MIT';
  commitDate = new Date(0).toISOString();

  async repository(_target: GithubTarget): Promise<GithubRepository> {
    this.repositoryCalls += 1;
    if (this.repositoryError !== undefined) throw this.repositoryError;
    return {
      owner: _target.owner,
      repo: _target.repo,
      defaultBranch: 'main',
      commit: this.commit,
      commitDate: this.commitDate,
      htmlUrl: `https://github.com/${_target.owner}/${_target.repo}`,
      description: null,
      license: this.license,
    };
  }

  async readText(_target: GithubTarget, _commit: string, path: string): Promise<string> {
    this.textCalls.push(path);
    if (this.files[path] !== undefined) return this.files[path]!;
    if (path === 'plugins.json') return this.catalogText;
    if (path === plugin.readme) {
      if (this.readmeError !== undefined) throw this.readmeError;
      return '# Title Pack\n';
    }
    if (path === plugin.licensePath) return 'MIT License\n';
    throw new XuemintError('PLUGIN_NOT_FOUND', 'missing', {});
  }

  async readBytes(_target: GithubTarget, _commit: string, path: string): Promise<{ bytes: Buffer; contentType: string }> {
    if (path === plugin.icon) return { bytes: Buffer.from('<svg/>'), contentType: 'image/svg+xml; charset=utf-8' };
    return { bytes: Buffer.from('not an image'), contentType: 'text/plain' };
  }

  async archive(): Promise<Buffer> {
    if (this.archiveBytes === undefined) throw new XuemintError('PLUGIN_REMOTE', 'missing archive', {});
    return this.archiveBytes;
  }
}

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

async function zip(entries: Array<{ path: string; data: string }>): Promise<Buffer> {
  const file = new ZipFile();
  for (const entry of entries) file.addBuffer(Buffer.from(entry.data), entry.path, { mode: 0o100644 });
  file.end();
  const chunks: Buffer[] = [];
  for await (const chunk of file.outputStream) chunks.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(chunks);
}

function officialArchive(overrides: Record<string, unknown> = {}): Promise<Buffer> {
  return zip([
    { path: `xuemint-plugins-${'a'.repeat(40)}/plugins/title-pack/plugin.json`, data: JSON.stringify({ ...manifest, ...overrides }) },
    { path: `xuemint-plugins-${'a'.repeat(40)}/plugins/title-pack/index.mjs`, data: 'export function activate() { return { handlers: { run() { return {}; } } }; }\n' },
  ]);
}

let root: string;
let github: FakeGithub;
let clock: Date;
let host: PluginHost;
let service: PluginCatalogService;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint catalog '));
  github = new FakeGithub();
  clock = new Date('2026-01-01T00:00:00.000Z');
  host = new PluginHost({ root });
  service = new PluginCatalogService({
    root,
    host,
    client: github as unknown as GithubClient,
    now: () => clock,
  });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('the plugin catalog cache', () => {
  it('fetches once and serves the cache within five minutes', async () => {
    const first = await service.getCatalog();
    expect(first).toMatchObject({ stale: false, offline: false, commit: github.commit });
    expect(first.plugins.map((entry) => entry.id)).toEqual(['title-pack']);
    expect(github.repositoryCalls).toBe(1);
    expect(github.textCalls).toEqual(['plugins.json']);
    const second = await service.getCatalog();
    expect(second.commit).toBe(first.commit);
    expect(github.repositoryCalls).toBe(1);
  });

  it('checks the commit after the cache window and reuses it when unchanged', async () => {
    await service.getCatalog();
    clock = new Date(clock.getTime() + 6 * 60 * 1000);
    const cached = await service.getCatalog();
    expect(cached.stale).toBe(false);
    expect(github.repositoryCalls).toBe(2);
    expect(github.textCalls).toEqual(['plugins.json']);
  });

  it('refetches the catalog when the commit changes', async () => {
    await service.getCatalog();
    github.commit = 'b'.repeat(40);
    clock = new Date(clock.getTime() + 6 * 60 * 1000);
    const next = await service.getCatalog();
    expect(next.commit).toBe(github.commit);
    expect(github.textCalls).toEqual(['plugins.json', 'plugins.json']);
  });

  it('falls back to the last catalog when GitHub is unreachable', async () => {
    await service.getCatalog();
    github.repositoryError = new XuemintError('PLUGIN_REMOTE', 'offline', {});
    clock = new Date(clock.getTime() + 6 * 60 * 1000);
    const stale = await service.getCatalog();
    expect(stale).toMatchObject({ stale: true, offline: true, commit: github.commit });
    expect(stale.plugins).toHaveLength(1);
  });

  it('reports an offline failure when there is no cache', async () => {
    github.repositoryError = new XuemintError('PLUGIN_REMOTE', 'offline', {});
    await expect(service.getCatalog()).rejects.toMatchObject({ code: 'PLUGIN_REMOTE' });
  });

  it('does not hide an invalid catalog behind a cache', async () => {
    await service.getCatalog();
    github.commit = 'b'.repeat(40);
    github.catalogText = JSON.stringify({ schemaVersion: 1, plugins: [{ id: 'Bad' }] });
    await expect(service.getCatalog({ refresh: true })).rejects.toMatchObject({ code: 'PLUGIN_INVALID' });
    const cached = await service.getCatalog();
    expect(cached.commit).toBe('a'.repeat(40));
  });

  it('ignores a corrupt cache file', async () => {
    const path = join(root, '.xuemint', 'cache', 'plugin-catalog.json');
    await mkdir(join(root, '.xuemint', 'cache'), { recursive: true });
    await writeFile(path, '{ not json');
    const catalog = await service.getCatalog();
    expect(catalog.commit).toBe(github.commit);
    expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject({ commit: github.commit });
  });

  it('reads a detail page from the pinned commit', async () => {
    const detail = await service.getDetail('title-pack');
    expect(detail).toMatchObject({ verified: true, repository: 'Rehan-nawroz/xuemint-plugins' });
    expect(detail.readme).toContain('# Title Pack');
    expect(detail.licenseText).toContain('MIT License');
    expect(github.textCalls).toContain(plugin.readme);
  });

  it('keeps detail usable when the readme cannot be read', async () => {
    github.readmeError = new XuemintError('PLUGIN_NOT_FOUND', 'missing', {});
    const detail = await service.getDetail('title-pack');
    expect(detail.readme).toBeNull();
    expect(detail.readmeError).toContain('missing');
  });

  it('serves image assets only', async () => {
    const asset = await service.asset('Rehan-nawroz/xuemint-plugins', github.commit, plugin.icon);
    expect(asset.contentType).toBe('image/svg+xml');
    await expect(service.asset('Rehan-nawroz/xuemint-plugins', github.commit, 'README.md')).rejects.toMatchObject({
      code: 'PLUGIN_REMOTE',
    });
  });
});

describe('installing from a catalog', () => {
  it('installs a pinned official plugin disabled', async () => {
    github.archiveBytes = await officialArchive();
    const installed = await service.install('title-pack');
    expect(installed.entry).toMatchObject({ enabled: false, source: `https://github.com/Rehan-nawroz/xuemint-plugins/tree/${github.commit}/plugins/title-pack` });
    expect(installed.entry.remote).toMatchObject({
      provider: 'github',
      repository: 'Rehan-nawroz/xuemint-plugins',
      commit: github.commit,
      path: 'plugins/title-pack',
      verified: true,
      catalogVersion: '1.0.0',
    });
    expect((await host.list())[0]?.status).toBe('disabled');
  });

  it('refuses to install a plugin that needs a newer build', async () => {
    github.catalogText = JSON.stringify({ schemaVersion: 1, plugins: [{ ...plugin, minAppVersion: '1.0.0' }] });
    const older = new PluginCatalogService({
      root,
      host,
      client: github as unknown as GithubClient,
      now: () => clock,
      appVersion: '0.9.9',
    });
    await expect(older.getDetail('title-pack')).resolves.toMatchObject({ minAppVersion: '1.0.0' });
    github.archiveBytes = await officialArchive();
    await expect(older.install('title-pack')).rejects.toThrow('This build is 0.9.9.');
    expect(await host.list()).toEqual([]);
  });

  it('refuses a downloaded manifest that disagrees with the catalog', async () => {
    github.archiveBytes = await officialArchive({ version: '2.0.0' });
    await expect(service.install('title-pack')).rejects.toMatchObject({ code: 'PLUGIN_CONFLICT' });
    expect(await host.list()).toEqual([]);
  });

  it('previews an unverified GitHub repository and persists that warning', async () => {
    github.files = {
      'plugin.json': JSON.stringify({ ...manifest, id: 'demo.pack' }),
      'README.md': '# Demo pack\n',
    };
    github.license = 'Apache-2.0';
    const preview = await service.previewGithub('https://github.com/example/demo-pack');
    expect(preview).toMatchObject({ repository: 'example/demo-pack', path: '', verified: false, license: 'Apache-2.0' });
    expect(preview.readme).toContain('# Demo pack');
    github.archiveBytes = await zip([
      { path: `demo-pack-${github.commit}/plugin.json`, data: JSON.stringify({ ...manifest, id: 'demo.pack' }) },
      { path: `demo-pack-${github.commit}/index.mjs`, data: 'export function activate() { return { handlers: { run() { return {}; } } }; }\n' },
    ]);
    const installed = await service.installGithub('https://github.com/example/demo-pack', preview.commit);
    expect(installed.entry.remote).toMatchObject({ repository: 'example/demo-pack', path: '.', verified: false });
    expect(installed.entry.remote?.license).toBe('Apache-2.0');
  });

  it('does not download when the source moved after preview', async () => {
    github.files = { 'plugin.json': JSON.stringify(manifest) };
    await expect(service.installGithub('https://github.com/example/demo-pack', 'b'.repeat(40))).rejects.toMatchObject({ code: 'PLUGIN_CONFLICT' });
  });

  it('updates a remote plugin in place and preserves its approval', async () => {
    github.archiveBytes = await officialArchive();
    await service.install('title-pack');
    await host.update('title-pack', { enabled: true, granted: ['project.write'] });
    await expect(service.update('title-pack')).resolves.toMatchObject({ updated: false, commit: github.commit });
    github.commit = 'b'.repeat(40);
    github.archiveBytes = await officialArchive({ version: '1.1.0' });
    const updated = await service.update('title-pack');
    expect(updated).toMatchObject({ updated: true, commit: github.commit });
    const [listing] = await host.list();
    expect(listing).toMatchObject({ version: '1.1.0', enabled: true, granted: ['project.write'] });
  });
});
