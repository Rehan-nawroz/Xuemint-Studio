import { z } from 'zod';

/**
 * Keyframes animate one clip field over its own local timeline (0 = clip start, duration =
 * clip end). The ease on a key governs the segment that arrives at it from the key before;
 * the first key's ease is unused and the last key's ease governs the final segment.
 */
export const EaseSchema = z.enum(['linear', 'ease-in', 'ease-out', 'ease-in-out', 'back', 'hold']);

export type Ease = z.infer<typeof EaseSchema>;

/**
 * Cubic-bezier easing handles [x1, y1, x2, y2] for the segment arriving at a key. X controls
 * are clamped into 0..1 so the curve stays a function of time; Y may overshoot 0..1 for snap
 * and bounce feels. Absent means the `ease` preset applies.
 */
export type Bezier = [number, number, number, number];

/** Piecewise-linear sample count shared by the preview and the renderer for custom curves. */
export const BEZIER_STEPS = 32;

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

export const BezierSchema = z
  .tuple([
    z.number().finite().transform(clamp01),
    z.number().finite(),
    z.number().finite().transform(clamp01),
    z.number().finite(),
  ])
  .describe('Cubic-bezier easing handles [x1, y1, x2, y2]: x is clamped to 0..1, y may overshoot.');

/** Normalises x handles into 0..1 so the curve stays a function of time. */
function normalizeBezier(bezier: Bezier): Bezier {
  return [clamp01(bezier[0]), bezier[1], clamp01(bezier[2]), bezier[3]];
}

/** One axis of the cubic-bezier with endpoints 0 and 1 and handles a, b. */
function bezierAxis(a: number, b: number, t: number): number {
  const s = 1 - t;
  return 3 * s * s * t * a + 3 * s * t * t * b + t * t * t;
}

/** Exact cubic-bezier progress (CSS timing-function semantics) at time fraction u. */
export function cubicBezierProgress(bezier: Bezier, u: number): number {
  const target = clamp01(u);
  if (target <= 0) return 0;
  if (target >= 1) return 1;
  const [x1, y1, x2, y2] = normalizeBezier(bezier);
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 40; i += 1) {
    const mid = (lo + hi) / 2;
    if (bezierAxis(x1, x2, mid) < target) lo = mid;
    else hi = mid;
  }
  return bezierAxis(y1, y2, (lo + hi) / 2);
}

const bezierSampleCache = new Map<string, readonly number[]>();

/**
 * Evenly spaced samples of the exact cubic-bezier at u = i / BEZIER_STEPS. The renderer
 * emits the same piecewise-linear table so the live preview and ffmpeg agree exactly.
 */
export function bezierSamples(bezier: Bezier): readonly number[] {
  const norm = normalizeBezier(bezier);
  const key = norm.join(',');
  const cached = bezierSampleCache.get(key);
  if (cached !== undefined) return cached;
  const samples = Array.from({ length: BEZIER_STEPS + 1 }, (_, i) => cubicBezierProgress(norm, i / BEZIER_STEPS));
  samples[0] = 0;
  samples[BEZIER_STEPS] = 1;
  bezierSampleCache.set(key, samples);
  return samples;
}

/** The shared piecewise-linear curve evaluator for a bezier at progress u. */
export function bezierProgress(bezier: Bezier, u: number): number {
  const t = clamp01(u);
  const samples = bezierSamples(bezier);
  const scaled = t * BEZIER_STEPS;
  const index = Math.min(BEZIER_STEPS - 1, Math.max(0, Math.floor(scaled)));
  return samples[index]! + (samples[index + 1]! - samples[index]!) * (scaled - index);
}

/**
 * Area under the shared piecewise-linear bezier table from 0 to u. The renderer integrates the
 * same table when it inverts a bezier speed ramp, so picture and sound stay in step.
 */
