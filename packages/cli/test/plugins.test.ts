import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/run.js';

const manifest = {
  schemaVersion: 1,
  id: 'cli.demo',
  name: 'CLI Demo',
  version: '1.0.0',
  main: 'index.mjs',
  permissions: ['project.write'],
  actions: [
    { id: 'add-track', title: 'Add a track', handler: 'addTrack', effects: ['write'], permissions: ['project.write'], scope: 'project' },
  ],
};

const source = `export function activate(api) {
  return {
    handlers: {
      async addTrack() {
        const project = await api.project.apply([{ op: 'track.add', args: { kind: 'video', id: 'trk_cli_plugin' } }]);
        return { revision: project.revision };
      },
    },
  };
}
`;

let root: string;
let pluginDir: string;
let projectDir: string;

function io(lines: { out: string[]; err: string[] }) {
  return { out: (line: string) => lines.out.push(line), err: (line: string) => lines.err.push(line), cwd: root, env: {} };
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint cli plugin '));
  pluginDir = join(root, 'demo-plugin');
  projectDir = join(root, 'film');
  await mkdir(pluginDir, { recursive: true });
  await writeFile(join(pluginDir, 'plugin.json'), JSON.stringify(manifest, null, 2));
  await writeFile(join(pluginDir, 'index.mjs'), source);
  const lines = { out: [], err: [] };
  expect(await run(['new', projectDir, '--size', '320x180', '--fps', '10'], io(lines))).toBe(0);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('the plugin commands', () => {
  it('installs, lists, runs and removes a plugin', async () => {
    const installed = { out: [], err: [] };
    expect(await run(['plugin', 'install', pluginDir, '--enable', '--grant', 'project.write', '--json'], io(installed))).toBe(0);
    expect(JSON.parse(installed.out.at(-1)!)).toMatchObject({ ok: true, plugin: { id: 'cli.demo', status: 'ready' } });

    const listed = { out: [], err: [] };
    expect(await run(['plugin', 'list', '--json'], io(listed))).toBe(0);
    expect(JSON.parse(listed.out.at(-1)!).plugins.map((plugin: { id: string }) => plugin.id)).toEqual(['cli.demo']);

    const ran = { out: [], err: [] };
    expect(await run(['plugin', 'run', 'cli.demo', 'add-track', '--project', projectDir, '--json'], io(ran))).toBe(0);
    const project = JSON.parse(await readFile(join(projectDir, 'project.json'), 'utf8')) as { tracks: Array<{ id: string }> };
    expect(project.tracks.map((track) => track.id)).toContain('trk_cli_plugin');

    const removed = { out: [], err: [] };
    expect(await run(['plugin', 'remove', 'cli.demo', '--json'], io(removed))).toBe(0);
    const empty = { out: [], err: [] };
    expect(await run(['plugin', 'list', '--json'], io(empty))).toBe(0);
    expect(JSON.parse(empty.out.at(-1)!).plugins).toEqual([]);
  });

  it('stops a disabled plugin until it is enabled with its permissions', async () => {
    const installed = { out: [], err: [] };
    expect(await run(['plugin', 'install', pluginDir, '--json'], io(installed))).toBe(0);
    const refused = { out: [], err: [] };
    expect(await run(['plugin', 'run', 'cli.demo', 'add-track', '--project', projectDir], io(refused))).toBe(1);
    expect(refused.err.join('\n')).toContain('PLUGIN_DISABLED');
    const denied = { out: [], err: [] };
    expect(await run(['plugin', 'enable', 'cli.demo', '--json'], io(denied))).toBe(1);
    expect(denied.out.join('\n')).toContain('PLUGIN_PERMISSION_REQUIRED');
    const enabled = { out: [], err: [] };
    expect(await run(['plugin', 'enable', 'cli.demo', '--grant', 'project.write', '--json'], io(enabled))).toBe(0);
    expect(JSON.parse(enabled.out.at(-1)!).plugin).toMatchObject({ status: 'ready' });
  });

  it('rejects an unknown permission', async () => {
    const lines = { out: [], err: [] };
    expect(await run(['plugin', 'install', pluginDir, '--grant', 'root'], io(lines))).toBe(2);
    expect(lines.err.join('\n')).toContain('not a plugin permission');
  });
});
