import { z } from 'zod';
import { INPAINT_RADIUS_DEFAULT, inpaintRgba } from './inpaint.js';
import { EaseSchema, easeProgress } from './keyframes.js';
import { HexColourSchema, parseHex } from './selective.js';

/**
 * Rotoscoping / shape masks: an ordered stack of rectangle, ellipse and polygon shapes drawn on a
 * picture clip's box (canvas fractions, top-left origin, kept inside the box). Each shape hides the
 * picture, blurs it, paints a solid colour, or shows the picture through a feathered hole. Shapes
 * can be keyframed (point and feather tracks over the clip's local timeline) so a mask can follow a
 * moving subject, and `invert` flips the covered area. The coverage math here is shared by the
 * Studio stage (canvas pixels) and the renderer (`geq` expressions) so the preview and export agree.
 *
 * Shape masks sit with the rectangular `masks` (after grade, colour key and invert, under bars,
 * opacity and fades): rectangular masks run first, then this stack from bottom to top, each shape
 * working on the result of the shapes under it.
 */
export const ROTO_SHAPES = ['rect', 'ellipse', 'polygon'] as const;

export const RotoShapeSchema = z.enum(ROTO_SHAPES);

export type RotoShape = z.infer<typeof RotoShapeSchema>;

export const ROTO_MODES = ['hide', 'blur', 'paint', 'show', 'inpaint'] as const;

export const RotoModeSchema = z.enum(ROTO_MODES);

export type RotoMode = z.infer<typeof RotoModeSchema>;

/** At most this many shape masks on one clip, stacked bottom to top. */
export const MAX_ROTO_MASKS = 16;

/** At most this many points on one shape (a rectangle or ellipse uses exactly 2 opposite corners). */
export const MAX_ROTO_POINTS = 64;

export const ROTO_POINT_MIN_SIZE = 0.002;

export const RotoPointSchema = z
  .object({
    x: z.number().finite().min(0).max(1).describe('Point across the clip box, 0 (left) to 1 (right).'),
    y: z.number().finite().min(0).max(1).describe('Point down the clip box, 0 (top) to 1 (bottom).'),
  })
  .strict();

export type RotoPoint = z.infer<typeof RotoPointSchema>;

export const RotoKeySchema = z
  .object({
    at: z.number().finite().nonnegative().describe('Local clip time in seconds (0 is the clip start).'),
    points: z
      .array(RotoPointSchema)
      .min(2)
      .max(MAX_ROTO_POINTS)
      .describe('Shape points at this key; the same count as the shape base points.'),
    feather: z
      .number()
      .finite()
      .min(0)
      .max(0.5)
      .optional()
      .describe('Optional feather override at this key; the shape feather is used when omitted.'),
    ease: EaseSchema.default('linear').describe('Ease of the segment arriving at this key from the key before.'),
  })
  .strict();

export type RotoKey = z.infer<typeof RotoKeySchema>;

/** Points of a shape: exactly two opposite corners for rect/ellipse, 3..64 vertices for polygon. */
function pointsProblem(shape: RotoShape, points: readonly RotoPoint[], label: string): string | null {
  if (shape === 'polygon') {
    if (points.length < 3) return `${label}: a polygon needs at least 3 points.`;
  } else if (points.length !== 2) {
    return `${label}: a ${shape} needs exactly 2 opposite corner points.`;
  }
  if (points.length > MAX_ROTO_POINTS) return `${label}: at most ${MAX_ROTO_POINTS} points.`;
  return null;
}

