import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { ProjectStore } from '@xuemint/core';
import { timelineOf, type ToolDefinition, type ToolResult } from '@xuemint/mcp';
import { inspectFilm, safeWavName, synthesizeScore, type ScoreCue, type ScoreKey, type ScoreMood } from '@xuemint/render';
import { XuemintError } from '@xuemint/schema';

export type CraftToolDeps = {
  /** The one project this chat may touch; the caller has already checked the directory. */
  storeFor(given: string): Promise<ProjectStore>;
};

const CUE_SCHEMA = z
  .object({
    at: z.number().finite().nonnegative().describe('When the cue lands, in seconds on the film clock.'),
    kind: z
      .enum(['hit', 'whoosh', 'click', 'type', 'chime', 'riser', 'drop'])
      .describe('Sound kind: hit/drop for cuts and reveals, whoosh for camera moves, click/type for UI interactions, chime for confirmations, riser for build-ups leading into `at`.'),
    gain: z.number().finite().gt(0).max(2).optional().describe('Relative loudness, 0.2 to 1.5; defaults to 1.'),
  })
  .strict();

const SCORE_SCHEMA = z
  .object({
    project: z.string().min(1).describe('Project directory: absolute, or relative to the studio root.'),
    duration: z.number().finite().min(2).max(120).describe('Total length of the score in seconds, matching the film.'),
    bpm: z.number().finite().min(60).max(180).optional().describe('Tempo in beats per minute; defaults to 118.'),
    key: z.enum(['C', 'D', 'Eb', 'E', 'F', 'G', 'A', 'Bb']).optional().describe('Musical key; defaults to C.'),
    mood: z
      .enum(['warm-pulse', 'crisp-minimal', 'cinematic-swell', 'kinetic-groove'])
      .optional()
      .describe('Musical texture and groove; defaults to warm-pulse.'),
    cues: z
      .array(CUE_SCHEMA)
      .max(120)
      .optional()
      .describe('Frame-synced sound cues (hits, whooshes, clicks, typing taps, chimes, risers) placed on the same clock as the picture.'),
    name: z.string().min(1).max(80).optional().describe('Output file name, for example score.wav. Defaults to score.wav.'),
    stage: z
      .boolean()
      .optional()
      .describe('Also copy into motion/public/audio/ so a Remotion scene can play it with staticFile("audio/..."). Defaults to true.'),
  })
  .strict();

const INSPECT_SCHEMA = z
  .object({
    project: z.string().min(1).describe('Project directory: absolute, or relative to the studio root.'),
    file: z
      .string()
      .min(1)
      .max(240)
      .describe('Rendered video file relative to the project, for example out/film.mp4 or motion/out/promo.mp4.'),
    times: z
      .array(z.number().finite().nonnegative())
      .min(1)
      .max(12)
      .optional()
      .describe('Timestamps in seconds to inspect. Omit to check first frame, last frame, and evenly spaced interior frames.'),
    sheetPath: z
      .string()
      .min(1)
      .max(300)
      .optional()
      .describe('Where to write the contact sheet PNG, relative to the project directory; defaults to out/inspect-sheet.png.'),
  })
  .strict();

export type { ScoreCue };

function failure(error: unknown): ToolResult {
  if (error instanceof XuemintError) {
    return { ok: false, code: error.code, message: error.message, details: error.details };
  }
  return { ok: false, code: 'IO_FAILED', message: error instanceof Error ? error.message : String(error) };
}

export { synthesizeScore };

/**
 * Craft tools for making and verifying studio-grade motion films:
 * - `motion_score`: sample-accurate stereo music + foley cues on the same clock as the picture.
 * - `film_inspect`: decode check, frame luma/contrast/blank detection, contact sheet, and audio LUFS/true-peak headroom check.
 */
