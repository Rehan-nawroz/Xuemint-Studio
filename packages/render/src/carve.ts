import { spawn } from 'node:child_process';
import { XuemintError } from '@xuemint/schema';
import { resolveFfmpeg } from './ffmpeg.js';

/**
 * Voiceover carve: find the bands a voice occupies and dip a music bed there, and measure the
 * level envelope that keeps the bed under the voice. The output is ordinary clip sound
 * controls — peaking EQ bands and volume keyframes — so a carve is a set of bands and a
 * volume lane rather than a separate rendering path.
 *
 * Ported from HyperFrames' `audioCarve.ts` (Apache-2.0, see THIRD_PARTY_NOTICES.md).
 */

export type CarveNameKind = 'voice' | 'music' | 'sfx' | 'unknown';

export interface CarveSettings {
  /** Element ids of every voice track this bed makes room for. */
  sources: string[];
  /** How hard to carve, 0..1. */
  strength: number;
  /** Whether the carve is applied at all. */
  enabled: boolean;
}

export interface CarveProfile {
  /** Deepest cut applied to the strongest band. */
  maxCutDb: number;
  /** How many bands to dip. */
  bands: number;
  q: number;
  /** Weight band selection toward intelligibility rather than raw voice energy. */
  intelligibilityBias: number;
  /** How far the bed's whole level may come down to make room, in dB. */
  duckDb: number;
  /** How far under the voice the bed should sit while the voice speaks, in dB. */
  headroomDb: number;
}

export interface CarveBand {
  freq: number;
  gainDb: number;
  q: number;
}

export interface CarvePoint {
  t: number;
  v: number;
}

export interface CarveDynamics {
  /** The band this envelope drives, matching a band from `analyseCarveBands`. */
  freq: number;
  /** Gain in dB over time, in seconds from the start of the voice window. */
  points: CarvePoint[];
}

/** Third-octave centres spanning the range speech actually occupies. */
const CANDIDATE_CENTERS_HZ = [160, 250, 400, 630, 1000, 1600, 2500, 4000, 6000] as const;

const FRAME_SECONDS = 4096 / 48_000;

/** Short, deliberately dull effects. Nothing here is ever a voiceover. */
const SFX_NAME = /sfx|foley|whoosh|impact|riser|stinger|swoosh|thud|boom|click|ding|beep|ambien|room[-_ ]?tone/i;
const NOT_WORD = '(?<![a-z0-9])';
const NOT_WORD_END = '(?![a-z0-9])';
const wordish = (term: string): string => `${NOT_WORD}${term}${NOT_WORD_END}`;
/** A bed, which is the thing being carved rather than the thing carving it. */
const MUSIC_NAME = new RegExp(`music|bgm|${wordish('bed')}|soundtrack|score|${wordish('song')}|theme|instrumental|track\\d`, 'i');
/** Speech. */
const VOICE_NAME = new RegExp(
  `voice|${wordish('vo')}|${wordish('vox')}|narrat|speech|dialog|monolog|announce|${wordish('tts')}|talk|interview|podcast|recap|script`,
  'i',
);

/**
 * Classify a track from its id and filename together. Voice is tested first: a file called
 * `voiceover-music-bed.wav` is more likely the voiceover than the bed.
 */
export function classifyAudioName(...parts: readonly (string | null | undefined)[]): CarveNameKind {
  const text = parts.filter(Boolean).join(' ');
  if (VOICE_NAME.test(text)) return 'voice';
  if (SFX_NAME.test(text)) return 'sfx';
  if (MUSIC_NAME.test(text)) return 'music';
  return 'unknown';
}

export interface ClipSpan {
  start: number;
  duration?: number | null;
}

/** Do these two clips share any time at all? An unknown duration counts as unbounded. */
export function clipsOverlap(a: ClipSpan, b: ClipSpan): boolean {
  const end = (clip: ClipSpan): number =>
    typeof clip.duration === 'number' && Number.isFinite(clip.duration) ? clip.start + Math.max(0, clip.duration) : Number.POSITIVE_INFINITY;
  return a.start < end(b) && b.start < end(a);
}

