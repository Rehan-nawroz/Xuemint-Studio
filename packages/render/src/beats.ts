import { spawn } from 'node:child_process';
import { AUDIO_ENERGY_HOP, AUDIO_ENERGY_MAX, XuemintError } from '@xuemint/schema';
import { resolveFfmpeg } from './ffmpeg.js';

/**
 * Beat and onset detection for a music bed or any audio source.
 * Shared by MCP `audio_beats`, CLI `beats` and the Studio chat tool surface so cut lists can
 * snap to the beat instead of guessing from the waveform.
 *
 * The signal path is small and deterministic: decode to mono 16 kHz PCM, run a 512-point FFT
 * every 10 ms, take log-magnitude spectral flux, pick adaptive onset peaks, estimate the tempo
 * from the autocorrelation of the onset envelope (60-200 BPM) and lay a phase-aligned beat grid
 * over the window, snapping each grid beat to a nearby onset when one is close.
 */

export const BEATS_SAMPLE_RATE = 16000;
export const BEATS_HOP = 160;
/** Frames per second of the onset envelope (10 ms hop). */
export const BEATS_FRAME_RATE = BEATS_SAMPLE_RATE / BEATS_HOP;

export const BEATS_MIN_BPM = 60;
export const BEATS_MAX_BPM = 200;
const WINDOW = 512;
const MIN_FRAMES = 8;
/** Below this smoothed flux the signal is steady (a tone) or silent and has no onsets. */
const ONSET_FLOOR = 0.25;

export type BeatsOptions = {
  /** Absolute path of the audio or video file to analyse. */
  file: string;
  /** Optional window start in seconds on the source clock. Defaults to 0. */
  start?: number;
  /** Optional window end in seconds on the source clock. Defaults to the end of the audio. */
  end?: number;
  /** Lowest tempo to consider (40..120). Defaults to 60. */
  minBpm?: number;
  /** Highest tempo to consider (120..300). Defaults to 200. */
  maxBpm?: number;
  /** Minimum onset excess over the local mean (0..5). Lower finds more onsets. Defaults to 0.6. */
  threshold?: number;
  /** Minimum spacing between reported onsets in seconds (0.03..1). Defaults to 0.12. */
  minGap?: number;
  /** Also compute the normalised RMS energy envelope (0..1) for audio-driven links. Default false. */
  energy?: boolean;
  /** Energy window length in seconds (0.01..5). Defaults to 0.05. */
  energyHop?: number;
  ffmpegPath?: string;
};

/** Normalised loudness envelope on the source clock: values[i] is the RMS of the window at start + i * hop, divided by the loudest window. */
export type AudioEnergyReport = { start: number; hop: number; values: number[] };

export type BeatsReport = {
  /** Window start on the source clock, in seconds. */
  start: number;
  /** Window end on the source clock, in seconds. */
  end: number;
  /** Length of the analysed window, in seconds. */
  duration: number;
  /** Estimated tempo, or null when the audio has no steady pulse. */
  bpm: number | null;
  /** Seconds between beats (60 / bpm), or null when there is no pulse. */
  beatInterval: number | null;
  /** Beat times on the source clock, in seconds. */
  beats: number[];
  /** Detected onsets (drum hits, note attacks) on the source clock, in seconds. */
  onsets: number[];
  /** Normalised RMS envelope, present when `energy: true` was asked for. */
  energy?: AudioEnergyReport;
};

function round(value: number, digits = 3): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function decodePcm(bin: string, file: string, start: number, span: number | null): Promise<Float32Array> {
  return new Promise((resolvePromise, reject) => {
    const args = ['-v', 'error'];
    if (start > 0) args.push('-ss', String(start));
    args.push('-i', file);
    if (span !== null) args.push('-t', String(span));
    args.push('-vn', '-ac', '1', '-ar', String(BEATS_SAMPLE_RATE), '-f', 's16le', '-');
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
      const samples = new Float32Array(Math.floor(raw.length / 2));
      for (let i = 0; i < samples.length; i += 1) samples[i] = raw.readInt16LE(i * 2) / 32768;
      resolvePromise(samples);
    });
  });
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

