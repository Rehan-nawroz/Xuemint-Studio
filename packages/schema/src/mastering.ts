/**
 * Mastering: how a render's final mix is levelled. A loudness target normalises the integrated
 * loudness, a true-peak ceiling limits the peaks, a loudness-range target shapes the dynamics and a
 * master gain trims the finished mix. A true-peak ceiling above 0 dBTP asks for a deliberately
 * clipped master: the mix is hard-clipped at full scale and the decoded peaks sit above 0 dBFS.
 * The schema holds the ranges and defaults so every surface (export panel, MCP, CLI, prompt) agrees.
 */

import { CompressorSchema, isNeutralCompressor, type Compressor } from './audio.js';

export const LOUDNESS_RANGE = { min: -70, max: 0 } as const;
/** True-peak ceiling in dBTP; values above 0 request a hard-clipped hot master. */
export const TRUE_PEAK_RANGE = { min: -9, max: 6 } as const;
export const MASTER_GAIN_RANGE = { min: -40, max: 24 } as const;
/** Long-term loudness range (LRA) target in LU. */
export const LRA_RANGE = { min: 0, max: 30 } as const;

/** The ceiling a loudness target or a gain trim implies when none was named. */
export const DEFAULT_TRUE_PEAK = -1.5;

export type MasteringInput = {
  /** Integrated loudness target in LUFS; omitted keeps the mix's own loudness. */
  loudness?: number;
  /** True-peak ceiling in dBTP; defaults to -1.5 when a loudness target or gain trim is set. Above 0 clips. */
  truePeak?: number;
  /** Final trim in dB after normalisation; 0 leaves the level alone. */
  masterGain?: number;
  /** Long-term loudness range target (LRA) in LU; omitted leaves the mix's dynamics alone. */
  loudnessRange?: number;
  /** Master-bus compressor (A18): a downward compressor on the finished mix before the gain and limiter; omitted or ratio 1 leaves the mix alone. */
  compressor?: Compressor | null;
};

export type ResolvedMastering = {
  loudness: number | null;
  truePeak: number | null;
  masterGain: number;
  loudnessRange: number | null;
  compressor: Compressor | null;
};

function outOfRange(value: number, range: { min: number; max: number }): boolean {
  return !Number.isFinite(value) || value < range.min || value > range.max;
}

/** A plain-language problem with a mastering request, or null when it can be rendered. */
export function masteringProblem(input: MasteringInput): string | null {
  if (input.loudness !== undefined && outOfRange(input.loudness, LOUDNESS_RANGE)) {
    return `Loudness must be between ${LOUDNESS_RANGE.min} and ${LOUDNESS_RANGE.max} LUFS.`;
  }
  if (input.truePeak !== undefined && outOfRange(input.truePeak, TRUE_PEAK_RANGE)) {
    return `True peak must be between ${TRUE_PEAK_RANGE.min} and ${TRUE_PEAK_RANGE.max} dBTP.`;
  }
  if (input.masterGain !== undefined && outOfRange(input.masterGain, MASTER_GAIN_RANGE)) {
    return `Master gain must be between ${MASTER_GAIN_RANGE.min} and ${MASTER_GAIN_RANGE.max} dB.`;
  }
  if (input.loudnessRange !== undefined && outOfRange(input.loudnessRange, LRA_RANGE)) {
    return `Loudness range must be between ${LRA_RANGE.min} and ${LRA_RANGE.max} LU.`;
  }
  if (input.compressor !== undefined && input.compressor !== null) {
    const parsed = CompressorSchema.safeParse(input.compressor);
    if (!parsed.success) {
      return `Master compressor: ${parsed.error.issues.map((issue) => `${issue.path.join('.') || 'value'} ${issue.message}`).join('; ')}`;
    }
  }
  return null;
}

/** Fill the defaults: a loudness target, a range target or a gain trim always gets a protective peak ceiling. */
export function resolveMastering(input: MasteringInput): ResolvedMastering {
  const loudness = input.loudness ?? null;
  const masterGain = input.masterGain ?? 0;
  const loudnessRange = input.loudnessRange ?? null;
  const compressor = input.compressor === undefined || input.compressor === null ? null : CompressorSchema.parse(input.compressor);
  const implied = loudness !== null || masterGain !== 0 || loudnessRange !== null || !isNeutralCompressor(compressor);
  return {
    loudness,
    truePeak: input.truePeak ?? (implied ? DEFAULT_TRUE_PEAK : null),
    masterGain,
    loudnessRange,
    compressor,
  };
}

/** True when the request changes the mix at all. */
export function masteringActive(resolved: ResolvedMastering): boolean {
  return (
    resolved.loudness !== null ||
    resolved.truePeak !== null ||
    resolved.masterGain !== 0 ||
    resolved.loudnessRange !== null ||
    !isNeutralCompressor(resolved.compressor)
  );
}
