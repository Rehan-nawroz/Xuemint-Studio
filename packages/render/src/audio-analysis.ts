import { spawn } from 'node:child_process';
import { XuemintError, type Keyframe } from '@xuemint/schema';
import { detectBeats } from './beats.js';
import { resolveFfmpeg } from './ffmpeg.js';

/**
 * Audio analysis beyond beats: section detection (band and chroma features, self-similarity and
 * Foote checkerboard novelty, boundaries snapped to beats), adaptive levelling (windowed RMS
 * with attack/release smoothing turned into volume keyframes) and a loudness summary. The
 * section and leveller designs follow HyperFrames' audioSections.ts and audioLeveller.ts
 * (Apache-2.0, see THIRD_PARTY_NOTICES.md).
 */

const ANALYSIS_RATE = 22050;
const FRAME_SIZE = 1024;
const CHROMA_SIZE = 4096;
const CHROMA_FPS = 10;
const BLOCK_SECONDS = 0.5;
const KERNEL_BLOCKS = 16;
const SAME_SECTION = 0.9;

const LEVELLER_FRAME_SECONDS = 4096 / 48_000;
const LEVELLER_POINT_BUDGET = 400;
const LEVELLER_FLOOR_BELOW_PEAK_DB = 42;
const LEVELLER_MAX_LIFT_DB = 12;
const LEVELLER_MAX_CUT_DB = 12;
const LEVELLER_SNAP_DB = 0.4;
const LEVELLER_ATTACK_S = 0.35;
const LEVELLER_RELEASE_S = 0.9;

export type AudioSection = { start: number; end: number; label: string };

export type SectionsReport = { duration: number; spans: AudioSection[]; beats: number[] };

export type LevellerPoint = { t: number; v: number };

export type LevellerReport = { points: LevellerPoint[]; summary: string; strength: number };

export type AudioAnalysisReport = {
  duration: number;
  bpm: number | null;
  beats: number[];
  onsets: number[];
  sections: AudioSection[];
  loudness: { peakDb: number; rmsDb: number; crestDb: number };
};

type BandFrames = { fps: number; bands: Float64Array[]; chroma: Float64Array[]; chromaFps: number };

