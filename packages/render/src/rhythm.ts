import { spawn } from 'node:child_process';
import { XuemintError } from '@xuemint/schema';
import { resolveFfmpeg } from './ffmpeg.js';

/**
 * Rhythm analysis beyond onsets: beats, downbeats and meter, and a tempo curve for music that
 * speeds up or slows down. A log-band spectral-flux onset curve, an autocorrelation tempo with
 * a log-normal prior and dynamic-programming beat placement (Ellis 2007); downbeats from the
 * low-end hits and harmonic change at each beat; tempo from the steady interval over sliding
 * windows. Also the snapper that moves reported times onto measured ones and says how far they
 * moved.
 *
 * Ported from HyperFrames' `audioRhythm.ts`, `audioSnap.ts`, `audioSteps.ts` and
 * `audioResample.ts` (Apache-2.0, see THIRD_PARTY_NOTICES.md).
 */

export interface SnapReport {
  /** What the times were moved onto. */
  reference: string;
  toleranceMs: number;
  /** Times moved onto a measured one. */
  snapped: number;
  /** Times with nothing measured within the tolerance, kept as reported. */
  unsnapped: number[];
  /** Median distance between a reported time and the measured one it moved to, in ms. */
  medianShiftMs: number | null;
}

export interface Snapper {
  snap: (t: number) => number;
  report: () => SnapReport;
}

function nearestIndex(sorted: readonly number[], t: number): number {
  let low = 0;
  let high = sorted.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (sorted[mid]! < t) low = mid + 1;
    else high = mid;
  }
  return low > 0 && t - sorted[low - 1]! <= sorted[low]! - t ? low - 1 : low;
}

/** Snaps each time to the nearest of `measured` (ascending) when one is within `toleranceSeconds`, else keeps it. */
export function snapper(measured: readonly number[], toleranceSeconds: number, reference: string): Snapper {
  const shifts: number[] = [];
  const unsnapped: number[] = [];
  return {
    snap(t) {
      const nearest = measured.length ? measured[nearestIndex(measured, t)]! : null;
      if (nearest === null || Math.abs(nearest - t) > toleranceSeconds) {
        unsnapped.push(t);
        return t;
      }
      shifts.push(Math.abs(nearest - t));
      return nearest;
    },
    report() {
      const sorted = [...shifts].sort((a, b) => a - b);
      const median = sorted.length ? sorted[sorted.length >> 1]! : null;
      return {
        reference,
        toleranceMs: Math.round(toleranceSeconds * 1000),
        snapped: shifts.length,
        unsnapped: [...unsnapped],
        medianShiftMs: median === null ? null : Math.round(median * 1000),
      };
    },
  };
}

export interface BeatsResult {
  /** Empty when there is no steady beat, with `reason` saying so. */
  times: number[];
  /** 0–1: how strongly the onsets repeat at the beat period, scaled by how much stronger they are on the beats. */
  confidence?: number;
  reason?: string;
}

export interface DownbeatsResult {
  times: number[];
  /** Beats per bar, 3 or 4; null when there are too few beats to tell. */
  meter: number | null;
  /** "low": a guess from where the harmony changes and the low end hits. */
  confidence?: 'low';
}

export interface TempoPoint {
  t: number;
  bpm: number;
}

export interface TempoResult {
  /** Beats per minute from the median beat interval; null without at least two beats. */
  value: number | null;
  /** The tempo over the beats around each point, every few seconds, for music that speeds up or slows down. */
  curve: TempoPoint[];
}

export interface RhythmResult {
  beats: BeatsResult;
  downbeats: DownbeatsResult;
}

export type RhythmOptions = {
  /** Window start on the source clock, in seconds. */
  start?: number;
  /** Window end on the source clock, in seconds. */
  end?: number;
  ffmpegPath?: string;
};

export type RhythmReport = {
  start: number;
  duration: number;
  /** Tempo from the median beat interval; null without a steady beat. */
  bpm: number | null;
  beats: BeatsResult;
  downbeats: DownbeatsResult;
  tempo: TempoResult;
};