/** Log-magnitude spectral flux sampled every hop, plus the frame times it stands for. */
export function spectralFlux(samples: Float32Array): Float32Array {
  const frames = Math.floor((samples.length - WINDOW) / BEATS_HOP) + 1;
  const flux = new Float32Array(Math.max(0, frames));
  if (frames <= 0) return flux;
  const hann = new Float64Array(WINDOW);
  for (let i = 0; i < WINDOW; i += 1) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (WINDOW - 1));
  const re = new Float64Array(WINDOW);
  const im = new Float64Array(WINDOW);
  let prev: Float64Array | null = null;
  for (let f = 0; f < frames; f += 1) {
    const base = f * BEATS_HOP;
    for (let i = 0; i < WINDOW; i += 1) {
      const value = samples[base + i] ?? 0;
      re[i] = value * hann[i]!;
      im[i] = 0;
    }
    fft(re, im);
    const mags = new Float64Array(WINDOW / 2);
    for (let k = 1; k < WINDOW / 2; k += 1) {
      mags[k] = Math.log10(1 + 4 * Math.hypot(re[k]!, im[k]!));
    }
    if (prev !== null) {
      let diff = 0;
      for (let k = 1; k < WINDOW / 2; k += 1) {
        const delta = mags[k]! - prev[k]!;
        if (delta > 0) diff += delta;
      }
      flux[f] = diff;
    }
    prev = mags;
  }
  return flux;
}

/** Triangular 5-tap smoothing: keeps a one-frame spike a single clear peak instead of a plateau. */
function smooth(values: ArrayLike<number>, radius: number): Float64Array {
  const out = new Float64Array(values.length);
  const weights = radius === 2 ? [1, 2, 3, 2, 1] : null;
  for (let i = 0; i < values.length; i += 1) {
    let sum = 0;
    let total = 0;
    for (let offset = -radius; offset <= radius; offset += 1) {
      const index = i + offset;
      if (index < 0 || index >= values.length) continue;
      const weight = weights === null ? 1 : weights[offset + radius]!;
      sum += values[index]! * weight;
      total += weight;
    }
    out[i] = total === 0 ? 0 : sum / total;
  }
  return out;
}

/** Local mean of `values` over `i - radius .. i + radius`, excluding nothing; prefix-sum accelerated. */
function localMeans(values: ArrayLike<number>, radius: number): Float64Array {
  const n = values.length;
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i += 1) prefix[i + 1] = prefix[i]! + values[i]!;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const lo = Math.max(0, i - radius);
    const hi = Math.min(n - 1, i + radius);
    out[i] = (prefix[hi + 1]! - prefix[lo]!) / (hi - lo + 1);
  }
  return out;
}

export type OnsetOptions = {
  /** Minimum excess over the local mean (0..5). Defaults to 0.6. */
  threshold?: number;
  /** Minimum spacing between onsets in seconds (0.03..1). Defaults to 0.12. */
  minGap?: number;
};

/** Frame indices of onsets in a log-magnitude spectral flux envelope. */
export function pickOnsets(flux: ArrayLike<number>, options: OnsetOptions = {}): number[] {
  const threshold = options.threshold ?? 0.6;
  const minGapFrames = Math.max(1, Math.round((options.minGap ?? 0.12) * BEATS_FRAME_RATE));
  const n = flux.length;
  if (n < 3) return [];
  const sm = smooth(flux, 2);
  let peak = 0;
  for (let i = 0; i < n; i += 1) if (sm[i]! > peak) peak = sm[i]!;
  if (peak < ONSET_FLOOR) return [];
  const means = localMeans(sm, Math.round(0.18 * BEATS_FRAME_RATE));
  type Candidate = { frame: number; strength: number };
  const candidates: Candidate[] = [];
  for (let i = 2; i < n - 2; i += 1) {
    const v = sm[i]!;
    const floor = Math.max(means[i]! * (1 + threshold), peak * 0.05, 1e-6);
    if (v < floor) continue;
    if (v < sm[i - 1]! || v < sm[i + 1]!) continue;
    if (v <= sm[i - 2]! || v <= sm[i + 2]!) continue;
    candidates.push({ frame: i, strength: v });
  }
  /* Within the gap only the strongest candidate survives. */
  const kept: Candidate[] = [];
  for (const candidate of candidates) {
    const last = kept[kept.length - 1];
    if (last !== undefined && candidate.frame - last.frame < minGapFrames) {
      if (candidate.strength > last.strength) kept[kept.length - 1] = candidate;
    } else {
      kept.push(candidate);
    }
  }
  return kept.map((candidate) => candidate.frame);
}

