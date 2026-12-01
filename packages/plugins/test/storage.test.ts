import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MintditError } from '@mintdit/schema';
import { createPluginSecrets, createPluginStorage } from '../src/index.js';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mintdit plugin data '));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function coded(error: unknown): string {
  return error instanceof MintditError ? error.code : 'other';
}

describe('plugin storage', () => {
  it('persists JSON values and lists their keys', async () => {
    const storage = createPluginStorage(root, 'demo.tools');
    await storage.set('look.last', { fontSize: 72, bold: true });
    expect(await storage.get('look.last')).toEqual({ fontSize: 72, bold: true });
    const reopened = createPluginStorage(root, 'demo.tools');
    expect(await reopened.get('look.last')).toEqual({ fontSize: 72, bold: true });
    await reopened.delete('look.last');
    expect(await storage.get('look.last')).toBeUndefined();
  });

  it('keeps plugins apart', async () => {
    await createPluginStorage(root, 'one').set('shared', 1);
    expect(await createPluginStorage(root, 'two').get('shared')).toBeUndefined();
  });

  it('refuses unsafe keys and oversized values', async () => {
    const storage = createPluginStorage(root, 'demo.tools');
    await expect(storage.set('__proto__', 1)).rejects.toSatisfy((error: unknown) => coded(error) === 'INVALID_ARGS');
    await expect(storage.set('space key', 1)).rejects.toSatisfy((error: unknown) => coded(error) === 'INVALID_ARGS');
    await expect(storage.set('big', 'x'.repeat(64 * 1024 + 1))).rejects.toSatisfy((error: unknown) => coded(error) === 'PLUGIN_LIMIT');
  });
});

describe('plugin secrets', () => {
  it('stores values that are not part of normal storage', async () => {
    const secrets = createPluginSecrets(root, 'demo.tools');
    await secrets.set('api-key', 'secret-value');
    expect(await secrets.get('api-key')).toBe('secret-value');
    expect(await createPluginStorage(root, 'demo.tools').get('api-key')).toBeUndefined();
    await secrets.delete('api-key');
    expect(await secrets.get('api-key')).toBeUndefined();
  });

  it('refuses empty secrets', async () => {
    await expect(createPluginSecrets(root, 'demo.tools').set('api-key', '')).rejects.toSatisfy(
      (error: unknown) => coded(error) === 'INVALID_ARGS',
    );
  });
});
