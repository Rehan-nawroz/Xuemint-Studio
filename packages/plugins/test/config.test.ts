import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  InstalledPluginSchema,
  PluginHost,
  pluginDirectory,
  readRegistry,
  writeRegistry,
} from '../src/index.js';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mintdit plugin remote '));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const remote = {
  provider: 'github' as const,
  repository: 'Rehan-nawroz/mintdit-plugins',
  ref: 'main',
  commit: 'a'.repeat(40),
  path: 'plugins/demo.tools',
  catalogVersion: '1.0.0',
  verified: true,
  license: 'MIT',
};

describe('remote plugin provenance', () => {
  it('round-trips a pinned source through the registry', async () => {
    await writeRegistry(root, {
      schemaVersion: 1,
      plugins: [{ id: 'demo.tools', enabled: false, granted: [], installedAt: new Date(0).toISOString(), remote }],
    });
    expect((await readRegistry(root)).plugins[0]?.remote).toEqual(remote);
  });

  it('rejects a short commit, unknown provider and escaping path', () => {
    expect(InstalledPluginSchema.safeParse({
      id: 'demo.tools',
      enabled: false,
      granted: [],
      installedAt: new Date(0).toISOString(),
      remote: { ...remote, commit: 'abc' },
    }).success).toBe(false);
    expect(InstalledPluginSchema.safeParse({
      id: 'demo.tools',
      enabled: false,
      granted: [],
      installedAt: new Date(0).toISOString(),
      remote: { ...remote, provider: 'gitlab' },
    }).success).toBe(false);
    expect(InstalledPluginSchema.safeParse({
      id: 'demo.tools',
      enabled: false,
      granted: [],
      installedAt: new Date(0).toISOString(),
      remote: { ...remote, path: 'plugins/../evil' },
    }).success).toBe(false);
  });

  it('includes the source in a host listing', async () => {
    const directory = pluginDirectory(root, 'demo.tools');
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, 'plugin.json'), JSON.stringify({
      schemaVersion: 1,
      id: 'demo.tools',
      name: 'Demo Tools',
      version: '1.0.0',
      main: 'index.mjs',
      actions: [{ id: 'run', title: 'Run', handler: 'run' }],
    }));
    await writeFile(join(directory, 'index.mjs'), 'export default {};\n');
    await writeRegistry(root, {
      schemaVersion: 1,
      plugins: [{ id: 'demo.tools', enabled: false, granted: [], installedAt: new Date(0).toISOString(), remote }],
    });
    const [listing] = await new PluginHost({ root }).list();
    expect(listing?.remote).toEqual(remote);
  });
});
