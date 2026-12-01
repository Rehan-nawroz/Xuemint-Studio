import { copyFile, lstat, mkdir, readFile, readdir, realpath, rename, rm, stat } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { MintditError } from '@mintdit/schema';
import { pluginDirectory, pluginRoot, readRegistry, writeRegistry, type InstalledPlugin, type PluginRemote } from './config.js';
import { parsePluginManifest, type PluginManifest, type PluginPermission } from './manifest.js';

const MAX_FILES = 2000;
const MAX_BYTES = 20 * 1024 * 1024;
const MAX_DEPTH = 24;

function isInside(parent: string, child: string): boolean {
  const relation = relative(parent, child);
  return relation !== '' && !relation.startsWith('..') && !relation.startsWith(`..${sep}`) && !relation.startsWith(sep);
}

function entryPath(root: string, main: string): string {
  return join(root, ...main.split('/'));
}

/** Read and validate the manifest that belongs to a plugin directory. */
export async function readManifest(directory: string, expectedId?: string): Promise<PluginManifest> {
  const path = join(directory, 'plugin.json');
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new MintditError('PLUGIN_INVALID', 'The plugin has no plugin.json.', { path });
    }
    throw new MintditError('IO_FAILED', 'The plugin manifest could not be read.', { path });
  }
  if (Buffer.byteLength(raw, 'utf8') > 1024 * 1024) {
    throw new MintditError('PLUGIN_LIMIT', 'The plugin manifest is larger than 1 MB.', { path });
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new MintditError('PLUGIN_INVALID', `${path} is not valid JSON.`, { path });
  }
  const manifest = parsePluginManifest(value, path);
  if (expectedId !== undefined && manifest.id !== expectedId) {
    throw new MintditError('PLUGIN_INVALID', `The manifest in ${directory} claims the id "${manifest.id}", not "${expectedId}".`, { path });
  }
  const main = entryPath(directory, manifest.main);
  let info;
  try {
    info = await stat(main);
  } catch {
    throw new MintditError('PLUGIN_INVALID', `The plugin entry "${manifest.main}" does not exist.`, { path: main });
  }
  if (!info.isFile()) throw new MintditError('PLUGIN_INVALID', `The plugin entry "${manifest.main}" is not a file.`, { path: main });
  if (info.size > 8 * 1024 * 1024) throw new MintditError('PLUGIN_LIMIT', `The plugin entry "${manifest.main}" is larger than 8 MB.`, { path: main });
  return manifest;
}

type Scan = { files: number; bytes: number };

async function copyTree(source: string, target: string, scan: Scan, depth = 0): Promise<void> {
  if (depth > MAX_DEPTH) throw new MintditError('PLUGIN_LIMIT', 'The plugin directory is nested too deeply.', { source });
  await mkdir(target, { recursive: true });
  const entries = await readdir(source, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === '.git') continue;
    const from = join(source, entry.name);
    const to = join(target, entry.name);
    const info = await lstat(from);
    if (info.isSymbolicLink()) {
      throw new MintditError('PLUGIN_INVALID', 'Plugin packages cannot contain symbolic links.', { path: from });
    }
    if (info.isDirectory()) {
      await copyTree(from, to, scan, depth + 1);
      continue;
    }
    if (!info.isFile()) continue;
    scan.files += 1;
    scan.bytes += info.size;
    if (scan.files > MAX_FILES) throw new MintditError('PLUGIN_LIMIT', `A plugin may contain at most ${MAX_FILES} files.`, { source });
    if (scan.bytes > MAX_BYTES) throw new MintditError('PLUGIN_LIMIT', 'A plugin may be at most 20 MB.', { source });
    await mkdir(dirname(to), { recursive: true });
    await copyFile(from, to);
  }
}

export type InstallOptions = {
  enable?: boolean;
  granted?: PluginPermission[];
  /** A remote source recorded with the installation. */
  remote?: PluginRemote;
  /** Replace an existing plugin with the same id, preserving its data and approval history. */
  replace?: boolean;
  /** Require the source manifest to declare this id. */
  expectedId?: string;
  /** Record where the plugin came from instead of the local staging folder. */
  source?: string;
};

export type InstallResult = { manifest: PluginManifest; entry: InstalledPlugin };

function approve(manifest: PluginManifest, requested: PluginPermission[]): PluginPermission[] {
  const known = new Set(manifest.permissions);
  const unknown = requested.filter((permission) => !known.has(permission));
  if (unknown.length > 0) {
    throw new MintditError('PLUGIN_INVALID', `${manifest.name} did not ask for: ${unknown.join(', ')}.`, { id: manifest.id, unknown });
  }
  return [...new Set(requested)];
}

/**
 * Copy a plugin folder into the workspace plugin root. Installs are off until a person either
 * enables a permission-free plugin or approves the permissions it asks for. A replacement stages
 * the new copy first and swaps folders only after the manifest is valid, so an interrupted
 * update leaves the installed version in place. Plugin data lives outside the folder and is kept.
 */
