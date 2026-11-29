import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ServerResponse } from 'node:http';
import { MintditError } from '@mintdit/schema';
import { fileSecrets, loadSettings, synthesizeSpeech, type SpeechAudio, type SpeechConfig, type SpeechRequest } from '@mintdit/agent';
import type { ProjectStore } from '@mintdit/core';
import { z } from 'zod';
import { sendJson } from '../body.js';
import type { Router } from '../router.js';

export type SpeechSynthesizer = (config: SpeechConfig, request: SpeechRequest) => Promise<SpeechAudio>;

const VOICE_BODY = z
  .object({
    text: z.string().trim().min(1).max(4096),
    voice: z.string().trim().min(1).max(80),
    confirm: z.literal(true),
  })
  .strict();

export type GenerateOptions = {
  settingsPath: string;
  secretsPath: string;
  projectDir: (dir: string) => Promise<string>;
  openStore: (dir: string) => Promise<ProjectStore>;
  speak?: SpeechSynthesizer;
};

function invalid(error: z.ZodError): MintditError {
  return new MintditError('INVALID_ARGS', error.issues.map((issue) => issue.message).join('; '), { issues: error.issues });
}

async function voiceOver(options: GenerateOptions, dir: string, input: unknown, res: ServerResponse): Promise<void> {
  const parsed = VOICE_BODY.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error);
  /* Open the project before spending: a bad directory must never reach the provider. */
  const store = await options.openStore(dir);
  const projectDir = await options.projectDir(dir);
  const settings = await loadSettings(options.settingsPath);
  const provider = settings.providers.find((candidate) => candidate.id === settings.defaultProvider && candidate.kind === 'openai')
    ?? settings.providers.find((candidate) => candidate.kind === 'openai');
  if (provider === undefined) {
    throw new MintditError('PROVIDER_MISSING', 'Add an OpenAI-compatible provider before generating a voice-over.', { dir });
  }
  const apiKey = await fileSecrets(options.secretsPath).get(provider.secretRef);
  if (apiKey === undefined) {
    throw new MintditError('PROVIDER_MISSING', `The provider "${provider.label}" has no saved API key.`, { provider: provider.id });
  }

  const speak = options.speak ?? synthesizeSpeech;
  const audio = await speak({ baseUrl: provider.baseUrl, apiKey }, { text: parsed.data.text, voice: parsed.data.voice });
  const assets = join(projectDir, 'assets');
  await mkdir(assets, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const temporary = join(assets, `voice-${stamp}.mp3`);
  await writeFile(temporary, audio.bytes, { flag: 'wx', mode: 0o600 });
  try {
    const asset = await store.importAsset(temporary, { kind: 'user', name: 'voice-over' });
    sendJson(res, 201, { asset });
  } finally {
    await rm(temporary, { force: true });
  }
}

export function addGenerateRoutes(router: Router, options: GenerateOptions): void {
  router.add('POST', '/api/projects/:dir/generate/voice', async ({ res, params, body }) => {
    await voiceOver(options, params.dir!, await body(), res);
  });
}
