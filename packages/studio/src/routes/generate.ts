import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import { MintditError } from '@mintdit/schema';
import {
  fileSecrets,
  generateImages,
  loadSettings,
  synthesizeSpeech,
  type GeneratedImage,
  type ImageConfig,
  type ImageRequest,
  type SpeechAudio,
  type SpeechConfig,
  type SpeechRequest,
} from '@mintdit/agent';
import type { ProjectStore } from '@mintdit/core';
import { z } from 'zod';
import { sendJson } from '../body.js';
import type { Router } from '../router.js';
import type { TaskQueue } from '../tasks.js';

export type SpeechSynthesizer = (config: SpeechConfig, request: SpeechRequest) => Promise<SpeechAudio>;
export type ImageGenerator = (config: ImageConfig, request: ImageRequest) => Promise<GeneratedImage[]>;

export { imageProvider, voiceProvider };

const VOICE_BODY = z
  .object({
    text: z.string().trim().min(1).max(4096),
    voice: z.string().trim().min(1).max(80),
    confirm: z.literal(true),
  })
  .strict();

const IMAGE_BODY = z
  .object({
    prompt: z.string().trim().min(1).max(2000),
    size: z.enum(['1024x1024', '1024x1536', '1536x1024']).default('1024x1024'),
    count: z.number().int().min(1).max(4).default(1),
    confirm: z.literal(true),
  })
  .strict();

export type GenerateOptions = {
  settingsPath: string;
  secretsPath: string;
  projectDir: (dir: string) => Promise<string>;
  openStore: (dir: string) => Promise<ProjectStore>;
  tasks: TaskQueue;
  speak?: SpeechSynthesizer;
  imagine?: ImageGenerator;
};

function invalid(error: z.ZodError): MintditError {
  return new MintditError('INVALID_ARGS', error.issues.map((issue) => issue.message).join('; '), { issues: error.issues });
}

async function voiceProvider(
  options: Pick<GenerateOptions, 'settingsPath' | 'secretsPath'>,
  dir: string,
): Promise<{ provider: Awaited<ReturnType<typeof loadSettings>>['providers'][number]; apiKey: string }> {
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
  return { provider, apiKey };
}

async function imageProvider(
  options: Pick<GenerateOptions, 'settingsPath' | 'secretsPath'>,
  dir: string,
): Promise<{ provider: Awaited<ReturnType<typeof loadSettings>>['providers'][number]; apiKey: string }> {
  const settings = await loadSettings(options.settingsPath);
  const compatible = settings.providers.filter((candidate) => candidate.kind === 'openai');
  const provider =
    compatible.find((candidate) => candidate.id === settings.defaultProvider && candidate.imageModel !== undefined) ??
    compatible.find((candidate) => candidate.imageModel !== undefined) ??
    compatible.find((candidate) => candidate.id === settings.defaultProvider) ??
    compatible[0];
  if (provider === undefined) {
    throw new MintditError('PROVIDER_MISSING', 'Add an OpenAI-compatible provider before generating an image.', { dir });
  }
  const apiKey = await fileSecrets(options.secretsPath).get(provider.secretRef);
  if (apiKey === undefined) {
    throw new MintditError('PROVIDER_MISSING', `The provider "${provider.label}" has no saved API key.`, { provider: provider.id });
  }
  return { provider, apiKey };
}

async function voiceOver(options: GenerateOptions, dir: string, input: unknown, res: ServerResponse): Promise<void> {
  const parsed = VOICE_BODY.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error);
  /* Open the project before spending: a bad directory must never reach the provider. */
  const store = await options.openStore(dir);
  const projectDir = await options.projectDir(dir);
  const { provider, apiKey } = await voiceProvider(options, dir);

  const speak = options.speak ?? synthesizeSpeech;
  const audio = await speak({ baseUrl: provider.baseUrl, apiKey, model: provider.speechModel }, { text: parsed.data.text, voice: parsed.data.voice });
  const assets = join(projectDir, 'assets');
  await mkdir(assets, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const temporary = join(assets, `voice-${stamp}${audioExtension(audio.mime)}`);
  await writeFile(temporary, audio.bytes, { flag: 'wx', mode: 0o600 });
  try {
    const asset = await store.importAsset(temporary, { kind: 'user', name: 'voice-over' });
    sendJson(res, 201, { asset });
  } finally {
    await rm(temporary, { force: true });
  }
}

/** The bytes say what they are; the file name just has to agree. */
function audioExtension(mime: string): string {
  return mime === 'audio/wav' || mime === 'audio/x-wav' ? '.wav' : '.mp3';
}

function imageExtension(mime: string): string {
  if (mime === 'image/jpeg') return '.jpg';
  if (mime === 'image/webp') return '.webp';
  return '.png';
}

async function imageGeneration(options: GenerateOptions, dir: string, input: unknown): Promise<string> {
  const parsed = IMAGE_BODY.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error);
  await options.projectDir(dir);
  /* Resolve the provider before queuing, so a missing key is an immediate answer. */
  const { provider, apiKey } = await imageProvider(options, dir);
  return options.tasks.add('image-generation', async (signal, report) => {
    const store = await options.openStore(dir);
    const projectDir = await options.projectDir(dir);
    const imagine = options.imagine ?? generateImages;
    const incoming = join(projectDir, '.mintdit', 'incoming');
    await mkdir(incoming, { recursive: true });
    const temporary: string[] = [];
    try {
      for (let index = 0; index < parsed.data.count; index += 1) {
        if (signal.aborted) throw signal.reason;
        report({ done: index, total: parsed.data.count, message: 'Generating image ' + String(index + 1) });
        const generated = await imagine(
          { baseUrl: provider.baseUrl, apiKey, model: provider.imageModel ?? provider.model },
          { prompt: parsed.data.prompt, size: parsed.data.size, count: 1, signal },
        );
        const image = generated[0];
        if (image === undefined) {
          throw new MintditError('PROVIDER_ERROR', 'The image provider returned no images.');
        }
        if (signal.aborted) throw signal.reason;
        const path = join(incoming, `image-${randomUUID()}${imageExtension(image.mime)}`);
        await writeFile(path, image.bytes, { flag: 'wx', mode: 0o600 });
        temporary.push(path);
        report({ done: index + 1, total: parsed.data.count, message: 'Preparing asset' });
      }
      const assets = [];
      for (const path of temporary) {
        if (signal.aborted) throw signal.reason;
        assets.push(
          await store.importAsset(path, { kind: 'user', name: 'image-generation' }, {
            origin: 'generated',
            credit: `${provider.label} image generation`,
          }),
        );
      }
      return { assets };
    } finally {
      await Promise.all(temporary.map((path) => rm(path, { force: true })));
    }
  }).id;
}

export function addGenerateRoutes(router: Router, options: GenerateOptions): void {
  router.add('POST', '/api/projects/:dir/generate/voice', async ({ res, params, body }) => {
    await voiceOver(options, params.dir!, await body(), res);
  });
  router.add('POST', '/api/projects/:dir/generate/image', async ({ res, params, body }) => {
    const taskId = await imageGeneration(options, params.dir!, await body());
    sendJson(res, 202, { taskId });
  });
}