export const RotoMaskSchema = z
  .object({
    id: z
      .string()
      .min(1)
      .max(64)
      .optional()
      .describe('Optional stable id for this shape (used by the stage overlay and edits).'),
    shape: RotoShapeSchema.describe("Shape kind: 'rect' (2 opposite corners), 'ellipse' (2 opposite corners) or 'polygon' (3+ vertices)."),
    points: z
      .array(RotoPointSchema)
      .min(2)
      .max(MAX_ROTO_POINTS)
      .describe('Base points as fractions of the clip box; rect/ellipse are two opposite corners, polygon is the outline.'),
    feather: z
      .number()
      .finite()
      .min(0)
      .max(0.5)
      .default(0.04)
      .describe('Edge softness as a fraction of the shorter box side (0 is hard, 0.5 is very soft).'),
    invert: z.boolean().default(false).describe('Flip the covered area: what was inside the shape is now outside it.'),
    opacity: z.number().finite().min(0).max(1).default(1).describe('Strength of the shape effect, 0..1.'),
    mode: RotoModeSchema.default('show').describe(
      "What the shape does: 'hide' removes the picture inside it, 'show' reveals the picture inside a hidden/under layer, 'blur' blurs inside it, 'paint' fills it with the colour, 'inpaint' fills it from the surrounding picture (content-aware fill).",
    ),
    color: HexColourSchema.default('#000000').describe("Paint colour as #rrggbb; only used when mode is 'paint'."),
    blurRadius: z
      .number()
      .finite()
      .min(1)
      .max(100)
      .default(12)
      .describe("Blur radius in pixels at a 1080-wide reference (1..100); only used when mode is 'blur'."),
    inpaintRadius: z
      .number()
      .finite()
      .min(0.01)
      .max(0.5)
      .default(INPAINT_RADIUS_DEFAULT)
      .describe("Search radius for content-aware fill as a fraction of the shorter box side (0.01..0.5); only used when mode is 'inpaint'."),
    keyframes: z
      .array(RotoKeySchema)
      .max(120)
      .default([])
      .describe('Point/feather keys over the clip\'s local time; empty uses the base points and feather.'),
  })
  .strict()
  .superRefine((mask, ctx) => {
    const problem = rotoProblem(mask);
    if (problem !== null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['points'], message: problem });
    }
  });

export type RotoMask = z.infer<typeof RotoMaskSchema>;

export const RotoMasksSchema = z
  .array(RotoMaskSchema)
  .max(MAX_ROTO_MASKS, { message: `at most ${MAX_ROTO_MASKS} shape masks per clip` })
  .default([]);

/** True when a clip has no shape masks, so no roto filters and no stage overlay are needed. */
export function isNeutralRoto(masks: readonly RotoMask[] | null | undefined): boolean {
  return !masks || masks.length === 0;
}

/**
 * First problem on a shape mask other than the per-field ranges: point count for the shape,
 * keyframe ordering, keyframe point counts and (when a clip duration is known) key times past the
 * clip's end. Returns null when the shape is valid.
 */
export function rotoProblem(mask: RotoMask, duration?: number): string | null {
  const base = pointsProblem(mask.shape, mask.points, 'shape mask');
  if (base !== null) return base;
  let previous = Number.NEGATIVE_INFINITY;
  for (let index = 0; index < mask.keyframes.length; index += 1) {
    const key = mask.keyframes[index]!;
    if (index > 0 && key.at <= previous) {
      return 'Mask keyframe times must be strictly ascending.';
    }
    if (key.points.length !== mask.points.length) {
      return `Mask keyframe ${index}: points must match the shape's ${mask.points.length} base point(s).`;
    }
    if (duration !== undefined && key.at > duration + 1e-9) {
      return `Mask keyframe time ${key.at}s is past the clip's end (${duration}s).`;
    }
    previous = key.at;
  }
  return null;
}

export type RotoShapeSample = { points: RotoPoint[]; feather: number };

/**
 * Shape points and feather at local clip time `at`: interpolates between keys with the arriving
 * key's ease, holds on `hold`, and clamps outside the first/last key. With no keys the base shape
 * is returned as-is.
 */
export function rotoShapeAt(mask: RotoMask, at: number): RotoShapeSample {
  const keys = mask.keyframes;
  const copyPoints = (points: readonly RotoPoint[]): RotoPoint[] =>
    points.map((p) => ({ x: Math.min(1, Math.max(0, p.x)), y: Math.min(1, Math.max(0, p.y)) }));
  if (keys.length === 0) return { points: copyPoints(mask.points), feather: mask.feather };
  /* A key that omits feather keeps the last feather set (or the base feather before any key). */
  const feathers: number[] = [];
  let carried = mask.feather;
  for (const key of keys) {
    carried = key.feather ?? carried;
    feathers.push(carried);
  }
  const first = keys[0]!;
  if (at <= first.at) return { points: copyPoints(first.points), feather: feathers[0]! };
  const last = keys[keys.length - 1]!;
  if (at >= last.at) return { points: copyPoints(last.points), feather: feathers[keys.length - 1]! };
  for (let i = 0; i < keys.length - 1; i += 1) {
    const from = keys[i]!;
    const to = keys[i + 1]!;
    if (at >= from.at && at < to.at) {
      if (to.ease === 'hold') return { points: copyPoints(from.points), feather: feathers[i]! };
      const span = to.at - from.at;
      const u = span <= 0 ? 1 : easeProgress(to.ease, (at - from.at) / span);
      const count = Math.min(from.points.length, to.points.length);
      const basePoints = mask.points;
      const points: RotoPoint[] = [];
      for (let p = 0; p < basePoints.length; p += 1) {
        const a = from.points[Math.min(p, count - 1)] ?? basePoints[p]!;
        const b = to.points[Math.min(p, count - 1)] ?? basePoints[p]!;
        points.push({
          x: Math.min(1, Math.max(0, a.x + (b.x - a.x) * u)),
          y: Math.min(1, Math.max(0, a.y + (b.y - a.y) * u)),
        });
      }
      const fa = feathers[i]!;
      const fb = feathers[i + 1]!;
      return { points, feather: Math.min(0.5, Math.max(0, fa + (fb - fa) * u)) };
    }
  }
  return { points: copyPoints(last.points), feather: feathers[keys.length - 1]! };
}

