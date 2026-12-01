import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { MintditError } from '@mintdit/schema';
import { z } from 'zod';
import {
  OFFICIAL_CATALOG_REPOSITORY,
  parsePluginCatalog,
  type CatalogPlugin,
  type PluginCatalog,
} from './catalog.js';
import { GithubClient, type GithubTarget } from './github.js';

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

export type CatalogServiceOptions = {
  root: string;
  client?: GithubClient;
  now?: () => Date;
  cacheTtlMs?: number;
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

export class PluginCatalogService {
  private readonly root: string;
  private readonly client: GithubClient;
  private readonly now: () => Date;
  private readonly cacheTtlMs: number;

  constructor(options: CatalogServiceOptions) {
    this.root = resolve(options.root);
    this.client = options.client ?? new GithubClient();
    this.now = options.now ?? (() => new Date());
    this.cacheTtlMs = options.cacheTtlMs ?? CACHE_TTL_MS;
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
}
