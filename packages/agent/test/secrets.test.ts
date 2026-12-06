import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fileSecrets } from '../src/secrets.js';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'xuemint secrets '));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('fileSecrets', () => {
  it('stores and deletes a secret without exposing it in settings', async () => {
    const secrets = fileSecrets(join(dir, 'secrets.json'));
    expect(await secrets.get('openai')).toBeUndefined();
    await secrets.set('openai', 'sk-test');
    expect(await secrets.get('openai')).toBe('sk-test');
    const stored = JSON.parse(await readFile(join(dir, 'secrets.json'), 'utf8'));
    expect(stored).toEqual({ version: 1, values: { openai: 'sk-test' } });
    await secrets.delete('openai');
    expect(await secrets.get('openai')).toBeUndefined();
  });

  it('writes a private file atomically', async () => {
    const path = join(dir, 'nested', 'secrets.json');
    const secrets = fileSecrets(path);
    await secrets.set('claude', 'sk-ant');
    const info = await stat(path);
    if (process.platform !== 'win32') expect(info.mode & 0o777).toBe(0o600);
    expect(await readFile(path, 'utf8')).toContain('sk-ant');
  });

  it('refuses a corrupt secrets file rather than silently forgetting keys', async () => {
    await writeFile(join(dir, 'secrets.json'), '{broken');
    const secrets = fileSecrets(join(dir, 'secrets.json'));
    await expect(secrets.get('openai')).rejects.toMatchObject({ code: 'IO_FAILED' });
  });
});
