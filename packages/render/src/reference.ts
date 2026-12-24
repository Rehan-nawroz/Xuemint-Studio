import { spawn } from 'node:child_process';
import { XuemintError } from '@xuemint/schema';
import { resolveFfmpeg } from './ffmpeg.js';

/**
 * Frame-accurate reference comparison, cut detection and source shot-matching.
 * Shared by the Studio HTTP API, CLI `compare`, MCP `film_inspect` and Studio chat `film_inspect`.
 */

export type CompareSample = {
  t: number;
  corr: number;
};

export type CompareStretch = {
  start: number;
  end: number;
  meanCorr: number;
  minCorr: number;
};

export type CompareReferenceOptions = {
  /** Absolute path of the rendered / candidate video. */
  file: string;
  /** Absolute path of the reference video to compare against. */
  reference: string;
  /** Sampling rate in frames per second (1..60). Defaults to 10. */
  fps?: number;
  /** Optional window start in seconds. Defaults to 0. */
  start?: number;
  /** Optional window end in seconds. */
  end?: number;
  /** Comparison frame width in pixels (16..256). Defaults to 64. */
  width?: number;
  /** Comparison frame height in pixels (16..256). Defaults to 64. */
  height?: number;
  /** Correlation below this marks a weak stretch. Defaults to 0.5. */
  threshold?: number;
};

export type CompareReferenceReport = {
  fps: number;
  fileDuration: number;
  referenceDuration: number;
  durationDiff: number;
  mean: number;
  min: number;
  max: number;
  sampleCount: number;
  worst: CompareStretch[];
  samples: CompareSample[];
};

export type CutPoint = {
  t: number;
  diff: number;
};

export type DetectCutsOptions = {
  /** Absolute path of the video to analyse. */
  file: string;
  /** Sampling rate in frames per second (1..60). Defaults to 15. */
  fps?: number;
  /** Mean absolute gray diff threshold (1..255). Defaults to 22. */
  threshold?: number;
  /** Minimum spacing between reported cuts in seconds. Defaults to 0.08. */
  minGap?: number;
  /** Optional window start in seconds. Defaults to 0. */
  start?: number;
  /** Optional window end in seconds. */
  end?: number;
  /** Analysis width in pixels (16..256). Defaults to 64. */
  width?: number;
  /** Analysis height in pixels (16..256). Defaults to 64. */
  height?: number;
};

export type DetectCutsReport = {
  duration: number;
  fps: number;
  threshold: number;
  cuts: CutPoint[];
};

export type MatchReferenceShotOptions = {
  /** Absolute path of the reference video. */
  reference: string;
  /** Absolute path of the source video to search. */
  source: string;
  /** Timestamp in the reference video to match, in seconds. */
  at: number;
  /** Coarse scan rate in fps (1..30). Defaults to 4. */
  fps?: number;
  /** Start of source search window in seconds. Defaults to 0. */
  searchStart?: number;
  /** End of source search window in seconds. Defaults to the source duration. */
  searchEnd?: number;
  /** Analysis width in pixels (16..256). Defaults to 64. */
  width?: number;
  /** Analysis height in pixels (16..256). Defaults to 64. */
  height?: number;
};

export type MatchReferenceShotReport = {
  at: number;
  sourceAt: number;
  correlation: number;
  samplesSearched: number;
};

function runBin(bin: string, args: string[]): Promise<{ code: number; stdout: Buffer; stderr: string }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
    child.on('error', reject);
    child.on('close', (code) => {
      resolvePromise({ code: code ?? 1, stdout: Buffer.concat(out), stderr: Buffer.concat(err).toString('utf8') });
    });
  });
}

function round(value: number, digits = 3): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/**
 * Normalised grayscale Pearson correlation between two equal-length pixel buffers in `[-1, 1]`.
 * Identical flat frames score `1`; a flat frame against a textured one scores `0`.
 */
