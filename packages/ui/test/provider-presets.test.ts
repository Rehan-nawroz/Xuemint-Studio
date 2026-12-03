import { describe, expect, it } from 'vitest';
import { PROVIDER_PRESETS, presetById, uniqueProviderId } from '../src/app/provider-presets.js';

describe('provider presets', () => {
  it('offers the common hosted services with a wire format the Studio speaks', () => {
    const ids = PROVIDER_PRESETS.map((preset) => preset.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(['openai', 'anthropic', 'gemini', 'groq', 'openrouter', 'mistral', 'deepseek', 'xai']));

    for (const preset of PROVIDER_PRESETS) {
      expect(preset.baseUrl.startsWith('https://')).toBe(true);
      expect(preset.model.trim()).not.toBe('');
      expect(preset.keyUrl.startsWith('https://')).toBe(true);
      expect(['openai', 'anthropic']).toContain(preset.kind);
    }
  });

  it('points Gemini and Groq at their OpenAI-compatible endpoints', () => {
    expect(presetById('gemini')).toMatchObject({
      kind: 'openai',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    });
    expect(presetById('groq')).toMatchObject({ kind: 'openai', baseUrl: 'https://api.groq.com/openai/v1' });
    expect(presetById('anthropic')).toMatchObject({ kind: 'anthropic', baseUrl: 'https://api.anthropic.com' });
  });

  it('keeps a provider id free when the name is already taken', () => {
    expect(uniqueProviderId('gemini', [])).toBe('gemini');
    expect(uniqueProviderId('gemini', [{ id: 'gemini' }])).toBe('gemini-2');
    expect(uniqueProviderId('gemini', [{ id: 'gemini' }, { id: 'gemini-2' }])).toBe('gemini-3');
  });
});