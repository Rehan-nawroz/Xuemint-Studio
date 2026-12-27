import { z } from 'zod';
import { EaseSchema, easeProgress } from './keyframes.js';
import { linkHash01 } from './links.js';
import { HexColourSchema, parseHex } from './selective.js';

/**
 * Vector shape layers (A31): an independent picture layer drawn from up to 16 vector shapes —
 * rectangles, ellipses, polygons and cubic bezier paths — in canvas fractions (x across the
 * width, y down the height), with solid or gradient fills, strokes and a stack of path operators
 * (trim paths, repeater, round corners, offset path, wiggle path, boolean merge) plus path
 * keyframes. Geometry, operators and the pure-JS rasteriser live here so the Studio stage and the
 * renderer draw the same pixels; the renderer feeds the rasterised frames to ffmpeg as an image
 * sequence and the stage paints the same raster on a canvas.
 *
 * Distances (stroke width, round radius, offset distance, wiggle amplitude) are fractions of the
 * shorter canvas side, so a stroke looks equally thick on any aspect. Geometry is evaluated in
 * height units (y 0..1, x 0..aspect) where distances are uniform, then mapped back to canvas
 * fractions.
 */
export const SHAPE_KINDS = ['rect', 'ellipse', 'polygon', 'path'] as const;

export const ShapeKindSchema = z.enum(SHAPE_KINDS);

export type ShapeKind = z.infer<typeof ShapeKindSchema>;

/** At most this many shapes on one shape layer, stacked bottom to top. */
export const SHAPE_MAX_ITEMS = 16;

/** At most this many points or nodes on one shape (and on one path key). */
export const SHAPE_MAX_NODES = 64;

/** At most this many path operators on one shape. */
export const SHAPE_MAX_OPERATORS = 8;

/** At most this many path or trim keyframes on one shape. */
export const SHAPE_MAX_KEYS = 120;

/** At most this many repeater copies. */
export const SHAPE_MAX_REPEATER = 32;

export const ShapePointSchema = z
  .object({
    x: z.number().finite().min(-1).max(2).describe('Point across the canvas, 0 (left) to 1 (right); outside 0..1 is off-canvas.'),
    y: z.number().finite().min(-1).max(2).describe('Point down the canvas, 0 (top) to 1 (bottom); outside 0..1 is off-canvas.'),
  })
  .strict();

export type ShapePoint = z.infer<typeof ShapePointSchema>;

export const ShapeHandleSchema = z
  .object({
    x: z.number().finite().min(-2).max(2).describe('Handle offset across the canvas from its node.'),
    y: z.number().finite().min(-2).max(2).describe('Handle offset down the canvas from its node.'),
  })
  .strict();

export type ShapeHandle = z.infer<typeof ShapeHandleSchema>;

export const ShapeNodeSchema = z
  .object({
    x: z.number().finite().min(-1).max(2),
    y: z.number().finite().min(-1).max(2),
    in: ShapeHandleSchema.optional().describe('Incoming cubic handle offset from the node (the curve arriving from the previous node).'),
    out: ShapeHandleSchema.optional().describe('Outgoing cubic handle offset from the node (the curve leaving toward the next node).'),
  })
  .strict();

export type ShapeNode = z.infer<typeof ShapeNodeSchema>;

export const ShapeSizeSchema = z
  .object({
    w: z.number().finite().min(0.001).max(4).describe('Width as a fraction of the canvas width.'),
    h: z.number().finite().min(0.001).max(4).describe('Height as a fraction of the canvas height.'),
  })
  .strict();

export type ShapeSize = z.infer<typeof ShapeSizeSchema>;

export const ShapeGradientSchema = z
  .object({
    type: z.enum(['linear', 'radial']).default('linear').describe("'linear' blends along from -> to; 'radial' blends outward from from with radius |to - from|."),
    from: ShapePointSchema.default({ x: 0, y: 0 }).describe('Gradient start (or radial centre) in canvas fractions.'),
    to: ShapePointSchema.default({ x: 1, y: 0 }).describe('Gradient end (or radial edge point) in canvas fractions.'),
    color2: HexColourSchema.default('#000000').describe('Second gradient colour; the fill colour is the first.'),
  })
  .strict();

export type ShapeGradient = z.infer<typeof ShapeGradientSchema>;

export const ShapeFillSchema = z
  .object({
    enabled: z.boolean().default(true).describe('Fill the shape (default true).'),
    color: HexColourSchema.default('#FFFFFF').describe('Fill colour as #rrggbb (the first gradient colour when a gradient is set).'),
    opacity: z.number().finite().min(0).max(1).default(1).describe('Fill opacity 0..1.'),
    gradient: ShapeGradientSchema.nullable().default(null).describe('Optional linear or radial gradient; null is a solid fill.'),
  })
  .strict();

export type ShapeFill = z.infer<typeof ShapeFillSchema>;

export const ShapeStrokeSchema = z
  .object({
    enabled: z.boolean().default(false).describe('Stroke the outline (default false).'),
    color: HexColourSchema.default('#FFFFFF').describe('Stroke colour as #rrggbb.'),
    width: z.number().finite().min(0.0005).max(0.5).default(0.01).describe('Stroke width as a fraction of the shorter canvas side.'),
    opacity: z.number().finite().min(0).max(1).default(1).describe('Stroke opacity 0..1.'),
    cap: z.enum(['butt', 'round', 'square']).default('round').describe('Line cap at the ends of open paths.'),
  })
  .strict();

export type ShapeStroke = z.infer<typeof ShapeStrokeSchema>;

export const ShapeTrimKeySchema = z
  .object({
    at: z.number().finite().nonnegative().describe('Local clip time in seconds (0 is the clip start).'),
    start: z.number().finite().min(0).max(100).optional().describe('Trim start percentage at this key; the base value is kept when omitted.'),
    end: z.number().finite().min(0).max(100).optional().describe('Trim end percentage at this key; the base value is kept when omitted.'),
    offset: z.number().finite().min(-100).max(100).optional().describe('Trim offset percentage at this key; the base value is kept when omitted.'),
    ease: EaseSchema.default('linear').describe('Ease of the segment arriving at this key from the key before.'),
  })
  .strict();

