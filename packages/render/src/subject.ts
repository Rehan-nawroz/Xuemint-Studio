import { spawn } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import {
  SUBJECT_EDGE_DEFAULT,
  SUBJECT_FEATHER_DEFAULT,
  SUBJECT_MASK_ID,
  SUBJECT_POINTS_DEFAULT,
  SUBJECT_POINTS_MAX,
  SUBJECT_POINTS_MIN,
  SUBJECT_SAMPLES_MAX,
  SUBJECT_TOLERANCE_DEFAULT,
  XuemintError,
  speedSourceSpan,
  subjectMaskFromSamples,
  subjectProblem,
  subjectRotoMask,
  type Clip,
  type Project,
  type RotoMask,
  type RotoPoint,
  type Subject,
  type SubjectMode,
  type SubjectSample,
} from '@xuemint/schema';
import { resolveFfmpeg } from './ffmpeg.js';
import { refineMaskGraphCut } from './graph-cut.js';
import { loadModelRef, loadOnnxModel, modelMatte } from './learned.js';
import { samSegment, type SamModels, type SamPrompt } from './mobile-sam.js';
import { runMatteHelper } from './matte-helper.js';
import { encodePng } from './sticker-art.js';

/**
 * Automatic subject isolation (A38, Roto Brush equivalent): a pure-JS segmenter that decodes a
 * clip's picture at a small box-sized resolution (honouring the clip's flip/fit/crop chain),
 * models the background from the frame border with k-means, thresholds the foreground, selects
 * the connected component from a seed point (or the largest/centre component when no seed is
 * given), propagates the previous frame's mask to follow the subject, traces the contour on the
 * pixel grid, resamples it to a fixed vertex count and edge-snaps the points to the strongest
 * nearby gradient. The result is a normal keyframed polygon roto mask (`mode: 'show'` keeps the
 * subject, `mode: 'hide'` removes it) plus a `clip.subject` record, so the existing roto
 * renderer, Stage overlay, matte compositing and `subject-reveal` transition all work unchanged.
 */

export const SUBJECT_WIDTH = 160;
export const SUBJECT_HEIGHT = 90;
export const SUBJECT_FPS = 10;

const MAX_DIST = Math.sqrt(3) * 255;
const EDGE_THRESHOLD = 0.08;

export type SubjectFrame = { width: number; height: number; data: Uint8Array };

export type SubjectFrames = {
  width: number;
  height: number;
  fps: number;
  start: number;
  frames: Uint8Array[];
};

export type DecodeSubjectOptions = {
  width?: number;
  height?: number;
  fps?: number;
  /** Source time of the first frame in seconds. */
  start?: number;
  /** Seconds to decode. */
  duration?: number;
  isImage?: boolean;
  flipH?: boolean;
  flipV?: boolean;
  crop?: { left: number; top: number; right: number; bottom: number };
};

export type SegmentOptions = {
  /** Seed point inside the subject in box fractions, or null to pick the largest foreground region. */
  seed: { x: number; y: number } | null;
  /** Foreground threshold 0..1 (distance from the background model as a share of the RGB diagonal). */
  tolerance: number;
  /** Previous frame's mask, used as a temporal prior to follow the subject. */
  previous: Uint8Array | null;
};

export type SegmentResult = {
  mask: Uint8Array;
  coverage: number;
  /** False when no foreground component was found and the previous mask (or an empty mask) was held. */
  found: boolean;
};

export type SubjectSamOptions = {
  /** MobileSAM encoder preset id or project-relative ONNX path (default `mobile-sam-encoder`). */
  encoder?: string;
  /** MobileSAM decoder preset id or project-relative ONNX path (default `mobile-sam-decoder`). */
  decoder?: string;
  /** Prompt points in clip-box fractions; defaults to the seed as one foreground point. */
  points?: Array<{ x: number; y: number; foreground?: boolean }>;
  /** Prompt box in clip-box fractions: x0, y0, x1, y1. */
  box?: [number, number, number, number];
  /** Logit threshold for the returned mask (default 0). */
  threshold?: number;
  /** Run MobileSAM on every sampled frame instead of the first frame only (default false). */
  everyFrame?: boolean;
};

export type SubjectIsolateOptions = {
  clipId: string;
  seed?: { x: number; y: number } | null;
  tolerance?: number;
  feather?: number;
  edgeSnap?: number;
  mode?: SubjectMode;
  points?: number;
  fps?: number;
  ffmpeg?: string;
  /** Refine each frame's mask with an s-t min-cut (graph cut) before tracing the outline. */
  refine?: boolean;
  /** External matte helper (model sidecar) run per frame instead of the built-in segmenter. */
  helper?: { command: string; args?: string[] };
  /** Learned ONNX segmentation model run per frame instead of the built-in segmenter (BM8). */
  model?: { path: string; mean?: [number, number, number]; std?: [number, number, number]; inputSize?: number; threshold?: number };
  /** MobileSAM promptable segmentation (rank 8): the prompt mask seeds the first frame (or every frame) and the built-in segmenter follows it through the clip. */
  sam?: SubjectSamOptions;
};

export type SubjectIsolateResult = {
  clipId: string;
  subject: Subject;
  mask: RotoMask;
  samples: SubjectSample[];
  coverage: number;
};

const num = (value: number): string => (Number.isInteger(value) ? String(value) : String(Number(value.toFixed(6))));
const round = (value: number, digits: number): number => Number(value.toFixed(digits));
const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

function runFfmpeg(ffmpeg: string, args: string[], label: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks: Buffer[] = [];
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-4000);
    });
    child.on('error', (error) =>
      reject(new XuemintError('FFMPEG_MISSING', `Could not start ffmpeg at "${ffmpeg}".`, { bin: ffmpeg, cause: String(error) })),
    );
    child.on('close', (code) => {
      if (code === 0) resolve(Buffer.concat(chunks));
      else reject(new XuemintError('ASSET_UNREADABLE', `ffmpeg could not decode ${label}.`, { exitCode: code, stderr }));
    });
  });
}

/**
 * Decode a clip's picture to small RGBA frames that match the clip box: the clip's flip, fit,
 * crop and re-fit run in the same order as the renderer's filtergraph, so contour fractions map
 * straight onto the roto mask's clip-box coordinates. Letterboxed areas keep alpha 0.
 */
