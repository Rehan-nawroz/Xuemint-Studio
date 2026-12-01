import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { MintditError } from '@mintdit/schema';
import { z } from 'zod';
import {
  OFFICIAL_CATALOG_REPOSITORY,
  isOfficialRepository,
  parsePluginCatalog,
  type CatalogPlugin,
  type PluginCatalog,
} from './catalog.js';
import { extractZip } from './archive.js';
import type { PluginRemote } from './config.js';
import { GithubClient, parseGithubUrl, type GithubTarget } from './github.js';
import { PluginHost } from './host.js';
import { readManifest, type InstallResult } from './install.js';
import { parsePluginManifest, type PluginManifest, type PluginPermission } from './manifest.js';

const CACHE_VERSION = 1;
const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_FILE = 'plugin-catalog.json';
const README_LIMIT = 512 * 1024;
const LICENSE_LIMIT = 128 * 1024;
const ASSET_LIMIT = 5 * 1024 * 1024;

const CacheSchema = z
  .object({
    schemaVersion: z.literal(CACHE_VERSION),
    repository: z.string().min(1).max(200),
    commit: z.string().regex(/^[0-9a-f]{40}$/),
    fetchedAt: z.string().datetime(),
    catalog: z.object({ schemaVersion: z.literal(1), plugins: z.array(z.unknown()).max(100) }).strict(),
  })
  .strict();

type CatalogCache = {
  schemaVersion: typeof CACHE_VERSION;
  repository: string;
  commit: string;
  fetchedAt: string;
  catalog: PluginCatalog;
};

export type CatalogView = {
  repository: string;
  commit: string;
  fetchedAt: string;
  stale: boolean;
  offline: boolean;
  plugins: CatalogPlugin[];
};

export type CatalogDetail = Omit<CatalogPlugin, 'readme'> & {
  repository: string;
  commit: string;
  verified: boolean;
  readme: string | null;
  readmeError?: string;
  licenseText: string | null;
};

export type CatalogAsset = { bytes: Buffer; contentType: string };

export type RemoteInstallResult = InstallResult & {
  repository: string;
  commit: string;
  path: string;
  verified: boolean;
};

export type RemoteUpdateResult =
  | ({ updated: true } & RemoteInstallResult)
  | { updated: false; commit: string };

export type GithubPreview = {
  owner: string;
  repository: string;
  ref: string;
  commit: string;
  commitDate: string;
  path: string;
  verified: boolean;
  license: string | null;
  manifest: PluginManifest;
  readme: string | null;
  readmeError?: string;
};

export type CatalogServiceOptions = {
  root: string;
  client?: GithubClient;
  host?: PluginHost;
  now?: () => Date;
  cacheTtlMs?: number;
  /** The running build, so a catalog entry can refuse a minimum it does not meet. */
  appVersion?: string;
};

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function target(): GithubTarget {
  const [owner, repo] = OFFICIAL_CATALOG_REPOSITORY.split('/');
  if (owner === undefined || repo === undefined) throw new Error('The official catalog repository is malformed.');
  return { owner, repo, ref: 'main' };
}

function view(cache: CatalogCache, stale: boolean, offline: boolean): CatalogView {
  return {
    repository: cache.repository,
    commit: cache.commit,
    fetchedAt: cache.fetchedAt,
    stale,
    offline,
    plugins: cache.catalog.plugins,
  };
}

function isOffline(error: unknown): boolean {
  return error instanceof MintditError && (error.code === 'PLUGIN_REMOTE' || error.code === 'PLUGIN_NOT_FOUND');
}

function parseJson(text: string, source: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new MintditError('PLUGIN_INVALID', `${source} is not valid JSON.`, { source });
  }
}

function assertRepository(repository: string): GithubTarget {
  const [owner, repo] = repository.split('/');
  if (owner === undefined || repo === undefined || !/^[A-Za-z0-9_.-]{1,100}$/.test(owner) || !/^[A-Za-z0-9_.-]{1,100}$/.test(repo)) {
    throw new MintditError('PLUGIN_INVALID', 'The plugin repository is not a GitHub owner/name pair.', { repository });
  }
  return { owner, repo };
}