/** Could this track be the voice a carve listens to? Music and SFX are out; unknown names stay in. */
export function couldBeCarveSource(...parts: readonly (string | null | undefined)[]): boolean {
  const kind = classifyAudioName(...parts);
  return kind === 'voice' || kind === 'unknown';
}

/** Could this track be the bed a carve is written onto? Only a name that reads as speech is refused. */
export function couldBeCarveBed(...parts: readonly (string | null | undefined)[]): boolean {
  return classifyAudioName(...parts) !== 'voice';
}

/** Does this track's name positively say "bed"? */
export function isNamedCarveBed(...parts: readonly (string | null | undefined)[]): boolean {
  const kind = classifyAudioName(...parts);
  return kind === 'music' || kind === 'sfx';
}

export const DEFAULT_CARVE: CarveSettings = {
  enabled: true,
  sources: [],
  strength: 0.25,
};

/** Strength as the six numbers the analysis needs. */
export function carveProfile(strength: number): CarveProfile {
  const s = Number.isFinite(strength) ? Math.min(1, Math.max(0, strength)) : 0.5;
  return {
    maxCutDb: Number((2 + s * 16).toFixed(2)),
    bands: Math.max(1, Math.min(6, Math.round(1 + s * 6))),
    q: Number((1.1 + s * 1.2).toFixed(2)),
    intelligibilityBias: Number(Math.min(1, 0.6 + s * 0.4).toFixed(2)),
    duckDb: Number((s * 24).toFixed(2)),
    headroomDb: Number((6 + s * 12).toFixed(2)),
  };
}

/** Read carve settings from a stored object, mapping the legacy six mechanism numbers back onto strength. */
export function normalizeCarveSettings(raw: Partial<CarveSettings & CarveProfile> | undefined): CarveSettings {
  const legacy = raw as (Partial<CarveSettings> & { source?: unknown }) | undefined;
  const num = (v: unknown): number | null => {
    const n = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(n) ? n : null;
  };
  if (raw === undefined || raw === null) return { ...DEFAULT_CARVE };
  const strength = num(raw.strength);
  const legacyDepth = num(raw.maxCutDb);
  const resolved = strength !== null ? strength : legacyDepth !== null ? (legacyDepth - 2) / 16 : DEFAULT_CARVE.strength;
  const stored = Array.isArray(raw.sources) ? raw.sources : typeof legacy?.source === 'string' ? [legacy.source] : [];
  return {
    enabled: raw.enabled !== false,
    sources: stored.filter((id): id is string => typeof id === 'string' && id !== ''),
    strength: Math.min(1, Math.max(0, resolved)),
  };
}

/** Every voice as one signal on the bed's clock; summed, not averaged. */
export function mixCarveSources(parts: readonly { samples: Float32Array; offsetSeconds: number }[], sampleRate: number): Float32Array {
  const placed = parts.map((part) => ({ samples: part.samples, at: Math.round(part.offsetSeconds * sampleRate) }));
  const length = placed.reduce((max, p) => Math.max(max, p.at + p.samples.length), 0);
  if (length <= 0) return new Float32Array(0);
  const mixed = new Float32Array(length);
  for (const { samples, at } of placed) {
    const from = at < 0 ? -at : 0;
    for (let i = from; i < samples.length; i += 1) {
      const target = at + i;
      if (target < 0 || target >= length) continue;
      mixed[target] = (mixed[target] ?? 0) + (samples[i] ?? 0);
    }
  }
  return mixed;
}

function hannWindow(size: number): Float32Array {
  const window = new Float32Array(size);
  for (let i = 0; i < size; i += 1) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1));
  return window;
}

const windowSizeFor = (sampleRate: number, seconds: number): number => 2 ** Math.round(Math.log2(sampleRate * seconds));