export async function decodeSubjectFrames(ffmpeg: string, file: string, options: DecodeSubjectOptions = {}): Promise<SubjectFrames> {
  const width = Math.max(16, Math.round(options.width ?? SUBJECT_WIDTH));
  const height = Math.max(16, Math.round(options.height ?? SUBJECT_HEIGHT));
  const fps = Math.max(1, Math.min(60, options.fps ?? SUBJECT_FPS));
  const start = Math.max(0, options.start ?? 0);
  const filters: string[] = ['format=rgba'];
  if (options.flipH === true) filters.push('hflip');
  if (options.flipV === true) filters.push('vflip');
  const fit = [
    `scale=${width}:${height}:force_original_aspect_ratio=decrease`,
    `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black@0`,
  ];
  filters.push(...fit);
  const crop = options.crop;
  if (crop !== undefined && (crop.left !== 0 || crop.top !== 0 || crop.right !== 0 || crop.bottom !== 0)) {
    filters.push(
      `crop=w=iw*${num(1 - crop.left - crop.right)}:h=ih*${num(1 - crop.top - crop.bottom)}:x=iw*${num(crop.left)}:y=ih*${num(crop.top)}`,
    );
    filters.push(...fit);
  }
  filters.push('setsar=1');
  const args = ['-hide_banner', '-loglevel', 'error', '-nostats'];
  if (options.isImage === true) {
    args.push('-i', file, '-vf', filters.join(','), '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-');
  } else {
    if (start > 0) args.push('-ss', num(start));
    if (options.duration !== undefined) args.push('-t', num(Math.max(0.01, options.duration)));
    args.push('-i', file, '-vf', `fps=${num(fps)},${filters.join(',')}`, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-');
  }
  const raw = await runFfmpeg(ffmpeg, args, `frames from ${file}`);
  const frameBytes = width * height * 4;
  const frames: Uint8Array[] = [];
  for (let offset = 0; offset + frameBytes <= raw.length; offset += frameBytes) {
    frames.push(new Uint8Array(raw.subarray(offset, offset + frameBytes)));
  }
  if (frames.length === 0) {
    throw new XuemintError('ASSET_UNREADABLE', `ffmpeg decoded no frames from ${file}.`, { file });
  }
  return { width, height, fps, start, frames };
}

type Rgb = [number, number, number];

type FrameBars = { bar: Uint8Array; left: number; top: number; right: number; bottom: number };

type Cluster = { centre: Rgb; weight: number };

const BAR_MAX_CHANNEL = 16;
const BAR_ROW_SHARE = 0.9;

const rgbDist = (a: Rgb, b: Rgb): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const luma = (c: Rgb): number => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];

/**
 * Letterbox and pillarbox bars: opaque rows and columns at the picture's edges that are almost
 * all near-black. The bars are not background to model (a black bar would swallow dark clothing
 * and hair) and never part of the subject mask.
 */
function frameBars(frame: SubjectFrame): FrameBars {
  const { width: W, height: H, data } = frame;
  const bar = new Uint8Array(W * H);
  let x0 = W;
  let y0 = H;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      if (data[(y * W + x) * 4 + 3]! >= 128) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < x0 || y1 < y0) return { bar, left: 0, top: 0, right: W - 1, bottom: H - 1 };
  const nearBlack = (x: number, y: number): boolean => {
    const i = (y * W + x) * 4;
    return Math.max(data[i]!, data[i + 1]!, data[i + 2]!) <= BAR_MAX_CHANNEL;
  };
  const rowBar = (y: number): boolean => {
    let dark = 0;
    let n = 0;
    for (let x = x0; x <= x1; x += 1) {
      if (data[(y * W + x) * 4 + 3]! < 128) continue;
      n += 1;
      if (nearBlack(x, y)) dark += 1;
    }
    return n > 0 && dark / n >= BAR_ROW_SHARE;
  };
  const colBar = (x: number): boolean => {
    let dark = 0;
    let n = 0;
    for (let y = y0; y <= y1; y += 1) {
      if (data[(y * W + x) * 4 + 3]! < 128) continue;
      n += 1;
      if (nearBlack(x, y)) dark += 1;
    }
    return n > 0 && dark / n >= BAR_ROW_SHARE;
  };
  let top = y0;
  let bottom = y1;
  let left = x0;
  let right = x1;
  while (top <= bottom && rowBar(top)) top += 1;
  while (bottom >= top && rowBar(bottom)) bottom -= 1;
  while (left <= right && colBar(left)) left += 1;
  while (right >= left && colBar(right)) right -= 1;
  if (top > bottom || left > right) {
    /* Every row and column is near-black: a black frame, not a letterboxed picture. */
    return { bar, left: x0, top: y0, right: x1, bottom: y1 };
  }
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      if (y < top || y > bottom || x < left || x > right) {
        if (data[(y * W + x) * 4 + 3]! >= 128) bar[y * W + x] = 1;
      }
    }
  }
  return { bar, left, top, right, bottom };
}

/** Opaque border-ring samples of the picture area (bars excluded). */
function ringSamples(frame: SubjectFrame, bars: FrameBars): Rgb[] {
  const { width: W, data } = frame;
  const samples: Rgb[] = [];
  const push = (x: number, y: number): void => {
    const i = (y * W + x) * 4;
    if (data[i + 3]! < 128 || bars.bar[y * W + x] === 1) return;
    samples.push([data[i]!, data[i + 1]!, data[i + 2]!]);
  };
  for (let x = bars.left; x <= bars.right; x += 1) {
    push(x, bars.top);
    push(x, bars.bottom);
  }
  for (let y = bars.top + 1; y < bars.bottom; y += 1) {
    push(bars.left, y);
    push(bars.right, y);
  }
  return samples;
}