interface BandFrames {
  fps: number;
  bands: Float64Array[];
  chroma: Float64Array[];
  chromaFps: number;
}

const ANALYSIS_RATE = 22050;
const FRAME_SIZE = 1024;
const CHROMA_SIZE = 4096;
const CHROMA_FPS = 10;
const FRAMES_PER_SECOND = 100;
const LOW_BAND_HZ = 150;
const SLOWEST_BPM = 40;
const FASTEST_BPM = 240;
const TIGHTNESS = 100;
/** The onset curve peaks this much ahead of where listeners place the beat, so beats move this much later. */
const ONSET_LAG_SECONDS = 0.015;
/** Two bars of 4/4 at 80 BPM: anything shorter has too few beats to call steady. */
const SHORTEST_SECONDS = 6;
/** Below this the beats are more likely the tracker's own grid than the music's. */
export const STEADY_BEAT_CONFIDENCE = 0.15;
const LOCAL_WINDOW_SECONDS = 8;
const START_GRID_TOLERANCE = 0.08;
const CHROMA_REACH_SECONDS = CHROMA_SIZE / 2 / ANALYSIS_RATE;
const TEMPO_STEP_SECONDS = 4;
const SPAN_SECONDS = 6;
/** Most music is in four, so three must win by a clear margin. */
const TRIPLE_METER_HANDICAP = 0.7;

const round = (t: number): number => Math.round(t * 1000) / 1000;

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

const hann = (size: number): Float64Array => Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));

function bandEdges(): number[] {
  const binHz = ANALYSIS_RATE / FRAME_SIZE;
  const edges: number[] = [];
  for (let hz = 30; hz < 9000; hz *= 2 ** (1 / 5)) edges.push(Math.max(1, Math.round(hz / binHz)));
  return edges;
}

/** Band-limited resampling by windowed-sinc interpolation, so analysis reads the same at any decode rate. */
const ZERO_CROSSINGS = 8;
const STEPS_PER_CROSSING = 256;
const CUTOFF = 0.95;
const KERNEL = Float64Array.from({ length: ZERO_CROSSINGS * STEPS_PER_CROSSING + 2 }, (_, i) => {
  const x = i / STEPS_PER_CROSSING;
  if (x >= ZERO_CROSSINGS) return 0;
  const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
  return sinc * (0.5 + 0.5 * Math.cos((Math.PI * x) / ZERO_CROSSINGS));
});

function kernelAt(x: number): number {
  const at = Math.abs(x) * STEPS_PER_CROSSING;
  const i = Math.floor(at);
  if (i + 1 >= KERNEL.length) return 0;
  const frac = at - i;
  return KERNEL[i]! * (1 - frac) + KERNEL[i + 1]! * frac;
}

function resample(samples: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return samples;
  const ratio = to / from;
  const scale = Math.min(1, ratio) * CUTOFF;
  const reach = ZERO_CROSSINGS / scale;
  const out = new Float32Array(Math.floor(samples.length * ratio));
  for (let n = 0; n < out.length; n += 1) {
    const t = n / ratio;
    const last = Math.min(samples.length - 1, Math.floor(t + reach));
    let sum = 0;
    for (let k = Math.max(0, Math.ceil(t - reach)); k <= last; k += 1) sum += samples[k]! * kernelAt((t - k) * scale);
    out[n] = sum * scale;
  }
  return out;
}