/** Level in dB of one window, or -Infinity for silence. */
function windowDb(samples: Float32Array, from: number, count: number): number {
  let sum = 0;
  let n = 0;
  for (let i = from; i < from + count; i += 1) {
    const s = samples[i];
    if (s === undefined) break;
    sum += s * s;
    n += 1;
  }
  if (n === 0) return Number.NEGATIVE_INFINITY;
  const rms = Math.sqrt(sum / n);
  return rms > 0 ? 20 * Math.log10(rms) : Number.NEGATIVE_INFINITY;
}

/** In-place iterative radix-2 FFT; the length must be a power of two. */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]!;
      re[i] = re[j]!;
      re[j] = tr;
      const ti = im[i]!;
      im[i] = im[j]!;
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = (-2 * Math.PI) / len;
    const wr = Math.cos(angle);
    const wi = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k += 1) {
        const a = i + k;
        const b = a + len / 2;
        const xr = re[b]! * cr - im[b]! * ci;
        const xi = re[b]! * ci + im[b]! * cr;
        re[b] = re[a]! - xr;
        im[b] = im[a]! - xi;
        re[a] = re[a]! + xr;
        im[a] = im[a]! + xi;
        const next = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = next;
      }
    }
  }
}

/** Averaged power spectrum, Welch-style. */
function powerSpectrum(mono: Float32Array, sampleRate: number): { freqs: number[]; power: number[] } {
  const FRAME = windowSizeFor(sampleRate, FRAME_SECONDS);
  const HOP = FRAME / 2;
  const n = Math.max(mono.length, FRAME);
  const padded =
    mono.length >= FRAME
      ? mono
      : (() => {
          const p = new Float32Array(FRAME);
          p.set(mono);
          return p;
        })();

  const window = hannWindow(FRAME);
  const bins = FRAME / 2 + 1;
  const acc = new Float64Array(bins);
  const re = new Float64Array(FRAME);
  const im = new Float64Array(FRAME);
  let frames = 0;
  for (let start = 0; start + FRAME <= n; start += HOP) {
    im.fill(0);
    for (let i = 0; i < FRAME; i += 1) re[i] = (padded[start + i] ?? 0) * window[i]!;
    fft(re, im);
    for (let k = 0; k < bins; k += 1) acc[k]! += re[k]! * re[k]! + im[k]! * im[k]!;
    frames += 1;
  }
  if (frames === 0) frames = 1;

  const freqs: number[] = [];
  const power: number[] = [];
  for (let k = 0; k < bins; k += 1) {
    freqs.push((k * sampleRate) / FRAME);
    power.push(acc[k]! / frames);
  }
  return { freqs, power };
}

function bandPower(freqs: number[], power: number[], center: number): number {
  const lo = center / Math.pow(2, 1 / 6);
  const hi = center * Math.pow(2, 1 / 6);
  let sum = 0;
  let count = 0;
  for (let i = 0; i < freqs.length; i += 1) {
    if (freqs[i]! >= lo && freqs[i]! < hi) {
      sum += power[i]!;
      count += 1;
    }
  }
  return count > 0 ? sum / count : 0;
}

const BIAS_AUTHORITY_DB = 30;

/** Ranking penalty for a candidate band, in dB. Zero at 2 kHz, rising away from it in either direction. */
function intelligibilityPenaltyDb(center: number, bias: number): number {
  const octavesFrom2k = Math.log2(center / 2000);
  const shaped = Math.exp(-(octavesFrom2k * octavesFrom2k) / 2);
  return bias * BIAS_AUTHORITY_DB * (1 - shaped);
}

/**
 * Analyse a voice and return the bands to dip in the bed. Bands come back in ascending
 * frequency; the deepest cut lands on the strongest band and the others scale with their
 * relative weight, floored at half depth.
 */