/** k-means (k = 3) over the border ring of the picture area, with each cluster's share of the ring. */
function ringClusters(frame: SubjectFrame): { clusters: Cluster[]; total: number } {
  const samples = ringSamples(frame, frameBars(frame));
  if (samples.length === 0) return { clusters: [], total: 0 };
  const k = Math.min(3, samples.length);
  const centres: Rgb[] = [samples[0]!];
  while (centres.length < k) {
    let best = samples[0]!;
    let bestDist = -1;
    for (const sample of samples) {
      let nearest = Infinity;
      for (const centre of centres) nearest = Math.min(nearest, rgbDist(sample, centre));
      if (nearest > bestDist) {
        bestDist = nearest;
        best = sample;
      }
    }
    centres.push(best);
  }
  for (let iteration = 0; iteration < 8; iteration += 1) {
    const sums = centres.map(() => [0, 0, 0, 0]);
    for (const sample of samples) {
      let nearest = 0;
      let nearestDist = Infinity;
      for (let c = 0; c < centres.length; c += 1) {
        const d = rgbDist(sample, centres[c]!);
        if (d < nearestDist) {
          nearestDist = d;
          nearest = c;
        }
      }
      const bucket = sums[nearest]!;
      bucket[0]! += sample[0];
      bucket[1]! += sample[1];
      bucket[2]! += sample[2];
      bucket[3]! += 1;
    }
    for (let c = 0; c < centres.length; c += 1) {
      const bucket = sums[c]!;
      if (bucket[3]! > 0) centres[c] = [bucket[0]! / bucket[3]!, bucket[1]! / bucket[3]!, bucket[2]! / bucket[3]!];
    }
  }
  const weights = centres.map(() => 0);
  for (const sample of samples) {
    let nearest = 0;
    let nearestDist = Infinity;
    for (let c = 0; c < centres.length; c += 1) {
      const d = rgbDist(sample, centres[c]!);
      if (d < nearestDist) {
        nearestDist = d;
        nearest = c;
      }
    }
    weights[nearest] = weights[nearest]! + 1;
  }
  return { clusters: centres.map((centre, index) => ({ centre, weight: weights[index]! })), total: samples.length };
}

/** k-means (k = 3) over the opaque border ring of a frame: the background colour model. */
export function borderClusters(frame: SubjectFrame): Rgb[] {
  return ringClusters(frame).clusters.map((cluster) => cluster.centre);
}

/**
 * Background colours from the ring clusters: the dominant colour family (clusters with a real
 * share of the ring, or the largest one). A dark cluster far darker than the dominant colour is
 * the subject's clothing touching the border, and a cluster matching the seed colour is the
 * subject itself; neither is background.
 */
function backgroundClusters(clusters: readonly Cluster[], total: number, seedColour: Rgb | null): Rgb[] {
  if (clusters.length === 0) return [];
  let dominant = clusters[0]!;
  for (const cluster of clusters) if (cluster.weight > dominant.weight) dominant = cluster;
  const dominantLuma = luma(dominant.centre);
  const bg = clusters.filter((cluster) => {
    const share = total > 0 ? cluster.weight / total : 0;
    const isDominant = cluster === dominant;
    if (share < 0.3 && !isDominant) return false;
    if (!isDominant && luma(cluster.centre) < 0.4 * dominantLuma) return false;
    if (seedColour !== null && rgbDist(cluster.centre, seedColour) <= 0.1 * MAX_DIST) return false;
    return true;
  });
  return bg.length > 0 ? bg.map((cluster) => cluster.centre) : [dominant.centre];
}

function patchMean(data: Uint8Array, W: number, H: number, cx: number, cy: number, radius: number): Rgb {
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  for (let y = Math.max(0, cy - radius); y <= Math.min(H - 1, cy + radius); y += 1) {
    for (let x = Math.max(0, cx - radius); x <= Math.min(W - 1, cx + radius); x += 1) {
      const i = (y * W + x) * 4;
      if (data[i + 3]! < 128) continue;
      r += data[i]!;
      g += data[i + 1]!;
      b += data[i + 2]!;
      count += 1;
    }
  }
  if (count === 0) return [0, 0, 0];
  return [r / count, g / count, b / count];
}

function fillHoles(mask: Uint8Array, W: number, H: number): void {
  const N = W * H;
  const outside = new Uint8Array(N);
  const stack = new Int32Array(N);
  let top = 0;
  const push = (index: number): void => {
    if (mask[index] === 0 && outside[index] === 0) {
      outside[index] = 1;
      stack[top++] = index;
    }
  };
  for (let x = 0; x < W; x += 1) {
    push(x);
    push((H - 1) * W + x);
  }
  for (let y = 0; y < H; y += 1) {
    push(y * W);
    push(y * W + W - 1);
  }
  while (top > 0) {
    const index = stack[--top]!;
    const x = index % W;
    const y = (index - x) / W;
    if (x > 0) push(index - 1);
    if (x < W - 1) push(index + 1);
    if (y > 0) push(index - W);
    if (y < H - 1) push(index + W);
  }
  for (let i = 0; i < N; i += 1) {
    if (mask[i] === 0 && outside[i] === 0) mask[i] = 1;
  }
}

/** Square dilation by `radius` pixels (separable horizontal + vertical passes). */
function dilateMask(mask: Uint8Array, W: number, H: number, radius: number, out: Uint8Array): void {
  const tmp = new Uint8Array(W * H);
  for (let y = 0; y < H; y += 1) {
    let last = -1e9;
    for (let x = 0; x < W; x += 1) {
      if (mask[y * W + x] === 1) last = x;
      if (x - last <= radius) tmp[y * W + x] = 1;
    }
    last = 1e9;
    for (let x = W - 1; x >= 0; x -= 1) {
      if (mask[y * W + x] === 1) last = x;
      if (last - x <= radius) tmp[y * W + x] = 1;
    }
  }
  for (let x = 0; x < W; x += 1) {
    let last = -1e9;
    for (let y = 0; y < H; y += 1) {
      if (tmp[y * W + x] === 1) last = y;
      if (y - last <= radius) out[y * W + x] = 1;
    }
    last = 1e9;
    for (let y = H - 1; y >= 0; y -= 1) {
      if (tmp[y * W + x] === 1) last = y;
      if (last - y <= radius) out[y * W + x] = 1;
    }
  }
}

/**
 * Morphological closing: bridges the thin gaps a shadowed neck, collar or soft edge leaves
 * between the parts of one subject (hair, face, clothing) before the connected components are
 * labelled, so the whole person is one component instead of a face-only blob.
 */