export async function installPlugin(root: string, source: string, options: InstallOptions = {}): Promise<InstallResult> {
  const sourcePath = await realpath(resolve(source));
  const info = await stat(sourcePath).catch(() => undefined);
  if (info === undefined || !info.isDirectory()) {
    throw new MintditError('PLUGIN_INVALID', `${source} is not a plugin directory.`, { source });
  }
  const manifest = await readManifest(sourcePath, options.expectedId);
  const target = pluginDirectory(root, manifest.id);
  if (isInside(sourcePath, target)) {
    throw new MintditError('PLUGIN_INVALID', 'A plugin cannot be installed inside its own source directory.', { source, target });
  }

  const registry = await readRegistry(root);
  const current = registry.plugins.find((entry) => entry.id === manifest.id);
  const targetExists = await stat(target).then(() => true).catch(() => false);
  if (current !== undefined && options.replace !== true) {
    throw new MintditError('PLUGIN_CONFLICT', `A plugin with the id "${manifest.id}" is already installed.`, { id: manifest.id });
  }
  if (current === undefined && targetExists) {
    throw new MintditError('PLUGIN_CONFLICT', `The plugin folder ${target} already exists.`, { path: target });
  }

  await mkdir(pluginRoot(root), { recursive: true });
  const suffix = `${process.pid}-${Date.now()}`;
  const staging = `${target}.installing-${suffix}`;
  const backup = `${target}.previous-${suffix}`;
  try {
    await copyTree(sourcePath, staging, { files: 0, bytes: 0 });
    await readManifest(staging, manifest.id);
  } catch (error) {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }

  if (targetExists) await rename(target, backup);
  try {
    await rename(staging, target);
  } catch (error) {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined);
    if (targetExists) await rename(backup, target).catch(() => undefined);
    throw error;
  }

  const granted = options.granted !== undefined
    ? approve(manifest, options.granted)
    : (current?.granted ?? []).filter((permission) => manifest.permissions.includes(permission));
  const missing = manifest.permissions.filter((permission) => !granted.includes(permission));
  const requestedEnable = options.enable ?? current?.enabled ?? false;
  const enable = requestedEnable && missing.length === 0;
  if (options.enable === true && missing.length > 0) {
    await rm(target, { recursive: true, force: true }).catch(() => undefined);
    if (targetExists) await rename(backup, target).catch(() => undefined);
    throw new MintditError('PLUGIN_PERMISSION_REQUIRED', `${manifest.name} needs approval for: ${missing.join(', ')}.`, {
      id: manifest.id,
      missing,
    });
  }
  const entry: InstalledPlugin = {
    id: manifest.id,
    enabled: enable,
    granted,
    installedAt: current?.installedAt ?? new Date().toISOString(),
    ...(current?.source === undefined ? { source: options.source ?? sourcePath } : { source: current.source }),
    ...(options.remote === undefined ? {} : { remote: options.remote }),
  };
  const plugins = current === undefined
    ? [...registry.plugins, entry]
    : registry.plugins.map((candidate) => (candidate.id === manifest.id ? entry : candidate));
  try {
    await writeRegistry(root, { ...registry, plugins });
  } catch (error) {
    await rm(target, { recursive: true, force: true }).catch(() => undefined);
    if (targetExists) await rename(backup, target).catch(() => undefined);
    throw error;
  }
  if (targetExists) await rm(backup, { recursive: true, force: true }).catch(() => undefined);
  return { manifest, entry };
}

export async function removePlugin(root: string, id: string): Promise<InstalledPlugin> {
  const registry = await readRegistry(root);
  const entry = registry.plugins.find((candidate) => candidate.id === id);
  if (entry === undefined) {
    throw new MintditError('PLUGIN_NOT_FOUND', `No plugin is installed with the id "${id}".`, { id });
  }
  await rm(pluginDirectory(root, id), { recursive: true, force: true });
  await writeRegistry(root, { ...registry, plugins: registry.plugins.filter((candidate) => candidate.id !== id) });
  return entry;
}

export type UpdateOptions = { enabled?: boolean; granted?: PluginPermission[] };

export async function updatePlugin(root: string, id: string, options: UpdateOptions): Promise<InstalledPlugin> {
  const registry = await readRegistry(root);
  const index = registry.plugins.findIndex((candidate) => candidate.id === id);
  const current = registry.plugins[index];
  if (index < 0 || current === undefined) {
    throw new MintditError('PLUGIN_NOT_FOUND', `No plugin is installed with the id "${id}".`, { id });
  }
  const directory = pluginDirectory(root, id);
  const manifest = await readManifest(directory, id);
  const next: InstalledPlugin = { ...current };
  if (options.granted !== undefined) {
    const known = new Set(manifest.permissions);
    const requested = [...new Set(options.granted)];
    const unknown = requested.filter((permission) => !known.has(permission));
    if (unknown.length > 0) {
      throw new MintditError('PLUGIN_INVALID', `${manifest.name} did not ask for: ${unknown.join(', ')}.`, { id, unknown });
    }
    next.granted = requested;
  }
  if (options.enabled !== undefined) next.enabled = options.enabled;
  if (next.enabled) {
    const missing = manifest.permissions.filter((permission) => !next.granted.includes(permission));
    if (missing.length > 0) {
      throw new MintditError('PLUGIN_PERMISSION_REQUIRED', `${manifest.name} needs approval for: ${missing.join(', ')}.`, { id, missing });
    }
  }
  const plugins = [...registry.plugins];
  plugins[index] = next;
  await writeRegistry(root, { ...registry, plugins });
  return next;
}