export function analyseCarveBands(voice: Float32Array, sampleRate: number, profile: CarveProfile): CarveBand[] {
  if (voice.length === 0) return [];
  const { freqs, power } = powerSpectrum(voice, sampleRate);

  const scored = CANDIDATE_CENTERS_HZ.map((center) => {
    const bandPowerAt = bandPower(freqs, power, center);
    return {
      center,
      hasEnergy: bandPowerAt > 0,
      scoreDb: bandPowerAt > 0 ? 10 * Math.log10(bandPowerAt) - intelligibilityPenaltyDb(center, profile.intelligibilityBias) : Number.NEGATIVE_INFINITY,
    };
  }).sort((a, b) => b.scoreDb - a.scoreDb);

  const selected = scored.slice(0, Math.max(1, profile.bands)).filter((b) => b.hasEnergy);
  if (selected.length === 0) return [];

  const topDb = selected[0]!.scoreDb;
  return selected
    .map(({ center, scoreDb }) => {
      const relative = Math.pow(10, (scoreDb - topDb) / 10);
      const depth = Math.min(profile.maxCutDb, Math.max(profile.maxCutDb / 2, profile.maxCutDb * relative));
      return { freq: center, gainDb: -Number(depth.toFixed(2)), q: profile.q };
    })
    .sort((a, b) => a.freq - b.freq);
}

/** How far below a band's own loudest moment counts as nothing to carve. */
const DYNAMIC_RANGE_DB = 30;
const ATTACK_S = 0.05;
const RELEASE_S = 0.25;
const DUCK_RELEASE_S = 2.4;
const POINT_BUDGET = 400;
const SNAP_DB = 0.2;
const STEP_DB = 0.5;

/**
 * Thin a raw per-frame envelope down to the points where its value actually moved by
 * `stepDb`, anchoring the run each drop ends.
 */
function simplifyStepPoints(raw: readonly CarvePoint[], stepDb: number): CarvePoint[] {
  const points: CarvePoint[] = [{ t: 0, v: 0 }];
  let lastKept = 0;
  let keptIndex = -1;
  raw.forEach((pt, i) => {
    if (i !== raw.length - 1 && Math.abs(pt.v - lastKept) < stepDb) return;
    if (i > 0 && keptIndex !== i - 1) points.push(raw[i - 1]!);
    points.push(pt);
    lastKept = pt.v;
    keptIndex = i;
  });
  return points;
}

/**
 * Turn each carved band into an envelope that follows the voice's level in that same band.
 * Times are relative to the voice window; a caller placing these on another clip shifts them.
 */
export function analyseCarveDynamics(voice: Float32Array, sampleRate: number, bands: CarveBand[]): CarveDynamics[] {
  if (voice.length === 0 || bands.length === 0) return [];

  const FRAME = windowSizeFor(sampleRate, FRAME_SECONDS);
  const window = hannWindow(FRAME);
  const hop = Math.max(FRAME, Math.ceil(voice.length / POINT_BUDGET));
  const bins = FRAME / 2 + 1;
  const freqs: number[] = [];
  for (let k = 0; k < bins; k += 1) freqs.push((k * sampleRate) / FRAME);

  const times: number[] = [];
  const perBand = bands.map(() => [] as number[]);
  const re = new Float64Array(FRAME);
  const im = new Float64Array(FRAME);
  for (let start = 0; start < voice.length; start += hop) {
    im.fill(0);
    for (let i = 0; i < FRAME; i += 1) re[i] = (voice[start + i] ?? 0) * window[i]!;
    fft(re, im);
    const power: number[] = [];
    for (let k = 0; k < bins; k += 1) power.push(re[k]! * re[k]! + im[k]! * im[k]!);
    times.push((start + FRAME / 2) / sampleRate);
    bands.forEach((band, b) => perBand[b]!.push(bandPower(freqs, power, band.freq)));
  }

  const duration = voice.length / sampleRate;
  const attack = 1 - Math.exp(-(hop / sampleRate) / ATTACK_S);
  const release = 1 - Math.exp(-(hop / sampleRate) / RELEASE_S);

  return bands.map((band, b) => {
    const powers = perBand[b]!;
    const peak = Math.max(...powers);
    let level = 0;
    const raw: CarvePoint[] = [];
    powers.forEach((p, i) => {
      const target = p > 0 && peak > 0 ? Math.max(0, 1 + (10 * Math.log10(p / peak)) / DYNAMIC_RANGE_DB) : 0;
      level += (target > level ? attack : release) * (target - level);
      const scaled = band.gainDb * level;
      const v = Math.abs(scaled) < SNAP_DB ? 0 : Number(scaled.toFixed(1));
      raw.push({ t: Number(times[i]!.toFixed(3)), v });
    });
    const points = simplifyStepPoints(raw, STEP_DB);
    points.push({ t: Number(Math.max(duration, points.at(-1)!.t).toFixed(3)), v: 0 });
    return { freq: band.freq, points };
  });
}