function closeMask(mask: Uint8Array, W: number, H: number, radius: number): void {
  if (radius <= 0) return;
  const N = W * H;
  const dilated = new Uint8Array(N);
  dilateMask(mask, W, H, radius, dilated);
  const inverse = new Uint8Array(N);
  for (let i = 0; i < N; i += 1) inverse[i] = dilated[i] === 1 ? 0 : 1;
  const inverseDilated = new Uint8Array(N);
  dilateMask(inverse, W, H, radius, inverseDilated);
  for (let i = 0; i < N; i += 1) mask[i] = inverseDilated[i] === 1 ? 0 : 1;
}

function centroidOf(mask: Uint8Array, W: number, H: number): { x: number; y: number } {
  let sx = 0;
  let sy = 0;
  let count = 0;
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      if (mask[y * W + x] === 1) {
        sx += x;
        sy += y;
        count += 1;
      }
    }
  }
  return count === 0 ? { x: W / 2, y: H / 2 } : { x: sx / count, y: sy / count };
}

/**
 * Segment one frame: letterbox bars are set aside, the background model is the dominant colour
 * family of the picture's border ring, foreground pixels are those far from that model (or close
 * to the seed colour), the mask is closed to join the subject's parts, and the connected
 * component is chosen by the seed (or the largest/centre one), by the largest overlap with the
 * previous frame's mask (temporal propagation), or by the nearest centroid when the subject moved
 * too far to overlap. Holes are filled. When the seed pixel is not foreground (a shadowed or
 * dark part of the subject), the mask falls back to colour similarity around the seed.
 */
export function segmentSubjectFrame(frame: SubjectFrame, options: SegmentOptions): SegmentResult {
  const { width: W, height: H, data } = frame;
  const N = W * H;
  const bars = frameBars(frame);
  const { clusters, total } = ringClusters(frame);
  const threshold = clamp(options.tolerance, 0, 1) * MAX_DIST;
  let seedColour: Rgb | null = null;
  let seedIndex = -1;
  let seedOnBackground = false;
  if (options.seed !== null) {
    const sx = clamp(Math.round(options.seed.x * (W - 1)), 0, W - 1);
    const sy = clamp(Math.round(options.seed.y * (H - 1)), 0, H - 1);
    seedIndex = sy * W + sx;
    seedColour = patchMean(data, W, H, sx, sy, 1);
    const initial = backgroundClusters(clusters, total, null);
    let seedBgDist = Infinity;
    for (const centre of initial) seedBgDist = Math.min(seedBgDist, rgbDist(seedColour, centre));
    if (seedBgDist <= 0.5 * threshold) {
      /* The seed sits on the background colour, not inside the subject: let the temporal or
         largest/centre region pick instead of selecting the background by colour similarity. */
      seedOnBackground = true;
      seedIndex = -1;
    }
  }
  const bg = seedColour !== null && !seedOnBackground ? backgroundClusters(clusters, total, seedColour) : backgroundClusters(clusters, total, null);
  const fg = new Uint8Array(N);
  for (let i = 0; i < N; i += 1) {
    if (data[i * 4 + 3]! < 128 || bars.bar[i] === 1) continue;
    const r = data[i * 4]!;
    const g = data[i * 4 + 1]!;
    const b = data[i * 4 + 2]!;
    let best = Infinity;
    for (const centre of bg) {
      const d = Math.hypot(r - centre[0], g - centre[1], b - centre[2]);
      if (d < best) best = d;
    }
    if (best > threshold) fg[i] = 1;
    else if (seedColour !== null && !seedOnBackground && best > 0.5 * threshold) {
      /* Between the background and the seed colour: the subject's shadowed or soft-edged parts
         (neck, collar, hair edge) sit closer to the seed than to the background. */
      const toSeed = Math.hypot(r - seedColour[0], g - seedColour[1], b - seedColour[2]);
      if (toSeed < 0.5 * best) fg[i] = 1;
    }
  }
  if (seedIndex >= 0 && fg[seedIndex] === 0 && seedColour !== null) {
    for (let i = 0; i < N; i += 1) {
      if (data[i * 4 + 3]! < 128 || bars.bar[i] === 1) {
        fg[i] = 0;
        continue;
      }
      const d = Math.hypot(data[i * 4]! - seedColour[0], data[i * 4 + 1]! - seedColour[1], data[i * 4 + 2]! - seedColour[2]);
      fg[i] = d <= threshold ? 1 : 0;
    }
  }
  closeMask(fg, W, H, Math.max(2, Math.round(Math.min(W, H) * 0.05)));
  for (let i = 0; i < N; i += 1) {
    if (bars.bar[i] === 1 || data[i * 4 + 3]! < 128) fg[i] = 0;
  }
  const labels = new Int32Array(N).fill(-1);
  const stack = new Int32Array(N);
  const components: Array<{ pixels: number[]; area: number; overlap: number; hasSeed: boolean; cx: number; cy: number }> = [];
  for (let start = 0; start < N; start += 1) {
    if (fg[start] !== 1 || labels[start] !== -1) continue;
    const id = components.length;
    const pixels: number[] = [];
    let top = 0;
    stack[top++] = start;
    labels[start] = id;
    let overlap = 0;
    let hasSeed = false;
    let sx = 0;
    let sy = 0;
    while (top > 0) {
      const index = stack[--top]!;
      pixels.push(index);
      if (options.previous !== null && options.previous[index] === 1) overlap += 1;
      if (index === seedIndex) hasSeed = true;
      const x = index % W;
      const y = (index - x) / W;
      sx += x;
      sy += y;
      if (x > 0 && fg[index - 1] === 1 && labels[index - 1] === -1) {
        labels[index - 1] = id;
        stack[top++] = index - 1;
      }
      if (x < W - 1 && fg[index + 1] === 1 && labels[index + 1] === -1) {
        labels[index + 1] = id;
        stack[top++] = index + 1;
      }
      if (y > 0 && fg[index - W] === 1 && labels[index - W] === -1) {
        labels[index - W] = id;
        stack[top++] = index - W;
      }
      if (y < H - 1 && fg[index + W] === 1 && labels[index + W] === -1) {
        labels[index + W] = id;
        stack[top++] = index + W;
      }
    }
    components.push({ pixels, area: pixels.length, overlap, hasSeed, cx: sx / pixels.length, cy: sy / pixels.length });
  }
  let chosen = -1;
  if (options.previous !== null) {
    let bestOverlap = 0;
    for (let c = 0; c < components.length; c += 1) {
      if (components[c]!.overlap > bestOverlap) {
        bestOverlap = components[c]!.overlap;
        chosen = c;
      }
    }
    if (chosen < 0 && seedIndex >= 0) chosen = components.findIndex((component) => component.hasSeed);
    if (chosen < 0 && components.length > 0) {
      const previous = centroidOf(options.previous, W, H);
      let best = Infinity;
      for (let c = 0; c < components.length; c += 1) {
        const d = Math.hypot(components[c]!.cx - previous.x, components[c]!.cy - previous.y);
        if (d < best) {
          best = d;
          chosen = c;
        }
      }
    }
  } else {
    if (seedIndex >= 0) chosen = components.findIndex((component) => component.hasSeed);
    if (chosen < 0 && components.length > 0) {
      let bestScore = -1;
      for (let c = 0; c < components.length; c += 1) {
        const dx = (components[c]!.cx - W / 2) / W;
        const dy = (components[c]!.cy - H / 2) / H;
        const score = components[c]!.area * (1 - 0.5 * Math.min(1, Math.hypot(dx, dy)));
        if (score > bestScore) {
          bestScore = score;
          chosen = c;
        }
      }
    }
  }
  if (chosen < 0) {
    if (options.previous !== null) {
      const held = new Uint8Array(options.previous);
      let area = 0;
      for (let i = 0; i < N; i += 1) if (held[i] === 1) area += 1;
      return { mask: held, coverage: area / N, found: false };
    }
    return { mask: new Uint8Array(N), coverage: 0, found: false };
  }
  const mask = new Uint8Array(N);
  for (const pixel of components[chosen]!.pixels) mask[pixel] = 1;
  fillHoles(mask, W, H);
  for (let i = 0; i < N; i += 1) if (bars.bar[i] === 1) mask[i] = 0;
  let area = 0;
  for (let i = 0; i < N; i += 1) if (mask[i] === 1) area += 1;
  return { mask, coverage: area / N, found: true };
}

