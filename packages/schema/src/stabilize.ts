import { z } from 'zod';

/**
 * Warp stabilisation (A37): a stabilised clip carries a correction path solved from its measured
 * camera motion. The camera path comes from the A36 tracker (`trackClip` kind `camera`, x/y
 * relative to the first sample); `solveStabilize` smooths that path, computes the inverse
 * correction (translation, plus rotation and scale for `similarity`), applies the crop-zoom and
 * an optional rolling-shutter shear, and clamps every sample so the transformed picture still
 * covers the frame (edge cover). The stored path is on the clip's local clock: `x`/`y` are
 * canvas-fraction shifts, `scale` is relative to the source picture, `rotation` is degrees and
 * `shear` is an x shift per canvas height of y offset. The renderer warps the clip's source
 * frames through the same correction and the Stage composes it into the layer transform.
 */
export const STABILIZE_METHODS = ['position', 'similarity'] as const;

export type StabilizeMethod = (typeof STABILIZE_METHODS)[number];

/** Smoothing window half-width in seconds at smoothness 1 (0 = no smoothing). */
export const STABILIZE_WINDOW_MAX = 2.5;

/** Rolling-shutter readout time in seconds at rollingShutter 1. */
export const STABILIZE_READOUT_MAX = 0.05;

/** How many correction samples one stabilised clip may hold. */
export const STABILIZE_SAMPLES_MAX = 1200;

export const STABILIZE_SMOOTHNESS_DEFAULT = 0.5;
export const STABILIZE_CROP_DEFAULT = 0.05;
export const STABILIZE_METHOD_DEFAULT: StabilizeMethod = 'position';
export const STABILIZE_ROLLING_SHUTTER_DEFAULT = 0;

export const StabilizeSampleSchema = z
  .object({
    at: z.number().finite().min(0).max(86400).describe('Clip-local time of the sample in seconds.'),
    x: z.number().finite().min(-4).max(5).default(0).describe('Horizontal correction in canvas fractions (positive shifts the picture right).'),
    y: z.number().finite().min(-4).max(5).default(0).describe('Vertical correction in canvas fractions (positive shifts the picture down).'),
    scale: z.number().finite().min(0.05).max(20).default(1).describe('Scale correction relative to the source picture (crop-zoom included).'),
    rotation: z.number().finite().min(-3600).max(3600).default(0).describe('Rotation correction in degrees.'),
    shear: z.number().finite().min(-2).max(2).default(0).describe('Rolling-shutter shear: x shift per canvas height of y offset.'),
  })
  .strict();

export type StabilizeSample = z.infer<typeof StabilizeSampleSchema>;

export const StabilizeSchema = z
  .object({
    smoothness: z.number().finite().min(0).max(1).default(STABILIZE_SMOOTHNESS_DEFAULT).describe('Smoothing strength 0..1 (0 = no smoothing, 1 = 2.5 s window).'),
    crop: z.number().finite().min(0).max(0.45).default(STABILIZE_CROP_DEFAULT).describe('Crop-zoom 0..0.45: the picture is zoomed by 1 / (1 - 2 * crop) to cover the edges.'),
    method: z.enum(STABILIZE_METHODS).default(STABILIZE_METHOD_DEFAULT).describe('position (translation only) or similarity (translation, rotation and scale).'),
    rollingShutter: z.number().finite().min(0).max(1).default(STABILIZE_ROLLING_SHUTTER_DEFAULT).describe('Rolling-shutter correction 0..1 (0 = off, 1 = 50 ms readout shear).'),
    path: z.array(StabilizeSampleSchema).min(1).max(STABILIZE_SAMPLES_MAX).describe('Correction samples on the clip-local clock.'),
  })
  .strict();

export type Stabilize = z.infer<typeof StabilizeSchema>;

/** Why one stabilisation cannot stand, or null when it can. */
export function stabilizeProblem(stabilize: Stabilize, duration?: number): string | null {
  if (stabilize.path.length === 0) return 'A stabilisation path needs at least one sample.';
  if (stabilize.path.length > STABILIZE_SAMPLES_MAX) {
    return `A stabilisation path holds at most ${STABILIZE_SAMPLES_MAX} samples (${stabilize.path.length} given).`;
  }
  let previous = -Infinity;
  for (const sample of stabilize.path) {
    if (sample.at <= previous) return 'Stabilisation samples must be in strictly ascending time order.';
    previous = sample.at;
    if (duration !== undefined && sample.at > duration + 1e-6) {
      return `Stabilisation sample at ${sample.at}s falls outside the clip (0..${duration}s).`;
    }
    if (!Number.isFinite(sample.x) || !Number.isFinite(sample.y) || !Number.isFinite(sample.scale) || !Number.isFinite(sample.rotation) || !Number.isFinite(sample.shear)) {
      return 'Stabilisation samples must be finite numbers.';
    }
  }
  return null;
}