/** Add each band's power of every Hann-windowed frame of `channel` into `bands`, one array per frame. */
function bandPower(channel: Float32Array, bands: Float64Array[]): void {
  const window = hann(FRAME_SIZE);
  const edges = bandEdges();
  const hop = ANALYSIS_RATE / FRAMES_PER_SECOND;
  const re = new Float64Array(FRAME_SIZE);
  const im = new Float64Array(FRAME_SIZE);
  for (let f = 0; Math.round(f * hop) < channel.length; f += 1) {
    let power = bands[f];
    if (power === undefined) {
      power = new Float64Array(edges.length - 1);
      bands[f] = power;
    }
    const first = Math.round(f * hop) - FRAME_SIZE / 2;
    for (let i = 0; i < FRAME_SIZE; i += 1) {
      const at = first + i;
      re[i] = at >= 0 && at < channel.length ? channel[at]! * window[i]! : 0;
      im[i] = 0;
    }
    fft(re, im);
    for (let b = 0; b + 1 < edges.length; b += 1) {
      const end = Math.max(edges[b]! + 1, edges[b + 1]!);
      let sum = 0;
      for (let k = edges[b]!; k < end; k += 1) sum += re[k]! * re[k]! + im[k]! * im[k]!;
      power[b]! += sum / (FRAME_SIZE * FRAME_SIZE * (end - edges[b]!));
    }
  }
}

/** Index of the pitch class, A = 9, of each FFT bin from 55 Hz to 2 kHz; -1 outside that range. */
const PITCH_CLASS = Array.from({ length: CHROMA_SIZE / 2 }, (_, bin) => {
  const hz = (bin * ANALYSIS_RATE) / CHROMA_SIZE;
  if (hz < 55 || hz > 2000) return -1;
  return (((Math.round(12 * Math.log2(hz / 440)) + 9) % 12) + 12) % 12;
});

function chromaFrames(channel: Float32Array, frames: Float64Array[]): void {
  const window = hann(CHROMA_SIZE);
  const hop = ANALYSIS_RATE / CHROMA_FPS;
  const re = new Float64Array(CHROMA_SIZE);
  const im = new Float64Array(CHROMA_SIZE);
  for (let f = 0; Math.round(f * hop) < channel.length; f += 1) {
    let chroma = frames[f];
    if (chroma === undefined) {
      chroma = new Float64Array(12);
      frames[f] = chroma;
    }
    const first = Math.round(f * hop) - CHROMA_SIZE / 2;
    for (let i = 0; i < CHROMA_SIZE; i += 1) {
      const at = first + i;
      re[i] = at >= 0 && at < channel.length ? channel[at]! * window[i]! : 0;
      im[i] = 0;
    }
    fft(re, im);
    PITCH_CLASS.forEach((pc, bin) => {
      if (pc >= 0) chroma![pc]! += Math.hypot(re[bin]!, im[bin]!);
    });
  }
}

/** Per-band log power and chroma, averaged over channels so a polarity-flipped channel cannot cancel. */
function bandFrames(channels: readonly Float32Array[], sampleRate: number): BandFrames {
  const bands: Float64Array[] = [];
  const chroma: Float64Array[] = [];
  for (const input of channels) {
    const channel = resample(input, sampleRate, ANALYSIS_RATE);
    bandPower(channel, bands);
    chromaFrames(channel, chroma);
  }
  for (const power of bands) for (let b = 0; b < power.length; b += 1) power[b] = Math.log1p((1e9 * power[b]!) / (channels.length || 1));
  return { fps: FRAMES_PER_SECOND, bands, chroma, chromaFps: CHROMA_FPS };
}

/** Subtract the mean of the surrounding ±`radius` frames and keep what rises above it. */
function aboveLocalMean(curve: Float64Array, radius: number): Float64Array {
  const sums = new Float64Array(curve.length + 1);
  for (let i = 0; i < curve.length; i += 1) sums[i + 1] = sums[i]! + curve[i]!;
  return curve.map((value, i) => {
    const from = Math.max(0, i - radius);
    const to = Math.min(curve.length, i + radius + 1);
    return Math.max(0, value - (sums[to]! - sums[from]!) / (to - from));
  });
}

function standardized(curve: Float64Array): Float64Array {
  const mean = curve.reduce((a, b) => a + b, 0) / (curve.length || 1);
  const spread = Math.sqrt(curve.reduce((a, v) => a + (v - mean) ** 2, 0) / (curve.length || 1));
  return spread > 0 ? curve.map((v) => v / spread) : curve.map(() => 0);
}

