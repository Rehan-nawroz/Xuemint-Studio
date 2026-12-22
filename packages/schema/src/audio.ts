import { z } from 'zod';

/** Gain limits for one EQ band, in dB. */
export const EQ_GAIN_RANGE = { min: -24, max: 24 } as const;

/** Pitch shift limits, in semitones (±12 is one octave either way). */
export const PITCH_RANGE = { min: -12, max: 12 } as const;

/** Limits for the ducking controls (amount in dB, times in ms, threshold in dB). */
export const DUCK_RANGES = {
  amount: { min: 0, max: 24 },
  attack: { min: 1, max: 2000 },
  release: { min: 10, max: 5000 },
  threshold: { min: -60, max: 0 },
} as const;

/**
 * Three-band tone control on a clip's sound: low shelf, peaking mid and high shelf.
 * Gains are dB (0 keeps the band alone); the Hz fields place each band.
 */
export const AudioEqSchema = z
  .object({
    low: z.number().finite().min(EQ_GAIN_RANGE.min).max(EQ_GAIN_RANGE.max).default(0),
    mid: z.number().finite().min(EQ_GAIN_RANGE.min).max(EQ_GAIN_RANGE.max).default(0),
    high: z.number().finite().min(EQ_GAIN_RANGE.min).max(EQ_GAIN_RANGE.max).default(0),
    lowHz: z.number().finite().min(20).max(2000).default(120),
    midHz: z.number().finite().min(100).max(12000).default(1000),
    highHz: z.number().finite().min(1000).max(20000).default(6000),
  })
  .strict();

export type AudioEq = z.infer<typeof AudioEqSchema>;

export const AUDIO_EQ_NONE: AudioEq = {
  low: 0,
  mid: 0,
  high: 0,
  lowHz: 120,
  midHz: 1000,
  highHz: 6000,
};

/** True when every gain is 0 dB, so the sound passes untouched. */
export function isNeutralEq(eq: AudioEq | null | undefined): boolean {
  return !eq || (eq.low === 0 && eq.mid === 0 && eq.high === 0);
}

/**
 * Ducking: drop this clip's sound while another track (`by`) plays. The renderer mixes the
 * trigger track into a key signal and runs a sidechain compressor on the clip; `amount` is the
 * depth in dB the clip drops for a voice about 18 dB above `threshold` (louder keys duck more).
 */
export const DuckSchema = z
  .object({
    by: z.string().min(1),
    amount: z.number().finite().min(DUCK_RANGES.amount.min).max(DUCK_RANGES.amount.max).default(12),
    attack: z.number().finite().min(DUCK_RANGES.attack.min).max(DUCK_RANGES.attack.max).default(15),
    release: z.number().finite().min(DUCK_RANGES.release.min).max(DUCK_RANGES.release.max).default(250),
    threshold: z.number().finite().min(DUCK_RANGES.threshold.min).max(DUCK_RANGES.threshold.max).default(-30),
  })
  .strict();

export type Duck = z.infer<typeof DuckSchema>;

/**
 * The sidechain compressor ratio that turns `amount` dB into ffmpeg's threshold/ratio model.
 * ffmpeg reduces the main signal by (1 - 1/ratio) × (key level - threshold) once the key rises
 * above the threshold (measured, the knee adds about 2 dB of effective excess), so a voice
 * 18 dB above the threshold lands at about `amount` dB. Deeper requests slide the reference
 * upward toward the loudest key a 0 dBFS signal can be, capped at ffmpeg's ratio ceiling of 20.
 */
export function duckRatio(amount: number, thresholdDb: number): number {
  if (amount <= 0) return 1;
  const maxExcess = Math.max(0, -thresholdDb);
  const refExcess = Math.min(Math.max(18, amount), maxExcess);
  if (refExcess <= 0) return 20;
  const slope = amount / (refExcess + 2);
  if (slope >= 0.95) return 20;
  return Math.min(20, Math.max(1, 1 / (1 - slope)));
}