/** One interpolated correction: the five correction fields at clip-local time `at`. */
export interface StabilizeValue {
  x: number;
  y: number;
  scale: number;
  rotation: number;
  shear: number;
}

const IDENTITY: StabilizeValue = { x: 0, y: 0, scale: 1, rotation: 0, shear: 0 };

/**
 * The correction at clip-local time `at`: piecewise-linear between samples, clamped to the first
 * and last sample outside the path. Mirrors the renderer warp and the Stage preview.
 */
export function stabilizeAt(stabilize: Pick<Stabilize, 'path'>, at: number): StabilizeValue {
  const samples = stabilize.path;
  if (samples.length === 0) return { ...IDENTITY };
  const first = samples[0]!;
  if (samples.length === 1 || at <= first.at) {
    return { x: first.x, y: first.y, scale: first.scale, rotation: first.rotation, shear: first.shear };
  }
  const last = samples[samples.length - 1]!;
  if (at >= last.at) {
    return { x: last.x, y: last.y, scale: last.scale, rotation: last.rotation, shear: last.shear };
  }
  let lo = 0;
  let hi = samples.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid]!.at <= at) lo = mid;
    else hi = mid;
  }
  const a = samples[lo]!;
  const b = samples[hi]!;
  const span = b.at - a.at;
  const f = span <= 0 ? 0 : (at - a.at) / span;
  return {
    x: a.x + (b.x - a.x) * f,
    y: a.y + (b.y - a.y) * f,
    scale: a.scale + (b.scale - a.scale) * f,
    rotation: a.rotation + (b.rotation - a.rotation) * f,
    shear: a.shear + (b.shear - a.shear) * f,
  };
}

/** One measured camera sample on the clip-local clock (from the A36 camera tracker). */
export interface CameraSample {
  at: number;
  x: number;
  y: number;
  scale?: number;
  rotation?: number;
}

