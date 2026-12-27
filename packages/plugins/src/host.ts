import { realpath, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { XuemintError } from '@xuemint/schema';
import type { OpInvocation } from '@xuemint/core';
import { vfxKey, type Project, type VfxContribution } from '@xuemint/schema';
import type {
  PluginActionContext,
  PluginApi,
  PluginHandler,
  PluginLogLevel,
  PluginModule,
  PluginNoticeLevel,
  PluginProject,
  PluginSecrets,
  PluginStorage,
} from './api.js';
import { pluginDirectory, readRegistry, type InstalledPlugin, type PluginRemote } from './config.js';
import { installPlugin, readManifest, removePlugin, updatePlugin, type InstallOptions, type UpdateOptions } from './install.js';
import {
  PLUGIN_PERMISSIONS,
  isReadOnly,
  needsConfirmation,
  type PluginAction,
  type PluginCategory,
  type PluginManifest,
  type PluginPermission,
} from './manifest.js';
import { createPluginSecrets, createPluginStorage } from './storage.js';
import { assertPluginInput } from './validate.js';

export type PluginStatus = 'ready' | 'disabled' | 'permission' | 'broken';

export type PluginActionListing = PluginAction & {
  pluginId: string;
  pluginName: string;
  pluginVersion: string;
  readOnly: boolean;
  requiresConfirmation: boolean;
  available: boolean;
  missingPermissions: PluginPermission[];
};

export type PluginVfxListing = VfxContribution & {
  pluginId: string;
  pluginName: string;
  pluginVersion: string;
  available: boolean;
};

export type PluginListing = {
  id: string;
  name: string;
  version: string;
  description: string;
  author?: PluginManifest['author'];
  homepage?: string;
  license?: string;
  icon?: string;
  category: PluginCategory;
  status: PluginStatus;
  enabled: boolean;
  permissions: PluginPermission[];
  granted: PluginPermission[];
  missingPermissions: PluginPermission[];
  networkHosts?: string[];
  actions: PluginActionListing[];
  vfx: PluginVfxListing[];
  installedAt: string;
  remote?: PluginRemote;
  error?: string;
};

export type PluginProjectBridge = {
  readonly dir: string;
  read(): Project;
  apply(ops: OpInvocation[], options?: { baseRevision?: number }): Promise<Project>;
};

export type PluginRunRequest = {
  id: string;
  action: string;
  input?: unknown;
  project?: PluginProjectBridge;
  baseRevision?: number;
  confirm?: boolean;
};

export type PluginRunResult = {
  pluginId: string;
  actionId: string;
  data: unknown;
  revision: number | null;
};

export type PluginLogEvent = { pluginId: string; level: PluginLogLevel; message: string; detail?: unknown };
export type PluginNoticeEvent = { pluginId: string; message: string; level: PluginNoticeLevel };

export type PluginHostOptions = {
  root: string;
  fetch?: typeof fetch;
  onLog?: (event: PluginLogEvent) => void;
  onNotice?: (event: PluginNoticeEvent) => void;
};

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hostMatches(manifest: PluginManifest, hostname: string): boolean {
  if (manifest.networkHosts === undefined) return true;
  const host = hostname.toLowerCase();
  return manifest.networkHosts.some((allowed) => {
    const value = allowed.toLowerCase();
    return value.startsWith('*.') ? host.endsWith(value.slice(1)) : host === value;
  });
}

function withMissing(manifest: PluginManifest, entry: InstalledPlugin): PluginPermission[] {
  return manifest.permissions.filter((permission) => !entry.granted.includes(permission));
}

function listingFor(manifest: PluginManifest, entry: InstalledPlugin): PluginListing {
  const granted = new Set(entry.granted);
  const missing = withMissing(manifest, entry);
  const status: PluginStatus = !entry.enabled ? 'disabled' : missing.length > 0 ? 'permission' : 'ready';
  return {
    id: manifest.id,
    name: manifest.name,
    version: manifest.version,
    description: manifest.description,
    ...(manifest.author === undefined ? {} : { author: manifest.author }),
    ...(manifest.homepage === undefined ? {} : { homepage: manifest.homepage }),
    ...(manifest.license === undefined ? {} : { license: manifest.license }),
    ...(manifest.icon === undefined ? {} : { icon: manifest.icon }),
    category: manifest.category,
    status,
    enabled: entry.enabled,
    permissions: manifest.permissions,
    granted: entry.granted,
    missingPermissions: missing,
    ...(manifest.networkHosts === undefined ? {} : { networkHosts: manifest.networkHosts }),
    ...(entry.remote === undefined ? {} : { remote: entry.remote }),
    actions: manifest.actions.map((action) => {
      const actionMissing = action.permissions.filter((permission) => !granted.has(permission));
      return {
        ...action,
        pluginId: manifest.id,
        pluginName: manifest.name,
        pluginVersion: manifest.version,
        readOnly: isReadOnly(action),
        requiresConfirmation: needsConfirmation(action),
        available: status === 'ready' && actionMissing.length === 0,
        missingPermissions: actionMissing,
      };
    }),
    vfx: manifest.vfx.map((contribution) => ({
      ...contribution,
      pluginId: manifest.id,
      pluginName: manifest.name,
      pluginVersion: manifest.version,
      available: status === 'ready',
    })),
    installedAt: entry.installedAt,
  };
}

function brokenListing(entry: InstalledPlugin, error: string): PluginListing {
  return {
    id: entry.id,
    name: entry.id,
    version: '0.0.0',
    description: '',
    category: 'utility',
    status: 'broken',
    enabled: entry.enabled,
    permissions: [],
    granted: entry.granted,
    missingPermissions: [],
    actions: [],
    vfx: [],
    installedAt: entry.installedAt,
    ...(entry.remote === undefined ? {} : { remote: entry.remote }),
    error,
  };
}

/**
 * The plugin host owns installation state and action execution. Action code runs in this
 * process, so permissions are a consent boundary rather than a sandbox; install only code you
 * trust. Timeouts stop waiting and close the action's API, but cannot pre-empt running JavaScript.
 */
export class PluginHost {
  readonly root: string;
  private readonly fetchImpl: typeof fetch;
  private readonly onLog: ((event: PluginLogEvent) => void) | undefined;
  private readonly onNotice: ((event: PluginNoticeEvent) => void) | undefined;
  private tail: Promise<unknown> = Promise.resolve();
  private readonly active = new Map<string, number>();

  constructor(options: PluginHostOptions) {
    this.root = resolve(options.root);
    this.fetchImpl = options.fetch ?? fetch;
    this.onLog = options.onLog;
    this.onNotice = options.onNotice;
  }

  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const next = this.tail.then(work, work);
    this.tail = next.catch(() => undefined);
    return next;
  }

  private async manifestFor(entry: InstalledPlugin): Promise<PluginManifest> {
    return readManifest(pluginDirectory(this.root, entry.id), entry.id);
  }

  async list(): Promise<PluginListing[]> {
    const registry = await readRegistry(this.root);
    const listings: PluginListing[] = [];
    for (const entry of registry.plugins) {
      try {
        listings.push(listingFor(await this.manifestFor(entry), entry));
      } catch (error) {
        listings.push(brokenListing(entry, messageOf(error)));
      }
    }
    return listings.sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Every available VFX contribution from the enabled, fully granted plugins (A45). */
  async vfx(): Promise<PluginVfxListing[]> {
    const listings = await this.list();
    return listings.flatMap((plugin) => plugin.vfx.filter((contribution) => contribution.available));
  }

  private assertIdle(id: string): void {
    if ((this.active.get(id) ?? 0) > 0) {
      throw new XuemintError('PLUGIN_CONFLICT', 'This plugin is busy. Wait for its action to finish and try again.', { id });
    }
  }

  async install(source: string, options: InstallOptions = {}): Promise<{ manifest: PluginManifest; entry: InstalledPlugin }> {
    const sourcePath = await realpath(resolve(source));
    const manifest = await readManifest(sourcePath, options.expectedId);
    this.assertIdle(manifest.id);
    return this.exclusive(() => {
      this.assertIdle(manifest.id);
      return installPlugin(this.root, sourcePath, options);
    });
  }

  remove(id: string): Promise<InstalledPlugin> {
    return this.exclusive(() => {
      this.assertIdle(id);
      return removePlugin(this.root, id);
    });
  }

  update(id: string, options: UpdateOptions): Promise<InstalledPlugin> {
    return this.exclusive(() => {
      this.assertIdle(id);
      return updatePlugin(this.root, id, options);
    });
  }

  private async prepare(request: PluginRunRequest): Promise<{ manifest: PluginManifest; entry: InstalledPlugin; action: PluginAction }> {
    const registry = await readRegistry(this.root);
    const entry = registry.plugins.find((candidate) => candidate.id === request.id);
    if (entry === undefined) {
      throw new XuemintError('PLUGIN_NOT_FOUND', `No plugin is installed with the id "${request.id}".`, { id: request.id });
    }
    const manifest = await this.manifestFor(entry);
    const action = manifest.actions.find((candidate) => candidate.id === request.action);
    if (action === undefined) {
      throw new XuemintError('PLUGIN_NOT_FOUND', `${manifest.name} has no action named "${request.action}".`, {
        id: request.id,
        action: request.action,
      });
    }
    if (!entry.enabled) {
      throw new XuemintError('PLUGIN_DISABLED', `${manifest.name} is disabled. Enable it before running its actions.`, { id: request.id });
    }
    const missing = [...new Set([...manifest.permissions, ...action.permissions])].filter((permission) => !entry.granted.includes(permission));
    if (missing.length > 0) {
      throw new XuemintError('PLUGIN_PERMISSION_REQUIRED', `${manifest.name} is missing approval for: ${missing.join(', ')}.`, {
        id: request.id,
        missing,
      });
    }
    if (needsConfirmation(action) && request.confirm !== true) {
      throw new XuemintError('PLUGIN_CONFIRMATION_REQUIRED', `${manifest.name} needs confirmation before spending or sending.`, {
        id: request.id,
        action: request.action,
        effects: action.effects,
      });
    }
    if (action.scope === 'project' && request.project === undefined) {
      throw new XuemintError('INVALID_ARGS', `${manifest.name} needs an open project for "${action.id}".`, {
        id: request.id,
        action: request.action,
      });
    }
    assertPluginInput(action.input, request.input ?? {}, manifest.id, action.id);
    return { manifest, entry, action };
  }

  async run(request: PluginRunRequest): Promise<PluginRunResult> {
    const { manifest, entry, action } = await this.prepare(request);
    this.active.set(entry.id, (this.active.get(entry.id) ?? 0) + 1);
    try {
      const directory = pluginDirectory(this.root, entry.id);
      const main = join(directory, ...manifest.main.split('/'));
      let signature: string;
      try {
        const info = await stat(main);
        signature = `${manifest.version}:${info.size}:${info.mtimeMs}`;
      } catch {
        throw new XuemintError('PLUGIN_INVALID', `${manifest.name} has no entry at ${manifest.main}.`, { id: manifest.id, path: main });
      }
  
      const controller = new AbortController();
      const granted = new Set(entry.granted);
      const project = request.project;
      let revision: number | null = project === undefined ? null : project.read().revision;
      let closed = false;
      let logs = 0;
      let notices = 0;
  
      const assertAlive = (): void => {
        if (!closed && !controller.signal.aborted) return;
        throw new XuemintError('PLUGIN_ACTION_FAILED', `${manifest.name} took too long or was closed.`, {
          id: manifest.id,
          action: action.id,
          timeout: true,
        });
      };
      const require = (permission: PluginPermission): void => {
        if (granted.has(permission)) return;
        throw new XuemintError('PLUGIN_PERMISSION_REQUIRED', `${manifest.name} has no approval for "${permission}".`, {
          id: manifest.id,
          permission,
        });
      };
  
      const storage: PluginStorage = createPluginStorage(this.root, manifest.id);
      const secrets: PluginSecrets = createPluginSecrets(this.root, manifest.id);
      const guardedStorage: PluginStorage = {
        get: (key) => { assertAlive(); return storage.get(key); },
        set: (key, value) => { assertAlive(); return storage.set(key, value); },
        delete: (key) => { assertAlive(); return storage.delete(key); },
        keys: () => { assertAlive(); return storage.keys(); },
      };
      const guardedSecrets: PluginSecrets = {
        get: (key) => { require('secrets'); assertAlive(); return secrets.get(key); },
        set: (key, value) => { require('secrets'); assertAlive(); return secrets.set(key, value); },
        delete: (key) => { require('secrets'); assertAlive(); return secrets.delete(key); },
      };
  
      const projectApi: PluginProject = {
        dir: project?.dir ?? '',
        read: () => {
          require('project.read');
          assertAlive();
          if (project === undefined) throw new XuemintError('INVALID_ARGS', `${manifest.name} has no open project.`, { id: manifest.id });
          return project.read();
        },
        apply: async (ops, options = {}) => {
          require('project.write');
          assertAlive();
          if (project === undefined) throw new XuemintError('INVALID_ARGS', `${manifest.name} has no open project.`, { id: manifest.id });
          const next = await project.apply(ops, {
            baseRevision: options.baseRevision ?? request.baseRevision,
          });
          revision = next.revision;
          assertAlive();
          return next;
        },
      };
  
      const context: PluginActionContext = { actionId: action.id, signal: controller.signal };
      const api: PluginApi = {
        id: manifest.id,
        name: manifest.name,
        version: manifest.version,
        project: projectApi,
        storage: guardedStorage,
        secrets: guardedSecrets,
        fetch: async (input, init) => {
          require('network');
          assertAlive();
          const raw = input instanceof URL ? input.toString() : typeof input === 'string' ? input : input.url;
          let url: URL;
          try {
            url = new URL(raw);
          } catch {
            throw new XuemintError('INVALID_ARGS', `${manifest.name} tried to fetch a relative URL.`, { url: raw });
          }
          if (url.protocol !== 'http:' && url.protocol !== 'https:') {
            throw new XuemintError('INVALID_ARGS', `${manifest.name} can only fetch http and https URLs.`, { url: raw });
          }
          if (!hostMatches(manifest, url.hostname)) {
            throw new XuemintError('PLUGIN_PERMISSION_REQUIRED', `${manifest.name} may not contact ${url.hostname}.`, {
              id: manifest.id,
              host: url.hostname,
            });
          }
          const signal = init?.signal === undefined || init.signal === null
            ? context.signal
            : AbortSignal.any([context.signal, init.signal]);
          return this.fetchImpl(input, { ...init, signal });
        },
        log: (message, detail) => {
          if (closed || controller.signal.aborted || logs >= 200) return;
          logs += 1;
          this.onLog?.({ pluginId: manifest.id, level: 'info', message: String(message).slice(0, 2000), ...(detail === undefined ? {} : { detail }) });
        },
        notify: (message, level = 'info') => {
          require('notifications');
          if (closed || controller.signal.aborted || notices >= 20) return;
          notices += 1;
          this.onNotice?.({ pluginId: manifest.id, message: String(message).slice(0, 1000), level });
        },
      };
  
      let timer: NodeJS.Timeout | undefined;
      try {
        /* One deadline covers loading, activation and the handler itself. */
        const timeout = new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            closed = true;
            controller.abort();
            reject(new XuemintError('PLUGIN_ACTION_FAILED', `${manifest.name} did not finish within ${action.timeoutMs} ms.`, {
              id: manifest.id,
              action: action.id,
              timeout: true,
            }));
          }, action.timeoutMs);
        });
        const module = await Promise.race([
          import(`${pathToFileURL(main).href}?v=${encodeURIComponent(signature)}`) as Promise<PluginModule>,
          timeout,
        ]);
        const activate = module.activate ?? module.default;
        if (typeof activate !== 'function') {
          throw new XuemintError('PLUGIN_INVALID', `${manifest.name} does not export an activate function.`, { id: manifest.id });
        }
        const activation = await Promise.race([Promise.resolve(activate(api)), timeout]);
        const candidate = record(activation) && 'handlers' in activation ? activation.handlers : activation;
        if (!record(candidate)) {
          throw new XuemintError('PLUGIN_INVALID', `${manifest.name} did not return a handler map.`, { id: manifest.id });
        }
        const handler = candidate[action.handler];
        if (typeof handler !== 'function') {
          throw new XuemintError('PLUGIN_INVALID', `${manifest.name} has no handler named "${action.handler}".`, { id: manifest.id, action: action.id });
        }
  
        const data = await Promise.race([
          Promise.resolve((handler as PluginHandler)(request.input ?? {}, context)),
          timeout,
        ]);
        let encoded: string;
        try {
          encoded = JSON.stringify(data ?? null);
        } catch {
          throw new XuemintError('PLUGIN_ACTION_FAILED', `${manifest.name} returned a value that is not JSON.`, { id: manifest.id, action: action.id });
        }
        if (encoded.length > 4 * 1024 * 1024) {
          throw new XuemintError('PLUGIN_LIMIT', `${manifest.name} returned more than 4 MB.`, { id: manifest.id, action: action.id });
        }
        if (project !== undefined) revision = project.read().revision;
        return { pluginId: manifest.id, actionId: action.id, data: JSON.parse(encoded) as unknown, revision };
      } catch (error) {
        if (error instanceof XuemintError) throw error;
        throw new XuemintError('PLUGIN_ACTION_FAILED', `${manifest.name} failed: ${messageOf(error)}`, {
          id: manifest.id,
          action: action.id,
        });
      } finally {
        closed = true;
        if (timer !== undefined) clearTimeout(timer);
        controller.abort();
      }
    } finally {
      const remaining = (this.active.get(entry.id) ?? 1) - 1;
      if (remaining <= 0) this.active.delete(entry.id);
      else this.active.set(entry.id, remaining);
    }
  }
}

/** The renderer's registry: available contributions keyed by `pluginId/effectId`. */
export function vfxRegistry(listings: readonly PluginVfxListing[]): Record<string, VfxContribution> {
  const registry: Record<string, VfxContribution> = {};
  for (const listing of listings) {
    registry[vfxKey(listing.pluginId, listing.id)] = {
      id: listing.id,
      title: listing.title,
      description: listing.description,
      category: listing.category,
      kind: listing.kind,
      params: listing.params,
      ...(listing.graph === undefined ? {} : { graph: listing.graph }),
      ...(listing.source === undefined ? {} : { source: listing.source }),
    };
  }
  return registry;
}

export { PLUGIN_PERMISSIONS };
