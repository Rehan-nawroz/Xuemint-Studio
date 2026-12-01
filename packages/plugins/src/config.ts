import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { MintditError } from '@mintdit/schema';
import { z } from 'zod';
import { PluginPermissionSchema } from './manifest.js';

export const PLUGIN_REGISTRY_VERSION = 1;

const REMOTE_PATH = /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9._/-]+$/;

export const PluginRemoteSchema = z
  .object({
    provider: z.literal('github'),
    repository: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/, 'a repository must look like owner/name').max(200),
    ref: z.string().min(1).max(200),
    commit: z.string().regex(/^[0-9a-f]{40}$/, 'a remote commit must be a full lowercase SHA'),
    path: z.string().min(1).max(300).regex(REMOTE_PATH, 'a remote path must stay inside the repository'),
    catalogVersion: z.string().min(1).max(64),
    verified: z.boolean(),
    license: z.string().max(80).nullable(),
  })
  .strict();

export type PluginRemote = z.infer<typeof PluginRemoteSchema>;

export const InstalledPluginSchema = z
  .object({
    id: z.string().min(2).max(80),
    enabled: z.boolean(),
    granted: z.array(PluginPermissionSchema).max(8).default([]),
    installedAt: z.string().datetime(),
    source: z.string().max(1000).optional(),
    remote: PluginRemoteSchema.optional(),
  })
  .strict();

export const PluginRegistrySchema = z
  .object({
    schemaVersion: z.literal(PLUGIN_REGISTRY_VERSION),
    plugins: z.array(InstalledPluginSchema).max(500).default([]),
  })
  .strict();

export type InstalledPlugin = z.infer<typeof InstalledPluginSchema>;
export type PluginRegistry = z.infer<typeof PluginRegistrySchema>;

export function pluginRoot(root: string): string {
  return join(root, '.mintdit', 'plugins');
}

export function pluginDataRoot(root: string): string {
  return join(root, '.mintdit', 'plugin-data');
}

export function pluginRegistryPath(root: string): string {
  return join(root, '.mintdit', 'plugins.json');
}

export function pluginDirectory(root: string, id: string): string {
  return join(pluginRoot(root), id);
}

export function pluginDataDirectory(root: string, id: string): string {
  return join(pluginDataRoot(root), id);
}

export function emptyRegistry(): PluginRegistry {
  return { schemaVersion: PLUGIN_REGISTRY_VERSION, plugins: [] };
}

/** Read the installed set; a missing file is an empty installation, not an error. */
export async function readRegistry(root: string): Promise<PluginRegistry> {
  let raw: string;
  try {
    raw = await readFile(pluginRegistryPath(root), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return emptyRegistry();
    throw new MintditError('IO_FAILED', 'The plugin registry could not be read.', { path: pluginRegistryPath(root) });
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new MintditError('PLUGIN_INVALID', 'The plugin registry is not valid JSON.', { path: pluginRegistryPath(root) });
  }
  const parsed = PluginRegistrySchema.safeParse(value);
  if (!parsed.success) {
    throw new MintditError('PLUGIN_INVALID', 'The plugin registry has an unexpected shape.', {
      path: pluginRegistryPath(root),
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}

async function replaceFile(path: string, contents: string): Promise<void> {
  const temporary = `${path}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temporary, contents, { encoding: 'utf8', mode: 0o600 });
  try {
    await rename(temporary, path);
  } catch (error) {
    /* Windows cannot always replace a destination with rename; remove and retry once. */
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST' && (error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
    await rm(path, { force: true });
    await rename(temporary, path);
  }
}

export async function writeRegistry(root: string, registry: PluginRegistry): Promise<void> {
  const path = pluginRegistryPath(root);
  await mkdir(dirname(path), { recursive: true });
  const parsed = PluginRegistrySchema.parse(registry);
  await replaceFile(path, `${JSON.stringify(parsed, null, 2)}\n`);
}

/** Write a small JSON state file without ever leaving a half-written document behind. */
export async function writePluginJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await replaceFile(path, `${JSON.stringify(value, null, 2)}\n`);
}

export async function readPluginJson(path: string): Promise<unknown> {
  const raw = await readFile(path, 'utf8');
  return JSON.parse(raw) as unknown;
}