export type ShapeTrimKey = z.infer<typeof ShapeTrimKeySchema>;

export const ShapeTrimSchema = z
  .object({
    kind: z.literal('trim'),
    start: z.number().finite().min(0).max(100).default(0).describe('Start of the kept path window, percent of the path length.'),
    end: z.number().finite().min(0).max(100).default(100).describe('End of the kept path window, percent of the path length.'),
    offset: z.number().finite().min(-100).max(100).default(0).describe('Rotate the window around the path, percent of the length.'),
    keys: z.array(ShapeTrimKeySchema).max(SHAPE_MAX_KEYS).default([]).describe('Animate start/end/offset over the clip\'s local time.'),
  })
  .strict();

export type ShapeTrim = z.infer<typeof ShapeTrimSchema>;

export const ShapeRepeaterSchema = z
  .object({
    kind: z.literal('repeater'),
    copies: z.number().int().min(1).max(SHAPE_MAX_REPEATER).default(3).describe('Total copies including the original (1..32).'),
    offsetX: z.number().finite().min(-2).max(2).default(0.1).describe('Shift each copy across the canvas, in canvas widths.'),
    offsetY: z.number().finite().min(-2).max(2).default(0).describe('Shift each copy down the canvas, in canvas heights.'),
    rotation: z.number().finite().min(-360).max(360).default(0).describe('Rotate each copy around the shape centre, degrees per copy.'),
    scale: z.number().finite().min(0.1).max(4).default(1).describe('Scale multiplier per copy (copy k is scale^k).'),
    opacity: z.number().finite().min(0).max(1).default(1).describe('Opacity multiplier per copy (copy k is opacity^k).'),
  })
  .strict();

export type ShapeRepeater = z.infer<typeof ShapeRepeaterSchema>;

export const ShapeRoundSchema = z
  .object({
    kind: z.literal('round'),
    radius: z.number().finite().min(0).max(0.5).default(0.05).describe('Corner radius as a fraction of the shorter canvas side.'),
  })
  .strict();

export type ShapeRound = z.infer<typeof ShapeRoundSchema>;

export const ShapeOffsetSchema = z
  .object({
    kind: z.literal('offset'),
    distance: z.number().finite().min(-0.5).max(0.5).default(0.05).describe('Offset along the path normal, fraction of the shorter canvas side (positive grows closed shapes).'),
  })
  .strict();

export type ShapeOffset = z.infer<typeof ShapeOffsetSchema>;

export const ShapeWiggleSchema = z
  .object({
    kind: z.literal('wiggle'),
    frequency: z.number().finite().min(0.01).max(20).default(2).describe('Wiggle steps per second.'),
    amplitude: z.number().finite().min(0).max(0.5).default(0.02).describe('Point travel as a fraction of the shorter canvas side.'),
    seed: z.number().int().min(0).max(9999).default(1).describe('Seeded noise; the same seed and time give the same path.'),
  })
  .strict();

export type ShapeWiggle = z.infer<typeof ShapeWiggleSchema>;

export const SHAPE_MERGE_MODES = ['add', 'subtract', 'intersect', 'exclude'] as const;

export const ShapeMergeModeSchema = z.enum(SHAPE_MERGE_MODES);

export type ShapeMergeMode = z.infer<typeof ShapeMergeModeSchema>;

export const ShapeMergeSchema = z
  .object({
    kind: z.literal('merge'),
    mode: ShapeMergeModeSchema.default('subtract').describe('Combine this shape with the shape below: add (union), subtract, intersect or exclude.'),
  })
  .strict();

export type ShapeMerge = z.infer<typeof ShapeMergeSchema>;

export const ShapeOperatorSchema = z.discriminatedUnion('kind', [
  ShapeTrimSchema,
  ShapeRepeaterSchema,
  ShapeRoundSchema,
  ShapeOffsetSchema,
  ShapeWiggleSchema,
  ShapeMergeSchema,
]);

export type ShapeOperator = z.infer<typeof ShapeOperatorSchema>;

export const ShapeKeySchema = z
  .object({
    at: z.number().finite().nonnegative().describe('Local clip time in seconds (0 is the clip start).'),
    nodes: z.array(ShapeNodeSchema).min(2).max(SHAPE_MAX_NODES).describe('Path nodes at this key; the same count as the base nodes.'),
    ease: EaseSchema.default('linear').describe('Ease of the segment arriving at this key from the key before.'),
  })
  .strict();

export type ShapeKey = z.infer<typeof ShapeKeySchema>;

export const ShapeItemSchema = z
  .object({
    id: z.string().min(1).max(64).optional().describe('Optional stable id for this shape (used by the inspector and edits).'),
    kind: ShapeKindSchema.describe("Shape kind: 'rect', 'ellipse', 'polygon' or 'path'."),
    center: ShapePointSchema.optional().describe('Centre of a rect or ellipse in canvas fractions.'),
    size: ShapeSizeSchema.optional().describe('Width and height of a rect or ellipse in canvas fractions.'),
    roundness: z.number().finite().min(0).max(0.5).default(0).describe('Rect corner radius as a fraction of the rect\'s shorter side (0 square, 0.5 pill).'),
    points: z.array(ShapePointSchema).min(3).max(SHAPE_MAX_NODES).optional().describe('Polygon vertices in canvas fractions (3..64).'),
    nodes: z.array(ShapeNodeSchema).min(2).max(SHAPE_MAX_NODES).optional().describe('Path nodes in canvas fractions (2..64), with optional cubic handles.'),
    closed: z.boolean().default(true).describe('Close a polygon or path (rect and ellipse are always closed).'),
    fill: ShapeFillSchema.default({ enabled: true, color: '#FFFFFF', opacity: 1, gradient: null }).describe('Fill style.'),
    stroke: ShapeStrokeSchema.default({ enabled: false, color: '#FFFFFF', width: 0.01, opacity: 1, cap: 'round' }).describe('Stroke style.'),
    operators: z.array(ShapeOperatorSchema).max(SHAPE_MAX_OPERATORS).default([]).describe('Path operators applied in order: wiggle, round, offset, trim, repeater; merge combines with the shape below.'),
    keys: z.array(ShapeKeySchema).max(SHAPE_MAX_KEYS).default([]).describe('Path keyframes over the clip\'s local time (polygon and path shapes).'),
  })
  .strict()
  .superRefine((item, ctx) => {
    const problem = shapeItemProblem(item);
    if (problem !== null) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['kind'], message: problem });
  });

