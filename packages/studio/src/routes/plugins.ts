import { isAbsolute, resolve } from 'node:path';
import type { ProjectStore } from '@xuemint/core';
import { XuemintError } from '@xuemint/schema';
import {
  PLUGIN_PERMISSIONS,
  PluginHost,
  type PluginPermission,
  type PluginProjectBridge,
} from '@xuemint/plugins';
import { sendJson } from '../body.js';
import type { Router } from '../router.js';

type PluginRoutes = {
  host: PluginHost;
  /** The workspace a relative install path is resolved against. */
  root: string;
  openStore(dir: string): Promise<ProjectStore>;
  projectDir(dir: string): Promise<string>;
};

function record(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new XuemintError('INVALID_ARGS', `${label} must be a JSON object.`, {});
  }
  return value as Record<string, unknown>;
}

function permissions(value: unknown, label: string): PluginPermission[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new XuemintError('INVALID_ARGS', `${label} must be an array of permission names.`, {});
  }
  const allowed = new Set<string>(PLUGIN_PERMISSIONS);
  return value.map((entry) => {
    if (typeof entry !== 'string' || !allowed.has(entry)) {
      throw new XuemintError('INVALID_ARGS', `"${String(entry)}" is not a plugin permission.`, { allowed: PLUGIN_PERMISSIONS });
    }
    return entry as PluginPermission;
  });
}

function optionalBoolean(value: unknown, label: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') {
    throw new XuemintError('INVALID_ARGS', `${label} must be true or false.`, {});
  }
  return value;
}

export function addPluginRoutes(router: Router, routes: PluginRoutes): void {
  const { host } = routes;

  router.add('GET', '/api/plugins', async ({ res }) => {
    sendJson(res, 200, { plugins: await host.list() });
  });

  router.add('GET', '/api/vfx', async ({ res }) => {
    sendJson(res, 200, { vfx: await host.vfx() });
  });

  router.add('POST', '/api/plugins', async ({ res, body }) => {
    const payload = record(await body(), 'The install request');
    if (typeof payload.path !== 'string' || payload.path.trim() === '') {
      throw new XuemintError('INVALID_ARGS', 'A plugin folder path is required.', {});
    }
    const source = isAbsolute(payload.path) ? payload.path : resolve(routes.root, payload.path);
    const enable = optionalBoolean(payload.enable, 'enable') ?? false;
    const granted = permissions(payload.granted, 'granted');
    const installed = await host.install(source, { enable, granted });
    sendJson(res, 201, {
      plugin: installed.manifest,
      entry: installed.entry,
      listed: (await host.list()).find((plugin) => plugin.id === installed.manifest.id),
    });
  });

  router.add('POST', '/api/plugins/:id/actions/:action', async ({ res, params, body }) => {
    const payload = record((await body()) ?? {}, 'The action request');
    const dir = typeof payload.dir === 'string' && payload.dir !== '' ? payload.dir : undefined;
    let store: ProjectStore | undefined;
    let project: PluginProjectBridge | undefined;
    if (dir !== undefined) {
      await routes.projectDir(dir);
      store = await routes.openStore(dir);
      const held = store;
      project = {
        dir: held.dir,
        read: () => held.read(),
        apply: async (ops, options) =>
          (await held.apply({
            ops,
            baseRevision: options?.baseRevision ?? held.read().revision,
            author: { kind: 'user', name: 'studio' },
          })).project,
      };
    }
    const result = await host.run({
      id: params.id!,
      action: params.action!,
      ...(payload.input === undefined ? {} : { input: payload.input }),
      ...(project === undefined ? {} : { project, baseRevision: store!.read().revision }),
      ...(typeof payload.confirm === 'boolean' ? { confirm: payload.confirm } : {}),
    });
    sendJson(res, 200, {
      plugin: result.pluginId,
      action: result.actionId,
      result: result.data,
      revision: result.revision ?? store?.read().revision ?? null,
    });
  });

  router.add('PUT', '/api/plugins/:id', async ({ res, params, body }) => {
    const payload = record(await body(), 'The plugin update');
    const enabled = optionalBoolean(payload.enabled, 'enabled');
    const granted = payload.granted === undefined ? undefined : permissions(payload.granted, 'granted');
    if (enabled === undefined && granted === undefined) {
      throw new XuemintError('INVALID_ARGS', 'Pass enabled or granted to update a plugin.', {});
    }
    const entry = await host.update(params.id!, {
      ...(enabled === undefined ? {} : { enabled }),
      ...(granted === undefined ? {} : { granted }),
    });
    sendJson(res, 200, {
      entry,
      plugin: (await host.list()).find((plugin) => plugin.id === entry.id),
    });
  });

  router.add('DELETE', '/api/plugins/:id', async ({ res, params }) => {
    await host.remove(params.id!);
    res.writeHead(204, { 'content-security-policy': "default-src 'none'", 'cache-control': 'no-store' });
    res.end();
  });
}