interface OnsetCurves {
  fps: number;
  /** Rectified rise summed over every band. */
  broad: Float64Array;
  /** Rectified rise of the bands under 150 Hz, where kick drums and bass mark the bar. */
  low: Float64Array;
}

function onsetCurves({ fps, bands }: BandFrames): OnsetCurves {
  const lowBands = bandEdges().filter((bin) => (bin * ANALYSIS_RATE) / FRAME_SIZE < LOW_BAND_HZ).length;
  const broad = new Float64Array(bands.length);
  const low = new Float64Array(bands.length);
  for (let f = 0; f < bands.length; f += 1) {
    const frame = bands[f]!;
    const previous = bands[f - 1];
    for (let b = 0; b < frame.length; b += 1) {
      const rise = Math.max(0, frame[b]! - (previous?.[b] ?? 0));
      broad[f]! += rise;
      if (b < lowBands) low[f]! += rise;
    }
  }
  const strongestAfterFirst = (curve: Float64Array): number => curve.subarray(1).reduce((a, b) => Math.max(a, b), 0);
  broad[0] = Math.min(broad[0]!, strongestAfterFirst(broad));
  low[0] = Math.min(low[0]!, strongestAfterFirst(low));
  const radius = Math.round(0.4 * fps);
  return {
    fps,
    broad: standardized(aboveLocalMean(broad, radius)),
    low: standardized(aboveLocalMean(low, radius)),
  };
}

/** Autocorrelation of `curve` at lags 0…`maxLag`, normalized by lag 0. */
function autocorrelation(curve: Float64Array, maxLag: number): Float64Array {
  const mean = curve.reduce((a, b) => a + b, 0) / (curve.length || 1);
  const centred = curve.map((v) => v - mean);
  const ac = new Float64Array(maxLag + 1);
  for (let lag = 0; lag <= maxLag && lag < centred.length; lag += 1) {
    let sum = 0;
    for (let i = lag; i < centred.length; i += 1) sum += centred[i]! * centred[i - lag]!;
    ac[lag] = sum;
  }
  const zero = ac[0] || 1;
  return ac.map((v) => v / zero);
}

const tempoPrior = (lag: number, fps: number): number => Math.exp(-0.5 * (Math.log2(60 / (lag / fps) / 120) / 0.8) ** 2);

interface LagRange {
  shortest: number;
  longest: number;
}

const fullRange = (fps: number): LagRange => ({
  shortest: Math.max(1, Math.floor((60 / FASTEST_BPM) * fps)),
  longest: Math.ceil((60 / SLOWEST_BPM) * fps),
});

/** The beat period in frames: prior-weighted autocorrelation plus half its value at twice the lag. */
function beatPeriod(
  curve: Float64Array,
  fps: number,
  { shortest, longest }: LagRange = fullRange(fps),
): { period: number; clarity: number } {
  const ac = autocorrelation(curve, 2 * longest + 1);
  const at = (lag: number): number => ac[Math.min(ac.length - 1, Math.max(0, lag))]!;
  const score = (lag: number): number => tempoPrior(lag, fps) * (at(lag) + 0.5 * at(2 * lag) + 0.25 * (at(2 * lag - 1) + at(2 * lag + 1)));
  let best = shortest;
  for (let lag = shortest; lag <= longest; lag += 1) if (score(lag) > score(best)) best = lag;
  const [a, b, c] = [score(best - 1), score(best), score(best + 1)];
  const curvature = a - 2 * b + c;
  const shift = curvature ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / curvature)) : 0;
  return { period: best + shift, clarity: Math.max(0, Math.min(1, at(best))) };
}

