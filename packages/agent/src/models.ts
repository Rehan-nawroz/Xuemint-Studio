import { MintditError } from '@mintdit/schema';
import type { ProviderConfig } from './settings.js';

/** One model a provider offers; the label is only used for display. */
export type ProviderModel = { id: string; label: string };

export type ModelListConfig = Pick<ProviderConfig, 'id' | 'kind' | 'baseUrl'>;

function failure(status: number, body: string): MintditError {
  let detail = body.slice(0, 2048).trim();
  try {
    const parsed = JSON.parse(detail) as { error?: { message?: unknown } | string };
    if (typeof parsed.error === 'object' && parsed.error !== null && typeof parsed.error.message === 'string') {
      detail = parsed.error.message;
    } else if (typeof parsed.error === 'string') {
      detail = parsed.error;
    }
  } catch {
    // Plain text is already the useful part of the message.
  }
  return new MintditError(
    'PROVIDER_ERROR',
    `The provider answered ${status}${detail === '' ? '' : `: ${detail}`}`,
    { status },
  );
}

function listUrl(config: ModelListConfig): string {
  const base = config.baseUrl.replace(/\/$/, '');
  /* Anthropic keeps its versioned API under /v1; OpenAI-compatible base URLs already end in /v1. */
  return config.kind === 'anthropic' ? `${base}/v1/models?limit=1000` : `${base}/models`;
}

function headers(config: ModelListConfig, apiKey: string): Record<string, string> {
  return config.kind === 'anthropic'
    ? { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', accept: 'application/json' }
    : { authorization: `Bearer ${apiKey}`, accept: 'application/json' };
}

type WireModel = { id?: unknown; display_name?: unknown; name?: unknown };

/**
 * Ask a provider for the models this key can use. Both wire formats return the same `data` list,
 * with Anthropic adding a display name; a model without an id is dropped.
 */
export async function listModels(
  config: ModelListConfig,
  apiKey: string,
  fetcher: typeof fetch = (input, init) => globalThis.fetch(input, init),
): Promise<ProviderModel[]> {
  let response: Response;
  try {
    response = await fetcher(listUrl(config), { headers: headers(config, apiKey) });
  } catch (error) {
    throw new MintditError(
      'PROVIDER_ERROR',
      `Could not reach ${config.baseUrl}: ${error instanceof Error ? error.message : String(error)}`,
      { providerId: config.id },
    );
  }
  if (!response.ok) throw failure(response.status, await response.text());

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new MintditError('PROVIDER_ERROR', 'The provider sent a model list that is not JSON.', { providerId: config.id });
  }
  const data = (body as { data?: unknown }).data;
  if (!Array.isArray(data)) {
    throw new MintditError('PROVIDER_ERROR', 'The provider did not return a data list of models.', { providerId: config.id });
  }

  const seen = new Set<string>();
  const models: ProviderModel[] = [];
  for (const entry of data as WireModel[]) {
    const id = typeof entry.id === 'string' ? entry.id.trim() : '';
    if (id === '' || seen.has(id)) continue;
    seen.add(id);
    const label = typeof entry.display_name === 'string' && entry.display_name.trim() !== ''
      ? entry.display_name.trim()
      : typeof entry.name === 'string' && entry.name.trim() !== ''
        ? entry.name.trim()
        : id;
    models.push({ id, label });
  }
  return models.sort((left, right) => left.id.localeCompare(right.id));
}