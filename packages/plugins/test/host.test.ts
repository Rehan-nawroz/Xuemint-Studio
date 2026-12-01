import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ProjectStore } from '@mintdit/core';
import { MintditError, serializeProject, parseProject } from '@mintdit/schema';
import { PluginHost, type PluginProjectBridge } from '../src/index.js';

const stubProbe = async () => ({ kind: 'video' as const, duration: 1, width: 320, height: 180 });

const manifest = {
  schemaVersion: 1,
  id: 'demo.tools',
  name: 'Demo Tools',
  version: '1.0.0',
  description: 'Small actions used by the host tests.',
  main: 'index.mjs',
  permissions: ['project.read', 'project.write', 'network', 'notifications'],
  networkHosts: ['api.example.com'],
  actions: [
    {
      id: 'echo',
      title: 'Echo',
      handler: 'echo',
      input: {
        type: 'object',
        properties: { name: { type: 'string', minLength: 1 } },
        required: ['name'],
        additionalProperties: false,
      },
      effects: ['read'],
      scope: 'global',
    },
    { id: 'count', title: 'Count tracks', handler: 'count', effects: ['read'], permissions: ['project.read'], scope: 'project' },
    { id: 'add-track', title: 'Add a track', handler: 'addTrack', effects: ['write'], permissions: ['project.write'], scope: 'project' },
    { id: 'send', title: 'Send', handler: 'send', effects: ['send'], permissions: ['notifications'], scope: 'global' },
    {
      id: 'fetch',
      title: 'Fetch',
      handler: 'fetch',
      input: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'], additionalProperties: false },
      effects: ['read'],
      permissions: ['network'],
      scope: 'global',
    },
    { id: 'slow', title: 'Slow', handler: 'slow', effects: ['read'], scope: 'global', timeoutMs: 100 },
    { id: 'circle', title: 'Circle', handler: 'circle', effects: ['read'], scope: 'global' },
  ],
};

const source = `export function activate(api) {
  return {
    handlers: {
      echo(input) { return { hello: input.name }; },
      count() { return { tracks: api.project.read().tracks.length }; },
      async addTrack() {
        const project = await api.project.apply([{ op: 'track.add', args: { kind: 'video', id: 'trk_plugin' } }]);
        return { revision: project.revision };
      },
      send() { api.notify('sent'); return { sent: true }; },
      async fetch(input) {
        const response = await api.fetch(input.url);
        return { status: response.status };
      },
      slow() { api.log('slow-started'); return new Promise(() => {}); },
      circle() { const value = {}; value.self = value; return value; },
    },
  };
}
`;

async function writePlugin(directory: string, value: unknown = manifest, entry = source): Promise<void> {
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, 'plugin.json'), JSON.stringify(value, null, 2));
  await writeFile(join(directory, 'index.mjs'), entry);
}

let root: string;
let sourceDir: string;
let projectDir: string;
let store: ProjectStore;
let host: PluginHost;
let bridge: PluginProjectBridge;
let markStarted: (() => void) | undefined;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mintdit plugins '));
  sourceDir = await mkdtemp(join(tmpdir(), 'mintdit plugin source '));
  projectDir = join(root, 'film');
  await mkdir(join(projectDir, 'assets'), { recursive: true });
  await writeFile(
    join(projectDir, 'project.json'),
    serializeProject(
      parseProject({
        schemaVersion: 1,
        id: 'prj_plugin',
        name: 'Plugin film',
        width: 320,
        height: 180,
        fps: 10,
        background: '#000000',
        tracks: [],
        assets: [],
        revision: 0,
        updatedAt: new Date(0).toISOString(),
      }),
    ),
  );
  store = await ProjectStore.open(projectDir, { probe: stubProbe });
  bridge = {
    dir: store.dir,
    read: () => store.read(),
    apply: async (ops, options) => (await store.apply({ ops, baseRevision: options?.baseRevision, author: { kind: 'user', name: 'test' } })).project,
  };
  host = new PluginHost({
    root,
    fetch: async () => new Response('ok', { status: 200 }),
    onLog: (event) => {
      if (event.message === 'slow-started') markStarted?.();
    },
  });
  await writePlugin(sourceDir);
});

afterEach(async () => {
  await store.close();
  await rm(root, { recursive: true, force: true });
  await rm(sourceDir, { recursive: true, force: true });
});