/** The onset curve smoothed by a Gaussian a thirty-second of a beat wide. */
function smoothed(curve: Float64Array, period: number): Float64Array {
  const half = Math.max(1, Math.round(period / 8));
  const kernel = Array.from({ length: 2 * half + 1 }, (_, i) => Math.exp(-0.5 * (((i - half) * 32) / period) ** 2));
  return curve.map((_, i) => {
    let sum = 0;
    for (let j = 0; j < kernel.length; j += 1) sum += kernel[j]! * (curve[i + j - half] ?? 0);
    return sum;
  });
}

/** Ellis's recursion: each frame's best score from a predecessor about one period back, penalized by log deviation. */
function cumulativeScore(local: Float64Array, periodAt: (frame: number) => number): { score: Float64Array; back: Int32Array } {
  const score = new Float64Array(local.length);
  const back = new Int32Array(local.length).fill(-1);
  for (let i = 0; i < local.length; i += 1) {
    const period = periodAt(i);
    let best = -Infinity;
    let from = -1;
    for (let j = Math.max(0, Math.round(i - 2 * period)); j <= i - Math.round(period / 2); j += 1) {
      const candidate = score[j]! - TIGHTNESS * Math.log((i - j) / period) ** 2;
      if (candidate > best) {
        best = candidate;
        from = j;
      }
    }
    score[i] = local[i]! + Math.max(0, best);
    back[i] = best > 0 ? from : -1;
  }
  return { score, back };
}

/** The last local maximum of the cumulative score that reaches half the median of all of them. */
function lastBeat(score: Float64Array): number {
  const maxima: number[] = [];
  for (let i = 1; i + 1 < score.length; i += 1) if (score[i]! > score[i - 1]! && score[i]! >= score[i + 1]!) maxima.push(i);
  if (!maxima.length) return score.length - 1;
  const median = maxima.map((i) => score[i]!).sort((a, b) => a - b)[maxima.length >> 1]!;
  for (let k = maxima.length - 1; k >= 0; k -= 1) if (score[maxima[k]!]! >= 0.5 * median) return maxima[k]!;
  return maxima[maxima.length - 1]!;
}

/** Drop beats at either end whose onset strength is under half the RMS of the beats' strengths. */
function trimmed(beats: number[], local: Float64Array): number[] {
  const rms = Math.sqrt(beats.reduce((a, b) => a + local[b]! ** 2, 0) / (beats.length || 1));
  let first = 0;
  let end = beats.length;
  while (first < end && local[beats[first]!]! < 0.5 * rms) first += 1;
  while (end > first && local[beats[end - 1]!]! < 0.5 * rms) end -= 1;
  return beats.slice(first, end);
}

function interpolate(xs: number[], ys: number[], x: number): number {
  if (x <= xs[0]!) return ys[0]!;
  for (let i = 1; i < xs.length; i += 1) {
    if (x <= xs[i]!) {
      const t = (x - xs[i - 1]!) / (xs[i]! - xs[i - 1]!);
      return ys[i - 1]! * (1 - t) + ys[i]! * t;
    }
  }
  return ys[ys.length - 1]!;
}

/** The period through the piece: eight-second windows a second apart, held within 10% of the global period, median-smoothed. */
function localPeriods(curve: Float64Array, fps: number, period: number): (frame: number) => number {
  const window = Math.round(LOCAL_WINDOW_SECONDS * fps);
  const hop = Math.round(fps);
  const range = {
    shortest: Math.max(fullRange(fps).shortest, Math.floor(period * 0.9)),
    longest: Math.min(fullRange(fps).longest, Math.ceil(period * 1.1)),
  };
  const centres: number[] = [];
  const periods: number[] = [];
  for (let start = 0; start === 0 || start + window <= curve.length; start += hop) {
    const end = Math.min(curve.length, start + window);
    periods.push(beatPeriod(curve.subarray(start, end), fps, range).period);
    centres.push((start + end) / 2);
  }
  const median = periods.map((_, i) => {
    const near = periods.slice(Math.max(0, i - 2), i + 3).sort((a, b) => a - b);
    return near[near.length >> 1]!;
  });
  return (frame) => interpolate(centres, median, frame);
}

