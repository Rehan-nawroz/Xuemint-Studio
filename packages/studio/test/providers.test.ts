import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { boot, call, stop, type Boot } from './helpers.js';

let target: Boot;

beforeEach(async () => {
  target = await boot({ providerFactory: async () => ({ id: 'unused', async *complete() {} }) });
});

afterEach(async () => {
  await stop(target);
});

describe('provider settings', () => {
  it('saves a key outside settings and never returns it', async () => {
    const saved = await call(target, 'PUT', 'api/providers/openai', {
      label: 'OpenAI',
      kind: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-test',
      imageModel: 'image-test',
      apiKey: 'sk-secret',
    });
    expect(saved.status).toBe(200);
    expect(JSON.stringify(saved.body)).not.toContain('sk-secret');
    expect(saved.body.provider).toMatchObject({ id: 'openai', imageModel: 'image-test', hasSecret: true });

    const settings = await readFile(join(target.root, '.mintdit', 'settings.json'), 'utf8');
    const secrets = await readFile(join(target.root, '.mintdit', 'secrets.json'), 'utf8');
    expect(settings).not.toContain('sk-secret');
    expect(secrets).toContain('sk-secret');

    const listed = await call(target, 'GET', 'api/providers');
    expect(listed.status).toBe(200);
    expect(listed.body.providers).toEqual([
      { id: 'openai', label: 'OpenAI', kind: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-test', imageModel: 'image-test', hasSecret: true },
    ]);
    expect(JSON.stringify(listed.body)).not.toContain('sk-secret');
  });

  it('updates the default provider and approval switch', async () => {
    await call(target, 'PUT', 'api/providers/openai', {
      label: 'OpenAI',
      kind: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-test',
      apiKey: 'sk-secret',
    });
    const updated = await call(target, 'PUT', 'api/settings', { defaultProvider: 'openai', approveDestructive: true });
    expect(updated.status).toBe(200);
    expect(updated.body.settings).toMatchObject({ defaultProvider: 'openai', approveDestructive: true });
    const listed = await call(target, 'GET', 'api/providers');
    expect(listed.body).toMatchObject({ defaultProvider: 'openai', approveDestructive: true });
  });

  it('rejects an inline key in the settings file', async () => {
    await call(target, 'PUT', 'api/providers/openai', {
      label: 'OpenAI',
      kind: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-test',
      apiKey: 'sk-secret',
    });
    const bad = await call(target, 'PUT', 'api/providers/openai', {
      label: 'OpenAI',
      kind: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-test',
      apiKey: 42,
    });
    expect(bad.status).toBe(400);
  });
});
