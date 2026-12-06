import type { ServerResponse } from 'node:http';
import { join } from 'node:path';
import { XuemintError } from '@xuemint/schema';
import {
  AcpAgentConfigSchema,
  ProviderConfigSchema,
  fileSecrets,
  listModels,
  loadSettings,
  saveSettings,
  type ProviderConfig,
  type Settings,
} from '@xuemint/agent';
import { z } from 'zod';
import { sendJson } from '../body.js';

const PROVIDER_BODY = z
  .object({
    label: z.string().min(1).max(120).optional(),
    kind: z.enum(['openai', 'anthropic']).optional(),
    baseUrl: z.string().url().optional(),
    model: z.string().min(1).max(200).optional(),
    imageModel: z.string().min(1).max(200).optional(),
    secretRef: z.string().min(1).max(200).optional(),
    apiKey: z.string().min(1).max(20000).optional(),
  })
  .strict();

const SETTINGS_BODY = z
  .object({
    defaultProvider: z.string().min(1).nullable().optional(),
    approveDestructive: z.boolean().optional(),
    acp: z.array(AcpAgentConfigSchema).optional(),
  })
  .strict();

function invalid(error: z.ZodError): XuemintError {
  return new XuemintError('INVALID_ARGS', error.issues.map((issue) => issue.message).join('; '), { issues: error.issues });
}

export type ProviderView = Pick<ProviderConfig, 'id' | 'label' | 'kind' | 'baseUrl' | 'model' | 'imageModel'> & {
  hasSecret: boolean;
};

function mask(provider: ProviderConfig, hasSecret: boolean): ProviderView {
  return {
    id: provider.id,
    label: provider.label,
    kind: provider.kind,
    baseUrl: provider.baseUrl,
    model: provider.model,
    ...(provider.imageModel === undefined ? {} : { imageModel: provider.imageModel }),
    hasSecret,
  };
}

function paths(root: string): { settings: string; secrets: string } {
  return { settings: join(root, '.xuemint', 'settings.json'), secrets: join(root, '.xuemint', 'secrets.json') };
}

async function view(settings: Settings, secrets: ReturnType<typeof fileSecrets>): Promise<ProviderView[]> {
  return Promise.all(
    settings.providers.map(async (provider) => mask(provider, (await secrets.get(provider.secretRef)) !== undefined)),
  );
}

export async function listProviders(root: string, res: ServerResponse): Promise<void> {
  const { settings: settingsPath, secrets: secretsPath } = paths(root);
  const settings = await loadSettings(settingsPath);
  sendJson(res, 200, {
    providers: await view(settings, fileSecrets(secretsPath)),
    defaultProvider: settings.defaultProvider,
    approveDestructive: settings.approveDestructive,
    acp: settings.acp,
  });
}

export async function putProvider(root: string, id: string, input: unknown, res: ServerResponse): Promise<void> {
  const parsed = PROVIDER_BODY.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error);
  const { settings: settingsPath, secrets: secretsPath } = paths(root);
  const settings = await loadSettings(settingsPath);
  const existing = settings.providers.find((provider) => provider.id === id);
  const { apiKey, ...changes } = parsed.data;
  let candidate: ProviderConfig;
  try {
    candidate = ProviderConfigSchema.parse({
      ...(existing ?? {}),
      ...changes,
      id,
      ...(existing === undefined && changes.secretRef === undefined ? { secretRef: id } : {}),
    });
  } catch (error) {
    if (error instanceof z.ZodError) throw invalid(error);
    throw error;
  }
  if (apiKey !== undefined) await fileSecrets(secretsPath).set(candidate.secretRef, apiKey);
  const providers = existing === undefined ? [...settings.providers, candidate] : settings.providers.map((provider) => (provider.id === id ? candidate : provider));
  const next: Settings = { ...settings, providers, ...(settings.defaultProvider === undefined ? { defaultProvider: id } : {}) };
  await saveSettings(settingsPath, next);
  sendJson(res, 200, { provider: mask(candidate, (await fileSecrets(secretsPath).get(candidate.secretRef)) !== undefined) });
}

/** Reads a provider's key and asks it which models the key can use. */
export async function listProviderModels(root: string, id: string, res: ServerResponse): Promise<void> {
  const { settings: settingsPath, secrets: secretsPath } = paths(root);
  const settings = await loadSettings(settingsPath);
  const provider = settings.providers.find((candidate) => candidate.id === id);
  if (provider === undefined) {
    throw new XuemintError('PROVIDER_MISSING', `No provider is configured as ${id}.`, { providerId: id });
  }
  const apiKey = await fileSecrets(secretsPath).get(provider.secretRef);
  if (apiKey === undefined || apiKey === '') {
    throw new XuemintError('PROVIDER_ERROR', `The key for ${provider.label} is missing. Add it in Settings.`, {
      providerId: provider.id,
    });
  }
  const models = await listModels(provider, apiKey);
  sendJson(res, 200, { providerId: provider.id, models });
}

export async function deleteProvider(root: string, id: string, res: ServerResponse): Promise<void> {
  const { settings: settingsPath, secrets: secretsPath } = paths(root);
  const settings = await loadSettings(settingsPath);
  const removed = settings.providers.find((provider) => provider.id === id);
  if (removed === undefined) throw new XuemintError('PROJECT_NOT_FOUND', 'That provider is not configured.', { id });
  const providers = settings.providers.filter((provider) => provider.id !== id);
  const next: Settings = { ...settings, providers, ...(settings.defaultProvider === id ? {} : {}) };
  if (settings.defaultProvider === id) delete next.defaultProvider;
  await saveSettings(settingsPath, next);
  const shared = providers.some((provider) => provider.secretRef === removed.secretRef);
  if (!shared) await fileSecrets(secretsPath).delete(removed.secretRef);
  res.writeHead(204, { 'cache-control': 'no-store' });
  res.end();
}

export async function putSettings(root: string, input: unknown, res: ServerResponse): Promise<void> {
  const parsed = SETTINGS_BODY.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error);
  const { settings: settingsPath } = paths(root);
  const settings = await loadSettings(settingsPath);
  const next: Settings = { ...settings, ...parsed.data } as Settings;
  if (parsed.data.defaultProvider === null) delete next.defaultProvider;
  await saveSettings(settingsPath, next);
  sendJson(res, 200, { settings: next });
}