describe('the plugin host', () => {
  it('installs disabled and only runs once enabled with its permissions approved', async () => {
    const installed = await host.install(sourceDir);
    expect(installed.entry.enabled).toBe(false);
    const [listing] = await host.list();
    expect(listing?.status).toBe('disabled');
    await expect(host.run({ id: 'demo.tools', action: 'echo', input: { name: 'Ana' } })).rejects.toMatchObject({ code: 'PLUGIN_DISABLED' });
    await host.update('demo.tools', { enabled: true, granted: ['project.read', 'project.write', 'network', 'notifications'] });
    const [ready] = await host.list();
    expect(ready?.status).toBe('ready');
    expect(ready?.actions.find((action) => action.id === 'echo')?.available).toBe(true);
    await expect(host.run({ id: 'demo.tools', action: 'echo', input: { name: 'Ana' } })).resolves.toMatchObject({
      data: { hello: 'Ana' },
    });
  });

  it('refuses to enable a plugin before every manifest permission is approved', async () => {
    await host.install(sourceDir);
    await expect(host.update('demo.tools', { enabled: true, granted: ['project.read'] })).rejects.toMatchObject({
      code: 'PLUGIN_PERMISSION_REQUIRED',
    });
  });

  it('validates action input before calling the handler', async () => {
    await host.install(sourceDir, { enable: true, granted: ['project.read', 'project.write', 'network', 'notifications'] });
    await expect(host.run({ id: 'demo.tools', action: 'echo', input: { name: '' } })).rejects.toMatchObject({
      code: 'PLUGIN_INPUT_INVALID',
    });
    await expect(host.run({ id: 'demo.tools', action: 'echo', input: { name: 'Ana', extra: true } })).rejects.toMatchObject({
      code: 'PLUGIN_INPUT_INVALID',
    });
  });

  it('lets a project action read and write through the bridge', async () => {
    await host.install(sourceDir, { enable: true, granted: ['project.read', 'project.write', 'network', 'notifications'] });
    await expect(host.run({ id: 'demo.tools', action: 'count', project: bridge })).resolves.toMatchObject({ data: { tracks: 0 } });
    const result = await host.run({ id: 'demo.tools', action: 'add-track', project: bridge, baseRevision: 0 });
    expect(result.revision).toBe(1);
    expect(store.read().tracks.map((track) => track.id)).toContain('trk_plugin');
  });

  it('asks for confirmation before an action that sends or spends', async () => {
    await host.install(sourceDir, { enable: true, granted: ['project.read', 'project.write', 'network', 'notifications'] });
    await expect(host.run({ id: 'demo.tools', action: 'send' })).rejects.toMatchObject({ code: 'PLUGIN_CONFIRMATION_REQUIRED' });
    await expect(host.run({ id: 'demo.tools', action: 'send', confirm: true })).resolves.toMatchObject({ data: { sent: true } });
  });

  it('confines network calls to the declared hosts', async () => {
    await host.install(sourceDir, { enable: true, granted: ['project.read', 'project.write', 'network', 'notifications'] });
    await expect(host.run({ id: 'demo.tools', action: 'fetch', input: { url: 'https://api.example.com/x' } })).resolves.toMatchObject({
      data: { status: 200 },
    });
    await expect(host.run({ id: 'demo.tools', action: 'fetch', input: { url: 'https://elsewhere.example/x' } })).rejects.toMatchObject({
      code: 'PLUGIN_PERMISSION_REQUIRED',
    });
  });

  it('stops waiting at the action deadline', async () => {
    await host.install(sourceDir, { enable: true, granted: ['project.read', 'project.write', 'network', 'notifications'] });
    await expect(host.run({ id: 'demo.tools', action: 'slow' })).rejects.toMatchObject({
      code: 'PLUGIN_ACTION_FAILED',
      details: { timeout: true },
    });
  });

  it('keeps a busy plugin from being replaced or removed', async () => {
    await host.install(sourceDir, { enable: true, granted: ['project.read', 'project.write', 'network', 'notifications'] });
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    const running = host.run({ id: 'demo.tools', action: 'slow' }).catch((error: unknown) => error);
    await started;
    await expect(host.update('demo.tools', { enabled: false })).rejects.toMatchObject({ code: 'PLUGIN_CONFLICT' });
    await expect(host.remove('demo.tools')).rejects.toMatchObject({ code: 'PLUGIN_CONFLICT' });
    await expect(host.install(sourceDir, { replace: true })).rejects.toMatchObject({ code: 'PLUGIN_CONFLICT' });
    await expect(running).resolves.toMatchObject({ code: 'PLUGIN_ACTION_FAILED' });
    markStarted = undefined;
  });

  it('rejects a handler result that cannot be JSON', async () => {
    await host.install(sourceDir, { enable: true, granted: ['project.read', 'project.write', 'network', 'notifications'] });
    await expect(host.run({ id: 'demo.tools', action: 'circle' })).rejects.toMatchObject({ code: 'PLUGIN_ACTION_FAILED' });
  });

  it('removes the folder and the registry entry together', async () => {
    await host.install(sourceDir);
    await host.remove('demo.tools');
    expect(await host.list()).toEqual([]);
    await expect(readFile(join(root, '.mintdit', 'plugins', 'demo.tools', 'plugin.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('surfaces a broken installed plugin without hiding the others', async () => {
    await host.install(sourceDir, { enable: true, granted: ['project.read', 'project.write', 'network', 'notifications'] });
    await writeFile(join(root, '.mintdit', 'plugins', 'demo.tools', 'plugin.json'), '{ not json');
    const [listing] = await host.list();
    expect(listing?.status).toBe('broken');
    expect(listing?.name).toBe('demo.tools');
  });

  it('rejects a manifest that points outside its folder', async () => {
    await writePlugin(sourceDir, { ...manifest, main: '../escape.mjs' });
    await expect(host.install(sourceDir)).rejects.toBeInstanceOf(MintditError);
  });
});
