import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadSettings, saveSettings, type Settings } from '../src/settings.js';

let dir: string;

function settingsFor(secretRef: string): Settings {
  return {
    providers: [
      { id: 'openai', label: 'OpenAI', kind: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-test', secretRef },
    ],
    defaultProvider: 'openai',
    approveDestructive: false,
    acp: [],
  };
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'xuemint settings '));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('settings', () => {
  it('defaults an absent file and never carries a key inline', async () => {
    const path = join(dir, 'settings.json');
    expect(await loadSettings(path)).toEqual({ providers: [], approveDestructive: false, acp: [] });
    await saveSettings(path, settingsFor('openai'));
    const text = await readFile(path, 'utf8');
    expect(text).not.toContain('sk-test');
    expect(await loadSettings(path)).toMatchObject({ defaultProvider: 'openai' });
  });

  it('keeps an optional image model beside the chat model', async () => {
    const path = join(dir, 'settings.json');
    const settings = settingsFor('openai');
    settings.providers[0] = { ...settings.providers[0]!, imageModel: 'image-test' };
    await saveSettings(path, settings);
    expect((await loadSettings(path)).providers[0]).toMatchObject({ model: 'gpt-test', imageModel: 'image-test' });
  });

  it('refuses a settings file that carries a key inline', async () => {
    const path = join(dir, 'settings.json');
    const provider = { ...settingsFor('openai').providers[0]!, apiKey: 'sk-x' };
    await writeFile(path, JSON.stringify({ providers: [provider], approveDestructive: false, acp: [] }));
    await expect(loadSettings(path)).rejects.toMatchObject({ code: 'INVALID_ARGS' });
  });

  it('rejects unknown keys and a duplicate provider id', async () => {
    const path = join(dir, 'settings.json');
    await expect(saveSettings(path, { ...settingsFor('openai'), surprise: true } as never)).rejects.toMatchObject({
      code: 'INVALID_ARGS',
    });
    const provider = settingsFor('openai').providers[0]!;
    await expect(saveSettings(path, { ...settingsFor('x'), providers: [provider, provider] })).rejects.toMatchObject({
      code: 'INVALID_ARGS',
    });
  });
});