function repoPath(base: string, ...parts: string[]): string {
  return [base, ...parts].filter((part) => part !== '').join('/');
}

function samePermissions(left: readonly PluginPermission[], right: readonly PluginPermission[]): boolean {
  return [...left].sort().join(',') === [...right].sort().join(',');
}

type ParsedVersion = { core: [number, number, number]; prerelease: string[] };

function parseVersion(value: string): ParsedVersion | null {
  const withoutBuild = value.split('+', 1)[0] ?? '';
  const dash = withoutBuild.indexOf('-');
  const coreText = dash === -1 ? withoutBuild : withoutBuild.slice(0, dash);
  const prereleaseText = dash === -1 ? '' : withoutBuild.slice(dash + 1);
  const parts = coreText.split('.');
  if (parts.length !== 3) return null;
  const core = parts.map((part) => (/^\d+$/.test(part) ? Number(part) : Number.NaN));
  if (core.some((part) => !Number.isSafeInteger(part))) return null;
  return {
    core: [core[0]!, core[1]!, core[2]!],
    prerelease: prereleaseText === '' ? [] : prereleaseText.split('.'),
  };
}

/** Compare two semantic versions, including prerelease precedence. */
function compareVersions(left: string, right: string): number {
  const first = parseVersion(left);
  const second = parseVersion(right);
  if (first === null || second === null) return 0;
  for (let index = 0; index < 3; index += 1) {
    if (first.core[index] !== second.core[index]) return first.core[index]! < second.core[index]! ? -1 : 1;
  }
  if (first.prerelease.length === 0 || second.prerelease.length === 0) {
    return first.prerelease.length === second.prerelease.length ? 0 : first.prerelease.length === 0 ? 1 : -1;
  }
  for (let index = 0; index < Math.max(first.prerelease.length, second.prerelease.length); index += 1) {
    const one = first.prerelease[index];
    const two = second.prerelease[index];
    if (one === undefined) return -1;
    if (two === undefined) return 1;
    const oneNumber = /^\d+$/.test(one);
    const twoNumber = /^\d+$/.test(two);
    if (oneNumber && twoNumber) {
      const a = Number(one);
      const b = Number(two);
      if (a !== b) return a < b ? -1 : 1;
    } else if (oneNumber) {
      return -1;
    } else if (twoNumber) {
      return 1;
    } else if (one !== two) {
      return one < two ? -1 : 1;
    }
  }
  return 0;
}

async function repositoryRoot(extracted: string): Promise<string> {
  const entries = await readdir(extracted, { withFileTypes: true });
  if (entries.length === 1 && entries[0]?.isDirectory() === true) return join(extracted, entries[0].name);
  return extracted;
}

function sourceUrl(target: GithubTarget, commit: string, path: string): string {
  const base = `https://github.com/${target.owner}/${target.repo}/tree/${commit}`;
  return path === '' ? base : `${base}/${path}`;
}

function remoteFor(target: GithubTarget, remote: { ref: string; commit: string; path: string; verified: boolean; license: string | null }): PluginRemote {
  return {
    provider: 'github',
    repository: `${target.owner}/${target.repo}`,
    ref: remote.ref,
    commit: remote.commit,
    path: remote.path === '' ? '.' : remote.path,
    catalogVersion: '0.0.0',
    verified: remote.verified,
    license: remote.license,
  };
}

export class PluginCatalogService {
  private readonly root: string;
  private readonly client: GithubClient;
  private readonly host: PluginHost | undefined;
  private readonly now: () => Date;
  private readonly cacheTtlMs: number;
  private readonly appVersion: string;

  constructor(options: CatalogServiceOptions) {
    this.root = resolve(options.root);
    this.client = options.client ?? new GithubClient();
    this.host = options.host;
    this.now = options.now ?? (() => new Date());
    this.cacheTtlMs = options.cacheTtlMs ?? CACHE_TTL_MS;
    this.appVersion = options.appVersion ?? '0.0.0';
  }