export type ShapeItem = z.infer<typeof ShapeItemSchema>;

export const ShapeLayerSchema = z
  .object({
    shapes: z
      .array(ShapeItemSchema)
      .min(1, { message: 'a shape layer needs at least 1 shape' })
      .max(SHAPE_MAX_ITEMS, { message: `at most ${SHAPE_MAX_ITEMS} shapes per layer` })
      .describe('Shapes stacked bottom to top.'),
  })
  .strict();

export type ShapeLayer = z.infer<typeof ShapeLayerSchema>;

/** First problem on a shape item other than the per-field ranges; null when the item is valid. */
export function shapeItemProblem(item: ShapeItem, duration?: number): string | null {
  const label = item.id === undefined ? 'shape' : `shape ${item.id}`;
  if (item.kind === 'rect' || item.kind === 'ellipse') {
    if (item.center === undefined) return `${label}: a ${item.kind} needs center {x, y}.`;
    if (item.size === undefined) return `${label}: a ${item.kind} needs size {w, h}.`;
    if (item.points !== undefined) return `${label}: a ${item.kind} uses center and size, not points.`;
    if (item.nodes !== undefined) return `${label}: a ${item.kind} uses center and size, not nodes.`;
    if (item.keys.length > 0) return `${label}: a ${item.kind} animates through the clip transform; path keys are for polygon and path shapes.`;
    if (!item.closed) return `${label}: a ${item.kind} is always closed.`;
    if (item.kind === 'ellipse' && item.roundness !== 0) return `${label}: roundness is for rect shapes; an ellipse is already round.`;
    return null;
  }
  if (item.center !== undefined || item.size !== undefined) return `${label}: a ${item.kind} uses points or nodes, not center and size.`;
  if (item.roundness !== 0) return `${label}: roundness is for rect shapes; use the round operator on a ${item.kind}.`;
  if (item.kind === 'polygon') {
    if (item.points === undefined) return `${label}: a polygon needs points [{x, y}] (3..64).`;
    if (item.nodes !== undefined) return `${label}: a polygon uses points, not nodes.`;
    if (item.keys.length > 0) {
      let previous = Number.NEGATIVE_INFINITY;
      for (let index = 0; index < item.keys.length; index += 1) {
        const key = item.keys[index]!;
        if (index > 0 && key.at <= previous) return `${label}: path keyframe times must be strictly ascending.`;
        if (key.nodes.length !== item.points.length) {
          return `${label}: path keyframe ${index} must match the polygon's ${item.points.length} point(s).`;
        }
        if (duration !== undefined && key.at > duration + 1e-9) return `${label}: path keyframe time ${key.at}s is past the clip's end (${duration}s).`;
        previous = key.at;
      }
    }
    return null;
  }
  if (item.nodes === undefined) return `${label}: a path needs nodes [{x, y, in?, out?}] (2..64).`;
  if (item.points !== undefined) return `${label}: a path uses nodes, not points.`;
  let previous = Number.NEGATIVE_INFINITY;
  for (let index = 0; index < item.keys.length; index += 1) {
    const key = item.keys[index]!;
    if (index > 0 && key.at <= previous) return `${label}: path keyframe times must be strictly ascending.`;
    if (key.nodes.length !== item.nodes.length) {
      return `${label}: path keyframe ${index} must match the path's ${item.nodes.length} node(s).`;
    }
    if (duration !== undefined && key.at > duration + 1e-9) return `${label}: path keyframe time ${key.at}s is past the clip's end (${duration}s).`;
    previous = key.at;
  }
  return null;
}

/** A fresh shape item of the given kind, centred on the canvas with a white fill. */
export function defaultShapeItem(kind: ShapeKind): ShapeItem {
  const fill = { enabled: true, color: '#FFFFFF', opacity: 1, gradient: null };
  const stroke = { enabled: false, color: '#FFFFFF', width: 0.01, opacity: 1, cap: 'round' as const };
  if (kind === 'rect' || kind === 'ellipse') {
    return {
      kind,
      center: { x: 0.5, y: 0.5 },
      size: { w: 0.4, h: 0.4 },
      roundness: 0,
      closed: true,
      fill,
      stroke,
      operators: [],
      keys: [],
    };
  }
  if (kind === 'polygon') {
    return {
      kind,
      points: [
        { x: 0.5, y: 0.3 },
        { x: 0.65, y: 0.65 },
        { x: 0.35, y: 0.65 },
      ],
      roundness: 0,
      closed: true,
      fill,
      stroke,
      operators: [],
      keys: [],
    };
  }
  return {
    kind,
    nodes: [
      { x: 0.35, y: 0.5 },
      { x: 0.5, y: 0.3 },
      { x: 0.65, y: 0.5 },
      { x: 0.5, y: 0.7 },
    ],
    roundness: 0,
    closed: true,
    fill,
    stroke,
    operators: [],
    keys: [],
  };
}

/* ---------------------------------------------------------------- geometry evaluation */

export type ShapeSubpath = { points: ShapePoint[]; closed: boolean };

export type ShapeCopy = { subpaths: ShapeSubpath[]; opacity: number };

export type ShapeGroup = {
  copies: ShapeCopy[];
  fill: ShapeFill;
  stroke: ShapeStroke;
  merge: ShapeMergeMode | null;
};

