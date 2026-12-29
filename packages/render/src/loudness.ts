import { spawn } from 'node:child_process';
import { XuemintError } from '@xuemint/schema';
import { resolveFfmpeg } from './ffmpeg.js';

/**
 * Loudness measurement and normalisation plans: measure a clip's played window with FFmpeg's
 * EBU R128 meter (integrated LUFS and true peak), then work out the gain that brings it to an
 * absolute target or matches a reference clip, capped by the +12 dB authoring ceiling and a
 * -1.5 dBFS true-peak ceiling.
 *
 * Ported from HyperFrames' `studio-server/src/helpers/loudness.ts` and `audioGain.ts`
 * (Apache-2.0, see THIRD_PARTY_NOTICES.md).
 */

export interface LoudnessMeasurement {
  integratedLufs: number;
  truePeakDbfs: number;
}

export interface NormalizationTrack extends LoudnessMeasurement {
  id: string;
  volume: number;
}

export type LoudnessLimit = 'gain-ceiling' | 'true-peak';

export interface AudioNormalizationPlan {
  referenceId: string;
  targetId: string;
  referenceLufs: number;
  targetLufs: number;
  previousVolume: number;
  volume: number;
  gainDb: number;
  changeDb: number;
  projectedLufs: number;
  projectedTruePeakDbfs: number;
  limitedBy: LoudnessLimit | null;
}

export interface AbsoluteLoudnessPlan {
  targetId: string;
  targetLufs: number;
  sourceLufs: number;
  previousVolume: number;
  volume: number;
  gainDb: number;
  changeDb: number;
  projectedLufs: number;
  projectedTruePeakDbfs: number;
  limitedBy: LoudnessLimit | null;
}

export type AbsoluteOutcome = 'matched' | 'held' | 'change';

/** Authoring gain ceiling in dB (clip volume 4 = +12.04 dB). */
export const MAX_AUDIO_GAIN_DB = 12;
export const DEFAULT_TARGET_LUFS = -16;
export const NORMALIZE_TRUE_PEAK_CEILING_DBFS = -1.5;
/** EBU R128's absolute gate: a window this quiet has no integrated loudness to match. */
const SILENCE_LUFS = -70;

export type MeasureLoudnessOptions = {
  /** Window start on the source clock, in seconds. */
  start?: number;
  /** Window end on the source clock, in seconds. */
  end?: number;
  ffmpegPath?: string;
};

/** Parse FFmpeg's final EBU R128 summary, not its per-window log lines. */
export function parseEbur128Summary(stderr: string): LoudnessMeasurement {
  const summaryAt = stderr.lastIndexOf('Summary:');
  const summary = summaryAt >= 0 ? stderr.slice(summaryAt) : '';
  const integrated = summary.match(/\bI:\s*(-?\d+(?:\.\d+)?)\s+LUFS\b/);
  const peak = summary.match(/\bPeak:\s*(-?\d+(?:\.\d+)?)\s+dBFS\b/);
  const integratedLufs = Number(integrated?.[1]);
  const truePeakDbfs = Number(peak?.[1]);
  if (!Number.isFinite(integratedLufs)) {
    throw new XuemintError('INVALID_ARGS', 'FFmpeg did not report integrated loudness for this audio stream', {});
  }
  if (!Number.isFinite(truePeakDbfs)) {
    throw new XuemintError('INVALID_ARGS', 'FFmpeg did not report true peak for this audio stream', {});
  }
  return { integratedLufs, truePeakDbfs };
}

export function gainDb(volume: number): number {
  return volume > 0 ? 20 * Math.log10(volume) : Number.NEGATIVE_INFINITY;
}

/** FFmpeg arguments that measure exactly the window played: -ss/-t go before -i as input options. */
export function loudnessMeasureArgs(file: string, options: MeasureLoudnessOptions = {}): string[] {
  const args = ['-hide_banner', '-nostats'];
  const start = Math.max(0, options.start ?? 0);
  if (start > 0) args.push('-ss', String(start));
  if (options.end !== undefined && options.end > start) args.push('-t', String(options.end - start));
  args.push('-i', file, '-vn', '-af', 'ebur128=peak=true:dualmono=true', '-f', 'null', '-');
  return args;
}