function onGridStart(frames: number[], periodAt: (frame: number) => number): number[] {
  if (frames.length < 2 || frames[0]! > 1) return frames;
  const gap = frames[1]! - frames[0]!;
  return Math.abs(gap / periodAt(frames[0]!) - 1) <= START_GRID_TOLERANCE ? frames : frames.slice(1);
}

function beatFrames(curve: Float64Array, fps: number, period: number): { frames: number[]; local: Float64Array } {
  const local = smoothed(curve, period);
  const periodAt = localPeriods(curve, fps, period);
  const { score, back } = cumulativeScore(local, periodAt);
  const beats: number[] = [];
  for (let i = lastBeat(score); i >= 0; i = back[i]!) beats.push(i);
  return { frames: onGridStart(trimmed(beats.reverse(), local), periodAt), local };
}

/** How much stronger the smoothed onsets are on the beats than on average, as a share: 0 is no stronger. */
function onsetLift(frames: number[], local: Float64Array): number {
  const overall = local.reduce((a, b) => a + b, 0) / (local.length || 1);
  const onBeats = frames.reduce((a, f) => a + local[f]!, 0) / (frames.length || 1);
  return overall > 0 ? onBeats / overall - 1 : 0;
}

const mean = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0) / (values.length || 1);

function zScored(values: number[]): number[] {
  const centre = mean(values);
  const spread = Math.sqrt(mean(values.map((v) => (v - centre) ** 2))) || 1;
  return values.map((v) => (v - centre) / spread);
}

/** The unit-length mean chroma from one time to another, in seconds, leaving out frames that already hear the next onset. */
function chromaBetween({ chroma, chromaFps }: BandFrames, from: number, to: number): number[] {
  const middle = Math.round(((from + to) / 2) * chromaFps);
  let first = Math.ceil(from * chromaFps);
  let end = Math.floor((to - CHROMA_REACH_SECONDS) * chromaFps) + 1;
  if (end <= first) [first, end] = [middle, middle + 1];
  const sum = new Array<number>(12).fill(0);
  for (let f = first; f < end; f += 1) for (let c = 0; c < 12; c += 1) sum[c]! += chroma[f]?.[c] ?? 0;
  const length = Math.hypot(...sum) || 1;
  return sum.map((v) => v / length);
}

const cosine = (a: number[], b: number[]): number => a.reduce((sum, v, i) => sum + v * b[i]!, 0);

/** How much the harmony changes at each beat: the chroma `span` beats before it against the `span` after. */
function harmonicChange(beats: number[], fps: number, frames: BandFrames, span: number): number[] {
  return beats.map((f, k) => {
    if (k < span || k + span >= beats.length) return 0;
    const before = chromaBetween(frames, beats[k - span]! / fps, f / fps);
    return 1 - cosine(before, chromaBetween(frames, f / fps, beats[k + span]! / fps));
  });
}

/** Each beat's evidence of starting a bar: a low-end hit, a chord change, and a chord change over half a bar. */
function barStartEvidence(beats: number[], curves: OnsetCurves, frames: BandFrames): number[] {
  const lowHit = (f: number): number => Math.max(...[-1, 0, 1, 2].map((d) => curves.low[f + d] ?? 0));
  const cues = [
    zScored(beats.map(lowHit)),
    zScored(harmonicChange(beats, curves.fps, frames, 1)),
    zScored(harmonicChange(beats, curves.fps, frames, 2)),
  ];
  return beats.map((_, k) => cues.reduce((sum, cue) => sum + cue[k]!, 0));
}

function barPhase(beats: number[], curves: OnsetCurves, frames: BandFrames): { meter: number; phase: number; contrast: number } {
  const evidence = barStartEvidence(beats, curves, frames);
  let best = { meter: 4, phase: 0, contrast: -Infinity };
  for (const meter of [4, 3]) {
    for (let phase = 0; phase < meter; phase += 1) {
      const on = evidence.filter((_, k) => (k - phase) % meter === 0);
      const off = evidence.filter((_, k) => (k - phase) % meter !== 0);
      const contrast = (mean(on) - mean(off)) * (meter === 3 ? TRIPLE_METER_HANDICAP : 1);
      if (contrast > best.contrast) best = { meter, phase, contrast };
    }
  }
  return best;
}