type Pt = { x: number; y: number };

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/** Distance unit in height units: 1 is the shorter canvas side. */
const unitOf = (aspect: number): number => Math.min(aspect, 1);

/** Base nodes of a polygon or path at local time `at`, interpolating path keys. */
export function shapeItemNodesAt(item: ShapeItem, at: number): ShapeNode[] {
  const base: ShapeNode[] =
    item.kind === 'polygon'
      ? (item.points ?? []).map((point) => ({ x: point.x, y: point.y }))
      : (item.nodes ?? []).map((node) => ({ ...node }));
  const keys = item.keys;
  if (keys.length === 0 || base.length === 0) return base;
  const lerpNode = (a: ShapeNode, b: ShapeNode, u: number): ShapeNode => {
    const node: ShapeNode = { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
    if (a.in !== undefined || b.in !== undefined) {
      const ai = a.in ?? { x: 0, y: 0 };
      const bi = b.in ?? { x: 0, y: 0 };
      node.in = { x: ai.x + (bi.x - ai.x) * u, y: ai.y + (bi.y - ai.y) * u };
    }
    if (a.out !== undefined || b.out !== undefined) {
      const ao = a.out ?? { x: 0, y: 0 };
      const bo = b.out ?? { x: 0, y: 0 };
      node.out = { x: ao.x + (bo.x - ao.x) * u, y: ao.y + (bo.y - ao.y) * u };
    }
    return node;
  };
  const atKey = (key: ShapeKey): ShapeNode[] =>
    base.map((fallback, index) => {
      const node = key.nodes[Math.min(index, key.nodes.length - 1)] ?? fallback;
      return { ...node };
    });
  const first = keys[0]!;
  if (at <= first.at) return atKey(first);
  const last = keys[keys.length - 1]!;
  if (at >= last.at) return atKey(last);
  for (let index = 0; index < keys.length - 1; index += 1) {
    const from = keys[index]!;
    const to = keys[index + 1]!;
    if (at >= from.at && at < to.at) {
      if (to.ease === 'hold') return atKey(from);
      const span = to.at - from.at;
      const u = span <= 0 ? 1 : easeProgress(to.ease, (at - from.at) / span);
      const a = atKey(from);
      const b = atKey(to);
      return base.map((_, i) => lerpNode(a[i]!, b[i]!, u));
    }
  }
  return atKey(last);
}

function rectSubpath(center: ShapePoint, size: ShapeSize, roundness: number, aspect: number): ShapeSubpath {
  const cx = center.x * aspect;
  const cy = center.y;
  const w = size.w * aspect;
  const h = size.h;
  const x0 = cx - w / 2;
  const x1 = cx + w / 2;
  const y0 = cy - h / 2;
  const y1 = cy + h / 2;
  const r = clamp(roundness, 0, 0.5) * Math.min(w, h);
  if (r <= 1e-6) {
    return { points: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], closed: true };
  }
  const points: Pt[] = [];
  const arc = (ax: number, ay: number, bx: number, by: number, cornerX: number, cornerY: number): void => {
    /* Quarter arc from (ax, ay) to (bx, by) around the corner (cornerX, cornerY). */
    const start = Math.atan2(ay - cornerY, ax - cornerX);
    const end = Math.atan2(by - cornerY, bx - cornerX);
    let delta = end - start;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    const steps = 8;
    for (let i = 0; i <= steps; i += 1) {
      const angle = start + (delta * i) / steps;
      points.push({ x: cornerX + Math.cos(angle) * r, y: cornerY + Math.sin(angle) * r });
    }
  };
  arc(x0, y0 + r, x0 + r, y0, x0 + r, y0 + r);
  arc(x1 - r, y0, x1, y0 + r, x1 - r, y0 + r);
  arc(x1, y1 - r, x1 - r, y1, x1 - r, y1 - r);
  arc(x0 + r, y1, x0, y1 - r, x0 + r, y1 - r);
  return { points, closed: true };
}

function ellipseSubpath(center: ShapePoint, size: ShapeSize, aspect: number): ShapeSubpath {
  const cx = center.x * aspect;
  const cy = center.y;
  const rx = (size.w * aspect) / 2;
  const ry = size.h / 2;
  const steps = 48;
  const points: Pt[] = [];
  for (let i = 0; i < steps; i += 1) {
    const angle = (i / steps) * Math.PI * 2;
    points.push({ x: cx + Math.cos(angle) * rx, y: cy + Math.sin(angle) * ry });
  }
  return { points, closed: true };
}

function pathSubpath(nodes: readonly ShapeNode[], closed: boolean, aspect: number): ShapeSubpath {
  const pts = nodes.map((node) => ({ x: node.x * aspect, y: node.y }));
  if (pts.length === 0) return { points: [], closed };
  const points: Pt[] = [{ ...pts[0]! }];
  const segments = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < segments; i += 1) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    const aNode = nodes[i]!;
    const bNode = nodes[(i + 1) % nodes.length]!;
    const hasHandles = aNode.out !== undefined || bNode.in !== undefined;
    if (!hasHandles) {
      points.push({ ...b });
      continue;
    }
    const c1 = aNode.out === undefined ? a : { x: a.x + aNode.out.x * aspect, y: a.y + aNode.out.y };
    const c2 = bNode.in === undefined ? b : { x: b.x + bNode.in.x * aspect, y: b.y + bNode.in.y };
    const steps = 12;
    for (let step = 1; step <= steps; step += 1) {
      const t = step / steps;
      const mt = 1 - t;
      const x = mt * mt * mt * a.x + 3 * mt * mt * t * c1.x + 3 * mt * t * t * c2.x + t * t * t * b.x;
      const y = mt * mt * mt * a.y + 3 * mt * mt * t * c1.y + 3 * mt * t * t * c2.y + t * t * t * b.y;
      points.push({ x, y });
    }
  }
  if (closed && points.length > 1) points.pop();
  return { points, closed };
}