/** Measure the integrated loudness (LUFS) and true peak (dBFS) of a file or window. */
export function measureLoudness(file: string, options: MeasureLoudnessOptions = {}): Promise<LoudnessMeasurement> {
  return new Promise((resolvePromise, reject) => {
    resolveFfmpeg()
      .then(({ ffmpeg }) => {
        const bin = options.ffmpegPath ?? ffmpeg;
        const child = spawn(bin, loudnessMeasureArgs(file, options), { stdio: ['ignore', 'ignore', 'pipe'] });
        const err: Buffer[] = [];
        child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
        child.on('error', (error) =>
          reject(new XuemintError('FFMPEG_MISSING', `Could not start ffmpeg at "${bin}".`, { bin, cause: String(error) })),
        );
        child.on('close', (code) => {
          const stderr = Buffer.concat(err).toString('utf8');
          if (code !== 0) {
            reject(new XuemintError('ASSET_UNREADABLE', `ffmpeg could not measure loudness of ${file}.`, { file, stderr: stderr.trim() }));
            return;
          }
          try {
            resolvePromise(parseEbur128Summary(stderr));
          } catch (error) {
            reject(error);
          }
        });
      })
      .catch(reject);
  });
}

/** The most of `wantedGainDb` under both ceilings and the limit that stopped it; never cuts a gain asked to rise. */
function fittedGain(wantedGainDb: number, truePeakDbfs: number, previousGainDb: number): { appliedGainDb: number; limitedBy: LoudnessLimit | null } {
  const limits: Array<[LoudnessLimit | null, number]> = [
    [null, wantedGainDb],
    ['gain-ceiling', MAX_AUDIO_GAIN_DB],
    ['true-peak', NORMALIZE_TRUE_PEAK_CEILING_DBFS - truePeakDbfs],
  ];
  const [limitedBy, limitedGainDb] = limits.reduce((lowest, candidate) => (candidate[1] < lowest[1] - 1e-9 ? candidate : lowest));
  const appliedGainDb = wantedGainDb > previousGainDb ? Math.max(limitedGainDb, previousGainDb) : limitedGainDb;
  return { appliedGainDb, limitedBy };
}

/** The target's gain that matches the reference's played loudness; past a ceiling it stops as fittedGain does. */
export function audioNormalizationPlan(referenceTrack: NormalizationTrack, targetTrack: NormalizationTrack): AudioNormalizationPlan {
  if (!(referenceTrack.volume > 0) || !(targetTrack.volume > 0)) {
    throw new XuemintError('INVALID_ARGS', 'Muted audio cannot be used for loudness matching', {});
  }
  const referenceLufs = referenceTrack.integratedLufs + gainDb(referenceTrack.volume);
  const targetLufs = targetTrack.integratedLufs + gainDb(targetTrack.volume);
  const previousGainDb = gainDb(targetTrack.volume);
  const { appliedGainDb, limitedBy } = fittedGain(referenceLufs - targetTrack.integratedLufs, targetTrack.truePeakDbfs, previousGainDb);
  return {
    referenceId: referenceTrack.id,
    targetId: targetTrack.id,
    referenceLufs,
    targetLufs,
    previousVolume: targetTrack.volume,
    volume: 10 ** (appliedGainDb / 20),
    gainDb: appliedGainDb,
    changeDb: appliedGainDb - previousGainDb,
    projectedLufs: targetTrack.integratedLufs + appliedGainDb,
    projectedTruePeakDbfs: targetTrack.truePeakDbfs + appliedGainDb,
    limitedBy,
  };
}

/** The authored gain that brings one clip's played window to an absolute loudness, within both ceilings. */
export function absoluteLoudnessPlan(track: NormalizationTrack, targetLufs: number = DEFAULT_TARGET_LUFS): AbsoluteLoudnessPlan {
  if (track.integratedLufs <= SILENCE_LUFS) {
    throw new XuemintError('INVALID_ARGS', `#${track.id} is silent in the played window; there is nothing to normalize`, { clipId: track.id });
  }
  const previousGainDb = track.volume > 0 ? gainDb(track.volume) : 0;
  const { appliedGainDb, limitedBy } = fittedGain(targetLufs - track.integratedLufs, track.truePeakDbfs, previousGainDb);
  return {
    targetId: track.id,
    targetLufs,
    sourceLufs: track.integratedLufs,
    previousVolume: track.volume,
    volume: 10 ** (appliedGainDb / 20),
    gainDb: appliedGainDb,
    changeDb: appliedGainDb - previousGainDb,
    projectedLufs: track.integratedLufs + appliedGainDb,
    projectedTruePeakDbfs: track.truePeakDbfs + appliedGainDb,
    limitedBy,
  };
}

export function absoluteOutcome(plan: AbsoluteLoudnessPlan, tolerance: number): AbsoluteOutcome {
  if (Math.abs(plan.changeDb) > tolerance) return 'change';
  return Math.abs(plan.projectedLufs - plan.targetLufs) <= tolerance ? 'matched' : 'held';
}