export function pearsonCorrelation(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  if (n === 0) return 0;
  let sumA = 0;
  let sumB = 0;
  for (let i = 0; i < n; i += 1) {
    sumA += a[i]!;
    sumB += b[i]!;
  }
  const meanA = sumA / n;
  const meanB = sumB / n;
  let num = 0;
  let denA = 0;
  let denB = 0;
  let flatDiff = 0;
  for (let i = 0; i < n; i += 1) {
    const da = a[i]! - meanA;
    const db = b[i]! - meanB;
    num += da * db;
    denA += da * da;
    denB += db * db;
    flatDiff += Math.abs(a[i]! - b[i]!);
  }
  if (denA < 1e-9 && denB < 1e-9) return flatDiff / n < 1 ? 1 : 0;
  if (denA < 1e-9 || denB < 1e-9) return 0;
  return Math.max(-1, Math.min(1, num / Math.sqrt(denA * denB)));
}

/** Mean absolute difference `[0..255]` between two equal-length grayscale buffers. */
export function meanAbsDiff(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  if (n === 0) return 0;
  let total = 0;
  for (let i = 0; i < n; i += 1) total += Math.abs(a[i]! - b[i]!);
  return total / n;
}

/**
 * Find local maxima cut peaks above `threshold`, keeping the stronger peak when two candidates
 * fall within `minGap` seconds. `diffs[i]` is the difference between frame `i` and frame `i + 1`.
 */
export function findCutPeaks(
  diffs: readonly number[],
  fps: number,
  startTime: number,
  options: { threshold: number; minGap: number },
): CutPoint[] {
  const { threshold, minGap } = options;
  const raw: CutPoint[] = [];
  for (let i = 0; i < diffs.length; i += 1) {
    const d = diffs[i]!;
    if (d < threshold) continue;
    const prev = i > 0 ? diffs[i - 1]! : -1;
    const next = i < diffs.length - 1 ? diffs[i + 1]! : -1;
    if (d >= prev && d >= next) {
      raw.push({ t: round(startTime + (i + 1) / fps, 3), diff: round(d, 1) });
    }
  }
  const kept: CutPoint[] = [];
  for (const peak of raw) {
    const last = kept[kept.length - 1];
    if (last !== undefined && peak.t - last.t < minGap) {
      if (peak.diff > last.diff) kept[kept.length - 1] = peak;
    } else {
      kept.push(peak);
    }
  }
  return kept;
}

/** Group consecutive samples with correlation below `threshold` into weak stretches. */
export function findWeakStretches(samples: readonly CompareSample[], threshold: number, fps: number): CompareStretch[] {
  const step = 1 / Math.max(1, fps);
  const stretches: CompareStretch[] = [];
  let startIdx = -1;
  for (let i = 0; i <= samples.length; i += 1) {
    const below = i < samples.length && samples[i]!.corr < threshold;
    if (below && startIdx === -1) {
      startIdx = i;
    } else if (!below && startIdx !== -1) {
      const slice = samples.slice(startIdx, i);
      const sum = slice.reduce((acc, s) => acc + s.corr, 0);
      const minCorr = slice.reduce((acc, s) => Math.min(acc, s.corr), 1);
      stretches.push({
        start: round(slice[0]!.t, 3),
        end: round(slice[slice.length - 1]!.t + step, 3),
        meanCorr: round(sum / slice.length, 3),
        minCorr: round(minCorr, 3),
      });
      startIdx = -1;
    }
  }
  stretches.sort((a, b) => a.meanCorr - b.meanCorr);
  return stretches.slice(0, 10);
}

async function probeDuration(ffprobe: string, file: string): Promise<number> {
  const result = await runBin(ffprobe, [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'default=noprint_wrappers=1:nokey=1',
    file,
  ]);
  if (result.code !== 0) {
    throw new XuemintError('RENDER_FAILED', `Could not probe "${file}": ${result.stderr.trim() || 'ffprobe failed'}`, {
      file,
    });
  }
  const duration = Number(result.stdout.toString('utf8').trim());
  if (!Number.isFinite(duration) || duration < 0) {
    throw new XuemintError('RENDER_FAILED', `Invalid duration reported for "${file}".`, { file });
  }
  return duration;
}

