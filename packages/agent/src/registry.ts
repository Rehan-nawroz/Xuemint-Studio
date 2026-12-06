import { XuemintError } from '@xuemint/schema';
import { anthropic } from './anthropic.js';
import { openAiCompatible } from './openai.js';
import type { SecretStore } from './secrets.js';
import type { Settings } from './settings.js';
import type { ModelProvider } from './types.js';

/** Build the configured adapter, reading the key only for the turn that needs it. */
export async function createProvider(
  settings: Settings,
  secrets: SecretStore,
  id?: string,
  model?: string,
): Promise<ModelProvider> {
  const wanted = id ?? settings.defaultProvider ?? settings.providers[0]?.id;
  if (wanted === undefined) {
    throw new XuemintError('PROVIDER_MISSING', 'No model provider is configured. Add one in Settings.', {});
  }
  const config = settings.providers.find((provider) => provider.id === wanted);
  if (config === undefined) {
    throw new XuemintError('PROVIDER_MISSING', `No provider is configured as ${wanted}.`, { providerId: wanted });
  }
  const apiKey = await secrets.get(config.secretRef);
  if (apiKey === undefined || apiKey === '') {
    throw new XuemintError(
      'PROVIDER_ERROR',
      `The key for ${config.label} is missing. Add it in Settings.`,
      { providerId: config.id },
    );
  }
  const chosen = model === undefined || model.trim() === '' ? config.model : model.trim();
  if (config.kind === 'anthropic') {
    return anthropic({ id: config.id, baseUrl: config.baseUrl, apiKey, model: chosen });
  }
  return openAiCompatible({ id: config.id, baseUrl: config.baseUrl, apiKey, model: chosen });
}