/**
 * A trimmed or split clip's shape masks for old local interval [from, to], rebased to start at 0.
 * Keys inside the window shift by `from`; a clip that starts or ends between keys gets a key at the
 * boundary holding the interpolated points and carried feather (a synthetic start key is linear
 * and keeps the ease of the key arriving at the end). Shapes with no keys are returned unchanged.
 */
export function sliceRotoMasks(masks: readonly RotoMask[], from: number, to: number): RotoMask[] {
  if (masks.length === 0) return [];
  return masks.map((mask) => {
    if (mask.keyframes.length === 0) return { ...mask, points: mask.points.map((p) => ({ ...p })), keyframes: [] };
    const start = rotoShapeAt(mask, from);
    const keys: RotoKey[] = [];
    const exactStart = mask.keyframes.find((key) => Math.abs(key.at - from) < 1e-9);
    if (exactStart) {
      keys.push({ ...exactStart, at: 0, points: exactStart.points.map((p) => ({ ...p })), feather: start.feather });
    } else {
      keys.push({ at: 0, points: start.points, feather: start.feather, ease: 'linear' });
    }
    for (const key of mask.keyframes) {
      if (key.at > from + 1e-9 && key.at < to - 1e-9) {
        keys.push({ ...key, at: key.at - from, points: key.points.map((p) => ({ ...p })) });
      }
    }
    const exactEnd = mask.keyframes.find((key) => Math.abs(key.at - to) < 1e-9);
    if (exactEnd) {
      keys.push({ ...exactEnd, at: to - from, points: exactEnd.points.map((p) => ({ ...p })) });
    } else {
      const arriving = mask.keyframes.find((key) => key.at > to + 1e-9);
      if (arriving) {
        const end = rotoShapeAt(mask, to);
        keys.push({ at: to - from, points: end.points, feather: end.feather, ease: arriving.ease });
      }
    }
    const unique: RotoKey[] = [];
    for (const key of keys.sort((a, b) => a.at - b.at)) {
      const previous = unique[unique.length - 1];
      if (previous !== undefined && key.at - previous.at < 1e-9) continue;
      unique.push(key);
    }
    return { ...mask, keyframes: unique };
  });
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function smoothstep(value: number): number {
  const t = clamp01(value);
  return t * t * (3 - 2 * t);
}

/**
 * Signed distance in box pixels from (`fx`, `fy`) to the shape outline: negative inside, positive
 * outside. `width`/`height` are the box (chain frame) pixel size. The renderer's `geq` expressions
 * evaluate the same formulas.
 */
export function rotoSignedDistance(
  shape: RotoShape,
  points: readonly RotoPoint[],
  fx: number,
  fy: number,
  width: number,
  height: number,
): number {
  if (shape === 'rect') {
    const a = points[0]!;
    const b = points[1]!;
    const x0 = Math.min(a.x, b.x) * width;
    const x1 = Math.max(a.x, b.x) * width;
    const y0 = Math.min(a.y, b.y) * height;
    const y1 = Math.max(a.y, b.y) * height;
    return Math.max(x0 - fx, fx - x1, y0 - fy, fy - y1);
  }
  if (shape === 'ellipse') {
    const a = points[0]!;
    const b = points[1]!;
    const cx = ((a.x + b.x) / 2) * width;
    const cy = ((a.y + b.y) / 2) * height;
    const rx = Math.max(Math.abs(b.x - a.x) * width * 0.5, 1e-3);
    const ry = Math.max(Math.abs(b.y - a.y) * height * 0.5, 1e-3);
    return (Math.hypot((fx - cx) / rx, (fy - cy) / ry) - 1) * Math.min(rx, ry);
  }
  let crossings = 0;
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    const ax = a.x * width;
    const ay = a.y * height;
    const bx = b.x * width;
    const by = b.y * height;
    const straddles = (ay > fy && by <= fy) || (ay <= fy && by > fy);
    if (straddles) {
      const xint = ax + ((fy - ay) * (bx - ax)) / (by - ay + 1e-9);
      if (fx < xint) crossings += 1;
    }
    const vx = bx - ax;
    const vy = by - ay;
    const len2 = vx * vx + vy * vy;
    const t = len2 > 0 ? clamp01(((fx - ax) * vx + (fy - ay) * vy) / len2) : 0;
    const dx = fx - (ax + t * vx);
    const dy = fy - (ay + t * vy);
    best = Math.min(best, Math.hypot(dx, dy));
  }
  const inside = crossings % 2 === 1;
  return inside ? -best : best;
}