function baseSubpaths(item: ShapeItem, at: number, aspect: number): ShapeSubpath[] {
  if (item.kind === 'rect') return [rectSubpath(item.center!, item.size!, item.roundness, aspect)];
  if (item.kind === 'ellipse') return [ellipseSubpath(item.center!, item.size!, aspect)];
  return [pathSubpath(shapeItemNodesAt(item, at), item.closed, aspect)];
}

function wiggleSubpaths(subpaths: ShapeSubpath[], op: ShapeWiggle, at: number, aspect: number): ShapeSubpath[] {
  if (op.amplitude <= 0) return subpaths;
  const amp = op.amplitude * unitOf(aspect);
  const n = at * op.frequency;
  const i0 = Math.floor(n);
  const f = n - i0;
  const smooth = f * f * (3 - 2 * f);
  const noise = (index: number, axis: number): number => {
    const a = linkHash01(op.seed + index * 31.7 + axis * 7.3, i0);
    const b = linkHash01(op.seed + index * 31.7 + axis * 7.3, i0 + 1);
    return (a + (b - a) * smooth) * 2 - 1;
  };
  return subpaths.map((subpath) => ({
    closed: subpath.closed,
    points: subpath.points.map((point, index) => ({
      x: point.x + noise(index, 0) * amp,
      y: point.y + noise(index, 1) * amp,
    })),
  }));
}

function roundSubpaths(subpaths: ShapeSubpath[], op: ShapeRound, aspect: number): ShapeSubpath[] {
  const radius = op.radius * unitOf(aspect);
  if (radius <= 1e-6) return subpaths;
  return subpaths.map((subpath) => {
    const pts = subpath.points;
    if (pts.length < 3) return subpath;
    const out: Pt[] = [];
    const count = pts.length;
    const first = subpath.closed ? 0 : 1;
    const last = subpath.closed ? count - 1 : count - 2;
    if (!subpath.closed) out.push({ ...pts[0]! });
    for (let i = first; i <= last; i += 1) {
      const prev = pts[(i - 1 + count) % count]!;
      const cur = pts[i]!;
      const next = pts[(i + 1) % count]!;
      const inLen = Math.hypot(prev.x - cur.x, prev.y - cur.y);
      const outLen = Math.hypot(next.x - cur.x, next.y - cur.y);
      if (inLen <= 1e-9 || outLen <= 1e-9) {
        out.push({ ...cur });
        continue;
      }
      const r = Math.min(radius, inLen / 2, outLen / 2);
      const a = { x: cur.x + ((prev.x - cur.x) / inLen) * r, y: cur.y + ((prev.y - cur.y) / inLen) * r };
      const b = { x: cur.x + ((next.x - cur.x) / outLen) * r, y: cur.y + ((next.y - cur.y) / outLen) * r };
      const steps = 6;
      for (let step = 0; step <= steps; step += 1) {
        const t = step / steps;
        const mt = 1 - t;
        out.push({
          x: mt * mt * a.x + 2 * mt * t * cur.x + t * t * b.x,
          y: mt * mt * a.y + 2 * mt * t * cur.y + t * t * b.y,
        });
      }
    }
    if (!subpath.closed) out.push({ ...pts[count - 1]! });
    return { points: out, closed: subpath.closed };
  });
}

function offsetSubpaths(subpaths: ShapeSubpath[], op: ShapeOffset, aspect: number): ShapeSubpath[] {
  const distance = op.distance * unitOf(aspect);
  if (Math.abs(distance) <= 1e-9) return subpaths;
  return subpaths.map((subpath) => {
    const pts = subpath.points;
    const count = pts.length;
    if (count < 2) return subpath;
    const out: Pt[] = [];
    for (let i = 0; i < count; i += 1) {
      const cur = pts[i]!;
      const prev = subpath.closed ? pts[(i - 1 + count) % count]! : i > 0 ? pts[i - 1]! : null;
      const next = subpath.closed ? pts[(i + 1) % count]! : i < count - 1 ? pts[i + 1]! : null;
      const normalOf = (a: Pt, b: Pt): Pt => {
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len = Math.hypot(dx, dy) || 1;
        /* Left normal of the travel direction; for a clockwise closed path this points outward. */
        return { x: dy / len, y: -dx / len };
      };
      let nx = 0;
      let ny = 0;
      if (prev !== null) {
        const n = normalOf(prev, cur);
        nx += n.x;
        ny += n.y;
      }
      if (next !== null) {
        const n = normalOf(cur, next);
        nx += n.x;
        ny += n.y;
      }
      const len = Math.hypot(nx, ny);
      if (len <= 1e-9) {
        out.push({ ...cur });
        continue;
      }
      /* Miter length compensation keeps the offset distance at corners. */
      const scale = distance / Math.max(0.35, len / (prev !== null && next !== null ? 2 : 1));
      out.push({ x: cur.x + (nx / len) * scale, y: cur.y + (ny / len) * scale });
    }
    return { points: out, closed: subpath.closed };
  });
}

function trimParamsAt(op: ShapeTrim, at: number): { start: number; end: number; offset: number } {
  const keys = op.keys;
  if (keys.length === 0) return { start: op.start, end: op.end, offset: op.offset };
  const starts: number[] = [];
  const ends: number[] = [];
  const offsets: number[] = [];
  let carriedStart = op.start;
  let carriedEnd = op.end;
  let carriedOffset = op.offset;
  for (const key of keys) {
    carriedStart = key.start ?? carriedStart;
    carriedEnd = key.end ?? carriedEnd;
    carriedOffset = key.offset ?? carriedOffset;
    starts.push(carriedStart);
    ends.push(carriedEnd);
    offsets.push(carriedOffset);
  }
  const first = keys[0]!;
  if (at <= first.at) return { start: starts[0]!, end: ends[0]!, offset: offsets[0]! };
  const last = keys[keys.length - 1]!;
  if (at >= last.at) return { start: starts[keys.length - 1]!, end: ends[keys.length - 1]!, offset: offsets[keys.length - 1]! };
  for (let i = 0; i < keys.length - 1; i += 1) {
    const from = keys[i]!;
    const to = keys[i + 1]!;
    if (at >= from.at && at < to.at) {
      if (to.ease === 'hold') return { start: starts[i]!, end: ends[i]!, offset: offsets[i]! };
      const span = to.at - from.at;
      const u = span <= 0 ? 1 : easeProgress(to.ease, (at - from.at) / span);
      return {
        start: starts[i]! + (starts[i + 1]! - starts[i]!) * u,
        end: ends[i]! + (ends[i + 1]! - ends[i]!) * u,
        offset: offsets[i]! + (offsets[i + 1]! - offsets[i]!) * u,
      };
    }
  }
  return { start: starts[keys.length - 1]!, end: ends[keys.length - 1]!, offset: offsets[keys.length - 1]! };
}

