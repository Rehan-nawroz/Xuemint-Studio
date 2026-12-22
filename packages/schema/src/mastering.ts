/**
 * Mastering: how a render's final mix is levelled. A loudness target normalises the integrated
 * loudness, a true-peak ceiling limits the peaks, and a master gain trims the finished mix. The
 * schema holds the ranges and defaults so every surface (export panel, MCP, CLI, prompt) agrees.
 */

export const LOUDNESS_RANGE = { min: -70, max: 0 } as const;
export const TRUE_PEAK_RANGE = { min: -9, max: 0 } as const;
export const MASTER_GAIN_RANGE = { min: -40, max: 24 } as const;

/** The ceiling a loudness target or a gain trim implies when none was named. */
export const DEFAULT_TRUE_PEAK = -1.5;

export type MasteringInput = {
  /** Integrated loudness target in LUFS; omitted keeps the mix's own loudness. */
  loudness?: number;
  /** True-peak ceiling in dBTP; defaults to -1.5 when a loudness target or gain trim is set. */
  truePeak?: number;
  /** Final trim in dB after normalisation; 0 leaves the level alone. */
  masterGain?: number;
};

export type ResolvedMastering = {
  loudness: number | null;
  truePeak: number | null;
  masterGain: number;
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
  return null;
}

/** Fill the defaults: a loudness target or a gain trim always gets a protective peak ceiling. */
export function resolveMastering(input: MasteringInput): ResolvedMastering {
  const loudness = input.loudness ?? null;
  const masterGain = input.masterGain ?? 0;
  const implied = loudness !== null || masterGain !== 0;
  return {
    loudness,
    truePeak: input.truePeak ?? (implied ? DEFAULT_TRUE_PEAK : null),
    masterGain,
  };
}

/** True when the request changes the mix at all. */
export function masteringActive(resolved: ResolvedMastering): boolean {
  return resolved.loudness !== null || resolved.truePeak !== null || resolved.masterGain !== 0;
}
