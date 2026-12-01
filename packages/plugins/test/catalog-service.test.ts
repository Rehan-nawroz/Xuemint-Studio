import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MintditError } from '@mintdit/schema';
import { PluginCatalogService, type GithubClient, type GithubRepository, type GithubTarget } from '../src/index.js';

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
  minAppVersion: '0.1.0',
};

class FakeGithub {
  commit = 'a'.repeat(40);
  repositoryError: Error | undefined;
  catalogText = JSON.stringify({ schemaVersion: 1, plugins: [plugin] });
  repositoryCalls = 0;
  textCalls: string[] = [];
  readmeError: Error | undefined;

  async repository(_target: GithubTarget): Promise<GithubRepository> {
    this.repositoryCalls += 1;
    if (this.repositoryError !== undefined) throw this.repositoryError;
    return {
      owner: 'Rehan-nawroz',
      repo: 'mintdit-plugins',
      defaultBranch: 'main',
      commit: this.commit,
      commitDate: new Date(0).toISOString(),
      htmlUrl: 'https://github.com/Rehan-nawroz/mintdit-plugins',
      description: null,
      license: 'MIT',
    };
  }

  async readText(_target: GithubTarget, _commit: string, path: string): Promise<string> {
    this.textCalls.push(path);
    if (path === 'plugins.json') return this.catalogText;
    if (path === plugin.readme) {
      if (this.readmeError !== undefined) throw this.readmeError;
      return '# Title Pack\n';
    }
    if (path === plugin.licensePath) return 'MIT License\n';
    throw new MintditError('PLUGIN_NOT_FOUND', 'missing', {});
  }

  async readBytes(_target: GithubTarget, _commit: string, path: string): Promise<{ bytes: Buffer; contentType: string }> {
    if (path === plugin.icon) return { bytes: Buffer.from('<svg/>'), contentType: 'image/svg+xml; charset=utf-8' };
    return { bytes: Buffer.from('not an image'), contentType: 'text/plain' };
  }
}

let root: string;
let github: FakeGithub;
let clock: Date;
let service: PluginCatalogService;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mintdit catalog '));
  github = new FakeGithub();
  clock = new Date('2026-01-01T00:00:00.000Z');
  service = new PluginCatalogService({
    root,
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
    github.repositoryError = new MintditError('PLUGIN_REMOTE', 'offline', {});
    clock = new Date(clock.getTime() + 6 * 60 * 1000);
    const stale = await service.getCatalog();
    expect(stale).toMatchObject({ stale: true, offline: true, commit: github.commit });
    expect(stale.plugins).toHaveLength(1);
  });

  it('reports an offline failure when there is no cache', async () => {
    github.repositoryError = new MintditError('PLUGIN_REMOTE', 'offline', {});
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
    const path = join(root, '.mintdit', 'cache', 'plugin-catalog.json');
    await mkdir(join(root, '.mintdit', 'cache'), { recursive: true });
    await writeFile(path, '{ not json');
    const catalog = await service.getCatalog();
    expect(catalog.commit).toBe(github.commit);
    expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject({ commit: github.commit });
  });

  it('reads a detail page from the pinned commit', async () => {
    const detail = await service.getDetail('title-pack');
    expect(detail).toMatchObject({ verified: true, repository: 'Rehan-nawroz/mintdit-plugins' });
    expect(detail.readme).toContain('# Title Pack');
    expect(detail.licenseText).toContain('MIT License');
    expect(github.textCalls).toContain(plugin.readme);
  });

  it('keeps detail usable when the readme cannot be read', async () => {
    github.readmeError = new MintditError('PLUGIN_NOT_FOUND', 'missing', {});
    const detail = await service.getDetail('title-pack');
    expect(detail.readme).toBeNull();
    expect(detail.readmeError).toContain('missing');
  });

  it('serves image assets only', async () => {
    const asset = await service.asset('Rehan-nawroz/mintdit-plugins', github.commit, plugin.icon);
    expect(asset.contentType).toBe('image/svg+xml');
    await expect(service.asset('Rehan-nawroz/mintdit-plugins', github.commit, 'README.md')).rejects.toMatchObject({
      code: 'PLUGIN_REMOTE',
    });
  });
});