type Edge = { from: number; to: number; dir: number; used: boolean };

/**
 * Trace the outer boundary of a mask on the pixel grid (crack following): every edge between a
 * mask pixel and a non-mask pixel (or the frame border) is a directed unit edge with the mask on
 * its right; loops are chained at shared vertices, turning right at pinch points, and the longest
 * loop is the outer contour. Returns the closed loop as grid vertices [x, y] in pixels.
 */
export function traceMaskLoop(mask: Uint8Array, W: number, H: number): Array<[number, number]> {
  const inside = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < W && y < H && mask[y * W + x] === 1;
  const edges: Edge[] = [];
  const add = (fx: number, fy: number, tx: number, ty: number, dir: number): void => {
    edges.push({ from: fy * (W + 1) + fx, to: ty * (W + 1) + tx, dir, used: false });
  };
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      if (mask[y * W + x] !== 1) continue;
      if (!inside(x, y - 1)) add(x, y, x + 1, y, 0);
      if (!inside(x + 1, y)) add(x + 1, y, x + 1, y + 1, 1);
      if (!inside(x, y + 1)) add(x + 1, y + 1, x, y + 1, 2);
      if (!inside(x - 1, y)) add(x, y + 1, x, y, 3);
    }
  }
  if (edges.length === 0) return [];
  const outgoing = new Map<number, Edge[]>();
  for (const edge of edges) {
    const list = outgoing.get(edge.from);
    if (list === undefined) outgoing.set(edge.from, [edge]);
    else list.push(edge);
  }
  let best: Array<[number, number]> = [];
  for (const startEdge of edges) {
    if (startEdge.used) continue;
    const loop: Array<[number, number]> = [];
    let edge: Edge | undefined = startEdge;
    let guard = 0;
    while (edge !== undefined && guard < edges.length + 4) {
      guard += 1;
      edge.used = true;
      const vx = edge.from % (W + 1);
      const vy = (edge.from - vx) / (W + 1);
      loop.push([vx, vy]);
      const candidates: Edge[] = (outgoing.get(edge.to) ?? []).filter((candidate: Edge) => !candidate.used);
      if (candidates.length === 0) break;
      if (candidates.length === 1) {
        edge = candidates[0]!;
        continue;
      }
      const preference = [(edge.dir + 1) % 4, edge.dir, (edge.dir + 3) % 4, (edge.dir + 2) % 4];
      let next: Edge | undefined;
      for (const dir of preference) {
        next = candidates.find((candidate) => candidate.dir === dir);
        if (next !== undefined) break;
      }
      edge = next ?? candidates[0]!;
    }
    if (loop.length > best.length) best = loop;
  }
  return best;
}

/**
 * Resample a closed pixel-space loop to `count` points evenly spaced by arc length and return
 * them as clip-box fractions (rounded to 4 decimals, clamped to 0..1).
 */
export function resampleLoop(loop: readonly [number, number][], W: number, H: number, count: number): RotoPoint[] {
  const m = loop.length;
  if (m < 3 || count < 3) return [];
  const lengths: number[] = [];
  let perimeter = 0;
  for (let i = 0; i < m; i += 1) {
    const a = loop[i]!;
    const b = loop[(i + 1) % m]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    lengths.push(len);
    perimeter += len;
  }
  if (perimeter <= 0) return [];
  const points: RotoPoint[] = [];
  let segment = 0;
  let travelled = 0;
  for (let k = 0; k < count; k += 1) {
    const target = (k * perimeter) / count;
    while (segment < m - 1 && travelled + lengths[segment]! < target) {
      travelled += lengths[segment]!;
      segment += 1;
    }
    const a = loop[segment]!;
    const b = loop[(segment + 1) % m]!;
    const len = lengths[segment]!;
    const t = len <= 0 ? 0 : clamp((target - travelled) / len, 0, 1);
    const x = (a[0] + (b[0] - a[0]) * t) / W;
    const y = (a[1] + (b[1] - a[1]) * t) / H;
    points.push({ x: round(clamp(x, 0, 1), 4), y: round(clamp(y, 0, 1), 4) });
  }
  return points;
}