async function extractGrayFrames(
  ffmpeg: string,
  file: string,
  options: { fps: number; width: number; height: number; start: number; end?: number },
): Promise<Uint8Array[]> {
  const args: string[] = ['-v', 'error'];
  if (options.start > 0) args.push('-ss', String(options.start));
  if (options.end !== undefined && options.end > options.start) {
    args.push('-t', String(options.end - options.start));
  }
  args.push(
    '-i',
    file,
    '-vf',
    `fps=${options.fps},scale=${options.width}:${options.height}:flags=area,format=gray`,
    '-f',
    'rawvideo',
    '-pix_fmt',
    'gray',
    '-',
  );
  const result = await runBin(ffmpeg, args);
  if (result.code !== 0) {
    throw new XuemintError('RENDER_FAILED', `Could not decode frames from "${file}": ${result.stderr.trim() || 'ffmpeg failed'}`, {
      file,
    });
  }
  const frameSize = options.width * options.height;
  const count = Math.floor(result.stdout.length / frameSize);
  const frames: Uint8Array[] = [];
  for (let i = 0; i < count; i += 1) {
    frames.push(result.stdout.subarray(i * frameSize, (i + 1) * frameSize));
  }
  return frames;
}

async function extractSingleGrayFrame(
  ffmpeg: string,
  file: string,
  at: number,
  width: number,
  height: number,
): Promise<Uint8Array> {
  const result = await runBin(ffmpeg, [
    '-v',
    'error',
    '-ss',
    String(Math.max(0, at)),
    '-i',
    file,
    '-frames:v',
    '1',
    '-vf',
    `scale=${width}:${height}:flags=area,format=gray`,
    '-f',
    'rawvideo',
    '-pix_fmt',
    'gray',
    '-',
  ]);
  const frameSize = width * height;
  if (result.code !== 0 || result.stdout.length < frameSize) {
    throw new XuemintError('RENDER_FAILED', `Could not read frame at ${at}s from "${file}".`, { file, at });
  }
  return result.stdout.subarray(0, frameSize);
}

/**
 * Compare a candidate video against a reference video frame by frame using normalised
 * grayscale Pearson correlation.
 */
export async function compareToReference(options: CompareReferenceOptions): Promise<CompareReferenceReport> {
  const fps = Math.max(1, Math.min(60, options.fps ?? 10));
  const width = Math.max(16, Math.min(256, Math.round(options.width ?? 64)));
  const height = Math.max(16, Math.min(256, Math.round(options.height ?? 64)));
  const start = Math.max(0, options.start ?? 0);
  const threshold = options.threshold ?? 0.5;
  const { ffmpeg, ffprobe } = await resolveFfmpeg();

  const [fileDuration, referenceDuration] = await Promise.all([
    probeDuration(ffprobe, options.file),
    probeDuration(ffprobe, options.reference),
  ]);
  const windowEnd = options.end ?? Math.min(fileDuration, referenceDuration);
  if (windowEnd <= start) {
    throw new XuemintError('INVALID_ARGS', 'Comparison range end must be after start.', { start, end: windowEnd });
  }

  const [fileFrames, refFrames] = await Promise.all([
    extractGrayFrames(ffmpeg, options.file, { fps, width, height, start, end: windowEnd }),
    extractGrayFrames(ffmpeg, options.reference, { fps, width, height, start, end: windowEnd }),
  ]);
  const count = Math.min(fileFrames.length, refFrames.length);
  const samples: CompareSample[] = [];
  let sum = 0;
  let min = 1;
  let max = -1;
  for (let i = 0; i < count; i += 1) {
    const corr = pearsonCorrelation(fileFrames[i]!, refFrames[i]!);
    const t = round(start + i / fps, 3);
    samples.push({ t, corr: round(corr, 3) });
    sum += corr;
    if (corr < min) min = corr;
    if (corr > max) max = corr;
  }

  return {
    fps,
    fileDuration: round(fileDuration, 3),
    referenceDuration: round(referenceDuration, 3),
    durationDiff: round(fileDuration - referenceDuration, 3),
    mean: count === 0 ? 0 : round(sum / count, 3),
    min: count === 0 ? 0 : round(min, 3),
    max: count === 0 ? 0 : round(max, 3),
    sampleCount: count,
    worst: findWeakStretches(samples, threshold, fps),
    samples,
  };
}

