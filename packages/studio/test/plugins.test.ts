import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { boot, call, createProject, stop, type Boot } from './helpers.js';

const manifest = {
  schemaVersion: 1,
  id: 'studio.demo',
  name: 'Studio Demo',
  version: '1.0.0',
  description: 'Adds a marker track.',
  main: 'index.mjs',
  permissions: ['project.write', 'notifications'],
  actions: [
    {
      id: 'add-marker',
      title: 'Add marker',
      handler: 'addMarker',
      effects: ['write'],
      permissions: ['project.write'],
      scope: 'project',
    },
    {
      id: 'announce',
      title: 'Announce',
      handler: 'announce',
      effects: ['send'],
      permissions: ['notifications'],
      scope: 'global',
    },
  ],
};

const entry = `export function activate(api) {
  return {
    handlers: {
      async addMarker() {
        const project = await api.project.apply([{ op: 'track.add', args: { kind: 'video', id: 'trk_marker' } }]);
        return { revision: project.revision };
      },
      announce() {
        api.notify('hello from a plugin');
        return { announced: true };
      },
    },
  };
}
`;

let target: Boot;
let source: string;

beforeEach(async () => {
  target = await boot({ providerFactory: async () => ({ id: 'unused', async *complete() {} }) });
  source = join(target.root, 'plugin-source');
  await mkdir(source, { recursive: true });
  await writeFile(join(source, 'plugin.json'), JSON.stringify(manifest, null, 2));
  await writeFile(join(source, 'index.mjs'), entry);
});

afterEach(async () => {
  await stop(target);
});

describe('the Studio plugin surface', () => {
  it('installs, lists, runs and removes a plugin', async () => {
    const installed = await call(target, 'POST', 'api/plugins', {
      path: source,
      enable: true,
      granted: ['project.write', 'notifications'],
    });
    expect(installed.status).toBe(201);
    expect(installed.body.listed).toMatchObject({ id: 'studio.demo', status: 'ready', enabled: true });

    const listed = await call(target, 'GET', 'api/plugins');
    expect(listed.status).toBe(200);
    expect(listed.body.plugins[0]).toMatchObject({ id: 'studio.demo', status: 'ready' });

    const created = await createProject(target);
    const dir = created.body.project.dir as string;
    const run = await call(target, 'POST', 'api/plugins/studio.demo/actions/add-marker', { dir });
    expect(run.status).toBe(200);
    expect(run.body).toMatchObject({ plugin: 'studio.demo', action: 'add-marker' });
    const project = await call(target, 'GET', `api/projects/${dir}`);
    expect(project.body.project.tracks.map((track: { id: string }) => track.id)).toContain('trk_marker');

    const removed = await call(target, 'DELETE', 'api/plugins/studio.demo');
    expect(removed.status).toBe(204);
    expect((await call(target, 'GET', 'api/plugins')).body.plugins).toEqual([]);
  });

  it('asks for confirmation and stops a disabled plugin', async () => {
    await call(target, 'POST', 'api/plugins', { path: source, enable: true, granted: ['project.write', 'notifications'] });
    const blocked = await call(target, 'POST', 'api/plugins/studio.demo/actions/announce', {});
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('PLUGIN_CONFIRMATION_REQUIRED');
    const sent = await call(target, 'POST', 'api/plugins/studio.demo/actions/announce', { confirm: true });
    expect(sent.status).toBe(200);
    expect(sent.body.result).toEqual({ announced: true });

    const disabled = await call(target, 'PUT', 'api/plugins/studio.demo', { enabled: false });
    expect(disabled.status).toBe(200);
    expect(disabled.body.plugin.status).toBe('disabled');
    const refused = await call(target, 'POST', 'api/plugins/studio.demo/actions/announce', { confirm: true });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('PLUGIN_DISABLED');
  });

  it('refuses an unknown permission and a missing install path', async () => {
    expect((await call(target, 'POST', 'api/plugins', { path: source, granted: ['root'] })).status).toBe(400);
    expect((await call(target, 'POST', 'api/plugins', {})).status).toBe(400);
  });
});