/**
 * Feathered coverage 0..1 of a shape at box pixel (`fx`, `fy`), before invert: 1 inside, 0 outside,
 * smoothstepped across a band `feather * min(width, height)` wide centred on the outline.
 */
export function rotoCoverage(
  shape: RotoShape,
  points: readonly RotoPoint[],
  feather: number,
  fx: number,
  fy: number,
  width: number,
  height: number,
): number {
  const fp = Math.max(feather * Math.min(width, height), 1e-4);
  const sd = rotoSignedDistance(shape, points, fx, fy, width, height);
  return smoothstep(0.5 - sd / fp);
}

/** Final coverage after `invert`: the renderer flips the feathered coverage the same way. */
export function rotoMaskCoverage(
  mask: Pick<RotoMask, 'shape' | 'invert' | 'feather' | 'points'>,
  points: readonly RotoPoint[],
  feather: number,
  fx: number,
  fy: number,
  width: number,
  height: number,
): number {
  const c = rotoCoverage(mask.shape, points, feather, fx, fy, width, height);
  return mask.invert ? 1 - c : c;
}

/** Normalized picture sub-rectangle of the layer box (crop) for the stage; fractions of the box. */
export type RotoBox = { x: number; y: number; width: number; height: number };

/** Separable box blur of RGBA pixels, radius in pixels, edges clamped. Returns a new buffer. */
function blurRgba(data: Uint8ClampedArray, width: number, height: number, radius: number): Uint8ClampedArray {
  const r = Math.max(1, Math.round(radius));
  const temp = new Float32Array(data.length);
  const out = new Uint8ClampedArray(data.length);
  const span = r * 2 + 1;
  const sizes = width * height * 4;
  for (let y = 0; y < height; y += 1) {
    for (let c = 0; c < 4; c += 1) {
      let sum = 0;
      for (let k = -r; k <= r; k += 1) sum += data[(y * width + Math.min(width - 1, Math.max(0, k))) * 4 + c]!;
      for (let x = 0; x < width; x += 1) {
        temp[(y * width + x) * 4 + c] = sum / span;
        const addX = Math.min(width - 1, Math.max(0, x + r + 1));
        const subX = Math.min(width - 1, Math.max(0, x - r));
        sum += data[(y * width + addX) * 4 + c]! - data[(y * width + subX) * 4 + c]!;
      }
    }
  }
  for (let x = 0; x < width; x += 1) {
    for (let c = 0; c < 4; c += 1) {
      let sum = 0;
      for (let k = -r; k <= r; k += 1) sum += temp[(Math.min(height - 1, Math.max(0, k)) * width + x) * 4 + c]!;
      for (let y = 0; y < height; y += 1) {
        out[(y * width + x) * 4 + c] = sum / span;
        const addY = Math.min(height - 1, Math.max(0, y + r + 1));
        const subY = Math.min(height - 1, Math.max(0, y - r));
        sum += temp[(addY * width + x) * 4 + c]! - temp[(subY * width + x) * 4 + c]!;
      }
    }
  }
  if (sizes <= 0) return out;
  return out;
}