/**
 * Detect hard cuts in a video by finding peaks in consecutive downscaled grayscale frame
 * differences.
 */
export async function detectCuts(options: DetectCutsOptions): Promise<DetectCutsReport> {
  const fps = Math.max(1, Math.min(60, options.fps ?? 15));
  const threshold = Math.max(1, Math.min(255, options.threshold ?? 22));
  const minGap = Math.max(0.02, options.minGap ?? 0.08);
  const width = Math.max(16, Math.min(256, Math.round(options.width ?? 64)));
  const height = Math.max(16, Math.min(256, Math.round(options.height ?? 64)));
  const start = Math.max(0, options.start ?? 0);
  const { ffmpeg, ffprobe } = await resolveFfmpeg();

  const duration = await probeDuration(ffprobe, options.file);
  const frames = await extractGrayFrames(ffmpeg, options.file, {
    fps,
    width,
    height,
    start,
    ...(options.end === undefined ? {} : { end: options.end }),
  });
  const diffs: number[] = [];
  for (let i = 0; i < frames.length - 1; i += 1) {
    diffs.push(meanAbsDiff(frames[i]!, frames[i + 1]!));
  }
  const cuts = findCutPeaks(diffs, fps, start, { threshold, minGap });
  return {
    duration: round(duration, 3),
    fps,
    threshold,
    cuts,
  };
}

/**
 * Find the timestamp in `source` whose frame best matches the frame at `at` seconds in
 * `reference` (coarse scan followed by a 20 fps local refinement).
 */
export async function matchReferenceShot(options: MatchReferenceShotOptions): Promise<MatchReferenceShotReport> {
  const fps = Math.max(1, Math.min(30, options.fps ?? 4));
  const width = Math.max(16, Math.min(256, Math.round(options.width ?? 64)));
  const height = Math.max(16, Math.min(256, Math.round(options.height ?? 64)));
  const searchStart = Math.max(0, options.searchStart ?? 0);
  const { ffmpeg, ffprobe } = await resolveFfmpeg();

  const [refDuration, srcDuration] = await Promise.all([
    probeDuration(ffprobe, options.reference),
    probeDuration(ffprobe, options.source),
  ]);
  const at = Math.max(0, Math.min(Math.max(0, refDuration - 0.02), options.at));
  const searchEnd = Math.min(srcDuration, options.searchEnd ?? srcDuration);
  if (searchEnd <= searchStart) {
    throw new XuemintError('INVALID_ARGS', 'Source search window end must be after start.', {
      searchStart,
      searchEnd,
    });
  }

  const refFrame = await extractSingleGrayFrame(ffmpeg, options.reference, at, width, height);
  const coarseFrames = await extractGrayFrames(ffmpeg, options.source, {
    fps,
    width,
    height,
    start: searchStart,
    end: searchEnd,
  });

  let bestTime = searchStart;
  let bestCorr = -2;
  for (let i = 0; i < coarseFrames.length; i += 1) {
    const corr = pearsonCorrelation(refFrame, coarseFrames[i]!);
    if (corr > bestCorr) {
      bestCorr = corr;
      bestTime = searchStart + i / fps;
    }
  }

  /* Refine locally at 20 fps around the best coarse match. */
  const fineFps = 20;
  const fineStart = Math.max(searchStart, bestTime - 0.5);
  const fineEnd = Math.min(searchEnd, bestTime + 0.5);
  const fineFrames = await extractGrayFrames(ffmpeg, options.source, {
    fps: fineFps,
    width,
    height,
    start: fineStart,
    end: fineEnd,
  });
  for (let i = 0; i < fineFrames.length; i += 1) {
    const corr = pearsonCorrelation(refFrame, fineFrames[i]!);
    if (corr > bestCorr) {
      bestCorr = corr;
      bestTime = fineStart + i / fineFps;
    }
  }

  return {
    at: round(at, 3),
    sourceAt: round(bestTime, 3),
    correlation: round(bestCorr < -1 ? 0 : bestCorr, 3),
    samplesSearched: coarseFrames.length + fineFrames.length,
  };
}