function trimSubpath(subpath: ShapeSubpath, start: number, end: number, offset: number): ShapeSubpath[] {
  const pts = subpath.points;
  if (pts.length < 2) return [];
  const closed = subpath.closed;
  const segCount = closed ? pts.length : pts.length - 1;
  const lengths: number[] = [];
  let total = 0;
  for (let i = 0; i < segCount; i += 1) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    lengths.push(len);
    total += len;
  }
  if (total <= 1e-9) return [];
  const span = end >= start ? end - start : 100 - start + end;
  if (span <= 1e-9) return [];
  const startFrac = (((start + offset) % 100) + 100) % 100 / 100;
  const keep = (span / 100) * total;
  const from = startFrac * total;
  if (span >= 100 - 1e-9) return [{ points: pts.map((p) => ({ ...p })), closed }];
  const pointAt = (distance: number): Pt => {
    let remaining = distance;
    for (let i = 0; i < segCount; i += 1) {
      const len = lengths[i]!;
      if (remaining <= len || i === segCount - 1) {
        const a = pts[i]!;
        const b = pts[(i + 1) % pts.length]!;
        const t = len <= 1e-9 ? 0 : clamp(remaining / len, 0, 1);
        return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      }
      remaining -= len;
    }
    return { ...pts[0]! };
  };
  const extract = (s0: number, s1: number): Pt[] => {
    const out: Pt[] = [pointAt(s0)];
    let travelled = 0;
    for (let i = 0; i < segCount; i += 1) {
      const len = lengths[i]!;
      const segStart = travelled;
      const segEnd = travelled + len;
      travelled = segEnd;
      if (segEnd <= s0 + 1e-9) continue;
      if (segStart >= s1 - 1e-9) break;
      if (segStart > s0 + 1e-9) out.push({ ...pts[i]! });
    }
    out.push(pointAt(s1));
    return out;
  };
  if (!closed) {
    const s0 = Math.min(from, total);
    const s1 = Math.min(from + keep, total);
    if (s1 - s0 <= 1e-9) return [];
    return [{ points: extract(s0, s1), closed: false }];
  }
  if (from + keep <= total + 1e-9) {
    return [{ points: extract(from, from + keep), closed: false }];
  }
  const first = extract(from, total);
  const second = extract(0, from + keep - total);
  return [
    { points: first, closed: false },
    { points: second, closed: false },
  ];
}

function boundsCenter(subpaths: readonly ShapeSubpath[]): Pt {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const subpath of subpaths) {
    for (const point of subpath.points) {
      if (point.x < minX) minX = point.x;
      if (point.y < minY) minY = point.y;
      if (point.x > maxX) maxX = point.x;
      if (point.y > maxY) maxY = point.y;
    }
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0 };
  return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
}

function transformSubpaths(subpaths: ShapeSubpath[], center: Pt, dx: number, dy: number, degrees: number, scale: number): ShapeSubpath[] {
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return subpaths.map((subpath) => ({
    closed: subpath.closed,
    points: subpath.points.map((point) => {
      const px = (point.x - center.x) * scale;
      const py = (point.y - center.y) * scale;
      return { x: center.x + px * cos - py * sin + dx, y: center.y + px * sin + py * cos + dy };
    }),
  }));
}

/** Evaluate one shape item at local time `at`: repeater copies and the boolean merge mode. */
export function shapeItemCopies(item: ShapeItem, at: number, aspect: number): { copies: ShapeCopy[]; merge: ShapeMergeMode | null } {
  let copies: ShapeCopy[] = [{ subpaths: baseSubpaths(item, at, aspect), opacity: 1 }];
  let merge: ShapeMergeMode | null = null;
  for (const op of item.operators) {
    if (op.kind === 'merge') {
      merge = op.mode;
      continue;
    }
    if (op.kind === 'wiggle') {
      copies = copies.map((copy) => ({ ...copy, subpaths: wiggleSubpaths(copy.subpaths, op, at, aspect) }));
      continue;
    }
    if (op.kind === 'round') {
      copies = copies.map((copy) => ({ ...copy, subpaths: roundSubpaths(copy.subpaths, op, aspect) }));
      continue;
    }
    if (op.kind === 'offset') {
      copies = copies.map((copy) => ({ ...copy, subpaths: offsetSubpaths(copy.subpaths, op, aspect) }));
      continue;
    }
    if (op.kind === 'trim') {
      const params = trimParamsAt(op, at);
      copies = copies.map((copy) => ({
        ...copy,
        subpaths: copy.subpaths.flatMap((subpath) => trimSubpath(subpath, params.start, params.end, params.offset)),
      }));
      continue;
    }
    /* repeater */
    const next: ShapeCopy[] = [];
    for (const copy of copies) {
      const center = boundsCenter(copy.subpaths);
      for (let k = 0; k < op.copies; k += 1) {
        next.push({
          subpaths: transformSubpaths(copy.subpaths, center, k * op.offsetX * aspect, k * op.offsetY, k * op.rotation, op.scale ** k),
          opacity: copy.opacity * op.opacity ** k,
        });
      }
    }
    copies = next;
  }
  return { copies, merge };
}

/** Draw groups of a shape layer at local time `at`, bottom to top. */
export function shapeLayerGroups(layer: ShapeLayer, at: number, aspect: number): ShapeGroup[] {
  return layer.shapes.map((item) => {
    const { copies, merge } = shapeItemCopies(item, at, aspect);
    return { copies, fill: item.fill, stroke: item.stroke, merge };
  });
}

