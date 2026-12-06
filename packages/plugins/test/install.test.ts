import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { XuemintError } from '@xuemint/schema';
import {
  createPluginStorage,
  installPlugin,
  pluginDirectory,
  readManifest,
  readRegistry,
  removePlugin,
  updatePlugin,
  type PluginManifest,
} from '../src/index.js';

let base: string;

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'xuemint plugin install '));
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
  return error instanceof XuemintError ? error.code : 'other';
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
    await expect(installPlugin(root, source)).rejects.toSatisfy((error: unknown) => code(error) === 'PLUGIN_CONFLICT');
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

describe('replacing installed plugins', () => {
  it('keeps plugin data, approval and the original install date', async () => {
    const root = join(base, 'studio');
    const first = await makePlugin('first');
    const installed = await installPlugin(root, first, {
      enable: true,
      granted: ['project.read', 'project.write'],
    });
    await createPluginStorage(root, 'demo.tools').set('draft', 'kept');
    const second = await makePlugin('second', { version: '2.0.0' });
    await writeFile(join(second, 'index.mjs'), 'export default { version: 2 };\n');
    const replaced = await installPlugin(root, second, { replace: true });
    expect(replaced.entry).toMatchObject({
      enabled: true,
      granted: ['project.read', 'project.write'],
      installedAt: installed.entry.installedAt,
    });
    expect((await readManifest(pluginDirectory(root, 'demo.tools'))).version).toBe('2.0.0');
    expect(await readFile(join(pluginDirectory(root, 'demo.tools'), 'index.mjs'), 'utf8')).toContain('version: 2');
    expect(await createPluginStorage(root, 'demo.tools').get('draft')).toBe('kept');
  });

  it('disables a plugin whose replacement asks for a new permission', async () => {
    const root = join(base, 'studio');
    const first = await makePlugin('first', { permissions: ['project.read'] });
    await installPlugin(root, first, { enable: true, granted: ['project.read'] });
    const second = await makePlugin('second', { version: '2.0.0' });
    const replaced = await installPlugin(root, second, { replace: true });
    expect(replaced.entry).toMatchObject({ enabled: false, granted: ['project.read'] });
    const enabled = await updatePlugin(root, 'demo.tools', {
      enabled: true,
      granted: ['project.read', 'project.write'],
    });
    expect(enabled.enabled).toBe(true);
  });

  it('leaves the old version in place when an explicit enable is not approved', async () => {
    const root = join(base, 'studio');
    const first = await makePlugin('first');
    await installPlugin(root, first, { enable: true, granted: ['project.read', 'project.write'] });
    const second = await makePlugin('second', {
      version: '2.0.0',
      permissions: ['project.read', 'project.write', 'network'],
    });
    await expect(installPlugin(root, second, { replace: true, enable: true })).rejects.toSatisfy(
      (error: unknown) => code(error) === 'PLUGIN_PERMISSION_REQUIRED',
    );
    expect((await readManifest(pluginDirectory(root, 'demo.tools'))).version).toBe('1.0.0');
    expect((await readRegistry(root)).plugins[0]).toMatchObject({ enabled: true, granted: ['project.read', 'project.write'] });
  });

  it('records a remote source and rejects an unexpected id', async () => {
    const root = join(base, 'studio');
    const source = await makePlugin('source');
    const remote = {
      provider: 'github' as const,
      repository: 'Rehan-nawroz/xuemint-plugins',
      ref: 'main',
      commit: 'a'.repeat(40),
      path: 'plugins/demo.tools',
      catalogVersion: '1.0.0',
      verified: true,
      license: 'MIT',
    };
    const installed = await installPlugin(root, source, { remote });
    expect(installed.entry.remote).toEqual(remote);
    await expect(installPlugin(root, source, { replace: true, expectedId: 'other.tools' })).rejects.toSatisfy(
      (error: unknown) => code(error) === 'PLUGIN_INVALID',
    );
  });
});