export function bezierIntegral(bezier: Bezier, u: number): number {
  const t = clamp01(u);
  if (t <= 0) return 0;
  const samples = bezierSamples(bezier);
  const scaled = t * BEZIER_STEPS;
  const index = Math.min(BEZIER_STEPS - 1, Math.max(0, Math.floor(scaled)));
  let total = 0;
  for (let i = 0; i < index; i += 1) total += (samples[i]! + samples[i + 1]!) / 2;
  const frac = scaled - index;
  const start = samples[index]!;
  const end = start + (samples[index + 1]! - start) * frac;
  total += ((start + end) / 2) * frac;
  return total / BEZIER_STEPS;
}

/** Area under an eased progress curve from 0 to u: the integral of `easeProgress`. */
export function easeIntegral(ease: Ease, u: number, bezier?: Bezier | null): number {
  const t = clamp01(u);
  if (ease === 'hold') return 0;
  if (bezier) return bezierIntegral(bezier, t);
  switch (ease) {
    case 'ease-in':
      return (t * t * t) / 3;
    case 'ease-out':
      return t * t - (t * t * t) / 3;
    case 'ease-in-out':
      return t < 0.5 ? (2 * t * t * t) / 3 : t - 0.5 + (2 * (1 - t) * (1 - t) * (1 - t)) / 3;
    case 'back':
      return t <= 0.7 ? (1.1 * t * t) / 1.4 : 0.385 + 1.1 * (t - 0.7) - (0.1 * (t - 0.7) * (t - 0.7)) / 0.6;
    default:
      return (t * t) / 2;
  }
}

export const KeyframeSchema = z
  .object({
    at: z.number().finite().nonnegative(),
    value: z.number().finite(),
    ease: EaseSchema.default('linear'),
    bezier: BezierSchema.optional(),
  })
  .strict();

export type Keyframe = z.infer<typeof KeyframeSchema>;

export const KEYFRAME_PROPERTIES = ['scale', 'x', 'y', 'rotation', 'opacity', 'speed', 'volume', 'z', 'rotateX', 'rotateY'] as const;

export type KeyframeProperty = (typeof KEYFRAME_PROPERTIES)[number];

/** Value limits per property; the schema enforces the same ranges as the base clip fields. */
export const KEYFRAME_RANGES: Record<KeyframeProperty, { min: number; max: number }> = {
  scale: { min: 0.05, max: 10 },
  x: { min: 0, max: 1 },
  y: { min: 0, max: 1 },
  rotation: { min: -3600, max: 3600 },
  opacity: { min: 0, max: 1 },
  speed: { min: 0.01, max: 100 },
  volume: { min: 0, max: 4 },
  z: { min: -4, max: 0.9 },
  rotateX: { min: -180, max: 180 },
  rotateY: { min: -180, max: 180 },
};

const optionalKeys = () => z.array(KeyframeSchema).max(240).optional();

/** Per-property keyframe tracks; an absent or empty track means the base clip field applies. */
export const ClipKeyframesSchema = z
  .object({
    scale: optionalKeys(),
    x: optionalKeys(),
    y: optionalKeys(),
    rotation: optionalKeys(),
    opacity: optionalKeys(),
    speed: optionalKeys(),
    volume: optionalKeys(),
    z: optionalKeys(),
    rotateX: optionalKeys(),
    rotateY: optionalKeys(),
  })
  .strict()
  .default({});

export type ClipKeyframes = z.infer<typeof ClipKeyframesSchema>;

/**
 * Ease progress: maps linear time u in [0, 1] to eased progress. `hold` never moves.
 * A custom `bezier` replaces the named ease for the segment (except hold), using the
 * shared sample table both the preview and the renderer evaluate.
 */
export function easeProgress(ease: Ease, u: number, bezier?: Bezier | null): number {
  const t = Math.min(1, Math.max(0, u));
  if (ease === 'hold') return 0;
  if (bezier) return bezierProgress(bezier, t);
  switch (ease) {
    case 'ease-in':
      return t * t;
    case 'ease-out':
      return 1 - (1 - t) * (1 - t);
    case 'ease-in-out':
      return t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t);
    case 'back':
      return t <= 0.7 ? (t / 0.7) * 1.1 : 1.1 - 0.1 * ((t - 0.7) / 0.3);
    default:
      return t;
  }
}