/** Sample-accurate-ish frame time: a flux frame stands for the centre of its analysis window. */
function frameSeconds(frame: number, start: number): number {
  return start + (frame * BEATS_HOP + WINDOW / 2) / BEATS_SAMPLE_RATE;
}

function interpolate(values: Float64Array, position: number): number {
  if (position < 0 || position > values.length - 1) return 0;
  const lo = Math.floor(position);
  const hi = Math.min(values.length - 1, lo + 1);
  const frac = position - lo;
  return values[lo]! * (1 - frac) + values[hi]! * frac;
}

export type TempoOptions = {
  minBpm?: number;
  maxBpm?: number;
  threshold?: number;
};

export type TempoReport = {
  bpm: number | null;
  periodFrames: number | null;
  confidence: number;
  /** Phase of the first beat in frames, in `[0, period)`. */
  phaseFrames: number | null;
};

/**
 * Estimate the tempo of a flux envelope via the autocorrelation of its onset strength.
 * `score[L] = acf[L] + 0.5 * acf[2L]` prefers the true pulse over double-time aliases.
 */
export function estimateTempo(flux: ArrayLike<number>, options: TempoOptions = {}): TempoReport {
  const minBpm = options.minBpm ?? BEATS_MIN_BPM;
  const maxBpm = options.maxBpm ?? BEATS_MAX_BPM;
  const threshold = options.threshold ?? 0.6;
  const n = flux.length;
  const empty: TempoReport = { bpm: null, periodFrames: null, confidence: 0, phaseFrames: null };
  if (n < MIN_FRAMES) return empty;

  const sm = smooth(flux, 2);
  const means = localMeans(sm, Math.round(0.18 * BEATS_FRAME_RATE));
  const envelope = new Float64Array(n);
  let total = 0;
  for (let i = 0; i < n; i += 1) {
    const value = Math.max(0, sm[i]! - means[i]! * (1 + threshold) * 0.5);
    envelope[i] = value;
    total += value;
  }
  let fluxPeak = 0;
  for (let i = 0; i < n; i += 1) if (sm[i]! > fluxPeak) fluxPeak = sm[i]!;
  if (fluxPeak < ONSET_FLOOR || total <= 1e-6) return empty;
  const mean = total / n;
  for (let i = 0; i < n; i += 1) envelope[i] = envelope[i]! - mean;
  let energy = 0;
  for (let i = 0; i < n; i += 1) energy += envelope[i]! * envelope[i]!;
  if (energy <= 1e-9) return empty;

  const lagMin = Math.max(1, Math.floor((60 / maxBpm) * BEATS_FRAME_RATE));
  const lagMax = Math.ceil((60 / minBpm) * BEATS_FRAME_RATE);
  const reach = Math.min(n - 1, lagMax * 3);
  const acf = new Float64Array(reach + 1);
  for (let lag = 1; lag <= reach; lag += 1) {
    let sum = 0;
    for (let i = 0; i + lag < n; i += 1) sum += envelope[i]! * envelope[i + lag]!;
    acf[lag] = sum / (n - lag) / (energy / n);
  }
  /* A gentle log-normal prior around 120 BPM breaks octave ties toward the musical tempo. */
  const weightAt = (lag: number): number => {
    const bpmAtLag = 60 / (lag / BEATS_FRAME_RATE);
    return Math.exp(-0.5 * (Math.log2(bpmAtLag / 120) / 0.8) ** 2);
  };
  const scoreAt = (lag: number): number => {
    const a = interpolate(acf, lag);
    const b = lag * 2 <= reach ? interpolate(acf, lag * 2) : 0;
    const c = lag * 3 <= reach ? interpolate(acf, lag * 3) : 0;
    return (a + 0.5 * b + 0.25 * c) * weightAt(lag);
  };

  /* Evaluate at quarter-frame resolution so 90, 140 and 174 BPM land where they should. */
  const steps = (lagMax - lagMin) * 4;
  let bestLag = lagMin;
  let bestScore = -Infinity;
  for (let s = 0; s <= steps; s += 1) {
    const lag = lagMin + s / 4;
    const score = scoreAt(lag);
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }
  const confidence = Math.max(0, interpolate(acf, bestLag));
  if (bestScore <= 0.02 || confidence < 0.08) return empty;

  /* Parabolic refinement around the winning lag. */
  const left = scoreAt(bestLag - 0.25);
  const right = scoreAt(bestLag + 0.25);
  const denom = left - 2 * bestScore + right;
  let periodFrames = bestLag;
  if (Math.abs(denom) > 1e-9) periodFrames += (0.5 * (left - right)) / denom * 0.25;
  periodFrames = Math.max(lagMin, Math.min(lagMax, periodFrames));

  /* Pick the phase that collects the most onset energy along the grid. */
  let bestPhase = 0;
  let bestPhaseScore = -Infinity;
  const phaseSteps = Math.max(1, Math.round(periodFrames * 8));
  for (let step = 0; step < phaseSteps; step += 1) {
    const phase = (step / phaseSteps) * periodFrames;
    let sum = 0;
    for (let frame = phase; frame < n; frame += periodFrames) sum += interpolate(envelope, frame);
    if (sum > bestPhaseScore) {
      bestPhaseScore = sum;
      bestPhase = phase;
    }
  }
  const bpm = 60 / (periodFrames / BEATS_FRAME_RATE);
  return { bpm: round(bpm, 1), periodFrames, confidence: round(confidence, 3), phaseFrames: bestPhase };
}

