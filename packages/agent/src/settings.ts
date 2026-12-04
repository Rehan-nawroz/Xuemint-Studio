import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { MintditError } from '@mintdit/schema';
import { z } from 'zod';

export const ProviderConfigSchema = z
  .object({
    id: z.string().min(1).max(80),
    label: z.string().min(1).max(120),
    kind: z.enum(['openai', 'anthropic']),
    baseUrl: z.string().url(),
    model: z.string().min(1).max(200),
    /** Optional model used by image generation; the chat model is the fallback. */
    imageModel: z.string().min(1).max(200).optional(),
    /** Optional voice model; the provider's speech default is the fallback. */
    speechModel: z.string().min(1).max(200).optional(),
    secretRef: z.string().min(1).max(200),
  })
  .strict();

export const AcpAgentConfigSchema = z
  .object({
    name: z.string().min(1).max(120),
    command: z.string().min(1).max(1000),
    args: z.array(z.string().max(1000)).default([]),
  })
  .strict();

export type ProviderConfig = z.infer<typeof ProviderConfigSchema>;
export type AcpAgentConfig = z.infer<typeof AcpAgentConfigSchema>;

export const SettingsSchema = z
  .object({
    providers: z.array(ProviderConfigSchema).default([]),
    defaultProvider: z.string().min(1).optional(),
    approveDestructive: z.boolean().default(false),
    acp: z.array(AcpAgentConfigSchema).default([]),
  })
  .strict()
  .superRefine((settings, context) => {
    const ids = new Set<string>();
    settings.providers.forEach((provider, index) => {
      if (ids.has(provider.id)) {
        context.addIssue({ code: z.ZodIssueCode.custom, path: ['providers', index, 'id'], message: 'provider ids must be unique' });
      }
      ids.add(provider.id);
    });
    if (settings.defaultProvider !== undefined && !ids.has(settings.defaultProvider)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['defaultProvider'], message: 'the default provider is not configured' });
    }
  });

export type Settings = z.infer<typeof SettingsSchema>;

export const DEFAULT_SETTINGS: Settings = { providers: [], approveDestructive: false, acp: [] };

function invalid(error: z.ZodError): MintditError {
  return new MintditError(
    'INVALID_ARGS',
    `Invalid agent settings: ${error.issues.map((issue) => `${issue.path.join('.') || '(root)'} ${issue.message}`).join('; ')}`,
    { issues: error.issues },
  );
}

function parse(value: unknown): Settings {
  const result = SettingsSchema.safeParse(value);
  if (!result.success) throw invalid(result.error);
  return result.data;
}

export async function loadSettings(path: string): Promise<Settings> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { ...DEFAULT_SETTINGS, providers: [], acp: [] };
    throw new MintditError('IO_FAILED', `Could not read ${path}: ${(error as Error).message}`, { path });
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new MintditError('INVALID_ARGS', `The agent settings at ${path} are not JSON: ${(error as Error).message}`, { path });
  }
  return parse(value);
}

export async function saveSettings(path: string, settings: Settings): Promise<void> {
  const checked = parse(settings);
  await mkdir(dirname(path), { recursive: true });
  const temporary = join(dirname(path), `.${process.pid}-${Date.now()}.settings.tmp`);
  await writeFile(temporary, `${JSON.stringify(checked, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  await rename(temporary, path);
}