/** Value of a keyframe track at local time `at`; clamped outside the first/last key. */
export function evaluateKeyframes(keys: readonly Keyframe[] | undefined, fallback: number, at: number): number {
  if (!keys || keys.length === 0) return fallback;
  const first = keys[0]!;
  if (at <= first.at) return first.value;
  const last = keys[keys.length - 1]!;
  if (at >= last.at) return last.value;
  for (let i = 0; i < keys.length - 1; i += 1) {
    const from = keys[i]!;
    const to = keys[i + 1]!;
    if (at >= from.at && at < to.at) {
      if (to.ease === 'hold') return from.value;
      const span = to.at - from.at;
      if (span <= 0) return to.value;
      return from.value + (to.value - from.value) * easeProgress(to.ease, (at - from.at) / span, to.bezier);
    }
  }
  return last.value;
}

/**
 * Source seconds consumed between two local timeline times for a speed curve. Linear ramps
 * integrate analytically (the exact area under the ramp), holds keep the previous value and a
 * bezier key integrates the shared sample table (the same table the renderer inverts).
 * Negative `from`/`to` cover extension before the first key, where speed is the first value.
 */
export function speedSourceSpan(
  speed: number,
  keys: readonly Keyframe[] | undefined,
  from: number,
  to: number,
): number {
  if (to === from) return 0;
  if (to < from) return -speedSourceSpan(speed, keys, to, from);
  if (!keys || keys.length === 0) return speed * (to - from);

  let total = 0;
  const first = keys[0]!;
  if (from < Math.min(to, first.at)) total += first.value * (Math.min(to, first.at) - from);
  for (let i = 0; i < keys.length - 1; i += 1) {
    const a = keys[i]!;
    const b = keys[i + 1]!;
    const s = Math.max(from, a.at);
    const e = Math.min(to, b.at);
    if (e <= s) continue;
    if (b.ease === 'hold' || b.at <= a.at || a.value === b.value) {
      total += a.value * (e - s);
      continue;
    }
    const span = b.at - a.at;
    const u0 = (s - a.at) / span;
    const u1 = (e - a.at) / span;
    total += a.value * (e - s) + (b.value - a.value) * span * (easeIntegral(b.ease, u1, b.bezier) - easeIntegral(b.ease, u0, b.bezier));
  }
  const last = keys[keys.length - 1]!;
  const after = Math.max(from, last.at);
  if (to > after) total += last.value * (to - after);
  return total;
}

/** A trimmed/split clip's keyframes for old local interval [from, to], rebased to start at 0. */
export function sliceKeyframes(keyframes: ClipKeyframes, from: number, to: number): ClipKeyframes {
  const result: ClipKeyframes = {};
  for (const property of KEYFRAME_PROPERTIES) {
    const keys = keyframes[property];
    if (!keys || keys.length === 0) continue;
    const fallback = keys[0]!.value;
    const valueAt = (at: number): number => evaluateKeyframes(keys, fallback, at);
    const out: Keyframe[] = [];

    const exactStart = keys.find((key) => Math.abs(key.at - from) < 1e-9);
    if (exactStart) out.push({ ...exactStart, at: 0 });
    else out.push({ at: 0, value: valueAt(from), ease: 'linear' });

    for (const key of keys) {
      if (key.at > from + 1e-9 && key.at < to - 1e-9) out.push({ ...key, at: key.at - from });
    }

    const exactEnd = keys.find((key) => Math.abs(key.at - to) < 1e-9);
    if (exactEnd) {
      out.push({ ...exactEnd, at: to - from });
    } else {
      const arriving = keys.find((key) => key.at > to + 1e-9);
      if (arriving) {
        out.push({
          at: to - from,
          value: valueAt(to),
          ease: arriving.ease,
          ...(arriving.bezier ? { bezier: arriving.bezier } : {}),
        });
      }
    }

    /* Keep the array strictly ascending if an exact boundary duplicated a neighbour. */
    const unique: Keyframe[] = [];
    for (const key of out.sort((a, b) => a.at - b.at)) {
      const previous = unique[unique.length - 1];
      if (previous !== undefined && key.at - previous.at < 1e-9) continue;
      unique.push(key);
    }
    if (unique.length > 0) result[property] = unique;
  }
  return result;
}
