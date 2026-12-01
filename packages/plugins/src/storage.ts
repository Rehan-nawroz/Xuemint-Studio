import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MintditError } from '@mintdit/schema';
import type { PluginSecrets, PluginStorage } from './api.js';
import { pluginDataDirectory, writePluginJson } from './config.js';

const KEY = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
const MAX_VALUE = 64 * 1024;
const MAX_KEYS = 200;
const MAX_SECRET = 8 * 1024;
const MAX_SECRETS = 100;
const RESERVED = new Set(['__proto__', 'constructor', 'prototype']);

function assertKey(key: string, what: 'key' | 'secret name'): void {
  if (!KEY.test(key) || RESERVED.has(key)) {
    throw new MintditError('INVALID_ARGS', `A plugin ${what} must be 1-80 letters, digits, dots, dashes, underscores or colons.`, { key });
  }
}

type FileShape = { schemaVersion: 1; values: Record<string, unknown> };

async function readFileShape(path: string): Promise<FileShape> {
  try {
    const raw = await readFile(path, 'utf8');
    const parsed = JSON.parse(raw) as Partial<FileShape>;
    if (parsed.schemaVersion !== 1 || typeof parsed.values !== 'object' || parsed.values === null) {
      throw new Error('shape');
    }
    return { schemaVersion: 1, values: parsed.values };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { schemaVersion: 1, values: {} };
    throw new MintditError('IO_FAILED', 'The plugin data file could not be read.', { path, reason: error instanceof Error ? error.message : String(error) });
  }
}

function dataPath(root: string, id: string, name: string): string {
  return join(pluginDataDirectory(root, id), name);
}

/** Small, per-plugin JSON state; it is not shared between plugin ids. */
export function createPluginStorage(root: string, id: string): PluginStorage {
  const path = dataPath(root, id, 'storage.json');
  let tail: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(work: () => Promise<T>): Promise<T> => {
    const next = tail.then(work, work);
    tail = next.catch(() => undefined);
    return next;
  };

  return {
    async get<T = unknown>(key: string): Promise<T | undefined> {
      assertKey(key, 'key');
      const file = await readFileShape(path);
      return file.values[key] as T | undefined;
    },
    async set(key: string, value: unknown): Promise<void> {
      assertKey(key, 'key');
      return exclusive(async () => {
        let encoded: string;
        try {
          encoded = JSON.stringify(value);
        } catch {
          throw new MintditError('INVALID_ARGS', 'A plugin storage value must be JSON.', { key });
        }
        if (encoded === undefined) throw new MintditError('INVALID_ARGS', 'A plugin storage value must be JSON.', { key });
        if (Buffer.byteLength(encoded, 'utf8') > MAX_VALUE) {
          throw new MintditError('PLUGIN_LIMIT', `A plugin storage value may be at most ${MAX_VALUE} bytes.`, { key });
        }
        const file = await readFileShape(path);
        if (!(key in file.values) && Object.keys(file.values).length >= MAX_KEYS) {
          throw new MintditError('PLUGIN_LIMIT', `A plugin may keep at most ${MAX_KEYS} keys.`, { key });
        }
        file.values[key] = JSON.parse(encoded) as unknown;
        await writePluginJson(path, file);
      });
    },
    delete(key: string): Promise<void> {
      assertKey(key, 'key');
      return exclusive(async () => {
        const file = await readFileShape(path);
        if (!(key in file.values)) return;
        delete file.values[key];
        await writePluginJson(path, file);
      });
    },
    async keys(): Promise<string[]> {
      const file = await readFileShape(path);
      return Object.keys(file.values).sort();
    },
  };
}

/** Secrets live beside plugin state, are never returned in listings, and are per plugin id. */
export function createPluginSecrets(root: string, id: string): PluginSecrets {
  const path = dataPath(root, id, 'secrets.json');
  let tail: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(work: () => Promise<T>): Promise<T> => {
    const next = tail.then(work, work);
    tail = next.catch(() => undefined);
    return next;
  };

  return {
    async get(key: string): Promise<string | undefined> {
      assertKey(key, 'secret name');
      const file = await readFileShape(path);
      const value = file.values[key];
      return typeof value === 'string' ? value : undefined;
    },
    async set(key: string, value: string): Promise<void> {
      assertKey(key, 'secret name');
      if (typeof value !== 'string' || value.length === 0 || Buffer.byteLength(value, 'utf8') > MAX_SECRET) {
        throw new MintditError('INVALID_ARGS', `A secret must be a non-empty string under ${MAX_SECRET} bytes.`, { key });
      }
      return exclusive(async () => {
        const file = await readFileShape(path);
        if (!(key in file.values) && Object.keys(file.values).length >= MAX_SECRETS) {
          throw new MintditError('PLUGIN_LIMIT', `A plugin may keep at most ${MAX_SECRETS} secrets.`, { key });
        }
        file.values[key] = value;
        await writePluginJson(path, file);
      });
    },
    delete(key: string): Promise<void> {
      assertKey(key, 'secret name');
      return exclusive(async () => {
        const file = await readFileShape(path);
        if (!(key in file.values)) return;
        delete file.values[key];
        await writePluginJson(path, file);
      });
    },
  };
}