/**
 * The level envelope that keeps a bed under a voice: gain in dB over time, in seconds from
 * the start of the voice clip, to sit `headroomDb` under the voice and no more than `duckDb`.
 * `offsetSeconds` is how far into the bed the voice's start falls.
 */
export function analyseCarveDuck(
  voice: Float32Array,
  bed: Float32Array,
  sampleRate: number,
  profile: CarveProfile,
  offsetSeconds: number,
): CarvePoint[] {
  if (voice.length === 0 || profile.duckDb <= 0) return [];

  const FRAME = windowSizeFor(sampleRate, FRAME_SECONDS);
  const hop = Math.max(FRAME, Math.ceil(voice.length / POINT_BUDGET));
  const bedOffset = Math.round(offsetSeconds * sampleRate);

  const voiceDbs: number[] = [];
  const bedDbs: number[] = [];
  const times: number[] = [];
  for (let start = 0; start < voice.length; start += hop) {
    voiceDbs.push(windowDb(voice, start, FRAME));
    bedDbs.push(windowDb(bed, start + bedOffset, FRAME));
    times.push((start + FRAME / 2) / sampleRate);
  }

  const voicePeak = Math.max(...voiceDbs);
  const speakingFloor = voicePeak - DYNAMIC_RANGE_DB;
  const attack = 1 - Math.exp(-(hop / sampleRate) / ATTACK_S);
  const release = 1 - Math.exp(-(hop / sampleRate) / DUCK_RELEASE_S);

  let level = 0;
  const raw: CarvePoint[] = [];
  voiceDbs.forEach((vDb, i) => {
    const bDb = bedDbs[i] ?? Number.NEGATIVE_INFINITY;
    const over = vDb > speakingFloor && Number.isFinite(bDb) ? bDb - (vDb - profile.headroomDb) : 0;
    const target = Math.min(profile.duckDb, Math.max(0, over));
    level += (target > level ? attack : release) * (target - level);
    const v = level < SNAP_DB ? 0 : -Number(level.toFixed(1));
    raw.push({ t: Number(times[i]!.toFixed(3)), v });
  });

  const hopSeconds = hop / sampleRate;
  let tailTime = times.at(-1) ?? 0;
  while (level >= SNAP_DB) {
    level += release * -level;
    tailTime += hopSeconds;
    raw.push({ t: Number(tailTime.toFixed(3)), v: level < SNAP_DB ? 0 : -Number(level.toFixed(1)) });
  }

  const points = simplifyStepPoints(raw, STEP_DB);
  const duration = voice.length / sampleRate;
  const last = points.at(-1)!;
  const endTime = Number(Math.max(duration, last.t).toFixed(3));
  if (!(last.v === 0 && last.t >= endTime)) points.push({ t: endTime, v: 0 });
  return points;
}