  private assertCompatible(plugin: CatalogPlugin): void {
    const minimum = plugin.minAppVersion;
    if (minimum === undefined || compareVersions(this.appVersion, minimum) >= 0) return;
    throw new MintditError(
      'PLUGIN_CONFLICT',
      `${plugin.name} needs Mintdit Studio ${minimum} or newer. This build is ${this.appVersion}.`,
      { id: plugin.id, minimum, appVersion: this.appVersion },
    );
  }

  private get cachePath(): string {
    return join(this.root, '.mintdit', 'cache', CACHE_FILE);
  }

  private async readCache(): Promise<CatalogCache | null> {
    let text: string;
    try {
      text = await readFile(this.cachePath, 'utf8');
    } catch {
      return null;
    }
    let value: unknown;
    try {
      value = parseJson(text, 'The cached plugin catalog');
    } catch {
      return null;
    }
    const parsed = CacheSchema.safeParse(value);
    if (!parsed.success || parsed.data.repository !== OFFICIAL_CATALOG_REPOSITORY) return null;
    try {
      return { ...parsed.data, catalog: parsePluginCatalog(parsed.data.catalog) };
    } catch {
      return null;
    }
  }

  private async writeCache(cache: CatalogCache): Promise<void> {
    const path = this.cachePath;
    await mkdir(join(this.root, '.mintdit', 'cache'), { recursive: true });
    const temp = `${path}.${String(process.pid)}-${String(Date.now())}.tmp`;
    await writeFile(temp, `${JSON.stringify(cache, null, 2)}\n`, 'utf8');
    await rename(temp, path);
  }

  async getCatalog(options: { refresh?: boolean } = {}): Promise<CatalogView> {
    const cached = await this.readCache();
    const age = cached === null ? Number.POSITIVE_INFINITY : this.now().getTime() - Date.parse(cached.fetchedAt);
    if (cached !== null && options.refresh !== true && age >= 0 && age < this.cacheTtlMs) {
      return view(cached, false, false);
    }
    try {
      const repository = await this.client.repository(target());
      if (cached !== null && cached.commit === repository.commit) {
        return view(cached, false, false);
      }
      const text = await this.client.readText(target(), repository.commit, 'plugins.json', 2 * 1024 * 1024);
      const catalog = parsePluginCatalog(parseJson(text, 'The plugin catalog'));
      const next: CatalogCache = {
        schemaVersion: CACHE_VERSION,
        repository: OFFICIAL_CATALOG_REPOSITORY,
        commit: repository.commit,
        fetchedAt: this.now().toISOString(),
        catalog,
      };
      await this.writeCache(next);
      return view(next, false, false);
    } catch (error) {
      if (cached !== null && isOffline(error)) return view(cached, true, true);
      throw error;
    }
  }

  async getDetail(id: string): Promise<CatalogDetail> {
    const catalog = await this.getCatalog();
    const plugin = catalog.plugins.find((candidate) => candidate.id === id);
    if (plugin === undefined) {
      throw new MintditError('PLUGIN_NOT_FOUND', `The plugin catalog has no plugin named "${id}".`, { id });
    }
    this.assertCompatible(plugin);
    let readme: string | null = null;
    let readmeError: string | undefined;
    try {
      readme = await this.client.readText(target(), catalog.commit, plugin.readme, README_LIMIT);
    } catch (error) {
      readmeError = messageOf(error);
    }
    let licenseText: string | null = null;
    try {
      licenseText = await this.client.readText(target(), catalog.commit, plugin.licensePath, LICENSE_LIMIT);
    } catch {
      licenseText = null;
    }
    return {
      ...plugin,
      repository: catalog.repository,
      commit: catalog.commit,
      verified: true,
      readme,
      ...(readmeError === undefined ? {} : { readmeError }),
      licenseText,
    };
  }

