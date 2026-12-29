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

/** How many parametric bands one clip may carry, and the ranges each band accepts. */
export const MAX_EQ_BANDS = 8;

export const EQ_BAND_RANGE = {
  hz: { min: 20, max: 20000 },
  gain: { min: -24, max: 24 },
  q: { min: 0.1, max: 20 },
} as const;

export type AudioEqBandKind = 'peaking' | 'lowshelf' | 'highshelf' | 'highpass' | 'lowpass';

/**
 * One parametric EQ band on a clip's sound: a peaking filter or a shelf at `hz` with `gain`
 * in dB, or a highpass/lowpass cut at `hz` (gain unused). `q` sets the bandwidth or the
 * steepness of the cut.
 */
export const AudioEqBandSchema = z
  .object({
    kind: z.enum(['peaking', 'lowshelf', 'highshelf', 'highpass', 'lowpass']).default('peaking'),
    hz: z.number().finite().min(EQ_BAND_RANGE.hz.min).max(EQ_BAND_RANGE.hz.max),
    gain: z.number().finite().min(EQ_BAND_RANGE.gain.min).max(EQ_BAND_RANGE.gain.max).default(0),
    q: z.number().finite().min(EQ_BAND_RANGE.q.min).max(EQ_BAND_RANGE.q.max).default(1),
  })
  .strict();

export type AudioEqBand = z.infer<typeof AudioEqBandSchema>;

export const AUDIO_EQ_BANDS_NONE: AudioEqBand[] = [];