/** Trace a mask's outer contour and resample it to `count` clip-box points. */
export function traceContour(mask: Uint8Array, W: number, H: number, count: number): RotoPoint[] {
  return resampleLoop(traceMaskLoop(mask, W, H), W, H, count);
}

/** Sobel gradient magnitude of a frame's luminance, normalised so a hard step is about 1. */
export function sobelGradient(frame: SubjectFrame): Float32Array {
  const { width: W, height: H, data } = frame;
  const lum = new Float32Array(W * H);
  for (let i = 0; i < W * H; i += 1) {
    lum[i] = 0.299 * data[i * 4]! + 0.587 * data[i * 4 + 1]! + 0.114 * data[i * 4 + 2]!;
  }
  const out = new Float32Array(W * H);
  for (let y = 1; y < H - 1; y += 1) {
    for (let x = 1; x < W - 1; x += 1) {
      const i = y * W + x;
      const gx =
        lum[i - W - 1]! + 2 * lum[i - 1]! + lum[i + W - 1]! - (lum[i - W + 1]! + 2 * lum[i + 1]! + lum[i + W + 1]!);
      const gy =
        lum[i - W - 1]! + 2 * lum[i - W]! + lum[i - W + 1]! - (lum[i + W - 1]! + 2 * lum[i + W]! + lum[i + W + 1]!);
      out[i] = Math.min(1.5, Math.hypot(gx, gy) / 1020);
    }
  }
  return out;
}

function sampleGradient(gradient: Float32Array, W: number, H: number, x: number, y: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  if (x0 < 0 || y0 < 0 || x0 >= W - 1 || y0 >= H - 1) return 0;
  const fx = x - x0;
  const fy = y - y0;
  const g = (px: number, py: number): number => gradient[py * W + px]!;
  return (
    g(x0, y0) * (1 - fx) * (1 - fy) +
    g(x0 + 1, y0) * fx * (1 - fy) +
    g(x0, y0 + 1) * (1 - fx) * fy +
    g(x0 + 1, y0 + 1) * fx * fy
  );
}

/**
 * Edge-snap contour points: each point slides along its outward normal within ±`radius` pixels to
 * the strongest nearby gradient (when that gradient reaches `threshold`), so the outline sits on
 * the subject's edge rather than one threshold pixel inside or outside it.
 */
export function snapContour(
  points: readonly RotoPoint[],
  gradient: Float32Array,
  W: number,
  H: number,
  radius: number,
  threshold: number = EDGE_THRESHOLD,
): RotoPoint[] {
  if (radius <= 0 || points.length < 3) return points.map((point) => ({ ...point }));
  let cx = 0;
  let cy = 0;
  for (const point of points) {
    cx += point.x * W;
    cy += point.y * H;
  }
  cx /= points.length;
  cy /= points.length;
  const out: RotoPoint[] = [];
  for (let i = 0; i < points.length; i += 1) {
    const prev = points[(i - 1 + points.length) % points.length]!;
    const next = points[(i + 1) % points.length]!;
    const px = points[i]!.x * W;
    const py = points[i]!.y * H;
    const tx = next.x * W - prev.x * W;
    const ty = next.y * H - prev.y * H;
    const len = Math.hypot(tx, ty);
    if (len <= 1e-6) {
      out.push({ ...points[i]! });
      continue;
    }
    let nx = ty / len;
    let ny = -tx / len;
    if (nx * (px - cx) + ny * (py - cy) < 0) {
      nx = -nx;
      ny = -ny;
    }
    let bestOffset = 0;
    let bestValue = sampleGradient(gradient, W, H, px, py);
    for (let offset = -radius; offset <= radius + 1e-9; offset += 0.5) {
      const value = sampleGradient(gradient, W, H, px + nx * offset, py + ny * offset);
      if (value > bestValue + 1e-6) {
        bestValue = value;
        bestOffset = offset;
      }
    }
    if (bestValue < threshold) {
      out.push({ ...points[i]! });
      continue;
    }
    const x = clamp((px + nx * bestOffset) / W, 0, 1);
    const y = clamp((py + ny * bestOffset) / H, 0, 1);
    out.push({ x: round(x, 4), y: round(y, 4) });
  }
  return out;
}

function subjectClip(project: Project, clipId: string): { clip: Clip; asset: Project['assets'][number] } {
  const tracks = [...project.tracks, ...project.compositions.flatMap((comp) => comp.tracks)];
  for (const track of tracks) {
    const clip = track.clips.find((candidate) => candidate.id === clipId);
    if (clip === undefined) continue;
    if (track.kind === 'audio') {
      throw new XuemintError('INVALID_ARGS', `Clip ${clipId} sits on an audio track; subject isolation is for picture clips.`, { clipId });
    }
    if (clip.adjustment || clip.nullObject || clip.text !== null || clip.shape !== null || clip.model !== null || clip.particles !== null || clip.waveform !== null || clip.compId !== null) {
      throw new XuemintError('INVALID_ARGS', `Clip ${clipId} has no source media to isolate a subject from; subject isolation is for asset picture clips.`, {
        clipId,
      });
    }
    if (clip.assetId === null) {
      throw new XuemintError('INVALID_ARGS', `Clip ${clipId} has no media asset; subject isolation segments the clip's picture.`, { clipId });
    }
    const asset = project.assets.find((candidate) => candidate.id === clip.assetId);
    if (asset === undefined) {
      throw new XuemintError('ASSET_NOT_FOUND', `No asset ${clip.assetId} in this project.`, { assetId: clip.assetId });
    }
    if (asset.kind !== 'video' && asset.kind !== 'image') {
      throw new XuemintError('INVALID_ARGS', `Asset ${asset.id} is not picture media; subject isolation reads video or image assets.`, {
        assetId: asset.id,
      });
    }
    return { clip, asset };
  }
  throw new XuemintError('CLIP_NOT_FOUND', `No clip ${clipId} in this project.`, { clipId });
}

/**
 * Isolate a clip's subject across its duration: decode box-sized frames, segment each frame
 * (background model + connected component + temporal propagation), trace and resample the
 * contour, edge-snap it, and return the `subject` record, the keyframed polygon roto mask and
 * the outline samples on the clip's local clock.
 */