/**
 * Apply a clip's shape-mask stack to RGBA pixels in place (`width * height * 4` bytes, canvas
 * `getImageData` order) at local clip time `at`. `box` maps the pixel buffer to the clip box when the
 * picture is cropped (fractions of the box; default is the whole box). The renderer applies the same
 * modes in the same bottom-to-top order:
 *  - `hide`: alpha multiplied by `1 - c * opacity`;
 *  - `show`: alpha multiplied by `1 - opacity * (1 - c)`;
 *  - `paint`: rgb mixed toward the colour by `k = c * opacity`, alpha `a + k * (1 - a)`;
 *  - `blur`: mix a blurred copy over the sharp picture by `c * opacity` (alpha kept);
 *  - `inpaint`: fill the region from the surrounding picture with the content-aware fill
 *    (`inpaintRgba`, search radius `inpaintRadius`), blended by `c * opacity`.
 * `c` is the feathered coverage, flipped by `invert`.
 */
export function applyRotoRgba(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  masks: readonly RotoMask[] | null | undefined,
  at: number,
  box?: RotoBox | null,
): void {
  if (isNeutralRoto(masks) || width <= 0 || height <= 0) return;
  const bx = box?.x ?? 0;
  const by = box?.y ?? 0;
  const bw = box?.width ?? 1;
  const bh = box?.height ?? 1;
  if (!(bw > 0) || !(bh > 0)) return;
  /* Box frame pixel size consistent with the buffer's aspect inside the kept picture. */
  const boxW = width / bw;
  const boxH = height / bh;
  /* Canvas pixel (px, py) sits at box pixel (bx * boxW + px, by * boxH + py). */
  const originX = bx * boxW;
  const originY = by * boxH;
  const stepX = 1;
  const stepY = 1;
  masks!.forEach((mask) => {
    if (mask.opacity <= 0) return;
    const sample = rotoShapeAt(mask, at);
    const coverage = new Float32Array(width * height);
    let any = false;
    for (let y = 0; y < height; y += 1) {
      const fy = originY + y * stepY;
      for (let x = 0; x < width; x += 1) {
        const c = rotoMaskCoverage(mask, sample.points, sample.feather, originX + x * stepX, fy, boxW, boxH);
        coverage[y * width + x] = c;
        if (c > 0) any = true;
      }
    }
    if (!any) return;
    const opacity = mask.opacity;
    if (mask.mode === 'blur') {
      const radius = Math.max(0.5, (mask.blurRadius * boxW) / 1080 / 2);
      const blurred = blurRgba(data, width, height, radius);
      for (let i = 0; i < coverage.length; i += 1) {
        const k = coverage[i]! * opacity;
        if (k <= 0) continue;
        const p = i * 4;
        data[p] = data[p]! + (blurred[p]! - data[p]!) * k;
        data[p + 1] = data[p + 1]! + (blurred[p + 1]! - data[p + 1]!) * k;
        data[p + 2] = data[p + 2]! + (blurred[p + 2]! - data[p + 2]!) * k;
      }
      return;
    }
    if (mask.mode === 'paint') {
      const [r, g, b] = parseHex(mask.color);
      for (let i = 0; i < coverage.length; i += 1) {
        const k = coverage[i]! * opacity;
        if (k <= 0) continue;
        const p = i * 4;
        data[p] = data[p]! + (r - data[p]!) * k;
        data[p + 1] = data[p + 1]! + (g - data[p + 1]!) * k;
        data[p + 2] = data[p + 2]! + (b - data[p + 2]!) * k;
        data[p + 3] = data[p + 3]! + (255 - data[p + 3]!) * k;
      }
      return;
    }
    if (mask.mode === 'hide') {
      for (let i = 0; i < coverage.length; i += 1) {
        const k = coverage[i]! * opacity;
        if (k <= 0) continue;
        const p = i * 4;
        data[p + 3] = data[p + 3]! * (1 - k);
      }
      return;
    }
    if (mask.mode === 'inpaint') {
      const strength = new Float32Array(coverage.length);
      for (let i = 0; i < coverage.length; i += 1) strength[i] = coverage[i]! * opacity;
      inpaintRgba(data, width, height, strength, { radius: mask.inpaintRadius });
      return;
    }
    /* show */
    for (let i = 0; i < coverage.length; i += 1) {
      const keep = 1 - opacity * (1 - coverage[i]!);
      if (keep >= 1) continue;
      data[i * 4 + 3] = data[i * 4 + 3]! * keep;
    }
  });
}