function rmsEnvelope(samples: Float32Array, hop: number): number[] {
  const window = Math.max(1, Math.round(hop * BEATS_SAMPLE_RATE));
  const count = Math.max(1, Math.ceil(samples.length / window));
  const rms = new Array<number>(count);
  let peak = 0;
  for (let index = 0; index < count; index += 1) {
    const from = index * window;
    const to = Math.min(samples.length, from + window);
    let sum = 0;
    for (let i = from; i < to; i += 1) sum += samples[i]! * samples[i]!;
    const value = to > from ? Math.sqrt(sum / (to - from)) : 0;
    rms[index] = value;
    if (value > peak) peak = value;
  }
  return peak > 0 ? rms.map((value) => Math.round((value / peak) * 10000) / 10000) : rms.map(() => 0);
}

/** RMS envelope normalised to the loudest window; long audio widens the hop so the sample count stays bounded. */
function energyReport(samples: Float32Array, start: number, hop: number): AudioEnergyReport {
  const duration = samples.length / BEATS_SAMPLE_RATE;
  const useHop = duration / hop > AUDIO_ENERGY_MAX ? Math.ceil((duration / AUDIO_ENERGY_MAX) * 1000) / 1000 : hop;
  return { start: round(start, 3), hop: round(useHop, 4), values: rmsEnvelope(samples, useHop) };
}

function validateRange(start: number, end: number | undefined): void {
  if (!Number.isFinite(start) || start < 0) {
    throw new XuemintError('INVALID_ARGS', 'Start must be a non-negative number of seconds.', { start });
  }
  if (end !== undefined && (!Number.isFinite(end) || end <= start)) {
    throw new XuemintError('INVALID_ARGS', 'End must be a number of seconds greater than start.', { start, end });
  }
}