export async function isolateSubject(project: Project, projectDir: string, options: SubjectIsolateOptions): Promise<SubjectIsolateResult> {
  const { clip, asset } = subjectClip(project, options.clipId);
  const ffmpeg = options.ffmpeg ?? (await resolveFfmpeg()).ffmpeg;
  const file = isAbsolute(asset.path) ? asset.path : join(projectDir, asset.path);
  const width = SUBJECT_WIDTH;
  const height = Math.max(16, Math.round((SUBJECT_WIDTH * project.height) / project.width));
  const duration = Math.max(0.001, clip.duration);
  const speed = clip.speed > 0 ? clip.speed : 1;
  const isImage = asset.kind === 'image';
  const points = clamp(Math.round(options.points ?? SUBJECT_POINTS_DEFAULT), SUBJECT_POINTS_MIN, SUBJECT_POINTS_MAX);
  const tolerance = clamp(options.tolerance ?? SUBJECT_TOLERANCE_DEFAULT, 0, 1);
  const feather = clamp(options.feather ?? SUBJECT_FEATHER_DEFAULT, 0, 0.5);
  const edgeSnap = clamp(options.edgeSnap ?? SUBJECT_EDGE_DEFAULT, 0, 1);
  const mode = options.mode ?? 'show';
  const seed = options.seed ?? null;
  const targetFps = options.fps ?? SUBJECT_FPS;
  const fps = isImage ? 1 : Math.max(1, Math.min(targetFps, SUBJECT_SAMPLES_MAX / duration));
  const frames = await decodeSubjectFrames(ffmpeg, file, {
    width,
    height,
    fps,
    start: clip.in,
    duration: isImage ? undefined : duration * speed,
    isImage,
    flipH: clip.flipH,
    flipV: clip.flipV,
    crop: clip.crop,
  });
  const samples: SubjectSample[] = [];
  let previous: Uint8Array | null = null;
  let coverageSum = 0;
  const snapRadius = Math.round(edgeSnap * 2);
  const learned = options.model === undefined ? null : await loadOnnxModel(isAbsolute(options.model.path) ? options.model.path : join(projectDir, options.model.path));
  if (options.model !== undefined && options.sam !== undefined) {
    throw new XuemintError('INVALID_ARGS', 'Give either model or sam for subject isolation, not both.', { clipId: clip.id });
  }
  let samModels: SamModels | null = null;
  if (options.sam !== undefined) {
    const [encoder, decoder] = await Promise.all([
      loadModelRef(projectDir, options.sam.encoder ?? 'mobile-sam-encoder'),
      loadModelRef(projectDir, options.sam.decoder ?? 'mobile-sam-decoder'),
    ]);
    samModels = { encoder, decoder };
    if (options.sam.points === undefined && options.sam.box === undefined && seed === null) {
      throw new XuemintError('INVALID_ARGS', 'MobileSAM needs a prompt: pass a seed point, sam.points or sam.box.', { clipId: clip.id });
    }
  }
  for (let i = 0; i < frames.frames.length && samples.length < SUBJECT_SAMPLES_MAX; i += 1) {
    const frame: SubjectFrame = { width: frames.width, height: frames.height, data: frames.frames[i]! };
    let result: SegmentResult;
    if (samModels !== null && options.sam !== undefined && (i === 0 || options.sam.everyFrame === true)) {
      const prompt: SamPrompt = {};
      if (options.sam.points !== undefined) {
        prompt.points = options.sam.points.map((point) => ({ x: point.x * frames.width, y: point.y * frames.height, ...(point.foreground === undefined ? {} : { foreground: point.foreground }) }));
      } else if (seed !== null && options.sam.box === undefined) {
        prompt.points = [{ x: seed.x * frames.width, y: seed.y * frames.height, foreground: true }];
      }
      if (options.sam.box !== undefined) {
        const [x0, y0, x1, y1] = options.sam.box;
        prompt.box = [x0 * frames.width, y0 * frames.height, x1 * frames.width, y1 * frames.height];
      }
      if (options.sam.threshold !== undefined) prompt.threshold = options.sam.threshold;
      const samResult = samSegment(frame, samModels, prompt);
      result = { mask: samResult.mask, coverage: samResult.coverage, found: samResult.coverage > 0 };
    } else if (learned !== null && options.model !== undefined) {
      const matte = modelMatte(frame, learned, {
        ...(options.model.mean === undefined ? {} : { mean: options.model.mean }),
        ...(options.model.std === undefined ? {} : { std: options.model.std }),
        ...(options.model.inputSize === undefined ? {} : { inputSize: options.model.inputSize }),
        ...(options.model.threshold === undefined ? {} : { threshold: options.model.threshold }),
      });
      result = { mask: matte.mask, coverage: matte.coverage, found: matte.coverage > 0 };
    } else if (options.helper !== undefined) {
      const helperMask = await runMatteHelper(options.helper.command, options.helper.args ?? [], frame, i / frames.fps);
      let area = 0;
      for (let p = 0; p < helperMask.length; p += 1) if (helperMask[p] === 1) area += 1;
      result = { mask: helperMask, coverage: area / helperMask.length, found: area > 0 };
    } else {
      result = segmentSubjectFrame(frame, { seed, tolerance, previous });
    }
    if (i === 0 && !result.found) {
      throw new XuemintError('INVALID_ARGS', 'No subject was found in the first frame; raise tolerance or pass a seed inside the subject.', {
        clipId: clip.id,
      });
    }
    if (options.refine === true && result.found) {
      const refined = refineMaskGraphCut(frame, result.mask);
      let area = 0;
      for (let p = 0; p < refined.length; p += 1) if (refined[p] === 1) area += 1;
      result = { mask: refined, coverage: area / refined.length, found: area > 0 };
    }
    let contour = traceContour(result.mask, frames.width, frames.height, points);
    if (contour.length === 0) {
      const last = samples[samples.length - 1];
      if (last === undefined) {
        throw new XuemintError('INVALID_ARGS', 'The subject outline could not be traced; raise tolerance or pass a seed inside the subject.', {
          clipId: clip.id,
        });
      }
      contour = last.points.map((point) => ({ ...point }));
    } else if (snapRadius > 0) {
      contour = snapContour(contour, sobelGradient(frame), frames.width, frames.height, snapRadius);
    }
    const at = round(Math.min(duration, i / frames.fps), 3);
    if (samples.length > 0 && at <= samples[samples.length - 1]!.at) continue;
    samples.push({ at, points: contour });
    coverageSum += result.coverage;
    previous = result.mask;
  }
  if (samples.length === 0) {
    throw new XuemintError('INVALID_ARGS', 'No subject frames were decoded; check the clip has picture media.', { clipId: clip.id });
  }
  const coverage = round(coverageSum / samples.length, 4);
  const subject: Subject = {
    seed,
    tolerance,
    feather,
    edgeSnap,
    mode,
    points,
    sampleCount: samples.length,
    coverage,
    maskId: SUBJECT_MASK_ID,
    path: samples,
  };
  const problem = subjectProblem(subject, clip.duration);
  if (problem !== null) throw new XuemintError('INVALID_ARGS', problem, { clipId: clip.id });
  const mask = subjectRotoMask(subject);
  return { clipId: clip.id, subject, mask, samples, coverage };
}