function round(value: number, digits = 3): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function decodeAnalysisPcm(file: string, bin: string, start: number, end: number | undefined): Promise<Float32Array> {
  return new Promise((resolvePromise, reject) => {
    const args = ['-v', 'error'];
    if (start > 0) args.push('-ss', String(start));
    args.push('-i', file);
    if (end !== undefined && end > start) args.push('-t', String(end - start));
    args.push('-vn', '-ac', '1', '-ar', String(ANALYSIS_RATE), '-f', 'f32le', '-');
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
        reject(new XuemintError('ASSET_UNREADABLE', `ffmpeg could not decode audio from ${file}.`, { file, stderr: Buffer.concat(err).toString('utf8').trim() }));
        return;
      }
      const raw = Buffer.concat(out);
      const count = Math.floor(raw.length / 4);
      const samples = new Float32Array(count);
      for (let i = 0; i < count; i += 1) samples[i] = raw.readFloatLE(i * 4);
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

function hann(size: number): Float64Array {
  return Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
}

function bandEdges(sampleRate: number): number[] {
  const binHz = sampleRate / FRAME_SIZE;
  const edges: number[] = [];
  for (let hz = 30; hz < 9000; hz *= 2 ** (1 / 5)) edges.push(Math.max(1, Math.round(hz / binHz)));
  return edges;
}

/** Log energy per frame in log-spaced bands and a slower 12-bin chroma profile. */
function bandFrames(samples: Float32Array, sampleRate: number): BandFrames {
  const hop = Math.max(1, Math.round(sampleRate / 100));
  const fps = sampleRate / hop;
  const window = hann(FRAME_SIZE);
  const edges = bandEdges(sampleRate);
  const bandCount = Math.max(0, edges.length - 1);
  const frameCount = Math.max(0, Math.floor((samples.length - FRAME_SIZE) / hop) + 1);
  const bands: Float64Array[] = [];
  const re = new Float64Array(FRAME_SIZE);
  const im = new Float64Array(FRAME_SIZE);
  for (let f = 0; f < frameCount; f += 1) {
    const offset = f * hop;
    for (let i = 0; i < FRAME_SIZE; i += 1) {
      re[i] = (samples[offset + i] ?? 0) * window[i]!;
      im[i] = 0;
    }
    fft(re, im);
    const power = new Float64Array(FRAME_SIZE / 2);
    for (let bin = 0; bin < FRAME_SIZE / 2; bin += 1) power[bin] = re[bin]! * re[bin]! + im[bin]! * im[bin]!;
    const frame = new Float64Array(bandCount);
    for (let b = 0; b < bandCount; b += 1) {
      let sum = 0;
      for (let bin = edges[b]!; bin < edges[b + 1]! && bin < power.length; bin += 1) sum += power[bin]!;
      frame[b] = Math.log(1 + sum);
    }
    bands.push(frame);
  }
  const chromaHop = Math.max(1, Math.round(sampleRate / CHROMA_FPS));
  const chromaFps = sampleRate / chromaHop;
  const chromaWindow = hann(CHROMA_SIZE);
  const chromaCount = Math.max(0, Math.floor((samples.length - CHROMA_SIZE) / chromaHop) + 1);
  const chroma: Float64Array[] = [];
  const cre = new Float64Array(CHROMA_SIZE);
  const cim = new Float64Array(CHROMA_SIZE);
  for (let f = 0; f < chromaCount; f += 1) {
    const offset = f * chromaHop;
    for (let i = 0; i < CHROMA_SIZE; i += 1) {
      cre[i] = (samples[offset + i] ?? 0) * chromaWindow[i]!;
      cim[i] = 0;
    }
    fft(cre, cim);
    const profile = new Float64Array(12);
    for (let bin = 1; bin < CHROMA_SIZE / 2; bin += 1) {
      const hz = (bin * sampleRate) / CHROMA_SIZE;
      if (hz < 55 || hz > 2000) continue;
      const midi = 69 + 12 * Math.log2(hz / 440);
      const pc = ((Math.round(midi) % 12) + 12) % 12;
      profile[pc]! += Math.hypot(cre[bin]!, cim[bin]!);
    }
    const length = Math.hypot(...profile) || 1;
    for (let i = 0; i < 12; i += 1) profile[i] = profile[i]! / length;
    chroma.push(profile);
  }
  return { fps, bands, chroma, chromaFps };
}

function unit(vector: number[]): number[] {
  const length = Math.hypot(...vector) || 1;
  return vector.map((value) => value / length);
}

function meanOf(frames: ArrayLike<number>[]): number[] {
  const sum = new Array<number>(frames[0]?.length ?? 0).fill(0);
  for (const frame of frames) for (let b = 0; b < sum.length; b += 1) sum[b]! += frame[b]!;
  return sum.map((value) => value / (frames.length || 1));
}

function standardizeBands(blocks: number[][]): void {
  for (let b = 0; b < (blocks[0]?.length ?? 0); b += 1) {
    const column = blocks.map((block) => block[b]!);
    const mean = column.reduce((total, value) => total + value, 0) / column.length;
    const spread = Math.sqrt(column.reduce((total, value) => total + (value - mean) ** 2, 0) / column.length);
    for (const block of blocks) block[b] = (block[b]! - mean) / (spread || 1);
  }
}

function blockFeatures(frames: BandFrames): number[][] {
  const per = Math.max(1, Math.round(BLOCK_SECONDS * frames.fps));
  const chromaPer = Math.max(1, Math.round(BLOCK_SECONDS * frames.chromaFps));
  const blocks: number[][] = [];
  for (let start = 0, b = 0; start + per <= frames.bands.length; start += per, b += 1) {
    const pitch = meanOf(frames.chroma.slice(b * chromaPer, (b + 1) * chromaPer)).map(Math.log1p);
    blocks.push([...meanOf(frames.bands.slice(start, start + per)), ...unit(pitch)]);
  }
  standardizeBands(blocks);
  const split = frames.bands[0]?.length ?? 0;
  return blocks.map((block) => [...unit(block.slice(0, split)), ...unit(block.slice(split))].map((value) => value * Math.SQRT1_2));
}

const dot = (a: number[], b: number[]): number => a.reduce((sum, value, i) => sum + value * b[i]!, 0);

const CHECKERBOARD = (() => {
  const offsets = Array.from({ length: 2 * KERNEL_BLOCKS }, (_, k) => k - KERNEL_BLOCKS);
  const taper = (k: number): number => Math.exp(-0.5 * (((k < 0 ? -k - 1 : k) + 0.5) / (KERNEL_BLOCKS / 2)) ** 2);
  return offsets.map((a) => offsets.map((b) => (a < 0 === b < 0 ? 1 : -1) * taper(a) * taper(b)));
})();

function noveltyAt(blocks: number[][], i: number): number {
  let sum = 0;
  CHECKERBOARD.forEach((row, a) => {
    const x = blocks[i + a - KERNEL_BLOCKS];
    if (x === undefined) return;
    row.forEach((weight, b) => {
      const y = blocks[i + b - KERNEL_BLOCKS];
      if (y !== undefined) sum += weight * dot(x, y);
    });
  });
  return sum;
}

function boundaryBlocks(curve: number[], minBlocks: number): number[] {
  const mean = curve.reduce((total, value) => total + value, 0) / (curve.length || 1);
  const spread = Math.sqrt(curve.reduce((total, value) => total + (value - mean) ** 2, 0) / (curve.length || 1));
  const peaks: number[] = [];
  for (let i = minBlocks; i <= curve.length - minBlocks; i += 1) {
    const neighbourhood = curve.slice(Math.max(0, i - minBlocks), i + minBlocks + 1);
    if (curve[i]! < Math.max(...neighbourhood) || curve[i]! <= mean + spread) continue;
    if (peaks.length === 0 || i - peaks[peaks.length - 1]! >= minBlocks) peaks.push(i);
  }
  return peaks;
}

function sectionLabels(blocks: number[][], edges: number[]): string[] {
  const means: number[][] = [];
  const letters: string[] = [];
  for (let s = 0; s + 1 < edges.length; s += 1) {
    const part = blocks.slice(edges[s]!, edges[s + 1]!);
    if (part.length === 0) continue;
    const mean = unit(part[0]!.map((_, b) => part.reduce((total, block) => total + block[b]!, 0)));
    const match = means.findIndex((other) => dot(other, mean) >= SAME_SECTION);
    letters.push(match >= 0 ? letters[match]! : String.fromCharCode(65 + (new Set(letters).size % 26)));
    means.push(mean);
  }
  return letters;
}

function medianInterval(times: readonly number[]): number | null {
  if (times.length < 2) return null;
  const gaps: number[] = [];
  for (let i = 1; i < times.length; i += 1) gaps.push(times[i]! - times[i - 1]!);
  gaps.sort((a, b) => a - b);
  return gaps[Math.floor(gaps.length / 2)] ?? null;
}

function snapToBeats(time: number, beats: readonly number[], tolerance: number): number {
  let best = time;
  let nearest = tolerance;
  for (const beat of beats) {
    const delta = Math.abs(beat - time);
    if (delta <= nearest) {
      nearest = delta;
      best = beat;
    }
  }
  return best;
}

export type SectionOptions = {
  /** Shortest section in seconds (default 4). */
  minSeconds?: number;
  /** Snap boundaries to the nearest beat (default true). */
  snap?: boolean;
  /** Window start on the source clock, in seconds. */
  start?: number;
  /** Window end on the source clock, in seconds. */
  end?: number;
};

/**
 * Detect musical sections: band and chroma features averaged into half-second blocks, a
 * self-similarity matrix and Foote checkerboard novelty; peaks are section boundaries, snapped
 * to the nearest beat, and sections that sound alike share a letter.
 */
export async function detectSections(file: string, options: SectionOptions = {}): Promise<SectionsReport> {
  const start = Math.max(0, options.start ?? 0);
  const { ffmpeg } = await resolveFfmpeg();
  const samples = await decodeAnalysisPcm(file, ffmpeg, start, options.end);
  const duration = round(samples.length / ANALYSIS_RATE);
  const blocks = blockFeatures(bandFrames(samples, ANALYSIS_RATE));
  const minBlocks = Math.max(1, Math.round((options.minSeconds ?? 4) / BLOCK_SECONDS));
  const beatsReport = await detectBeats({
    file,
    ...(options.start === undefined ? {} : { start: options.start }),
    ...(options.end === undefined ? {} : { end: options.end }),
  });
  const beats = beatsReport.beats.map((beat) => round(beat - start));
  if (blocks.length < 2 * minBlocks) {
    return { duration, spans: [{ start: 0, end: duration, label: 'A' }], beats };
  }
  const curve = blocks.map((_, i) => noveltyAt(blocks, i));
  const edges = [0, ...boundaryBlocks(curve, minBlocks), blocks.length];
  const letters = sectionLabels(blocks, edges);
  const tolerance = (medianInterval(beats) ?? 0) / 2;
  const times = edges.map((edge, i) =>
    i === 0 ? 0 : i === edges.length - 1 ? duration : round(options.snap === false ? edge * BLOCK_SECONDS : snapToBeats(edge * BLOCK_SECONDS, beats, tolerance)),
  );
  const spans: AudioSection[] = letters.map((label, index) => ({ start: times[index]!, end: times[index + 1]!, label }));
  return { duration, spans, beats };
}

function windowDb(samples: Float32Array, start: number, size: number): number {
  const end = Math.min(samples.length, start + size);
  if (end <= start) return Number.NEGATIVE_INFINITY;
  let sum = 0;
  for (let i = start; i < end; i += 1) sum += samples[i]! * samples[i]!;
  const rms = Math.sqrt(sum / (end - start));
  return rms > 0 ? 20 * Math.log10(rms) : Number.NEGATIVE_INFINITY;
}

export type LevellerOptions = {
  /** 0 = leave it alone, 1 = as even as this can make it (default 0.5). */
  strength?: number;
  /** Window start on the source clock, in seconds. */
  start?: number;
  /** Window end on the source clock, in seconds. */
  end?: number;
};

/**
 * Measure a stretch of audio and return the gain moves (dB against window-local seconds) that
 * even out its levels: quiet passages are lifted toward the 80th percentile of the speaking
 * windows, loud passages held down, with attack/release smoothing and a 12 dB cap either way.
 */
export async function levellerPoints(file: string, options: LevellerOptions = {}): Promise<LevellerReport> {
  const strength = Number.isFinite(options.strength) ? Math.min(1, Math.max(0, options.strength ?? 0.5)) : 0.5;
  const start = Math.max(0, options.start ?? 0);
  const { ffmpeg } = await resolveFfmpeg();
  const samples = await decodeAnalysisPcm(file, ffmpeg, start, options.end);
  if (samples.length === 0) return { points: [], summary: 'Already even: nothing to do', strength };
  const frame = Math.max(1, Math.round(ANALYSIS_RATE * LEVELLER_FRAME_SECONDS));
  const hop = Math.max(frame, Math.ceil(samples.length / LEVELLER_POINT_BUDGET));
  const levels: number[] = [];
  const times: number[] = [];
  for (let offset = 0; offset < samples.length; offset += hop) {
    levels.push(windowDb(samples, offset, frame));
    times.push((offset + frame / 2) / ANALYSIS_RATE);
  }
  const speaking = levels.filter((db) => Number.isFinite(db));
  if (speaking.length === 0) return { points: [], summary: 'Already even: nothing to do', strength };
  const peak = Math.max(...speaking);
  const floor = peak - LEVELLER_FLOOR_BELOW_PEAK_DB;
  const sorted = [...speaking].sort((a, b) => a - b);
  const target = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.8))] ?? peak;
  const correction = 0.25 + strength * 0.6;
  const attack = 1 - Math.exp(-(hop / ANALYSIS_RATE) / LEVELLER_ATTACK_S);
  const release = 1 - Math.exp(-(hop / ANALYSIS_RATE) / LEVELLER_RELEASE_S);
  let applied = 0;
  const raw: LevellerPoint[] = [];
  levels.forEach((db, i) => {
    const wanted =
      Number.isFinite(db) && db > floor
        ? Math.max(-LEVELLER_MAX_CUT_DB, Math.min(LEVELLER_MAX_LIFT_DB, (target - db) * correction))
        : 0;
    applied += (wanted > applied ? attack : release) * (wanted - applied);
    const v = Math.abs(applied) < LEVELLER_SNAP_DB ? 0 : Number(applied.toFixed(1));
    raw.push({ t: Number((times[i] ?? 0).toFixed(3)), v });
  });
  const points: LevellerPoint[] = [];
  let lastKept = 0;
  let keptIndex = -1;
  raw.forEach((point, i) => {
    if (i !== raw.length - 1 && Math.abs(point.v - lastKept) < LEVELLER_SNAP_DB) return;
    if (i > 0 && keptIndex !== i - 1) {
      const previous = raw[i - 1];
      if (previous !== undefined) points.push(previous);
    }
    points.push(point);
    lastKept = point.v;
    keptIndex = i;
  });
  if (points.length === 0 || points.every((point) => point.v === 0)) {
    return { points: [], summary: 'Already even: nothing to do', strength };
  }
  if ((points[0]?.t ?? 0) > 0) points.unshift({ t: 0, v: points[0]?.v ?? 0 });
  const moves = points.filter((point) => point.v !== 0);
  const lift = Math.max(...moves.map((point) => point.v));
  const cut = Math.min(...moves.map((point) => point.v));
  const parts: string[] = [];
  if (lift > 0) parts.push(`lifting quiet parts up to ${lift.toFixed(1)} dB`);
  if (cut < 0) parts.push(`holding loud parts down ${Math.abs(cut).toFixed(1)} dB`);
  return { points, summary: parts.join(', '), strength };
}