  async asset(repository: string, commit: string, path: string): Promise<CatalogAsset> {
    const source = assertRepository(repository);
    const asset = await this.client.readBytes(source, commit, path, ASSET_LIMIT);
    const type = asset.contentType.split(';', 1)[0]?.trim().toLowerCase() ?? '';
    if (!type.startsWith('image/')) {
      throw new MintditError('PLUGIN_REMOTE', 'The catalog asset is not an image.', { path, contentType: asset.contentType });
    }
    return { bytes: asset.bytes, contentType: type };
  }

  private requireHost(): PluginHost {
    if (this.host === undefined) {
      throw new MintditError('PLUGIN_INVALID', 'The plugin host is not available.', {});
    }
    return this.host;
  }

  private async readOptional(targetValue: GithubTarget, commit: string, path: string, maxBytes = README_LIMIT): Promise<string | null> {
    try {
      return await this.client.readText(targetValue, commit, path, maxBytes);
    } catch (error) {
      if (error instanceof MintditError && error.code === 'PLUGIN_NOT_FOUND') return null;
      throw error;
    }
  }

  private async installRemote(source: {
    target: GithubTarget;
    ref: string;
    commit: string;
    path: string;
    expectedId: string;
    expectedVersion?: string;
    expectedPermissions?: PluginPermission[];
    verified: boolean;
    license: string | null;
    replace?: boolean;
  }): Promise<RemoteInstallResult> {
    const host = this.requireHost();
    const temporary = await mkdtemp(join(tmpdir(), 'mintdit-plugin-'));
    try {
      const archive = await this.client.archive(source.target, source.commit);
      await extractZip(archive, temporary);
      const root = await repositoryRoot(temporary);
      const directory = source.path === '' ? root : join(root, ...source.path.split('/'));
      const info = await stat(directory).catch(() => undefined);
      if (info === undefined || !info.isDirectory()) {
        throw new MintditError('PLUGIN_NOT_FOUND', `${source.expectedId} is not in the downloaded archive.`, { id: source.expectedId });
      }
      const manifest = await readManifest(directory, source.expectedId);
      if (source.expectedVersion !== undefined && manifest.version !== source.expectedVersion) {
        throw new MintditError('PLUGIN_CONFLICT', 'The downloaded plugin version does not match the catalog.', {
          id: manifest.id,
          expected: source.expectedVersion,
          actual: manifest.version,
        });
      }
      if (source.expectedPermissions !== undefined && !samePermissions(manifest.permissions, source.expectedPermissions)) {
        throw new MintditError('PLUGIN_CONFLICT', 'The downloaded plugin asks for different permissions than the catalog.', {
          id: manifest.id,
        });
      }
      const remote: PluginRemote = {
        ...remoteFor(source.target, {
          ref: source.ref,
          commit: source.commit,
          path: source.path,
          verified: source.verified,
          license: source.license,
        }),
        catalogVersion: manifest.version,
      };
      const installed = await host.install(directory, {
        expectedId: manifest.id,
        source: sourceUrl(source.target, source.commit, source.path),
        remote,
        ...(source.replace === true ? { replace: true } : {}),
      });
      return {
        ...installed,
        repository: `${source.target.owner}/${source.target.repo}`,
        commit: source.commit,
        path: source.path,
        verified: source.verified,
      };
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  }

  async install(id: string): Promise<RemoteInstallResult> {
    const catalog = await this.getCatalog();
    const plugin = catalog.plugins.find((candidate) => candidate.id === id);
    if (plugin === undefined) {
      throw new MintditError('PLUGIN_NOT_FOUND', `The plugin catalog has no plugin named "${id}".`, { id });
    }
    this.assertCompatible(plugin);
    return this.installRemote({
      target: target(),
      ref: 'main',
      commit: catalog.commit,
      path: plugin.path,
      expectedId: plugin.id,
      expectedVersion: plugin.version,
      expectedPermissions: plugin.permissions,
      verified: true,
      license: plugin.license,
    });
  }

  async previewGithub(url: string, expectedCommit?: string): Promise<GithubPreview> {
    const parsed = parseGithubUrl(url);
    const source: GithubTarget = { owner: parsed.owner, repo: parsed.repo, ...(parsed.ref === undefined ? {} : { ref: parsed.ref }) };
    const repository = await this.client.repository(source);
    if (expectedCommit !== undefined && expectedCommit !== repository.commit) {
      throw new MintditError('PLUGIN_CONFLICT', 'The plugin source changed since it was previewed. Preview it again.', {
        expected: expectedCommit,
        actual: repository.commit,
      });
    }
    const ref = parsed.ref ?? repository.defaultBranch;
    let path = parsed.path ?? '';
    let manifestText = await this.readOptional(source, repository.commit, repoPath(path, 'plugin.json'));
    if (manifestText === null) {
      if (path !== '') {
        throw new MintditError('PLUGIN_NOT_FOUND', 'That GitHub folder has no plugin.json.', { path });
      }
      const catalogText = await this.readOptional(source, repository.commit, 'plugins.json', 2 * 1024 * 1024);
      if (catalogText === null) {
        throw new MintditError('PLUGIN_NOT_FOUND', 'That GitHub repository has no plugin.json.', {});
      }
      const catalog = parsePluginCatalog(parseJson(catalogText, 'plugins.json'));
      if (catalog.plugins.length !== 1) {
        throw new MintditError('PLUGIN_INVALID', 'That repository contains more than one plugin. Use a GitHub tree URL that points to one plugin folder.', {});
      }
      path = catalog.plugins[0]?.path ?? '';
      manifestText = await this.readOptional(source, repository.commit, repoPath(path, 'plugin.json'));
      if (manifestText === null) throw new MintditError('PLUGIN_NOT_FOUND', 'That GitHub folder has no plugin.json.', { path });
    }
    const manifest = parsePluginManifest(parseJson(manifestText, 'plugin.json'));
    let readme: string | null = null;
    let readmeError: string | undefined;
    for (const name of ['README.md', 'readme.md']) {
      try {
        readme = await this.readOptional(source, repository.commit, repoPath(path, name));
      } catch (error) {
        readmeError = messageOf(error);
      }
      if (readme !== null) break;
    }
    return {
      owner: parsed.owner,
      repository: `${parsed.owner}/${parsed.repo}`,
      ref,
      commit: repository.commit,
      commitDate: repository.commitDate,
      path,
      verified: isOfficialRepository(`${parsed.owner}/${parsed.repo}`),
      license: repository.license,
      manifest,
      readme,
      ...(readmeError === undefined ? {} : { readmeError }),
    };
  }

  async installGithub(url: string, commit?: string): Promise<RemoteInstallResult> {
    const preview = await this.previewGithub(url, commit);
    return this.installRemote({
      target: { owner: preview.owner, repo: preview.repository.split('/')[1] ?? '' },
      ref: preview.ref,
      commit: preview.commit,
      path: preview.path,
      expectedId: preview.manifest.id,
      expectedVersion: preview.manifest.version,
      expectedPermissions: preview.manifest.permissions,
      verified: preview.verified,
      license: preview.license,
    });
  }

  async update(id: string): Promise<RemoteUpdateResult> {
    const host = this.requireHost();
    const listing = (await host.list()).find((candidate) => candidate.id === id);
    if (listing === undefined) {
      throw new MintditError('PLUGIN_NOT_FOUND', `No plugin named "${id}" is installed.`, { id });
    }
    const remote = listing.remote;
    if (remote === undefined) {
      throw new MintditError('PLUGIN_INVALID', `${listing.name} was not installed from GitHub.`, { id });
    }
    const source = assertRepository(remote.repository);
    const repository = await this.client.repository({ ...source, ref: remote.ref });
    if (repository.commit === remote.commit) return { updated: false, commit: remote.commit };
    const path = remote.path === '.' ? '' : remote.path;
    const updated = await this.installRemote({
      target: source,
      ref: remote.ref,
      commit: repository.commit,
      path,
      expectedId: id,
      verified: remote.verified,
      license: repository.license ?? remote.license,
      replace: true,
    });
    return { updated: true, ...updated };
  }
}