export type SubjectFile = {
  /** Numbered PNG sequence pattern (`frame-%06d.png`) at the project frame rate. */
  file: string;
  width: number;
  height: number;
  duration: number;
  mode: SubjectMode;
};

export type PreparedSubject = {
  files: Record<string, SubjectFile>;
  cleanup(): Promise<void>;
};

export type PrepareSubjectOptions = {
  projectDir: string;
  fps: number;
  ffmpeg: string;
};

/** Rasterise a clip-box polygon into a mask (fallback when a frame has no foreground). */
export function rasterisePolygon(points: readonly RotoPoint[], width: number, height: number): Uint8Array {
  const mask = new Uint8Array(width * height);
  const n = points.length;
  if (n < 3) return mask;
  for (let y = 0; y < height; y += 1) {
    const py = (y + 0.5) / height;
    for (let x = 0; x < width; x += 1) {
      const px = (x + 0.5) / width;
      let inside = false;
      for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
        const a = points[i]!;
        const b = points[j]!;
        if ((a.y > py) !== (b.y > py) && px < ((b.x - a.x) * (py - a.y)) / (b.y - a.y) + a.x) inside = !inside;
      }
      if (inside) mask[y * width + x] = 1;
    }
  }
  return mask;
}

function maskPng(width: number, height: number, mask: Uint8Array): Buffer {
  const rgba = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const value = mask[i] === 1 ? 255 : 0;
    rgba[i * 4] = value;
    rgba[i * 4 + 1] = value;
    rgba[i * 4 + 2] = value;
    rgba[i * 4 + 3] = 255;
  }
  return encodePng(width, height, rgba);
}

/**
 * Segment every isolated clip's frames into a mask PNG sequence under
 * `<project>/.xuemint/subject/<clipId>/` (white = subject, black = background) at the project
 * frame rate, one mask per source frame of the clip's span. The filter graph reads the sequence
 * as a synthetic `subject:<clipId>` input and multiplies the clip's alpha by it (negated for
 * `mode: 'hide'`), so the cutout renders exactly per frame without a roto geq expression.
 */
export async function prepareSubject(project: Project, opts: PrepareSubjectOptions): Promise<PreparedSubject> {
  const files: Record<string, SubjectFile> = {};
  const created: string[] = [];
  const cleanup = async (): Promise<void> => {
    for (const dir of created) await rm(dir, { recursive: true, force: true });
  };
  const width = SUBJECT_WIDTH;
  const height = Math.max(16, Math.round((SUBJECT_WIDTH * project.height) / project.width));
  const fps = Math.max(1, opts.fps);
  const assets = new Map(project.assets.map((asset) => [asset.id, asset]));
  const tracks = [...project.tracks, ...project.compositions.flatMap((comp) => comp.tracks)];
  for (const track of tracks) {
    if (track.hidden) continue;
    for (const clip of track.clips) {
      const subject = clip.subject;
      if (subject === null) continue;
      if (clip.text !== null || clip.shape !== null || clip.model !== null || clip.particles !== null || clip.waveform !== null) continue;
      if (clip.adjustment || clip.nullObject || clip.compId !== null || clip.assetId === null) continue;
      const asset = assets.get(clip.assetId);
      if (asset === undefined || asset.kind === 'audio') continue;
      const isImage = asset.kind === 'image';
      const span = speedSourceSpan(clip.speed, clip.keyframes.speed, 0, clip.duration);
      const frames = isImage ? Math.max(1, Math.ceil(clip.duration * fps - 1e-9)) : Math.max(1, Math.round(span * fps));
      const path = isAbsolute(asset.path) ? asset.path : join(opts.projectDir, asset.path);
      const decoded = await decodeSubjectFrames(opts.ffmpeg, path, {
        width,
        height,
        fps,
        start: clip.in,
        duration: isImage ? undefined : span,
        isImage,
        flipH: clip.flipH,
        flipV: clip.flipV,
        crop: clip.crop,
      });
      const dir = join(opts.projectDir, '.xuemint', 'subject', clip.id);
      await rm(dir, { recursive: true, force: true });
      await mkdir(dir, { recursive: true });
      created.push(dir);
      let previous: Uint8Array | null = null;
      for (let frame = 0; frame < frames; frame += 1) {
        const index = Math.min(decoded.frames.length - 1, frame);
        const data = decoded.frames[index]!;
        const result = segmentSubjectFrame({ width, height, data }, { seed: subject.seed, tolerance: subject.tolerance, previous });
        let mask = result.mask;
        if (!result.found && previous === null) {
          const sample = subject.path[0];
          if (sample !== undefined) mask = rasterisePolygon(sample.points, width, height);
        }
        previous = mask;
        const file = join(dir, `frame-${String(frame + 1).padStart(6, '0')}.png`);
        await writeFile(file, maskPng(width, height, mask));
      }
      files[clip.id] = { file: join(dir, 'frame-%06d.png'), width, height, duration: clip.duration, mode: subject.mode };
    }
  }
  return { files, cleanup };
}