export interface SolveStabilizeOptions {
  smoothness?: number;
  crop?: number;
  method?: StabilizeMethod;
  rollingShutter?: number;
  /** Canvas aspect ratio (width / height) used for the edge-cover corner check; default 16 / 9. */
  aspect?: number;
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const round = (value: number, digits: number): number => {
  const rounded = Number(value.toFixed(digits));
  return Object.is(rounded, -0) ? 0 : rounded;
};

/**
 * Inverse of the forward correction transform (source pixel → output pixel):
 *   q = f + k * R(θ) * S(p - f) + k * t,  S(u) = (u.x + shear * u.y, u.y)
 * where f is the frame centre and t = (x * width, y * height) is the content shift in source
 * space: the shear acts in source space (a CSS skewX), then rotation and scale, then the shift
 * (scaled with the picture so the content moves by exactly t). Returns the source point p for
 * an output point q.
 */
export function stabilizeInverse(
  value: StabilizeValue,
  width: number,
  height: number,
  qx: number,
  qy: number,
): { x: number; y: number } {
  const fx = width / 2;
  const fy = height / 2;
  const k = value.scale === 0 ? 1 : value.scale;
  const vx = (qx - fx) / k - value.x * width;
  const vy = (qy - fy) / k - value.y * height;
  const theta = (value.rotation * Math.PI) / 180;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const wx = cos * vx + sin * vy;
  const wy = -sin * vx + cos * vy;
  return { x: fx + wx - value.shear * wy, y: fy + wy };
}

/** True when every output-frame corner maps back inside the source frame. */
function coversFrame(value: StabilizeValue, width: number, height: number): boolean {
  const eps = 1e-6;
  const corners: [number, number][] = [
    [0, 0],
    [width, 0],
    [width, height],
    [0, height],
  ];
  for (const [qx, qy] of corners) {
    const p = stabilizeInverse(value, width, height, qx, qy);
    if (p.x < -eps || p.y < -eps || p.x > width + eps || p.y > height + eps) return false;
  }
  return true;
}

/**
 * Solve a stabilisation correction path from a measured camera path (A37). The camera samples are
 * the scene's displacement relative to the first sample (A36 `camera` track semantics) on the
 * clip-local clock. The smoothed path is a box average over ±smoothness * 2.5 s; the correction
 * is the difference between the smoothed and measured path (translation only for `position`,
 * plus rotation and scale for `similarity`), multiplied by the crop-zoom 1 / (1 - 2 * crop),
 * with a rolling-shutter shear from the smoothed horizontal velocity. Each sample is clamped
 * toward identity (binary search on one factor) so the transformed picture still covers the
 * frame; with crop 0 the clamp keeps the correction at identity.
 */
export function solveStabilize(camera: readonly CameraSample[], options: SolveStabilizeOptions = {}): StabilizeSample[] {
  const samples = [...camera].sort((a, b) => a.at - b.at);
  if (samples.length === 0) return [];
  const smoothness = clamp(options.smoothness ?? STABILIZE_SMOOTHNESS_DEFAULT, 0, 1);
  const crop = clamp(options.crop ?? STABILIZE_CROP_DEFAULT, 0, 0.45);
  const method = options.method ?? STABILIZE_METHOD_DEFAULT;
  const rollingShutter = clamp(options.rollingShutter ?? STABILIZE_ROLLING_SHUTTER_DEFAULT, 0, 1);
  const aspect = options.aspect !== undefined && options.aspect > 0 ? options.aspect : 16 / 9;
  const width = 1000;
  const height = width / aspect;
  const zoom = 1 / (1 - 2 * crop);
  const window = smoothness * STABILIZE_WINDOW_MAX;
  const n = samples.length;
  const xs = samples.map((sample) => sample.x);
  const ys = samples.map((sample) => sample.y);
  const scales = samples.map((sample) => sample.scale ?? 1);
  const rotations = samples.map((sample) => sample.rotation ?? 0);
  const smooth = (values: number[]): number[] => {
    if (window <= 0) return [...values];
    const out: number[] = [];
    for (let i = 0; i < n; i += 1) {
      let sum = 0;
      let count = 0;
      for (let j = 0; j < n; j += 1) {
        if (Math.abs(samples[j]!.at - samples[i]!.at) <= window + 1e-9) {
          sum += values[j]!;
          count += 1;
        }
      }
      out.push(count === 0 ? values[i]! : sum / count);
    }
    return out;
  };
  const sx = smooth(xs);
  const sy = smooth(ys);
  const sScale = smooth(scales);
  const sRotation = smooth(rotations);
  const velocity = (i: number): number => {
    if (n < 2) return 0;
    const a = Math.max(0, i - 1);
    const b = Math.min(n - 1, i + 1);
    const span = samples[b]!.at - samples[a]!.at;
    return span <= 0 ? 0 : (sx[b]! - sx[a]!) / span;
  };
  const out: StabilizeSample[] = [];
  for (let i = 0; i < n; i += 1) {
    const dx = sx[i]! - xs[i]!;
    const dy = sy[i]! - ys[i]!;
    const dRotation = method === 'similarity' ? sRotation[i]! - rotations[i]! : 0;
    const ratio = method === 'similarity' ? sScale[i]! / (scales[i]! === 0 ? 1 : scales[i]!) : 1;
    const k = zoom * ratio;
    const shear = rollingShutter > 0 ? -velocity(i) * rollingShutter * STABILIZE_READOUT_MAX : 0;
    const at = (lambda: number): StabilizeValue => ({
      x: lambda * dx,
      y: lambda * dy,
      scale: 1 + lambda * (k - 1),
      rotation: lambda * dRotation,
      shear: lambda * shear,
    });
    let lambda = 1;
    if (!coversFrame(at(1), width, height)) {
      let lo = 0;
      let hi = 1;
      for (let step = 0; step < 24; step += 1) {
        const mid = (lo + hi) / 2;
        if (coversFrame(at(mid), width, height)) lo = mid;
        else hi = mid;
      }
      lambda = lo;
    }
    const value = at(lambda);
    out.push({
      at: round(samples[i]!.at, 4),
      x: round(value.x, 6),
      y: round(value.y, 6),
      scale: round(value.scale, 6),
      rotation: round(value.rotation, 4),
      shear: round(value.shear, 6),
    });
  }
  return out;
}