/** Turn a dB envelope into linear gain keyframes (0..4), ready for a clip's volume lane. */
export function carveVolumeKeys(points: readonly CarvePoint[], duration: number): { at: number; value: number; ease: 'linear' }[] {
  const keys: { at: number; value: number; ease: 'linear' }[] = [];
  for (const point of points) {
    const at = Math.min(duration, Math.max(0, Math.round(point.t * 1000) / 1000));
    const value = Math.min(4, Math.max(0.01, Math.round(10 ** (point.v / 20) * 10000) / 10000));
    const last = keys[keys.length - 1];
    if (last !== undefined && Math.abs(last.at - at) < 1e-9) keys[keys.length - 1] = { at, value, ease: 'linear' };
    else keys.push({ at, value, ease: 'linear' });
  }
  if (keys.length === 0) return [];
  if (keys[0]!.at > 0) keys.unshift({ at: 0, value: keys[0]!.value, ease: 'linear' });
  const last = keys[keys.length - 1]!;
  if (last.at < duration - 1e-6) keys.push({ at: Math.round(duration * 1000) / 1000, value: last.value, ease: 'linear' });
  return keys;
}

/** One line saying what a carve does: the deepest bands and the level duck. */
export function carveSummary(bands: readonly CarveBand[], duck: readonly CarvePoint[]): string {
  const parts: string[] = [];
  if (bands.length > 0) {
    const deepest = bands.reduce((low, band) => (band.gainDb < low.gainDb ? band : low), bands[0]!);
    parts.push(`dipping ${bands.length} band${bands.length === 1 ? '' : 's'} (deepest ${deepest.freq} Hz ${deepest.gainDb.toFixed(1)} dB)`);
  }
  const lowest = duck.reduce((low, point) => Math.min(low, point.v), 0);
  if (lowest < -0.05) parts.push(`ducking the bed up to ${Math.abs(lowest).toFixed(1)} dB under the voice`);
  return parts.length === 0 ? 'Nothing to carve: the bed sits clear of the voice' : parts.join('; ');
}

export type CarveSourceSpec = {
  file: string;
  /** Clip start on the timeline, in seconds. */
  timelineStart: number;
  /** Clip length on the timeline, in seconds. */
  timelineDuration: number;
  /** Source in point, in seconds. */
  sourceIn: number;
  /** Source span the clip reads, in seconds (duration * speed). */
  sourceDuration: number;
};

export type CarvePairOptions = {
  voice: CarveSourceSpec;
  bed: CarveSourceSpec;
  /** How hard to carve, 0..1 (default 0.25). */
  strength?: number;
  ffmpegPath?: string;
};

export type CarvePairReport = {
  profile: CarveProfile;
  bands: CarveBand[];
  dynamics: CarveDynamics[];
  /** Volume envelope in dB, seconds from the bed clip's start. */
  duck: CarvePoint[];
  summary: string;
  /** Timeline window where the voice and bed overlap, in seconds. */
  overlap: { start: number; end: number };
};

/** Audio analysis sample rate for carve: 48 kHz mono PCM. */
const CARVE_RATE = 48_000;

function decodeMonoPcm(bin: string, file: string, start: number, duration: number): Promise<Float32Array> {
  return new Promise((resolvePromise, reject) => {
    const args = ['-v', 'error'];
    if (start > 0) args.push('-ss', String(start));
    args.push('-i', file, '-t', String(Math.max(0.01, duration)), '-vn', '-ac', '1', '-ar', String(CARVE_RATE), '-f', 'f32le', '-');
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
    child.on('error', (error) =>
      reject(new XuemintError('FFMPEG_MISSING', `Could not start ffmpeg at "${bin}".`, { bin, cause: String(error) })),
    );
    child.on('close', (code) => {
      if (code !== 0) {
        const detail = Buffer.concat(err).toString('utf8').trim();
        reject(new XuemintError('ASSET_UNREADABLE', `ffmpeg could not decode audio from ${file}.`, { file, stderr: detail }));
        return;
      }
      const raw = Buffer.concat(out);
      const samples = new Float32Array(Math.floor(raw.length / 4));
      for (let i = 0; i < samples.length; i += 1) samples[i] = raw.readFloatLE(i * 4);
      resolvePromise(samples);
    });
  });
}

/**
 * Analyse one voice clip against one bed clip: the bands to dip, their dynamic envelopes,
 * and the volume envelope (seconds from the bed clip's start) that sits the bed under the
 * voice. Returns null when the two clips never overlap on the timeline.
 */