/** True when the layer draws the same picture at every local time, so one raster serves the clip. */
export function shapeLayerIsStatic(layer: ShapeLayer): boolean {
  for (const item of layer.shapes) {
    if (item.keys.length > 0) return false;
    for (const op of item.operators) {
      if (op.kind === 'wiggle' && op.amplitude > 0) return false;
      if (op.kind === 'trim' && op.keys.length > 0) return false;
    }
  }
  return true;
}

/* ---------------------------------------------------------------- rasteriser */

export type ShapeRaster = { width: number; height: number; data: Uint8ClampedArray };

const COVERAGE = [0, 64, 128, 191, 255] as const;

function combineMask(a: number, b: number, mode: ShapeMergeMode): number {
  switch (mode) {
    case 'add':
      return Math.max(a, b);
    case 'subtract':
      return Math.round((a * (255 - b)) / 255);
    case 'intersect':
      return Math.round((a * b) / 255);
    default:
      return Math.abs(a - b);
  }
}

/** Scanline fill of one closed polygon into a coverage mask (2x2 supersampling). */
function rasterFill(points: readonly Pt[], width: number, height: number, mask: Uint8Array): void {
  if (points.length < 3) return;
  let minY = Infinity;
  let maxY = -Infinity;
  let minX = Infinity;
  let maxX = -Infinity;
  for (const point of points) {
    if (point.y < minY) minY = point.y;
    if (point.y > maxY) maxY = point.y;
    if (point.x < minX) minX = point.x;
    if (point.x > maxX) maxX = point.x;
  }
  const y0 = Math.max(0, Math.floor(minY));
  const y1 = Math.min(height - 1, Math.ceil(maxY));
  const x0 = Math.max(0, Math.floor(minX));
  const x1 = Math.min(width - 1, Math.ceil(maxX));
  if (y1 < y0 || x1 < x0) return;
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  const cov = new Uint8Array(bw * bh);
  const count = points.length;
  for (let py = y0; py <= y1; py += 1) {
    for (let sub = 0; sub < 2; sub += 1) {
      const sy = py + (sub === 0 ? 0.25 : 0.75);
      const crossings: { x: number; dir: number }[] = [];
      for (let i = 0; i < count; i += 1) {
        const a = points[i]!;
        const b = points[(i + 1) % count]!;
        if ((a.y <= sy && b.y > sy) || (b.y <= sy && a.y > sy)) {
          crossings.push({ x: a.x + ((sy - a.y) * (b.x - a.x)) / (b.y - a.y), dir: b.y > a.y ? 1 : -1 });
        }
      }
      if (crossings.length === 0) continue;
      crossings.sort((left, right) => left.x - right.x);
      const row = (py - y0) * bw;
      for (let px = x0; px <= x1; px += 1) {
        let hits = 0;
        for (let sample = 0; sample < 2; sample += 1) {
          const sx = px + (sample === 0 ? 0.25 : 0.75);
          let winding = 0;
          for (const crossing of crossings) {
            if (crossing.x <= sx) winding += crossing.dir;
            else break;
          }
          if (winding !== 0) hits += 1;
        }
        if (hits > 0) {
          const index = row + (px - x0);
          cov[index] = Math.min(255, cov[index]! + hits * 64);
        }
      }
    }
  }
  for (let dy = 0; dy < bh; dy += 1) {
    for (let dx = 0; dx < bw; dx += 1) {
      const value = cov[dy * bw + dx]!;
      if (value === 0) continue;
      const index = (y0 + dy) * width + (x0 + dx);
      if (value > mask[index]!) mask[index] = value;
    }
  }
}

/** Capsule stroke of one polyline into a coverage mask (2x2 supersampling, round joins). */
function rasterStroke(points: readonly Pt[], closed: boolean, halfWidth: number, cap: ShapeStroke['cap'], width: number, height: number, mask: Uint8Array): void {
  if (points.length < 2 || halfWidth <= 0) return;
  const segCount = closed ? points.length : points.length - 1;
  for (let i = 0; i < segCount; i += 1) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len <= 1e-9) continue;
    const ux = dx / len;
    const uy = dy / len;
    const startOpen = !closed && i === 0;
    const endOpen = !closed && i === segCount - 1;
    const startExtend = startOpen && cap === 'square' ? halfWidth : 0;
    const endExtend = endOpen && cap === 'square' ? halfWidth : 0;
    const ax = a.x - ux * startExtend;
    const ay = a.y - uy * startExtend;
    const bx = b.x + ux * endExtend;
    const by = b.y + uy * endExtend;
    const roundStart = !startOpen || cap === 'round';
    const roundEnd = !endOpen || cap === 'round';
    const minX = Math.max(0, Math.floor(Math.min(ax, bx) - halfWidth - 1));
    const maxX = Math.min(width - 1, Math.ceil(Math.max(ax, bx) + halfWidth + 1));
    const minY = Math.max(0, Math.floor(Math.min(ay, by) - halfWidth - 1));
    const maxY = Math.min(height - 1, Math.ceil(Math.max(ay, by) + halfWidth + 1));
    if (maxX < minX || maxY < minY) continue;
    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    const cov = new Uint8Array(bw * bh);
    const ex = bx - ax;
    const ey = by - ay;
    const len2 = ex * ex + ey * ey;
    const hw2 = halfWidth * halfWidth;
    for (let py = minY; py <= maxY; py += 1) {
      for (let px = minX; px <= maxX; px += 1) {
        let hits = 0;
        for (let sy = 0; sy < 2; sy += 1) {
          for (let sx = 0; sx < 2; sx += 1) {
            const x = px + (sx === 0 ? 0.25 : 0.75);
            const y = py + (sy === 0 ? 0.25 : 0.75);
            let t = len2 <= 1e-12 ? 0 : ((x - ax) * ex + (y - ay) * ey) / len2;
            if (t < 0) {
              if (!roundStart) continue;
              t = 0;
            } else if (t > 1) {
              if (!roundEnd) continue;
              t = 1;
            }
            const qx = x - (ax + ex * t);
            const qy = y - (ay + ey * t);
            if (qx * qx + qy * qy <= hw2) hits += 1;
          }
        }
        if (hits > 0) cov[(py - minY) * bw + (px - minX)] = COVERAGE[hits]!;
      }
    }
    for (let dy = 0; dy < bh; dy += 1) {
      for (let dx = 0; dx < bw; dx += 1) {
        const value = cov[dy * bw + dx]!;
        if (value === 0) continue;
        const index = (minY + dy) * width + (minX + dx);
        if (value > mask[index]!) mask[index] = value;
      }
    }
  }
}

