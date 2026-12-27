import {
  AUDIO_ANALYSIS_MAX,
  AUDIO_EVENTS_MAX,
  AudioAnalysisSchema,
  AudioEnergySchema,
  XuemintError,
  audioTableProblem,
  type AudioAnalysis,
  type Project,
} from '@xuemint/schema';
import { z } from 'zod';
import { assertLinksValid, findAsset } from './lookup.js';
import { defineOp } from './registry.js';

export const audioAnalyzeArgs = z
  .object({
    assetId: z.string().min(1).describe('The asset to analyse: an audio asset or a video asset with sound.'),
    bpm: z.number().finite().min(20).max(400).nullable().optional().describe('Estimated tempo in BPM, or null when there is no steady pulse.'),
    beatInterval: z.number().finite().positive().nullable().optional().describe('Seconds between beats (60 / bpm), or null.'),
    beats: z
      .array(z.number().finite().nonnegative())
      .max(AUDIO_EVENTS_MAX)
      .optional()
      .describe('Beat times on the asset source clock, in seconds (audio_beats returns them).'),
    onsets: z
      .array(z.number().finite().nonnegative())
      .max(AUDIO_EVENTS_MAX)
      .optional()
      .describe('Onset times on the asset source clock, in seconds.'),
    energy: AudioEnergySchema.nullable()
      .optional()
      .describe('Normalised RMS envelope {start, hop, values 0..1} on the source clock; audio_beats with store: true computes it.'),
  })
  .strict();

export type AudioAnalyzeArgs = z.infer<typeof audioAnalyzeArgs>;

/**
 * Store the beat, onset and energy analysis of one asset on the project so audio-driven links
 * (source kind "audio") read it in the Stage preview and the renderer without re-running ffmpeg.
 * Replaces any earlier analysis for the asset; times stay on the asset's source clock.
 */
export const audioAnalyze = defineOp<AudioAnalyzeArgs>({
  name: 'audio.analyze',
  description:
    'Store the beat, onset and energy analysis of an asset on the project for audio-driven links (source kind "audio": feature beat, onset or energy). Replaces the earlier analysis of that asset; beats and onsets are sorted on the asset source clock. audio_beats with store: true fills it from detection.',
  schema: audioAnalyzeArgs,
  readOnly: false,
  destructive: false,
  expose: false,
  apply(project, args) {
    const asset = findAsset(project, args.assetId);
    if (asset.kind === 'image' || (asset.kind === 'video' && asset.hasAudio !== true)) {
      throw new XuemintError('INVALID_ARGS', `Asset ${asset.id} has no sound to analyse.`, { assetId: asset.id });
    }
    const parsed = AudioAnalysisSchema.safeParse({
      assetId: asset.id,
      bpm: args.bpm ?? null,
      beatInterval: args.beatInterval ?? null,
      beats: [...(args.beats ?? [])].sort((a, b) => a - b),
      onsets: [...(args.onsets ?? [])].sort((a, b) => a - b),
      energy: args.energy ?? null,
    });
    if (!parsed.success) {
      throw new XuemintError('INVALID_ARGS', `Invalid audio analysis: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`, {
        assetId: asset.id,
        issues: parsed.error.issues,
      });
    }
    const others = project.audio.filter((entry) => entry.assetId !== asset.id);
    if (others.length >= AUDIO_ANALYSIS_MAX) {
      throw new XuemintError('INVALID_ARGS', `This project already holds the maximum of ${AUDIO_ANALYSIS_MAX} audio analyses.`, {
        audio: project.audio.length,
      });
    }
    const audio: AudioAnalysis[] = [...others, parsed.data].sort((a, b) => a.assetId.localeCompare(b.assetId));
    const next: Project = { ...project, audio };
    const problem = audioTableProblem(next);
    if (problem !== null) throw new XuemintError('INVALID_ARGS', problem);
    return next;
  },
});

export const audioRemoveArgs = z.object({ assetId: z.string().min(1).describe('The asset whose stored analysis to remove.') }).strict();

export type AudioRemoveArgs = z.infer<typeof audioRemoveArgs>;

/** Remove one asset's stored analysis; refused while an audio link still reads that asset. */
export const audioRemove = defineOp<AudioRemoveArgs>({
  name: 'audio.remove',
  description: 'Remove the stored audio analysis of an asset; refused while an audio link reads a clip of that asset.',
  schema: audioRemoveArgs,
  readOnly: false,
  destructive: false,
  expose: false,
  apply(project, args) {
    if (!project.audio.some((entry) => entry.assetId === args.assetId)) {
      throw new XuemintError('AUDIO_NOT_FOUND', `Asset ${args.assetId} has no stored audio analysis.`, { assetId: args.assetId });
    }
    const next: Project = { ...project, audio: project.audio.filter((entry) => entry.assetId !== args.assetId) };
    assertLinksValid(next);
    return next;
  },
});
