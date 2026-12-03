/**
 * The hosted services someone can plug a key into. Every one of them speaks a wire format the
 * Studio already implements, so choosing a service is enough — the fields below can be edited
 * for a gateway or a local endpoint.
 */
export type ProviderPreset = {
  /** Stable id; also the default provider id when the name is free. */
  id: string;
  label: string;
  kind: 'openai' | 'anthropic';
  baseUrl: string;
  /** A sensible first model; the live list is fetched in Chat and can replace it. */
  model: string;
  imageModel?: string;
  /** Where a person makes a key. */
  keyUrl: string;
  note: string;
};

export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    kind: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    imageModel: 'gpt-image-1',
    keyUrl: 'https://platform.openai.com/api-keys',
    note: 'Models, images and voice.',
  },
  {
    id: 'anthropic',
    label: 'Anthropic (Claude)',
    kind: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    model: 'claude-sonnet-4-5',
    keyUrl: 'https://console.anthropic.com/settings/keys',
    note: 'Claude models over the Messages API.',
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    kind: 'openai',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-2.5-flash',
    imageModel: 'gemini-2.5-flash-image',
    keyUrl: 'https://aistudio.google.com/apikey',
    note: 'The Gemini API through its OpenAI-compatible endpoint.',
  },
  {
    id: 'groq',
    label: 'Groq',
    kind: 'openai',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'llama-3.3-70b-versatile',
    keyUrl: 'https://console.groq.com/keys',
    note: 'Very fast open models.',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    kind: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'openrouter/auto',
    keyUrl: 'https://openrouter.ai/keys',
    note: 'One key for many vendors; "auto" picks a model for you.',
  },
  {
    id: 'mistral',
    label: 'Mistral AI',
    kind: 'openai',
    baseUrl: 'https://api.mistral.ai/v1',
    model: 'mistral-large-latest',
    keyUrl: 'https://console.mistral.ai/api-keys',
    note: 'Mistral and Codestral models.',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    kind: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    keyUrl: 'https://platform.deepseek.com/api_keys',
    note: 'DeepSeek chat and reasoner models.',
  },
  {
    id: 'xai',
    label: 'xAI (Grok)',
    kind: 'openai',
    baseUrl: 'https://api.x.ai/v1',
    model: 'grok-3',
    keyUrl: 'https://console.x.ai',
    note: 'Grok models from xAI.',
  },
  {
    id: 'together',
    label: 'Together AI',
    kind: 'openai',
    baseUrl: 'https://api.together.xyz/v1',
    model: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
    keyUrl: 'https://api.together.ai/settings/api-keys',
    note: 'Open models hosted by Together.',
  },
  {
    id: 'fireworks',
    label: 'Fireworks AI',
    kind: 'openai',
    baseUrl: 'https://api.fireworks.ai/inference/v1',
    model: 'accounts/fireworks/models/llama-v3p3-70b-instruct',
    keyUrl: 'https://fireworks.ai/account/api-keys',
    note: 'Fast inference for open models.',
  },
  {
    id: 'cerebras',
    label: 'Cerebras',
    kind: 'openai',
    baseUrl: 'https://api.cerebras.ai/v1',
    model: 'llama-3.3-70b',
    keyUrl: 'https://cloud.cerebras.ai',
    note: 'Open models on Cerebras hardware.',
  },
] as const;

export function presetById(id: string): ProviderPreset | undefined {
  return PROVIDER_PRESETS.find((preset) => preset.id === id);
}

/** A provider id that does not collide with one already configured. */
export function uniqueProviderId(base: string, taken: ReadonlyArray<{ id: string }>): string {
  const ids = new Set(taken.map((entry) => entry.id));
  if (!ids.has(base)) return base;
  let suffix = 2;
  while (ids.has(`${base}-${suffix}`)) suffix += 1;
  return `${base}-${suffix}`;
}