function gradientColour(fill: ShapeFill, xFrac: number, yFrac: number, aspect: number): [number, number, number] {
  const gradient = fill.gradient;
  const first = parseHex(fill.color);
  if (gradient === null) return first;
  const second = parseHex(gradient.color2);
  const fx = gradient.from.x * aspect;
  const fy = gradient.from.y;
  const tx = gradient.to.x * aspect;
  const ty = gradient.to.y;
  const px = xFrac * aspect;
  const py = yFrac;
  let t: number;
  if (gradient.type === 'radial') {
    const radius = Math.hypot(tx - fx, ty - fy);
    t = radius <= 1e-9 ? 0 : Math.hypot(px - fx, py - fy) / radius;
  } else {
    const dx = tx - fx;
    const dy = ty - fy;
    const len2 = dx * dx + dy * dy;
    t = len2 <= 1e-12 ? 0 : ((px - fx) * dx + (py - fy) * dy) / len2;
  }
  const u = clamp(t, 0, 1);
  return [first[0] + (second[0] - first[0]) * u, first[1] + (second[1] - first[1]) * u, first[2] + (second[2] - first[2]) * u];
}

function overPixel(data: Uint8ClampedArray, index: number, r: number, g: number, b: number, alpha: number): void {
  if (alpha <= 0) return;
  const da = data[index + 3]! / 255;
  const outA = alpha + da * (1 - alpha);
  if (outA <= 0) return;
  const keep = da * (1 - alpha);
  data[index] = Math.round((r * alpha + data[index]! * keep) / outA);
  data[index + 1] = Math.round((g * alpha + data[index + 1]! * keep) / outA);
  data[index + 2] = Math.round((b * alpha + data[index + 2]! * keep) / outA);
  data[index + 3] = Math.round(outA * 255);
}

/**
 * Rasterise a shape layer at local time `at` into a straight-alpha RGBA buffer of `width` x
 * `height` pixels. Shared by the renderer (PNG frames) and the Studio stage (ImageData), so the
 * preview and the export draw the same pixels.
 */
export function rasterizeShapeLayer(layer: ShapeLayer, at: number, width: number, height: number): ShapeRaster {
  const aspect = width / height;
  const groups = shapeLayerGroups(layer, at, aspect);
  const data = new Uint8ClampedArray(width * height * 4);
  const pixels = width * height;
  type Painted = { fillMask: Uint8Array; strokeMask: Uint8Array; fill: ShapeFill; stroke: ShapeStroke };
  const painted: Painted[] = [];
  const unit = unitOf(aspect);
  for (const group of groups) {
    const fillMask = new Uint8Array(pixels);
    const strokeMask = new Uint8Array(pixels);
    const halfWidth = (group.stroke.width * unit * height) / 2;
    for (const copy of group.copies) {
      if (copy.opacity <= 0) continue;
      const copyFill = new Uint8Array(pixels);
      const copyStroke = new Uint8Array(pixels);
      for (const subpath of copy.subpaths) {
        const pts = subpath.points.map((point) => ({ x: point.x * height, y: point.y * height }));
        if (group.fill.enabled) rasterFill(pts, width, height, copyFill);
        if (group.stroke.enabled) rasterStroke(pts, subpath.closed, halfWidth, group.stroke.cap, width, height, copyStroke);
      }
      const opacity = copy.opacity;
      for (let i = 0; i < pixels; i += 1) {
        const f = Math.round((copyFill[i]! * opacity));
        if (f > fillMask[i]!) fillMask[i] = f;
        const s = Math.round((copyStroke[i]! * opacity));
        if (s > strokeMask[i]!) strokeMask[i] = s;
      }
    }
    if (group.merge !== null && painted.length > 0) {
      const base = painted[painted.length - 1]!;
      for (let i = 0; i < pixels; i += 1) {
        const m = Math.max(fillMask[i]!, strokeMask[i]!);
        if (m === 0) continue;
        base.fillMask[i] = combineMask(base.fillMask[i]!, m, group.merge);
        base.strokeMask[i] = combineMask(base.strokeMask[i]!, m, group.merge);
      }
    } else {
      painted.push({ fillMask, strokeMask, fill: group.fill, stroke: group.stroke });
    }
  }
  for (const group of painted) {
    const fillRgb = parseHex(group.fill.color);
    const strokeRgb = parseHex(group.stroke.color);
    const hasFill = group.fill.enabled && group.fill.opacity > 0;
    const hasStroke = group.stroke.enabled && group.stroke.opacity > 0;
    if (!hasFill && !hasStroke) continue;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const index = y * width + x;
        const offset = index * 4;
        if (hasFill) {
          const mask = group.fillMask[index]!;
          if (mask > 0) {
            const rgb = group.fill.gradient === null ? fillRgb : gradientColour(group.fill, x / width, y / height, aspect);
            overPixel(data, offset, rgb[0], rgb[1], rgb[2], (mask / 255) * group.fill.opacity);
          }
        }
        if (hasStroke) {
          const mask = group.strokeMask[index]!;
          if (mask > 0) overPixel(data, offset, strokeRgb[0], strokeRgb[1], strokeRgb[2], (mask / 255) * group.stroke.opacity);
        }
      }
    }
  }
  return { width, height, data };
}
