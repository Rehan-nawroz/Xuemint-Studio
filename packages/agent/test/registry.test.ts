import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createProvider } from '../src/registry.js';
import { fileSecrets } from '../src/secrets.js';
import type { Settings } from '../src/settings.js';

const settings: Settings = {
  providers: [
    { id: 'openai', label: 'OpenAI', kind: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-test', secretRef: 'openai' },
    { id: 'claude', label: 'Claude', kind: 'anthropic', baseUrl: 'https://api.anthropic.com', model: 'claude-test', secretRef: 'claude' },
  ],
  defaultProvider: 'openai',
  approveDestructive: false,
  acp: [],
};

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mintdit registry '));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('createProvider', () => {
  it('builds the default adapter and reads its secret only at call time', async () => {
    const secrets = fileSecrets(join(dir, 'secrets.json'));
    await secrets.set('openai', 'sk-test');
    await secrets.set('claude', 'sk-ant');
    const provider = await createProvider(settings, secrets);
    expect(provider.id).toBe('openai');
    const claude = await createProvider(settings, secrets, 'claude');
    expect(claude.id).toBe('claude');
  });

  it('fails closed when the secret or provider is missing', async () => {
    const secrets = fileSecrets(join(dir, 'secrets.json'));
    await expect(createProvider(settings, secrets)).rejects.toMatchObject({ code: 'PROVIDER_ERROR', details: { providerId: 'openai' } });
    await expect(createProvider(settings, secrets, 'missing')).rejects.toMatchObject({ code: 'PROVIDER_MISSING' });
  });
});
