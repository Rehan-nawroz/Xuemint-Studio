import { z } from 'zod';

/**
 * Keyframes animate one clip field over its own local timeline (0 = clip start, duration =
 * clip end). The ease on a key governs the segment that arrives at it from the key before;
 * the first key's ease is unused and the last key's ease governs the final segment.
 */
export const EaseSchema = z.enum(['linear', 'ease-in', 'ease-out', 'ease-in-out', 'hold']);

export type Ease = z.infer<typeof EaseSchema>;

export const KeyframeSchema = z
  .object({
    at: z.number().finite().nonnegative(),
    value: z.number().finite(),
    ease: EaseSchema.default('linear'),
  })
  .strict();

export type Keyframe = z.infer<typeof KeyframeSchema>;

export const KEYFRAME_PROPERTIES = ['scale', 'x', 'y', 'rotation', 'opacity', 'speed', 'volume'] as const;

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
  })
  .strict()
  .default({});

export type ClipKeyframes = z.infer<typeof ClipKeyframesSchema>;

/** Ease progress: maps linear time u in [0, 1] to eased progress. `hold` never moves. */
export function easeProgress(ease: Ease, u: number): number {
  const t = Math.min(1, Math.max(0, u));
  switch (ease) {
    case 'ease-in':
      return t * t;
    case 'ease-out':
      return 1 - (1 - t) * (1 - t);
    case 'ease-in-out':
      return t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t);
    case 'hold':
      return 0;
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
      return from.value + (to.value - from.value) * easeProgress(to.ease, (at - from.at) / span);
    }
  }
  return last.value;
}

/**
 * Source seconds consumed between two local timeline times for a speed curve. Linear ramps
 * integrate analytically (the exact area under the ramp), holds keep the previous value.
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
    const m = (b.value - a.value) / span;
    const d0 = s - a.at;
    const d1 = e - a.at;
    total += a.value * (d1 - d0) + 0.5 * m * (d1 * d1 - d0 * d0);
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
      if (arriving) out.push({ at: to - from, value: valueAt(to), ease: arriving.ease });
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
