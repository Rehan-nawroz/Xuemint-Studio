import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { generateImages, synthesizeSpeech } from '@mintdit/agent';
import type { ProjectStore } from '@mintdit/core';
import { timelineOf, type ToolDefinition, type ToolResult } from '@mintdit/mcp';
import { MintditError } from '@mintdit/schema';
import { imageProvider, voiceProvider, type ImageGenerator, type SpeechSynthesizer } from '../routes/generate.js';

export type GenerateToolDeps = {
  settingsPath: string;
  secretsPath: string;
  /** The one project this chat may touch; the caller has already checked the directory. */
  storeFor(given: string): Promise<ProjectStore>;
  speak?: SpeechSynthesizer;
  imagine?: ImageGenerator;
};

function failure(error: unknown): ToolResult {
  if (error instanceof MintditError) {
    return { ok: false, code: error.code, message: error.message, details: error.details };
  }
  return { ok: false, code: 'IO_FAILED', message: error instanceof Error ? error.message : String(error) };
}

function imageExtension(mime: string): string {
  if (mime === 'image/jpeg') return '.jpg';
  if (mime === 'image/webp') return '.webp';
  return '.png';
}

const VOICE = z
  .object({
    project: z.string().min(1).describe('Project directory: absolute, or relative to the studio root.'),
    text: z.string().trim().min(1).max(4096).describe('What the voice says, in words.'),
    voice: z.string().trim().min(1).max(80).describe('The voice to speak with, for example alloy or nova.'),
    start: z
      .number()
      .finite()
      .nonnegative()
      .optional()
      .describe('Where the voice-over begins on the timeline, in seconds. Omit to only record the asset.'),
    trackId: z.string().min(1).optional().describe('The audio track to place it on; the first audio track is used otherwise.'),
  })
  .strict();

const IMAGE = z
  .object({
    project: z.string().min(1).describe('Project directory: absolute, or relative to the studio root.'),
    prompt: z.string().trim().min(1).max(2000).describe('What the picture shows.'),
    size: z.enum(['1024x1024', '1024x1536', '1536x1024']).optional().describe('Canvas of each picture; defaults to 1024x1024.'),
    count: z.number().int().min(1).max(4).optional().describe('How many pictures to make; defaults to 1.'),
  })
  .strict();

/**
 * Media the person asked to hear or see: the provider makes it, the project stores it as an
 * asset, and the same clip tools place it like any other media. They are marked destructive so
 * a turn cannot spend on generation without the approval settings saying so.
 */
export function generateTools(deps: GenerateToolDeps): ToolDefinition[] {
  const voiceOver: ToolDefinition = {
    name: 'voice_over',
    title: 'voice.over',
    description:
      'Record a spoken voice-over as an audio asset, and optionally place it on the timeline. Place it yourself with clip.add when no start is given.',
    inputSchema: VOICE,
    annotations: { title: 'voice.over', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    async run(args) {
      try {
        const parsed = VOICE.parse(args);
        const store = await deps.storeFor(parsed.project);
        const { provider, apiKey } = await voiceProvider({ settingsPath: deps.settingsPath, secretsPath: deps.secretsPath }, parsed.project);
        const speak = deps.speak ?? synthesizeSpeech;
        const audio = await speak({ baseUrl: provider.baseUrl, apiKey, model: provider.speechModel }, { text: parsed.text, voice: parsed.voice });
        const assets = join(store.dir, 'assets');
        await mkdir(assets, { recursive: true });
        const extension = audio.mime === 'audio/wav' || audio.mime === 'audio/x-wav' ? '.wav' : '.mp3';
        const temporary = join(assets, `voice-${randomUUID()}${extension}`);
        await writeFile(temporary, audio.bytes, { flag: 'wx', mode: 0o600 });
        let asset;
        try {
          asset = await store.importAsset(temporary, { kind: 'user', name: 'voice-over' });
        } finally {
          await rm(temporary, { force: true });
        }
        let revision = store.read().revision;
        if (parsed.start !== undefined) {
          const current = store.read();
          const trackId = parsed.trackId ?? current.tracks.find((track) => track.kind === 'audio')?.id;
          if (trackId === undefined) {
            throw new MintditError('TRACK_NOT_FOUND', 'This film has no audio track yet; add one with track.add, then place the voice-over.', {});
          }
          const outcome = await store.apply({
            ops: [{ op: 'clip.add', args: { trackId, assetId: asset.id, start: parsed.start, duration: asset.duration } }],
            author: { kind: 'chat', name: 'studio' },
          });
          revision = outcome.project.revision;
          return {
            ok: true,
            revision,
            data: { assetId: asset.id, duration: asset.duration, timeline: timelineOf(outcome.project) },
          };
        }
        return { ok: true, revision, data: { assetId: asset.id, duration: asset.duration, timeline: timelineOf(store.read()) } };
      } catch (error) {
        return failure(error);
      }
    },
  };

  const imageGenerate: ToolDefinition = {
    name: 'image_generate',
    title: 'image.generate',
    description:
      'Draw picture assets from a description. They arrive in the media pool; place one with clip.add when the person wants it on screen.',
    inputSchema: IMAGE,
    annotations: { title: 'image.generate', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    async run(args) {
      try {
        const parsed = IMAGE.parse(args);
        const store = await deps.storeFor(parsed.project);
        const { provider, apiKey } = await imageProvider({ settingsPath: deps.settingsPath, secretsPath: deps.secretsPath }, parsed.project);
        const imagine = deps.imagine ?? generateImages;
        const incoming = join(store.dir, '.mintdit', 'incoming');
        await mkdir(incoming, { recursive: true });
        const made: string[] = [];
        try {
          const count = parsed.count ?? 1;
          for (let index = 0; index < count; index += 1) {
            const generated = await imagine(
              { baseUrl: provider.baseUrl, apiKey, model: provider.imageModel ?? provider.model },
              { prompt: parsed.prompt, size: parsed.size ?? '1024x1024', count: 1 },
            );
            const image = generated[0];
            if (image === undefined) throw new MintditError('PROVIDER_ERROR', 'The image provider returned no pictures.');
            const path = join(incoming, `image-${randomUUID()}${imageExtension(image.mime)}`);
            await writeFile(path, image.bytes, { flag: 'wx', mode: 0o600 });
            made.push(path);
          }
          const assetIds: string[] = [];
          for (const path of made) {
            const asset = await store.importAsset(path, { kind: 'user', name: 'image-generation' }, {
              origin: 'generated',
              credit: `${provider.label} image generation`,
            });
            assetIds.push(asset.id);
          }
          return {
            ok: true,
            revision: store.read().revision,
            data: { assetIds, timeline: timelineOf(store.read()) },
          };
        } finally {
          await Promise.all(made.map((path) => rm(path, { force: true })));
        }
      } catch (error) {
        return failure(error);
      }
    },
  };

  return [voiceOver, imageGenerate];
}