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

/** Spatial Bezier handle relative to a key's position, in canvas fractions (BM16). */
export const SpatialHandleSchema = z
  .object({ x: z.number().finite(), y: z.number().finite() })
  .strict();

export type SpatialHandle = z.infer<typeof SpatialHandleSchema>;

export const KeyframeSchema = z
  .object({
    at: z.number().finite().nonnegative(),
    value: z.number().finite(),
    ease: EaseSchema.default('linear'),
    bezier: BezierSchema.optional(),
    /** Rove Across Time: the key's time is recomputed between its fixed neighbours so motion keeps one speed. */
    roving: z.boolean().optional(),
    /** Spatial Bezier handles for x/y motion paths; absent means straight or auto tangents. */
    spatialIn: SpatialHandleSchema.optional(),
    spatialOut: SpatialHandleSchema.optional(),
    /** Auto-Bezier spatial tangents computed from the neighbouring keys (Catmull-Rom). */
    spatialAuto: z.boolean().optional(),
    /** Keyframe Velocity dialog values: speed in value units per second and influence 0..1 per side. */
    speedIn: z.number().finite().optional(),
    speedOut: z.number().finite().optional(),
    influenceIn: z.number().finite().min(0).max(1).optional(),
    influenceOut: z.number().finite().min(0).max(1).optional(),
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
  const active = keys.some((key) => key.roving === true) ? retimeRovingKeys(keys) : keys;
  const first = active[0]!;
  if (at <= first.at) return first.value;
  const last = active[active.length - 1]!;
  if (at >= last.at) return last.value;
  for (let i = 0; i < active.length - 1; i += 1) {
    const from = active[i]!;
    const to = active[i + 1]!;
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

/* Roving keys, spatial Bezier motion paths and keyframe velocity/influence (BM16), ported from
   EffectCraft's keyframe crate (MIT OR Apache-2.0) to Xuemint's seconds-based keyframes. */

/** Influence of a linear key side in a segment whose other side is eased. */
export const LINEAR_SIDE_INFLUENCE = 1 / 6;

/**
 * Re-time roving keys between fixed neighbours so the property moves through them at one
 * constant speed: each run of roving keys gets times proportional to the value distance
 * travelled. The first and last keys never rove. Returns the same array when nothing roves.
 */
export function retimeRovingKeys(keys: readonly Keyframe[]): Keyframe[] {
  const n = keys.length;
  if (n < 3 || !keys.some((key) => key.roving === true)) return keys as Keyframe[];
  const result = keys.map((key) => ({ ...key }));
  result[0]!.roving = false;
  result[n - 1]!.roving = false;
  let a = 0;
  while (a < n - 1) {
    let b = -1;
    for (let j = a + 1; j < n; j += 1) {
      if (result[j]!.roving !== true) {
        b = j;
        break;
      }
    }
    if (b < 0) break;
    if (b > a + 1) {
      const acc = [0];
      for (let i = a; i < b; i += 1) acc.push(acc[acc.length - 1]! + Math.abs(result[i + 1]!.value - result[i]!.value));
      const total = acc[acc.length - 1]!;
      const t0 = result[a]!.at;
      const t1 = result[b]!.at;
      for (let o = 0; o < b - a - 1; o += 1) {
        const i = a + 1 + o;
        const f = total > 1e-9 ? acc[o + 1]! / total : (o + 1) / (b - a);
        let retimed = t0 + (t1 - t0) * f;
        const lo = result[i - 1]!.at + 1e-6;
        const hi = t1 - 1e-6 * (b - i);
        if (lo <= hi) retimed = Math.min(hi, Math.max(lo, retimed));
        result[i]!.at = retimed;
      }
    }
    a = b;
  }
  return result;
}

export type SpatialPoint = { x: number; y: number };

/** One key of a 2D motion path: position plus optional spatial handles and temporal ease. */
export type SpatialKey = {
  at: number;
  x: number;
  y: number;
  ease?: Ease;
  bezier?: Bezier;
  spatialIn?: SpatialPoint;
  spatialOut?: SpatialPoint;
  spatialAuto?: boolean;
  roving?: boolean;
};

const ARC_SAMPLES = 96;
const GAUSS_NODES = [0, -0.5384693101056831, 0.5384693101056831, -0.906179845938664, 0.906179845938664];
const GAUSS_WEIGHTS = [0.5688888888888889, 0.4786286704993665, 0.4786286704993665, 0.2369268850561891, 0.2369268850561891];

/** Effective spatial tangents of key `index`: stored handles, or Catmull-Rom auto tangents. */
export function spatialTangents(keys: readonly SpatialKey[], index: number): { in: SpatialPoint; out: SpatialPoint } {
  const key = keys[index];
  const zero = { x: 0, y: 0 };
  if (key === undefined) return { in: zero, out: zero };
  if (key.spatialAuto !== true) {
    return { in: key.spatialIn ?? zero, out: key.spatialOut ?? zero };
  }
  if (keys.length < 2) return { in: zero, out: zero };
  const prev = keys[Math.max(0, index - 1)]!;
  const next = keys[Math.min(keys.length - 1, index + 1)]!;
  const out = { x: (next.x - prev.x) / 6, y: (next.y - prev.y) / 6 };
  const samePrev = index > 0 && prev.x === key.x && prev.y === key.y;
  const sameNext = index + 1 < keys.length && next.x === key.x && next.y === key.y;
  return {
    in: samePrev ? zero : { x: -out.x, y: -out.y },
    out: sameNext ? zero : out,
  };
}

function spatialControlPoints(keys: readonly SpatialKey[], index: number): [SpatialPoint, SpatialPoint, SpatialPoint, SpatialPoint] {
  const a = keys[index]!;
  const b = keys[index + 1]!;
  const outT = spatialTangents(keys, index).out;
  const inT = spatialTangents(keys, index + 1).in;
  return [
    { x: a.x, y: a.y },
    { x: a.x + outT.x, y: a.y + outT.y },
    { x: b.x + inT.x, y: b.y + inT.y },
    { x: b.x, y: b.y },
  ];
}

function cubicPoint(p: readonly [SpatialPoint, SpatialPoint, SpatialPoint, SpatialPoint], u: number): SpatialPoint {
  const s = 1 - u;
  const b0 = s * s * s;
  const b1 = 3 * s * s * u;
  const b2 = 3 * s * u * u;
  const b3 = u * u * u;
  return {
    x: b0 * p[0].x + b1 * p[1].x + b2 * p[2].x + b3 * p[3].x,
    y: b0 * p[0].y + b1 * p[1].y + b2 * p[2].y + b3 * p[3].y,
  };
}

function cubicDerivative(p: readonly [SpatialPoint, SpatialPoint, SpatialPoint, SpatialPoint], u: number): SpatialPoint {
  const s = 1 - u;
  const d0 = 3 * s * s;
  const d1 = 6 * s * u;
  const d2 = 3 * u * u;
  return {
    x: d0 * (p[1].x - p[0].x) + d1 * (p[2].x - p[1].x) + d2 * (p[3].x - p[2].x),
    y: d0 * (p[1].y - p[0].y) + d1 * (p[2].y - p[1].y) + d2 * (p[3].y - p[2].y),
  };
}

function arcBetween(p: readonly [SpatialPoint, SpatialPoint, SpatialPoint, SpatialPoint], a: number, b: number): number {
  const mid = (a + b) / 2;
  const half = (b - a) / 2;
  let sum = 0;
  for (let i = 0; i < GAUSS_NODES.length; i += 1) {
    const d = cubicDerivative(p, mid + half * GAUSS_NODES[i]!);
    sum += GAUSS_WEIGHTS[i]! * Math.hypot(d.x, d.y);
  }
  return sum * half;
}

function arcTable(p: readonly [SpatialPoint, SpatialPoint, SpatialPoint, SpatialPoint]): number[] {
  const table = [0];
  let acc = 0;
  for (let i = 1; i <= ARC_SAMPLES; i += 1) {
    acc += arcBetween(p, (i - 1) / ARC_SAMPLES, i / ARC_SAMPLES);
    table.push(acc);
  }
  return table;
}

function pointAtLength(
  p: readonly [SpatialPoint, SpatialPoint, SpatialPoint, SpatialPoint],
  table: readonly number[],
  s: number,
): SpatialPoint {
  const len = table[ARC_SAMPLES]!;
  if (!(len > 0) || !Number.isFinite(len)) return p[0];
  const clamped = Math.min(len, Math.max(0, s));
  let i = 1;
  while (i < ARC_SAMPLES && table[i]! < clamped) i += 1;
  const a = table[i - 1]!;
  const b = table[i]!;
  const u0 = (i - 1) / ARC_SAMPLES;
  const u1 = i / ARC_SAMPLES;
  let u = u0 + (b > a ? (clamped - a) / (b - a) : 0) * (u1 - u0);
  for (let step = 0; step < 4; step += 1) {
    const d = cubicDerivative(p, u);
    const speed = Math.hypot(d.x, d.y);
    if (speed <= 1e-12) break;
    const e = a + arcBetween(p, u0, u) - clamped;
    u = Math.min(u1, Math.max(u0, u - e / speed));
    if (Math.abs(e) <= 1e-12 * Math.max(len, 1)) break;
  }
  return cubicPoint(p, u);
}

/** Arc length of the spatial segment `index` → `index + 1` (motion-path length). */
export function spatialSegmentLength(keys: readonly SpatialKey[], index: number): number {
  if (keys[index] === undefined || keys[index + 1] === undefined) return 0;
  return arcTable(spatialControlPoints(keys, index))[ARC_SAMPLES]!;
}

/** Position along a spatial Bezier motion path at local time `at`; clamped outside the first/last key. */
export function evaluateSpatialPath(keys: readonly SpatialKey[], at: number): SpatialPoint {
  const first = keys[0]!;
  if (keys.length === 1 || at <= first.at) return { x: first.x, y: first.y };
  const last = keys[keys.length - 1]!;
  if (at >= last.at) return { x: last.x, y: last.y };
  let index = 0;
  for (let i = 0; i < keys.length - 1; i += 1) {
    if (at >= keys[i]!.at && at < keys[i + 1]!.at) {
      index = i;
      break;
    }
  }
  const a = keys[index]!;
  const b = keys[index + 1]!;
  const span = b.at - a.at;
  if (span <= 0) return { x: b.x, y: b.y };
  const ease = b.ease ?? 'linear';
  if (ease === 'hold') return { x: a.x, y: a.y };
  const progress = easeProgress(ease, (at - a.at) / span, b.bezier);
  const p = spatialControlPoints(keys, index);
  const table = arcTable(p);
  const len = table[ARC_SAMPLES]!;
  if (!(len > 1e-12)) return { x: a.x + (b.x - a.x) * progress, y: a.y + (b.y - a.y) * progress };
  return pointAtLength(p, table, progress * len);
}

/** Re-time roving keys of a spatial path by arc length so the layer moves at one speed along it. */
export function retimeRovingPath(keys: readonly SpatialKey[]): SpatialKey[] {
  const n = keys.length;
  if (n < 3 || !keys.some((key) => key.roving === true)) return keys as SpatialKey[];
  const result = keys.map((key) => ({ ...key }));
  result[0]!.roving = false;
  result[n - 1]!.roving = false;
  let a = 0;
  while (a < n - 1) {
    let b = -1;
    for (let j = a + 1; j < n; j += 1) {
      if (result[j]!.roving !== true) {
        b = j;
        break;
      }
    }
    if (b < 0) break;
    if (b > a + 1) {
      const acc = [0];
      for (let i = a; i < b; i += 1) acc.push(acc[acc.length - 1]! + spatialSegmentLength(result, i));
      const total = acc[acc.length - 1]!;
      const t0 = result[a]!.at;
      const t1 = result[b]!.at;
      for (let o = 0; o < b - a - 1; o += 1) {
        const i = a + 1 + o;
        const f = total > 1e-9 ? acc[o + 1]! / total : (o + 1) / (b - a);
        let retimed = t0 + (t1 - t0) * f;
        const lo = result[i - 1]!.at + 1e-6;
        const hi = t1 - 1e-6 * (b - i);
        if (lo <= hi) retimed = Math.min(hi, Math.max(lo, retimed));
        result[i]!.at = retimed;
      }
    }
    a = b;
  }
  return result;
}

/**
 * Build spatial path keys from x and y keyframe tracks when both carry spatial handles and
 * share key times; null when the tracks are plain per-axis curves.
 */
export function motionPathKeys(
  xKeys: readonly Keyframe[] | undefined,
  yKeys: readonly Keyframe[] | undefined,
): SpatialKey[] | null {
  if (!xKeys || !yKeys || xKeys.length < 2 || xKeys.length !== yKeys.length) return null;
  for (let i = 0; i < xKeys.length; i += 1) {
    if (Math.abs(xKeys[i]!.at - yKeys[i]!.at) > 1e-9) return null;
  }
  const hasSpatial = (keys: readonly Keyframe[]): boolean =>
    keys.some((key) => key.spatialIn !== undefined || key.spatialOut !== undefined || key.spatialAuto === true);
  if (!hasSpatial(xKeys) && !hasSpatial(yKeys)) return null;
  return xKeys.map((key, i) => {
    const y = yKeys[i]!;
    const spatialIn = key.spatialIn ?? y.spatialIn;
    const spatialOut = key.spatialOut ?? y.spatialOut;
    return {
      at: key.at,
      x: key.value,
      y: y.value,
      ease: y.ease,
      ...(y.bezier === undefined ? {} : { bezier: y.bezier }),
      ...(spatialIn === undefined ? {} : { spatialIn }),
      ...(spatialOut === undefined ? {} : { spatialOut }),
      ...(key.spatialAuto === true || y.spatialAuto === true ? { spatialAuto: true } : {}),
      ...(key.roving === true || y.roving === true ? { roving: true } : {}),
    };
  });
}

/** Position of a clip's x/y tracks at local time `at`: along the spatial path when one is set, else per axis. */
export function evaluateMotionPath(
  xKeys: readonly Keyframe[] | undefined,
  yKeys: readonly Keyframe[] | undefined,
  at: number,
  fallbackX = 0.5,
  fallbackY = 0.5,
): SpatialPoint {
  const path = motionPathKeys(xKeys, yKeys);
  if (path !== null) return evaluateSpatialPath(path, at);
  return { x: evaluateKeyframes(xKeys, fallbackX, at), y: evaluateKeyframes(yKeys, fallbackY, at) };
}

export type KeyVelocity = { speed: number; influence: number };

/** Cubic-bezier handles for a segment from its outgoing and incoming velocity/influence sides. */
export function velocityBezier(
  outSpeed: number,
  outInfluence: number,
  inSpeed: number,
  inInfluence: number,
  deltaValue: number,
  duration: number,
): Bezier {
  const dv = Math.abs(deltaValue) < 1e-12 ? 1 : deltaValue;
  const dur = Math.max(duration, 1e-9);
  const i0 = clamp01(outInfluence);
  const i1 = clamp01(inInfluence);
  const outN = (outSpeed * dur) / dv;
  const inN = (inSpeed * dur) / dv;
  return [i0, outN * i0, 1 - i1, 1 - inN * i1];
}

/** Velocity/influence of both sides of a segment from its cubic-bezier handles. */
export function bezierVelocity(
  bezier: Bezier,
  deltaValue: number,
  duration: number,
): { outSpeed: number; outInfluence: number; inSpeed: number; inInfluence: number } {
  const [x1, y1, x2, y2] = normalizeBezier(bezier);
  const dv = Math.abs(deltaValue) < 1e-12 ? 1 : deltaValue;
  const dur = Math.max(duration, 1e-9);
  const outInfluence = x1;
  const inInfluence = 1 - x2;
  const outN = x1 > 1e-9 ? y1 / x1 : 0;
  const inN = inInfluence > 1e-9 ? (1 - y2) / inInfluence : 0;
  return {
    outSpeed: (outN * dv) / dur,
    outInfluence,
    inSpeed: (inN * dv) / dur,
    inInfluence,
  };
}

const PRESET_BEZIERS: Record<Exclude<Ease, 'linear' | 'hold'>, Bezier> = {
  'ease-in': [0.42, 0, 1, 1],
  'ease-out': [0, 0, 0.58, 1],
  'ease-in-out': [0.42, 0, 0.58, 1],
  back: [0.34, 1.56, 0.64, 1],
};

/**
 * The ease a key side presents in the Keyframe Velocity dialog: stored speed/influence values,
 * the segment's Bezier handles, a linear side's average speed (influence 1/6) or a preset's
 * equivalent curve. Null for hold sides and sides without a neighbour.
 */
export function sideEase(keys: readonly Keyframe[], index: number, out: boolean): KeyVelocity | null {
  const key = keys[index];
  if (key === undefined) return null;
  const neighbor = keys[out ? index + 1 : index - 1];
  if (neighbor === undefined) return null;
  if (out && key.speedOut !== undefined) return { speed: key.speedOut, influence: key.influenceOut ?? LINEAR_SIDE_INFLUENCE };
  if (!out && key.speedIn !== undefined) return { speed: key.speedIn, influence: key.influenceIn ?? LINEAR_SIDE_INFLUENCE };
  const arriving = out ? neighbor : key;
  const from = out ? key : neighbor;
  const to = out ? neighbor : key;
  const dur = Math.abs(to.at - from.at);
  if (dur <= 1e-12) return null;
  const dv = to.value - from.value;
  const ease = arriving.ease ?? 'linear';
  if (ease === 'hold') return null;
  const bezier = arriving.bezier ?? (ease === 'linear' ? undefined : PRESET_BEZIERS[ease]);
  if (bezier === undefined) return { speed: dv / dur, influence: LINEAR_SIDE_INFLUENCE };
  const velocity = bezierVelocity(bezier, dv, dur);
  return out
    ? { speed: velocity.outSpeed, influence: velocity.outInfluence }
    : { speed: velocity.inSpeed, influence: velocity.inInfluence };
}

/**
 * Set one side of a key's velocity in the dialog: converts the segment's other side to its
 * current velocity and stores the new cubic-bezier handles on the arriving key.
 */
export function setSideVelocity(
  keys: readonly Keyframe[],
  index: number,
  out: boolean,
  speed: number,
  influence: number,
): Keyframe[] {
  const key = keys[index];
  if (key === undefined) return keys as Keyframe[];
  const neighbor = keys[out ? index + 1 : index - 1];
  if (neighbor === undefined) return keys as Keyframe[];
  const from = out ? key : neighbor;
  const to = out ? neighbor : key;
  const dur = Math.abs(to.at - from.at);
  if (dur <= 1e-12) return keys as Keyframe[];
  const dv = to.value - from.value;
  const other = sideEase(keys, index, !out);
  const otherSpeed = other?.speed ?? dv / dur;
  const otherInfluence = other?.influence ?? LINEAR_SIDE_INFLUENCE;
  const bezier = out
    ? velocityBezier(speed, influence, otherSpeed, otherInfluence, dv, dur)
    : velocityBezier(otherSpeed, otherInfluence, speed, influence, dv, dur);
  const arrivingIndex = out ? index + 1 : index;
  const result = keys.map((entry) => ({ ...entry }));
  const arriving = result[arrivingIndex]!;
  arriving.bezier = bezier;
  delete arriving.speedIn;
  delete arriving.speedOut;
  delete arriving.influenceIn;
  delete arriving.influenceOut;
  return result;
}


/* Remaining EffectCraft keyframe operations (rank 11): side mirroring and time reversal,
   numeric velocity/speed evaluation, key insertion and keyed 3D Orientation slerp. */

/** Time-reversed named ease: ease-in and ease-out swap; the symmetric curves stay put. */
export function mirrorEase(ease: Ease): Ease {
  if (ease === 'ease-in') return 'ease-out';
  if (ease === 'ease-out') return 'ease-in';
  return ease;
}

/** Cubic-bezier handles for the same curve played backwards: [1-x2, 1-y2, 1-x1, 1-y1]. */
export function mirrorBezier(bezier: Bezier): Bezier {
  const [x1, y1, x2, y2] = normalizeBezier(bezier);
  return [clamp01(1 - x2), 1 - y2, clamp01(1 - x1), 1 - y1];
}

function negateZero(value: number): number {
  return value === 0 ? 0 : -value;
}

/** Swap a key's incoming and outgoing speeds, influences and spatial handles. */
export function swapKeySides(key: Keyframe): Keyframe {
  const next: Keyframe = { ...key };
  if (key.speedOut !== undefined) next.speedIn = key.speedOut;
  else delete next.speedIn;
  if (key.speedIn !== undefined) next.speedOut = key.speedIn;
  else delete next.speedOut;
  if (key.influenceOut !== undefined) next.influenceIn = key.influenceOut;
  else delete next.influenceIn;
  if (key.influenceIn !== undefined) next.influenceOut = key.influenceIn;
  else delete next.influenceOut;
  if (key.spatialOut !== undefined) next.spatialIn = key.spatialOut;
  else delete next.spatialIn;
  if (key.spatialIn !== undefined) next.spatialOut = key.spatialIn;
  else delete next.spatialOut;
  return next;
}

/**
 * Mirror one key for playing it backwards in time: swap its sides, negate numeric value speeds
 * (unless `arcSpeed` marks a path/rotation arc whose speeds stay positive) and time-reverse its
 * arriving ease and Bezier handles.
 */
export function mirrorKeySides(key: Keyframe, arcSpeed = false): Keyframe {
  const next = swapKeySides(key);
  next.ease = mirrorEase(key.ease);
  if (key.bezier !== undefined) next.bezier = mirrorBezier(key.bezier);
  else delete next.bezier;
  if (!arcSpeed) {
    if (next.speedIn !== undefined) next.speedIn = negateZero(next.speedIn);
    if (next.speedOut !== undefined) next.speedOut = negateZero(next.speedOut);
  }
  return next;
}

/** Negate the numeric value speeds of keys (the sign change of a time reversal) without swapping sides. */
export function flipKeyEaseSpeeds(keys: readonly Keyframe[], arcSpeed = false): Keyframe[] {
  return keys.map((key) => {
    const next: Keyframe = { ...key };
    if (!arcSpeed) {
      if (next.speedIn !== undefined) next.speedIn = negateZero(next.speedIn);
      if (next.speedOut !== undefined) next.speedOut = negateZero(next.speedOut);
    }
    return next;
  });
}

/**
 * Time-Reverse Keyframes: reverse a run of keys within its first and last times, swapping each
 * key's sides and time-reversing each arriving ease/Bezier so the reversed animation plays the
 * original curve backwards. `arcSpeed` keeps speeds positive for motion-path/rotation arcs.
 */
export function reverseKeyframesTime(keys: readonly Keyframe[], arcSpeed = false): Keyframe[] {
  const n = keys.length;
  if (n === 0) return [];
  const sorted = [...keys].sort((a, b) => a.at - b.at);
  const first = sorted[0]!.at;
  const last = sorted[n - 1]!.at;
  const out: Keyframe[] = [];
  for (let i = n - 1; i >= 0; i -= 1) {
    const old = sorted[i]!;
    const key = mirrorKeySides(old, arcSpeed);
    key.at = first + last - old.at;
    if (i + 1 < n) {
      const arriving = sorted[i + 1]!;
      key.ease = mirrorEase(arriving.ease);
      if (arriving.bezier !== undefined) key.bezier = mirrorBezier(arriving.bezier);
      else delete key.bezier;
    } else {
      key.ease = 'linear';
      delete key.bezier;
    }
    out.push(key);
  }
  return out;
}

/** Numeric velocity (value units per second) at `at` by central difference over 1 ms. */
export function evaluateKeyframeVelocity(keys: readonly Keyframe[] | undefined, at: number, fallback = 0): number {
  if (!keys || keys.length === 0) return 0;
  const h = 0.001;
  const before = evaluateKeyframes(keys, fallback, at - h);
  const after = evaluateKeyframes(keys, fallback, at + h);
  return (after - before) / (2 * h);
}

/** Speed (magnitude of the numeric velocity) at `at`. */
export function evaluateKeyframeSpeed(keys: readonly Keyframe[] | undefined, at: number, fallback = 0): number {
  return Math.abs(evaluateKeyframeVelocity(keys, at, fallback));
}

/** Index of the key exactly at `at` (within 1e-9 seconds), or null. */
export function keyframeIndexAt(keys: readonly Keyframe[], at: number): number | null {
  const index = keys.findIndex((key) => Math.abs(key.at - at) < 1e-9);
  return index < 0 ? null : index;
}

/**
 * Insert a key or replace the key at the same time. Replacing keeps the existing key's easing,
 * Bezier handles, velocity sides, roving and spatial handles and takes only the new value.
 */
export function setKeyframe(keys: readonly Keyframe[], key: Keyframe): { keys: Keyframe[]; index: number } {
  const next = keys.map((entry) => ({ ...entry }));
  const existing = next.findIndex((entry) => Math.abs(entry.at - key.at) < 1e-9);
  if (existing >= 0) {
    const old = next[existing]!;
    next[existing] = { ...old, value: key.value };
    return { keys: next, index: existing };
  }
  let index = next.findIndex((entry) => entry.at > key.at);
  if (index < 0) index = next.length;
  next.splice(index, 0, { ...key });
  return { keys: next, index };
}

/**
 * Ease progress from normalized speeds and influences (EffectCraft `ease_progress`): the time
 * handles are [i0, 0, 1-i1, 1] and the value handles [0, outSpeedN*i0, 1-inSpeedN*i1, 1].
 * Influences are kept even when they sum past 1 (reference easing behaviour).
 */
export function velocityEaseProgress(
  outSpeedN: number,
  outInfluence: number,
  inSpeedN: number,
  inInfluence: number,
  x: number,
): number {
  const i0 = clamp01(outInfluence);
  const i1 = clamp01(inInfluence);
  const bezier: Bezier = [i0, outSpeedN * i0, 1 - i1, 1 - inSpeedN * i1];
  return cubicBezierProgress(bezier, x);
}

/** Ease progress for a segment with speed/influence sides given in value units per second. */
export function velocitySegmentProgress(
  outSpeed: number,
  outInfluence: number,
  inSpeed: number,
  inInfluence: number,
  deltaValue: number,
  duration: number,
  x: number,
): number {
  const dv = Math.abs(deltaValue) < 1e-12 ? 1 : deltaValue;
  const dur = Math.max(duration, 1e-9);
  return velocityEaseProgress((outSpeed * dur) / dv, outInfluence, (inSpeed * dur) / dv, inInfluence, x);
}

export type Orientation = [number, number, number];

export type OrientationKey = {
  at: number;
  value: Orientation;
  ease?: Ease;
  bezier?: Bezier;
  speedIn?: number;
  speedOut?: number;
  influenceIn?: number;
  influenceOut?: number;
};

function orientationQuat(o: Orientation): [number, number, number, number] {
  const half = (deg: number): [number, number] => {
    const rad = (deg * Math.PI) / 360;
    return [Math.sin(rad), Math.cos(rad)];
  };
  const [sx, cx] = half(o[0]);
  const [sy, cy] = half(o[1]);
  const [sz, cz] = half(o[2]);
  const w = cx * cy;
  const x = sx * cy;
  const y = cx * sy;
  const z = sx * sy;
  return [w * cz - z * sz, x * cz + y * sz, y * cz - x * sz, z * cz + w * sz];
}

function quatOrientationAngles(q: [number, number, number, number]): Orientation {
  const [w, x, y, z] = q;
  const m00 = 1 - 2 * (y * y + z * z);
  const m01 = 2 * (x * y - z * w);
  const m02 = 2 * (x * z + y * w);
  const m11 = 1 - 2 * (x * x + z * z);
  const m12 = 2 * (y * z - x * w);
  const m21 = 2 * (y * z + x * w);
  const m22 = 1 - 2 * (x * x + y * y);
  const sy = Math.min(1, Math.max(-1, m02));
  const cy = Math.hypot(m00, m01);
  const yAngle = Math.atan2(sy, cy);
  let xAngle: number;
  let zAngle: number;
  if (cy > 1e-9) {
    xAngle = Math.atan2(-m12, m22);
    zAngle = Math.atan2(-m01, m00);
  } else {
    xAngle = Math.atan2(m21, m11);
    zAngle = 0;
  }
  const toDeg = 180 / Math.PI;
  return [xAngle * toDeg, yAngle * toDeg, zAngle * toDeg];
}

function wrapDegrees(value: number): number {
  const wrapped = ((value % 360) + 360) % 360;
  return wrapped >= 360 - 1e-9 || Math.abs(wrapped) < 1e-9 ? 0 : wrapped;
}

/** Angle in degrees (0..180) of the shortest rotation between two 3D orientations. */
export function orientationArcDeg(a: Orientation, b: Orientation): number {
  const p = orientationQuat(a);
  const q = orientationQuat(b);
  const d = Math.min(1, Math.max(0, Math.abs(p[0] * q[0] + p[1] * q[1] + p[2] * q[2] + p[3] * q[3])));
  const arc = (2 * Math.acos(d) * 180) / Math.PI;
  return Number.isFinite(arc) ? arc : 0;
}

/**
 * Orientation between two Euler XYZ orientations at fraction `t` along the shortest arc
 * (keyed Orientation slerp), returned as angles in [0, 360).
 */
export function orientationSlerp(a: Orientation, b: Orientation, t: number): Orientation {
  const blend: Orientation = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  if (!Number.isFinite(t) || !Number.isFinite(blend[0]) || !Number.isFinite(blend[1]) || !Number.isFinite(blend[2])) return [...a];
  const p = orientationQuat(a);
  let q = orientationQuat(b);
  let d = p[0] * q[0] + p[1] * q[1] + p[2] * q[2] + p[3] * q[3];
  if (d < 0) {
    q = [-q[0], -q[1], -q[2], -q[3]];
    d = -d;
  }
  d = Math.min(1, Math.max(-1, d));
  let ka: number;
  let kb: number;
  if (d > 1 - 1e-12) {
    ka = 1 - t;
    kb = t;
  } else {
    const om = Math.acos(d);
    const s = Math.sin(om);
    ka = Math.sin((1 - t) * om) / s;
    kb = Math.sin(t * om) / s;
  }
  const r: [number, number, number, number] = [
    ka * p[0] + kb * q[0],
    ka * p[1] + kb * q[1],
    ka * p[2] + kb * q[2],
    ka * p[3] + kb * q[3],
  ];
  const n = Math.hypot(r[0], r[1], r[2], r[3]);
  if (!(n > 1e-12) || !Number.isFinite(n)) return [...a];
  const e = quatOrientationAngles([r[0] / n, r[1] / n, r[2] / n, r[3] / n]);
  return [wrapDegrees(e[0]), wrapDegrees(e[1]), wrapDegrees(e[2])];
}

/**
 * Evaluate keyed 3D Orientation at `at`: the temporal ease gives the progress through each
 * segment and the rotation moves along the shortest arc between the keys (reference
 * behaviour), instead of blending each angle. Returns null for an empty key list.
 */
export function evaluateOrientation(keys: readonly OrientationKey[], at: number): Orientation | null {
  if (keys.length === 0) return null;
  const sorted = [...keys].sort((a, b) => a.at - b.at);
  const first = sorted[0]!;
  if (sorted.length === 1 || at <= first.at) return [...first.value];
  const last = sorted[sorted.length - 1]!;
  if (at >= last.at) return [...last.value];
  let index = 0;
  for (let i = 0; i < sorted.length - 1; i += 1) {
    if (at >= sorted[i]!.at && at < sorted[i + 1]!.at) {
      index = i;
      break;
    }
  }
  const a = sorted[index]!;
  const b = sorted[index + 1]!;
  const ease = b.ease ?? 'linear';
  if (ease === 'hold') return [...a.value];
  const span = b.at - a.at;
  if (span <= 1e-12) return [...b.value];
  const x = Math.min(1, Math.max(0, (at - a.at) / span));
  if (x <= 0) return [...a.value];
  const arc = orientationArcDeg(a.value, b.value);
  let f: number;
  if (arc <= 1e-9) f = x;
  else if (b.bezier !== undefined || ease !== 'linear') {
    const hasVelocity =
      a.speedOut !== undefined || b.speedIn !== undefined || a.influenceOut !== undefined || b.influenceIn !== undefined;
    if (hasVelocity) {
      const outSpeed = a.speedOut ?? arc / span;
      const inSpeed = b.speedIn ?? arc / span;
      f = velocityEaseProgress(
        (outSpeed * span) / arc,
        a.influenceOut ?? LINEAR_SIDE_INFLUENCE,
        (inSpeed * span) / arc,
        b.influenceIn ?? LINEAR_SIDE_INFLUENCE,
        x,
      );
    } else {
      f = easeProgress(ease, x, b.bezier);
    }
  } else {
    f = x;
  }
  if (!Number.isFinite(f)) f = x;
  return orientationSlerp(a.value, b.value, f);
}