/**
 * Detect beats and onsets in an audio file. Times are reported on the source clock
 * (seconds from the start of the file), so a clip placed at `in` can be snapped by adding `in`.
 */
export async function detectBeats(options: BeatsOptions): Promise<BeatsReport> {
  const start = options.start ?? 0;
  validateRange(start, options.end);
  const minBpm = options.minBpm ?? BEATS_MIN_BPM;
  const maxBpm = options.maxBpm ?? BEATS_MAX_BPM;
  const threshold = options.threshold ?? 0.6;
  const minGap = options.minGap ?? 0.12;
  if (!Number.isFinite(minBpm) || !Number.isFinite(maxBpm) || minBpm < 40 || maxBpm > 300 || minBpm * 1.05 > maxBpm) {
    throw new XuemintError('INVALID_ARGS', 'minBpm and maxBpm must satisfy 40 <= minBpm < maxBpm <= 300.', { minBpm, maxBpm });
  }
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 5) {
    throw new XuemintError('INVALID_ARGS', 'Threshold must be between 0 and 5.', { threshold });
  }
  if (!Number.isFinite(minGap) || minGap < 0.03 || minGap > 1) {
    throw new XuemintError('INVALID_ARGS', 'minGap must be between 0.03 and 1 seconds.', { minGap });
  }
  const energyHop = options.energyHop ?? AUDIO_ENERGY_HOP;
  if (!Number.isFinite(energyHop) || energyHop < 0.01 || energyHop > 5) {
    throw new XuemintError('INVALID_ARGS', 'energyHop must be between 0.01 and 5 seconds.', { energyHop });
  }
  const span = options.end === undefined ? null : options.end - start;
  const bin = options.ffmpegPath ?? (await resolveFfmpeg()).ffmpeg;
  const samples = await decodePcm(bin, options.file, start, span);
  const energy = options.energy === true ? energyReport(samples, start, energyHop) : undefined;
  if (samples.length < WINDOW) {
    return {
      start: round(start),
      end: round(options.end ?? start),
      duration: round(options.end === undefined ? 0 : options.end - start),
      bpm: null,
      beatInterval: null,
      beats: [],
      onsets: [],
      ...(energy === undefined ? {} : { energy }),
    };
  }
  const duration = samples.length / BEATS_SAMPLE_RATE;
  const end = options.end ?? start + duration;
  const flux = spectralFlux(samples);
  const onsetFrames = pickOnsets(flux, { threshold, minGap });
  const onsets = onsetFrames.map((frame) => round(frameSeconds(frame, start), 3));
  const tempo = estimateTempo(flux, { minBpm, maxBpm, threshold });
  const beats: number[] = [];
  if (tempo.bpm !== null && tempo.periodFrames !== null && tempo.phaseFrames !== null) {
    const period = tempo.periodFrames;
    const snap = 0.07;
    const frames = flux.length;
    for (let frame = tempo.phaseFrames; frame < frames; frame += period) {
      const time = frameSeconds(frame, start);
      if (time > end + 1e-6) break;
      /* Snap to a nearby onset so a beat lands on the actual hit where one exists. */
      let chosen = time;
      let nearest = snap;
      for (const onset of onsets) {
        const delta = Math.abs(onset - time);
        if (delta <= nearest) {
          nearest = delta;
          chosen = onset;
        }
      }
      const rounded = round(chosen, 3);
      if (beats.length === 0 || rounded - beats[beats.length - 1]! > 0.05) beats.push(rounded);
    }
  }
  const bpm = tempo.bpm;
  return {
    start: round(start),
    end: round(end),
    duration: round(end - start),
    bpm,
    beatInterval: bpm === null ? null : round(60 / bpm, 4),
    beats,
    onsets,
    ...(energy === undefined ? {} : { energy }),
  };
}
