import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MintditError } from '@mintdit/schema';
import {
  installPlugin,
  pluginDirectory,
  readRegistry,
  removePlugin,
  updatePlugin,
  type PluginManifest,
} from '../src/index.js';

let base: string;

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'mintdit plugin install '));
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

async function makePlugin(name: string, overrides: Partial<PluginManifest> = {}): Promise<string> {
  const directory = join(base, name);
  await mkdir(directory, { recursive: true });
  const manifest = {
    schemaVersion: 1,
    id: 'demo.tools',
    name: 'Demo Tools',
    version: '1.0.0',
    main: 'index.mjs',
    permissions: ['project.read', 'project.write'],
    actions: [{ id: 'run', title: 'Run', handler: 'run' }],
    ...overrides,
  };
  await writeFile(join(directory, 'plugin.json'), JSON.stringify(manifest), 'utf8');
  if (overrides.main !== 'missing.mjs') await writeFile(join(directory, 'index.mjs'), 'export default {};\n', 'utf8');
  return directory;
}

function code(error: unknown): string {
  return error instanceof MintditError ? error.code : 'other';
}

describe('installing plugins', () => {
  it('copies the folder and leaves a new plugin disabled', async () => {
    const source = await makePlugin('source');
    const root = join(base, 'studio');
    const result = await installPlugin(root, source);
    expect(result.entry).toMatchObject({ id: 'demo.tools', enabled: false, granted: [] });
    expect(await readFile(join(pluginDirectory(root, 'demo.tools'), 'index.mjs'), 'utf8')).toContain('export default');
    const registry = await readRegistry(root);
    expect(registry.plugins).toHaveLength(1);
  });

  it('will not enable a plugin before every permission is approved', async () => {
    const source = await makePlugin('source');
    const root = join(base, 'studio');
    const error = await installPlugin(root, source, { enable: true, granted: ['project.read'] }).catch((failure: unknown) => failure);
    expect(code(error)).toBe('PLUGIN_PERMISSION_REQUIRED');
    expect(await readRegistry(root)).toMatchObject({ plugins: [] });
  });

  it('enables once every permission is approved', async () => {
    const source = await makePlugin('source');
    const root = join(base, 'studio');
    const result = await installPlugin(root, source, {
      enable: true,
      granted: ['project.read', 'project.write'],
    });
    expect(result.entry).toMatchObject({ enabled: true, granted: ['project.read', 'project.write'] });
  });

  it('rejects a second copy of the same id', async () => {
    const source = await makePlugin('source');
    const root = join(base, 'studio');
    await installPlugin(root, source);
    await expect(installPlugin(root, source)).rejects.toSatisfy((error: unknown) => code(error) === 'PLUGIN_INVALID');
  });

  it('rejects a plugin whose entry is missing', async () => {
    const source = await makePlugin('source', { main: 'missing.mjs' });
    const root = join(base, 'studio');
    await expect(installPlugin(root, source)).rejects.toSatisfy((error: unknown) => code(error) === 'PLUGIN_INVALID');
  });
});

describe('changing installed plugins', () => {
  it('requires approval before granting an enable, and can always disable', async () => {
    const source = await makePlugin('source');
    const root = join(base, 'studio');
    await installPlugin(root, source, { enable: true, granted: ['project.read', 'project.write'] });
    await expect(updatePlugin(root, 'demo.tools', { granted: [] })).rejects.toSatisfy(
      (error: unknown) => code(error) === 'PLUGIN_PERMISSION_REQUIRED',
    );
    const disabled = await updatePlugin(root, 'demo.tools', { enabled: false });
    expect(disabled.enabled).toBe(false);
    const enabled = await updatePlugin(root, 'demo.tools', { enabled: true, granted: ['project.read', 'project.write'] });
    expect(enabled.enabled).toBe(true);
  });

  it('refuses a permission the manifest did not ask for', async () => {
    const source = await makePlugin('source');
    const root = join(base, 'studio');
    await installPlugin(root, source);
    await expect(updatePlugin(root, 'demo.tools', { granted: ['network'] })).rejects.toSatisfy(
      (error: unknown) => code(error) === 'PLUGIN_INVALID',
    );
  });

  it('removes the folder and registry entry together', async () => {
    const source = await makePlugin('source');
    const root = join(base, 'studio');
    await installPlugin(root, source);
    await removePlugin(root, 'demo.tools');
    expect((await readRegistry(root)).plugins).toEqual([]);
    await expect(removePlugin(root, 'demo.tools')).rejects.toSatisfy((error: unknown) => code(error) === 'PLUGIN_NOT_FOUND');
  });
});