/** Turn leveller dB moves into clip volume keyframes (linear gain, clamped to the 0..4 volume range). */
export function levellerKeyframes(points: readonly LevellerPoint[], duration: number): Keyframe[] {
  const keys: Keyframe[] = [];
  for (const point of points) {
    const at = Math.min(duration, Math.max(0, round(point.t)));
    const value = Math.min(4, Math.max(0.01, round(10 ** (point.v / 20), 4)));
    const last = keys[keys.length - 1];
    if (last !== undefined && Math.abs(last.at - at) < 1e-9) keys[keys.length - 1] = { at, value, ease: 'linear' };
    else keys.push({ at, value, ease: 'linear' });
  }
  if (keys.length === 0) return [];
  if (keys[0]!.at > 0) keys.unshift({ at: 0, value: keys[0]!.value, ease: 'linear' });
  const last = keys[keys.length - 1]!;
  if (last.at < duration - 1e-6) keys.push({ at: round(duration), value: last.value, ease: 'linear' });
  return keys;
}

/** One call for the audio report: tempo, beats, onsets, sections and loudness. */
export async function analyzeAudio(file: string, options: SectionOptions = {}): Promise<AudioAnalysisReport> {
  const { ffmpeg } = await resolveFfmpeg();
  const samples = await decodeAnalysisPcm(file, ffmpeg, Math.max(0, options.start ?? 0), options.end);
  const duration = round(samples.length / ANALYSIS_RATE);
  const [beatsReport, sectionsReport] = await Promise.all([detectBeats({ file, ...(options.start === undefined ? {} : { start: options.start }), ...(options.end === undefined ? {} : { end: options.end }) }), detectSections(file, options)]);
  let peak = 0;
  let sum = 0;
  for (const sample of samples) {
    const magnitude = Math.abs(sample);
    if (magnitude > peak) peak = magnitude;
    sum += sample * sample;
  }
  const rms = samples.length === 0 ? 0 : Math.sqrt(sum / samples.length);
  const peakDb = peak > 0 ? round(20 * Math.log10(peak), 1) : -120;
  const rmsDb = rms > 0 ? round(20 * Math.log10(rms), 1) : -120;
  return {
    duration,
    bpm: beatsReport.bpm,
    beats: beatsReport.beats,
    onsets: beatsReport.onsets,
    sections: sectionsReport.spans,
    loudness: { peakDb, rmsDb, crestDb: round(peakDb - rmsDb, 1) },
  };
}