function downbeatsOf(beatList: number[], times: number[], curves: OnsetCurves, frames: BandFrames): DownbeatsResult {
  const bar = beatList.length >= 6 ? barPhase(beatList, curves, frames) : null;
  return {
    times: bar ? times.filter((_, k) => (k - bar.phase) % bar.meter === 0) : [],
    meter: bar?.meter ?? null,
    confidence: 'low',
  };
}

export function medianInterval(times: readonly number[]): number | null {
  const gaps = times
    .slice(1)
    .map((t, i) => t - times[i]!)
    .sort((a, b) => a - b);
  return gaps.length ? gaps[gaps.length >> 1]! : null;
}

const noRhythm = (confidence: number, reason = 'no steady beat'): RhythmResult => ({
  beats: { times: [], confidence, reason },
  downbeats: { times: [], meter: null, confidence: 'low' },
});

/** Clarity of the period, scaled down when the beats are under three times as strong as the onsets around them. */
const beatConfidence = (clarity: number, lift: number): number => round(Math.max(0, Math.min(1, clarity)) * Math.max(0, Math.min(1, lift / 3)));

/** Beats and downbeats of `frames`, a signal's band energies and chroma. */
function rhythmOf(frames: BandFrames): RhythmResult {
  const curves = onsetCurves(frames);
  const { period, clarity } = beatPeriod(curves.broad, curves.fps);
  if (curves.broad.length < SHORTEST_SECONDS * curves.fps) return noRhythm(0, 'too short for a steady beat');
  if (!curves.broad.some((v) => v > 0) || curves.broad.length < 2 * period) return noRhythm(0);
  const { frames: beatList, local } = beatFrames(curves.broad, curves.fps, period);
  const confidence = beatConfidence(clarity, onsetLift(beatList, local));
  if (beatList.length < 4 || confidence < STEADY_BEAT_CONFIDENCE) return noRhythm(confidence);
  const times = beatList.map((f) => round(Math.max(0, (f || -1) / curves.fps + ONSET_LAG_SECONDS)));
  return { beats: { times, confidence }, downbeats: downbeatsOf(beatList, times, curves, frames) };
}

function steadyInterval(times: readonly number[]): number | null {
  const median = medianInterval(times);
  if (!median) return null;
  const near = times
    .slice(1)
    .map((t, i) => t - times[i]!)
    .filter((gap) => Math.abs(gap - median) <= 0.1 * median);
  return near.reduce((a, b) => a + b, 0) / near.length;
}

/** Tempo from beat times: the steady interval, and a curve over ±4 s windows. */
export function tempoOf(times: readonly number[]): TempoResult {
  const interval = steadyInterval(times);
  if (!interval) return { value: null, curve: [] };
  const bpm = (gap: number): number => Math.round(600 / gap) / 10;
  const curve: TempoPoint[] = [];
  const last = times[times.length - 1]!;
  for (let t = times[0]!; t <= last; t += TEMPO_STEP_SECONDS) {
    const gap = steadyInterval(times.filter((b) => Math.abs(b - t) <= TEMPO_STEP_SECONDS));
    if (gap) curve.push({ t: round(t), bpm: bpm(gap) });
  }
  return { value: bpm(interval), curve };
}

/** Beats, downbeats and tempo of decoded channels, times in seconds from the start of the signal. */
export function rhythmFromChannels(
  channels: readonly Float32Array[],
  sampleRate: number,
): RhythmResult & { tempo: TempoResult } {
  const rhythm = rhythmOf(bandFrames(channels, sampleRate));
  return { ...rhythm, tempo: tempoOf(rhythm.beats.times) };
}

export interface BeatEvidence {
  confidence: number;
  lift: number;
}