export function craftTools(deps: CraftToolDeps): ToolDefinition[] {
  const scoreTool: ToolDefinition = {
    name: 'motion_score',
    title: 'motion.score',
    description:
      'Synthesize a broadcast-headroom stereo WAV score (musical bed plus frame-synced foley cues like hit, whoosh, click, type, chime, riser, drop), import it into the project media library, and optionally stage it to motion/public/audio/ for Remotion <Audio src={staticFile(...)} />.',
    inputSchema: SCORE_SCHEMA,
    annotations: { title: 'motion.score', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run(args) {
      try {
        const parsed = SCORE_SCHEMA.parse(args);
        const store = await deps.storeFor(parsed.project);
        const fileName = safeWavName(parsed.name);
        const { wav, peakDbfs, rmsDbfs } = synthesizeScore({
          duration: parsed.duration,
          bpm: parsed.bpm ?? 118,
          key: (parsed.key ?? 'C') as ScoreKey,
          mood: (parsed.mood ?? 'warm-pulse') as ScoreMood,
          cues: (parsed.cues ?? []) as ScoreCue[],
        });

        const assetsDir = join(store.dir, 'assets');
        await mkdir(assetsDir, { recursive: true });
        const temporary = join(assetsDir, `score-${randomUUID()}.wav`);
        await writeFile(temporary, wav);

        let asset;
        try {
          asset = await store.importAsset(temporary, { kind: 'chat', name: 'studio' });
        } finally {
          await rm(temporary, { force: true }).catch(() => undefined);
        }

        let publicPath: string | null = null;
        if (parsed.stage !== false) {
          const audioDir = join(store.dir, 'motion', 'public', 'audio');
          await mkdir(audioDir, { recursive: true });
          await copyFile(join(store.dir, asset.path), join(audioDir, fileName));
          publicPath = `audio/${fileName}`;
        }

        const after = store.read();
        return {
          ok: true,
          revision: after.revision,
          data: {
            assetId: asset.id,
            publicPath,
            duration: parsed.duration,
            bpm: parsed.bpm ?? 118,
            key: parsed.key ?? 'C',
            mood: parsed.mood ?? 'warm-pulse',
            cueCount: parsed.cues?.length ?? 0,
            peakDbfs,
            rmsDbfs,
            timeline: timelineOf(after),
          },
        };
      } catch (error) {
        return failure(error);
      }
    },
  };

  const inspectTool: ToolDefinition = {
    name: 'film_inspect',
    title: 'film.inspect',
    description:
      'Inspect a rendered video file by measurement and frame sampling: confirms clean decode, checks duration/size/fps, measures per-frame brightness/contrast to catch blank or frozen frames (including frame 1 and the last frame), measures audio loudness (LUFS) and true peak headroom (dBTP), and writes a contact sheet PNG (out/inspect-sheet.png unless sheetPath says otherwise). A read of the project; nothing changes.',
    inputSchema: INSPECT_SCHEMA,
    annotations: { title: 'film.inspect', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async run(args) {
      try {
        const parsed = INSPECT_SCHEMA.parse(args);
        const store = await deps.storeFor(parsed.project);
        const root = resolve(store.dir);
        const target = resolve(root, parsed.file);
        if (target !== root && !target.startsWith(root + sep)) {
          throw new XuemintError('INVALID_ARGS', `File "${parsed.file}" must stay inside the project directory.`, {
            file: parsed.file,
          });
        }

        const sheetRel = parsed.sheetPath ?? 'out/inspect-sheet.png';
        const sheetTarget = resolve(root, sheetRel);
        if (sheetTarget !== root && !sheetTarget.startsWith(root + sep)) {
          throw new XuemintError('INVALID_ARGS', `sheetPath "${sheetRel}" must stay inside the project directory.`, {
            sheetPath: sheetRel,
          });
        }
        const report = await inspectFilm({
          file: target,
          ...(parsed.times === undefined ? {} : { times: parsed.times }),
          sheetPath: sheetTarget,
        });

        const project = store.read();
        return {
          ok: true,
          revision: project.revision,
          data: {
            file: parsed.file,
            decodeOk: report.decodeOk,
            duration: report.duration,
            width: report.width,
            height: report.height,
            fps: report.fps,
            videoCodec: report.videoCodec,
            audioCodec: report.audioCodec,
            audio: report.audio,
            frames: report.frames,
            sheetPath: report.sheetPath === null ? null : relative(root, sheetTarget).split(sep).join('/'),
            warnings: report.warnings,
          },
        };
      } catch (error) {
        return failure(error);
      }
    },
  };

  return [scoreTool, inspectTool];
}