export async function carvePair(options: CarvePairOptions): Promise<CarvePairReport | null> {
  const { voice, bed } = options;
  const overlapStart = Math.max(voice.timelineStart, bed.timelineStart);
  const overlapEnd = Math.min(voice.timelineStart + voice.timelineDuration, bed.timelineStart + bed.timelineDuration);
  if (overlapEnd - overlapStart <= 0.02) return null;
  const profile = carveProfile(options.strength ?? DEFAULT_CARVE.strength);
  const bin = options.ffmpegPath ?? (await resolveFfmpeg()).ffmpeg;
  const voiceRate = voice.sourceDuration / Math.max(1e-9, voice.timelineDuration);
  const bedRate = bed.sourceDuration / Math.max(1e-9, bed.timelineDuration);
  const voiceFrom = voice.sourceIn + (overlapStart - voice.timelineStart) * voiceRate;
  const bedFrom = bed.sourceIn + (overlapStart - bed.timelineStart) * bedRate;
  const span = overlapEnd - overlapStart;
  const [voiceSamples, bedSamples] = await Promise.all([
    decodeMonoPcm(bin, voice.file, voiceFrom, span * voiceRate),
    decodeMonoPcm(bin, bed.file, bedFrom, span * bedRate),
  ]);
  const bands = analyseCarveBands(voiceSamples, CARVE_RATE, profile);
  const dynamics = analyseCarveDynamics(voiceSamples, CARVE_RATE, bands);
  const rawDuck = analyseCarveDuck(voiceSamples, bedSamples, CARVE_RATE, profile, 0);
  const bedShift = overlapStart - bed.timelineStart;
  const duck = rawDuck.map((point) => ({ t: Number((point.t + bedShift).toFixed(3)), v: point.v }));
  return {
    profile,
    bands,
    dynamics,
    duck,
    summary: carveSummary(bands, duck),
    overlap: { start: overlapStart, end: overlapEnd },
  };
}

export type CarveClipInput = {
  id: string;
  file: string;
  /** Clip start on the timeline, in seconds. */
  start: number;
  /** Clip length on the timeline, in seconds. */
  duration: number;
  /** Source in point, in seconds. */
  in: number;
  /** Playback speed (source span = duration * speed). */
  speed: number;
};

export type CarveClipReport = {
  clipId: string;
  bands: CarveBand[];
  /** Volume envelope in dB, seconds from the bed clip's start. */
  duck: CarvePoint[];
  duration: number;
  summary: string;
};

/**
 * Analyse every bed clip against the voice clips that overlap it, keeping the voice clip with
 * the largest overlap. Returns one entry per bed clip that overlaps a voice clip.
 */
export async function carveClips(
  voiceClips: readonly CarveClipInput[],
  bedClips: readonly CarveClipInput[],
  strength: number = DEFAULT_CARVE.strength,
  ffmpegPath?: string,
): Promise<CarveClipReport[]> {
  const reports: CarveClipReport[] = [];
  for (const bed of bedClips) {
    let best: { span: number; report: CarvePairReport } | null = null;
    for (const voice of voiceClips) {
      const report = await carvePair({
        voice: {
          file: voice.file,
          timelineStart: voice.start,
          timelineDuration: voice.duration,
          sourceIn: voice.in,
          sourceDuration: voice.duration * voice.speed,
        },
        bed: {
          file: bed.file,
          timelineStart: bed.start,
          timelineDuration: bed.duration,
          sourceIn: bed.in,
          sourceDuration: bed.duration * bed.speed,
        },
        strength,
        ...(ffmpegPath === undefined ? {} : { ffmpegPath }),
      });
      if (report === null) continue;
      const span = report.overlap.end - report.overlap.start;
      if (best === null || span > best.span) best = { span, report };
    }
    if (best === null) continue;
    reports.push({ clipId: bed.id, bands: best.report.bands, duck: best.report.duck, duration: bed.duration, summary: best.report.summary });
  }
  return reports;
}