/** True when there are no bands or every band is a gain-less shelf/peak at 0 dB (cuts always act). */
export function isNeutralEqBands(bands: readonly AudioEqBand[] | null | undefined): boolean {
  if (!bands || bands.length === 0) return true;
  return bands.every((band) => (band.kind === 'highpass' || band.kind === 'lowpass' ? false : band.gain === 0));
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

/** Reverb send limits: send 0..1, decay 0.1..8 s, predelay 0..200 ms. */
export const REVERB_RANGES = {
  send: { min: 0, max: 1 },
  decay: { min: 0.1, max: 8 },
  predelay: { min: 0, max: 200 },
} as const;

/**
 * Reverb send on a clip's sound (A18): a wet tail of decaying echoes that starts after
 * `predelay` ms and rings for about `decay` seconds; `send` 0..1 sets how loud the tail sits
 * against the dry sound. A send of 0 leaves the sound untouched.
 */
export const ReverbSchema = z
  .object({
    send: z.number().finite().min(REVERB_RANGES.send.min).max(REVERB_RANGES.send.max).default(0.35),
    decay: z.number().finite().min(REVERB_RANGES.decay.min).max(REVERB_RANGES.decay.max).default(1.8),
    predelay: z.number().finite().min(REVERB_RANGES.predelay.min).max(REVERB_RANGES.predelay.max).default(20),
  })
  .strict();

export type Reverb = z.infer<typeof ReverbSchema>;

/** True when the reverb send is off (null or send 0), so the sound passes untouched. */
export function isNeutralReverb(reverb: Reverb | null | undefined): boolean {
  return !reverb || reverb.send <= 0;
}

/** Compressor limits: threshold dB, ratio, attack/release ms, makeup dB. */
export const COMPRESSOR_RANGES = {
  threshold: { min: -60, max: 0 },
  ratio: { min: 1, max: 20 },
  attack: { min: 0.01, max: 2000 },
  release: { min: 1, max: 9000 },
  makeup: { min: 0, max: 24 },
} as const;

/**
 * Per-clip compressor (A18): a downward compressor with a threshold in dB, ratio, attack and
 * release in ms and a makeup gain in dB. Ratio 1 passes the sound untouched.
 */
export const CompressorSchema = z
  .object({
    threshold: z.number().finite().min(COMPRESSOR_RANGES.threshold.min).max(COMPRESSOR_RANGES.threshold.max).default(-18),
    ratio: z.number().finite().min(COMPRESSOR_RANGES.ratio.min).max(COMPRESSOR_RANGES.ratio.max).default(4),
    attack: z.number().finite().min(COMPRESSOR_RANGES.attack.min).max(COMPRESSOR_RANGES.attack.max).default(20),
    release: z.number().finite().min(COMPRESSOR_RANGES.release.min).max(COMPRESSOR_RANGES.release.max).default(250),
    makeup: z.number().finite().min(COMPRESSOR_RANGES.makeup.min).max(COMPRESSOR_RANGES.makeup.max).default(0),
  })
  .strict();

export type Compressor = z.infer<typeof CompressorSchema>;

/** True when the compressor is off (null or ratio 1), so the sound passes untouched. */
export function isNeutralCompressor(compressor: Compressor | null | undefined): boolean {
  return !compressor || compressor.ratio <= 1;
}

/** Multiband dynamic EQ limits: crossovers in Hz, per-band threshold dB, ratio and makeup dB. */
export const MULTIBAND_RANGES = {
  lowHz: { min: 20, max: 2000 },
  highHz: { min: 1000, max: 20000 },
  threshold: { min: -60, max: 0 },
  ratio: { min: 1, max: 20 },
  makeup: { min: -12, max: 24 },
} as const;

/** One band of the multiband dynamic EQ: threshold dB, ratio and makeup dB. */
export const MultibandBandSchema = z
  .object({
    threshold: z.number().finite().min(MULTIBAND_RANGES.threshold.min).max(MULTIBAND_RANGES.threshold.max).default(-18),
    ratio: z.number().finite().min(MULTIBAND_RANGES.ratio.min).max(MULTIBAND_RANGES.ratio.max).default(3),
    makeup: z.number().finite().min(MULTIBAND_RANGES.makeup.min).max(MULTIBAND_RANGES.makeup.max).default(0),
  })
  .strict();

export type MultibandBand = z.infer<typeof MultibandBandSchema>;

const MULTIBAND_BAND_DEFAULT: MultibandBand = { threshold: -18, ratio: 3, makeup: 0 };

/**
 * Multiband dynamic EQ (A18): the sound is split at `lowHz` and `highHz` into low, mid and
 * high bands, each band gets its own compressor (threshold dB, ratio, makeup dB), and the bands
 * are summed back. A band with ratio 1 is left alone.
 */
export const MultibandSchema = z
  .object({
    lowHz: z.number().finite().min(MULTIBAND_RANGES.lowHz.min).max(MULTIBAND_RANGES.lowHz.max).default(200),
    highHz: z.number().finite().min(MULTIBAND_RANGES.highHz.min).max(MULTIBAND_RANGES.highHz.max).default(4000),
    low: MultibandBandSchema.default(MULTIBAND_BAND_DEFAULT),
    mid: MultibandBandSchema.default(MULTIBAND_BAND_DEFAULT),
    high: MultibandBandSchema.default(MULTIBAND_BAND_DEFAULT),
  })
  .strict()
  .refine((value) => value.highHz > value.lowHz, {
    message: 'Multiband highHz must be above lowHz.',
    path: ['highHz'],
  });

export type Multiband = z.infer<typeof MultibandSchema>;

/** True when every band passes untouched (null or all ratios 1). */
export function isNeutralMultiband(multiband: Multiband | null | undefined): boolean {
  if (!multiband) return true;
  return multiband.low.ratio <= 1 && multiband.mid.ratio <= 1 && multiband.high.ratio <= 1;
}

/** One-line summary of the sound extras for timeline notes, or '' when all are neutral. */
export function describeAudioFx(clip: {
  reverb?: Reverb | null;
  compressor?: Compressor | null;
  multiband?: Multiband | null;
}): string {
  const parts: string[] = [];
  if (!isNeutralReverb(clip.reverb)) parts.push(`reverb ${clip.reverb!.send}/${clip.reverb!.decay}s`);
  if (!isNeutralCompressor(clip.compressor)) parts.push(`comp ${clip.compressor!.threshold}/${clip.compressor!.ratio}`);
  if (!isNeutralMultiband(clip.multiband)) {
    const m = clip.multiband!;
    parts.push(`multiband ${m.lowHz}/${m.highHz} ${m.low.ratio}/${m.mid.ratio}/${m.high.ratio}`);
  }
  return parts.length === 0 ? '' : ` ${parts.join(' ')}`;
}

/** How many assets one project may carry an audio analysis for. */
export const AUDIO_ANALYSIS_MAX = 32;

/** How many beat or onset times one analysis may hold. */
export const AUDIO_EVENTS_MAX = 2000;

/** How many energy samples one analysis may hold; long audio widens the hop to fit. */
export const AUDIO_ENERGY_MAX = 2000;

/** Default RMS window length in seconds for the energy envelope. */
export const AUDIO_ENERGY_HOP = 0.05;

/**
 * A normalised loudness envelope on the source clock: `values[i]` is the RMS of the window
 * starting at `start + i * hop`, divided by the loudest window in the analysed span (0..1).
 */
export const AudioEnergySchema = z
  .object({
    start: z.number().finite().nonnegative().default(0),
    hop: z.number().finite().min(0.01).max(5).default(AUDIO_ENERGY_HOP),
    values: z.array(z.number().finite().min(0).max(1)).min(1).max(AUDIO_ENERGY_MAX),
  })
  .strict();

export type AudioEnergy = z.infer<typeof AudioEnergySchema>;

/**
 * Beat, onset and energy analysis of one asset, stored on the project so audio-driven links
 * evaluate identically in the Stage preview and the renderer without re-running ffmpeg.
 * Times are on the asset's source clock (seconds from the start of the file).
 */
export const AudioAnalysisSchema = z
  .object({
    assetId: z.string().min(1),
    bpm: z.number().finite().min(20).max(400).nullable().default(null),
    beatInterval: z.number().finite().positive().nullable().default(null),
    beats: z.array(z.number().finite().nonnegative()).max(AUDIO_EVENTS_MAX).default([]),
    onsets: z.array(z.number().finite().nonnegative()).max(AUDIO_EVENTS_MAX).default([]),
    energy: AudioEnergySchema.nullable().default(null),
  })
  .strict();

export type AudioAnalysis = z.infer<typeof AudioAnalysisSchema>;

export const AUDIO_NONE: AudioAnalysis[] = [];

function ascending(values: readonly number[]): boolean {
  for (let index = 1; index < values.length; index += 1) {
    if (values[index]! < values[index - 1]!) return false;
  }
  return true;
}

/** Why an audio analysis table cannot stand, or null when it can. */
export function audioTableProblem(project: {
  assets?: readonly { id: string }[];
  audio?: readonly AudioAnalysis[];
}): string | null {
  const audio = project.audio ?? [];
  if (audio.length > AUDIO_ANALYSIS_MAX) {
    return `A project may carry at most ${AUDIO_ANALYSIS_MAX} audio analyses (${audio.length} given).`;
  }
  const seen = new Set<string>();
  for (const entry of audio) {
    if (seen.has(entry.assetId)) return `Asset ${entry.assetId} has more than one audio analysis; one per asset.`;
    seen.add(entry.assetId);
    if (project.assets !== undefined && !project.assets.some((asset) => asset.id === entry.assetId)) {
      return `Audio analysis refers to asset ${entry.assetId}, which is not in this project.`;
    }
    if (!ascending(entry.beats)) return `Audio analysis for ${entry.assetId} has beats out of order.`;
    if (!ascending(entry.onsets)) return `Audio analysis for ${entry.assetId} has onsets out of order.`;
  }
  return null;
}