/** Steady-beat confidence over six seconds around each time, and its onset's lift there, at any level. */
export function localBeatEvidence(
  channels: readonly Float32Array[],
  sampleRate: number,
  times: readonly number[],
  beatSeconds?: number,
): BeatEvidence[] {
  const { broad, fps } = onsetCurves(bandFrames(channels, sampleRate));
  const half = Math.round((SPAN_SECONDS / 2) * fps);
  const whole = beatSeconds ?? medianInterval(times) ?? 0;
  if (whole * fps < 2) return times.map(() => ({ confidence: 0, lift: 0 }));
  const local = smoothed(broad, whole * fps);
  return times.map((t) => {
    const centre = Math.round((t - ONSET_LAG_SECONDS) * fps);
    const from = Math.max(0, centre - half);
    const to = Math.min(broad.length, centre + half);
    const near = times.filter((other) => Math.abs(other - t) * fps <= half);
    const lag = Math.round((beatSeconds ?? medianInterval(near) ?? whole) * fps);
    const ac = autocorrelation(broad.subarray(from, to), lag + 1);
    const clarity = Math.max(ac[lag - 1] ?? 0, ac[lag] ?? 0, ac[lag + 1] ?? 0);
    const span = local.subarray(from, to);
    const spanMean = span.reduce((sum, v) => sum + v, 0) / (span.length || 1);
    const peak = Math.max(...[-2, -1, 0, 1, 2].map((d) => local[centre + d] ?? 0));
    const lift = spanMean > 0 ? peak / spanMean - 1 : 0;
    return { confidence: beatConfidence(clarity, lift), lift };
  });
}

function decodeStereoPcm(bin: string, file: string, start: number, span: number | null): Promise<Float32Array[]> {
  return new Promise((resolvePromise, reject) => {
    const args = ['-v', 'error'];
    if (start > 0) args.push('-ss', String(start));
    args.push('-i', file);
    if (span !== null && span > 0) args.push('-t', String(span));
    args.push('-vn', '-ac', '2', '-ar', String(ANALYSIS_RATE), '-f', 'f32le', '-');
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
      const frames = Math.floor(raw.length / 8);
      const left = new Float32Array(frames);
      const right = new Float32Array(frames);
      for (let i = 0; i < frames; i += 1) {
        left[i] = raw.readFloatLE(i * 8);
        right[i] = raw.readFloatLE(i * 8 + 4);
      }
      resolvePromise([left, right]);
    });
  });
}

/**
 * Analyse the rhythm of an audio or video file: beats with a confidence, downbeats with a
 * meter (3 or 4) and a tempo value plus a curve over ±4 s windows. Times are on the source
 * clock (window `start` added back).
 */
export async function analyzeRhythm(file: string, options: RhythmOptions = {}): Promise<RhythmReport> {
  const start = Math.max(0, options.start ?? 0);
  const span = options.end === undefined ? null : Math.max(0, options.end - start);
  const bin = options.ffmpegPath ?? (await resolveFfmpeg()).ffmpeg;
  const channels = await decodeStereoPcm(bin, file, start, span);
  const duration = round((channels[0]?.length ?? 0) / ANALYSIS_RATE);
  const result = rhythmFromChannels(channels, ANALYSIS_RATE);
  const shift = (t: number): number => round(t + start);
  const curve = result.tempo.curve.map((point) => ({ t: shift(point.t), bpm: point.bpm }));
  return {
    start,
    duration,
    bpm: result.tempo.value,
    beats: {
      times: result.beats.times.map(shift),
      ...(result.beats.confidence === undefined ? {} : { confidence: result.beats.confidence }),
      ...(result.beats.reason === undefined ? {} : { reason: result.beats.reason }),
    },
    downbeats: {
      times: result.downbeats.times.map(shift),
      meter: result.downbeats.meter,
      ...(result.downbeats.confidence === undefined ? {} : { confidence: result.downbeats.confidence }),
    },
    tempo: { value: result.tempo.value, curve },
  };
}
