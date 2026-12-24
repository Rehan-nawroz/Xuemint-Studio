/**
 * Output audio sample rate: the rate the rendered AAC stream is encoded at. The schema holds the
 * allowed rates, the default and the validation, so the renderer, Export panel, Studio route,
 * MCP tool, CLI and agent prompt all agree.
 */

/** Output rates a render accepts: the two everyday rates plus 96 kHz for hi-res masters. */
export const SAMPLE_RATES = [44100, 48000, 96000] as const;

export type SampleRate = (typeof SAMPLE_RATES)[number];

/** 48 kHz is the default: the film's own rate and the rate ffmpeg's AAC encoder expects. */
export const DEFAULT_SAMPLE_RATE: SampleRate = 48000;

/** True when `value` is one of the rates a render accepts. */
export function isSampleRate(value: unknown): value is SampleRate {
  return typeof value === 'number' && (SAMPLE_RATES as readonly number[]).includes(value);
}

/** A plain-language problem with a sample rate, or null when it can be rendered. */
export function sampleRateProblem(value: number | undefined): string | null {
  if (value === undefined) return null;
  if (!isSampleRate(value)) {
    return `Sample rate must be ${SAMPLE_RATES.slice(0, -1).join(', ')} or ${SAMPLE_RATES[SAMPLE_RATES.length - 1]} Hz.`;
  }
  return null;
}

/** The rate to render at: the requested one, or 48 kHz when none was named. */
export function resolveSampleRate(value: number | undefined): SampleRate {
  return value !== undefined && isSampleRate(value) ? value : DEFAULT_SAMPLE_RATE;
}
