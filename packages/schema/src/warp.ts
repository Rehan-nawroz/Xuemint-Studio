import { z } from 'zod';

/**
 * Control-point warp (A40): mesh warp, puppet pins and liquify. A clip can carry a `warp` record
 * with three parts, all on the clip-local clock like roto points:
 * - `pins`: puppet pins with a rest position and keyframed moved positions; the picture is bent
 *   with a moving-least-squares similarity deformation (exact at the pins, smooth everywhere).
 * - `mesh`: a cols×rows control grid with rest points and keyframed moved points; the picture is
 *   warped through the deformed triangular mesh (two triangles per cell).
 * - `liquify`: local strokes (push, pinch, bulge, twirl) with a centre, radius, strength and
 *   optional keyframes.
 * The shared inverse map (`warpInverse`) and bilinear premultiplied sampler (`applyWarpRgba`) are
 * used by the Stage preview and the renderer, so the preview and the export deform the same way.
 */
export const WARP_PINS_MAX = 32;
export const WARP_MESH_MIN = 2;
export const WARP_MESH_MAX = 8;
export const WARP_STROKES_MAX = 32;
export const WARP_KEYS_MAX = 120;
export const LIQUIFY_MODES = ['push', 'pinch', 'bulge', 'twirl'] as const;
export type LiquifyMode = (typeof LIQUIFY_MODES)[number];
export const WARP_RADIUS_DEFAULT = 0.2;
export const WARP_STRENGTH_DEFAULT = 0.5;
export const WARP_POINT_MIN = -2;
export const WARP_POINT_MAX = 3;

export const WarpPointSchema = z
  .object({
    x: z.number().finite().min(WARP_POINT_MIN).max(WARP_POINT_MAX).describe('Point across the clip box, 0 (left) to 1 (right).'),
    y: z.number().finite().min(WARP_POINT_MIN).max(WARP_POINT_MAX).describe('Point down the clip box, 0 (top) to 1 (bottom).'),
  })
  .strict();

export type WarpPoint = z.infer<typeof WarpPointSchema>;

export const WarpPinKeySchema = z
  .object({
    at: z.number().finite().min(0).max(86400).describe('Clip-local time of the pin position in seconds.'),
    x: z.number().finite().min(WARP_POINT_MIN).max(WARP_POINT_MAX).describe('Pin position across the clip box at this time.'),
    y: z.number().finite().min(WARP_POINT_MIN).max(WARP_POINT_MAX).describe('Pin position down the clip box at this time.'),
  })
  .strict();

export type WarpPinKey = z.infer<typeof WarpPinKeySchema>;

export const WarpPinSchema = z
  .object({
    x: z.number().finite().min(WARP_POINT_MIN).max(WARP_POINT_MAX).describe('Rest position across the clip box (where the pin sits on the unwarped picture).'),
    y: z.number().finite().min(WARP_POINT_MIN).max(WARP_POINT_MAX).describe('Rest position down the clip box.'),
    keyframes: z
      .array(WarpPinKeySchema)
      .max(WARP_KEYS_MAX)
      .default([])
      .describe('Moved pin positions on the clip-local clock; empty keeps the pin anchored at rest.'),
  })
  .strict();

export type WarpPin = z.infer<typeof WarpPinSchema>;

export const WarpMeshKeySchema = z
  .object({
    at: z.number().finite().min(0).max(86400).describe('Clip-local time of the mesh positions in seconds.'),
    points: z
      .array(WarpPointSchema)
      .min(WARP_MESH_MIN * WARP_MESH_MIN)
      .max(WARP_MESH_MAX * WARP_MESH_MAX)
      .describe('Moved grid points in row-major order (cols × rows, same count as the rest grid).'),
  })
  .strict();

export type WarpMeshKey = z.infer<typeof WarpMeshKeySchema>;

export const WarpMeshSchema = z
  .object({
    cols: z.number().int().min(WARP_MESH_MIN).max(WARP_MESH_MAX).describe('Grid columns 2..8.'),
    rows: z.number().int().min(WARP_MESH_MIN).max(WARP_MESH_MAX).describe('Grid rows 2..8.'),
    points: z
      .array(WarpPointSchema)
      .min(WARP_MESH_MIN * WARP_MESH_MIN)
      .max(WARP_MESH_MAX * WARP_MESH_MAX)
      .describe('Rest grid points in row-major order (cols × rows), usually a regular grid.'),
    keyframes: z
      .array(WarpMeshKeySchema)
      .max(WARP_KEYS_MAX)
      .default([])
      .describe('Moved grid points on the clip-local clock; empty keeps the mesh at rest.'),
  })
  .strict();

export type WarpMesh = z.infer<typeof WarpMeshSchema>;

export const LiquifyKeySchema = z
  .object({
    at: z.number().finite().min(0).max(86400).describe('Clip-local time of the stroke state in seconds.'),
    x: z.number().finite().min(WARP_POINT_MIN).max(WARP_POINT_MAX).optional().describe('Stroke centre across the clip box at this time; omit to keep the stroke base x.'),
    y: z.number().finite().min(WARP_POINT_MIN).max(WARP_POINT_MAX).optional().describe('Stroke centre down the clip box at this time; omit to keep the stroke base y.'),
    strength: z.number().finite().min(0).max(1).describe('Stroke strength 0..1 at this time.'),
  })
  .strict();

export type LiquifyKey = z.infer<typeof LiquifyKeySchema>;

export const LiquifyStrokeSchema = z
  .object({
    mode: z.enum(LIQUIFY_MODES).describe('push (drag along dx/dy), pinch (pull toward the centre), bulge (push away) or twirl (rotate around the centre).'),
    x: z.number().finite().min(WARP_POINT_MIN).max(WARP_POINT_MAX).describe('Stroke centre across the clip box.'),
    y: z.number().finite().min(WARP_POINT_MIN).max(WARP_POINT_MAX).describe('Stroke centre down the clip box.'),
    radius: z.number().finite().min(0.01).max(1).default(WARP_RADIUS_DEFAULT).describe('Brush radius as a fraction of the shorter box side (0.01..1).'),
    strength: z.number().finite().min(0).max(1).default(WARP_STRENGTH_DEFAULT).describe('Stroke strength 0..1 (0 = off).'),
    dx: z.number().finite().min(-1).max(1).default(0).describe('Push displacement across the box (fraction of the box width), only for mode push.'),
    dy: z.number().finite().min(-1).max(1).default(0).describe('Push displacement down the box (fraction of the box height), only for mode push.'),
    keyframes: z
      .array(LiquifyKeySchema)
      .max(WARP_KEYS_MAX)
      .default([])
      .describe('Stroke centre and strength on the clip-local clock; empty keeps the base values.'),
  })
  .strict();

export type LiquifyStroke = z.infer<typeof LiquifyStrokeSchema>;

export const WarpSchema = z
  .object({
    pins: z.array(WarpPinSchema).max(WARP_PINS_MAX).default([]).describe('Puppet pins (<= 32): rest positions with keyframed moved positions.'),
    mesh: WarpMeshSchema.nullable().default(null).describe('Control mesh: a cols×rows grid of rest points with keyframed moved points.'),
    liquify: z.array(LiquifyStrokeSchema).max(WARP_STROKES_MAX).default([]).describe('Liquify strokes (<= 32): push, pinch, bulge or twirl.'),
  })
  .strict();

export type Warp = z.infer<typeof WarpSchema>;

/** A regular cols×rows grid of rest points in row-major order (0..1 across the clip box). */
export function regularMeshPoints(cols: number, rows: number): WarpPoint[] {
  const points: WarpPoint[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      points.push({ x: cols <= 1 ? 0.5 : col / (cols - 1), y: rows <= 1 ? 0.5 : row / (rows - 1) });
    }
  }
  return points;
}

/** True when a clip has no warp at all. */
export function isNeutralWarp(warp: Warp | null | undefined): boolean {
  return warp == null || (warp.pins.length === 0 && warp.mesh === null && warp.liquify.length === 0);
}

function keyOrderProblem(keys: readonly { at: number }[], duration: number | undefined, label: string): string | null {
  if (keys.length > WARP_KEYS_MAX) return `A ${label} holds at most ${WARP_KEYS_MAX} keyframes (${keys.length} given).`;
  let previous = Number.NEGATIVE_INFINITY;
  for (const key of keys) {
    if (!Number.isFinite(key.at)) return `${label} keyframe times must be finite numbers.`;
    if (key.at <= previous) return `${label} keyframes must be in strictly ascending time order.`;
    previous = key.at;
    if (duration !== undefined && key.at > duration + 1e-6) {
      return `${label} keyframe at ${key.at}s falls outside the clip (0..${duration}s).`;
    }
  }
  return null;
}

/** Why one warp cannot stand, or null when it can. */
export function warpProblem(warp: Warp, duration?: number): string | null {
  if (warp.pins.length > WARP_PINS_MAX) return `A warp holds at most ${WARP_PINS_MAX} pins (${warp.pins.length} given).`;
  for (let index = 0; index < warp.pins.length; index += 1) {
    const pin = warp.pins[index]!;
    if (!Number.isFinite(pin.x) || !Number.isFinite(pin.y)) return `Warp pin ${index} must have a finite rest position.`;
    const problem = keyOrderProblem(pin.keyframes, duration, `Warp pin ${index}`);
    if (problem !== null) return problem;
    for (const key of pin.keyframes) {
      if (!Number.isFinite(key.x) || !Number.isFinite(key.y)) return `Warp pin ${index} keyframes must be finite points.`;
    }
  }
  if (warp.mesh !== null) {
    const mesh = warp.mesh;
    if (mesh.cols < WARP_MESH_MIN || mesh.cols > WARP_MESH_MAX || mesh.rows < WARP_MESH_MIN || mesh.rows > WARP_MESH_MAX) {
      return `A warp mesh grid is ${WARP_MESH_MIN}..${WARP_MESH_MAX} columns and rows (${mesh.cols}×${mesh.rows} given).`;
    }
    const count = mesh.cols * mesh.rows;
    if (mesh.points.length !== count) {
      return `A ${mesh.cols}×${mesh.rows} warp mesh needs ${count} rest points (${mesh.points.length} given).`;
    }
    for (const point of mesh.points) {
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return 'Warp mesh rest points must be finite numbers.';
    }
    const problem = keyOrderProblem(mesh.keyframes, duration, 'Warp mesh');
    if (problem !== null) return problem;
    for (let index = 0; index < mesh.keyframes.length; index += 1) {
      const key = mesh.keyframes[index]!;
      if (key.points.length !== count) {
        return `Warp mesh keyframe ${index} has ${key.points.length} points; the ${mesh.cols}×${mesh.rows} grid needs ${count}.`;
      }
      for (const point of key.points) {
        if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return 'Warp mesh keyframe points must be finite numbers.';
      }
    }
  }
  if (warp.liquify.length > WARP_STROKES_MAX) {
    return `A warp holds at most ${WARP_STROKES_MAX} liquify strokes (${warp.liquify.length} given).`;
  }
  for (let index = 0; index < warp.liquify.length; index += 1) {
    const stroke = warp.liquify[index]!;
    if (!Number.isFinite(stroke.x) || !Number.isFinite(stroke.y) || !Number.isFinite(stroke.radius) || !Number.isFinite(stroke.strength) || !Number.isFinite(stroke.dx) || !Number.isFinite(stroke.dy)) {
      return `Liquify stroke ${index} must have finite values.`;
    }
    if (stroke.radius < 0.01 || stroke.radius > 1) return `Liquify stroke ${index} radius must be between 0.01 and 1.`;
    if (stroke.strength < 0 || stroke.strength > 1) return `Liquify stroke ${index} strength must be between 0 and 1.`;
    const problem = keyOrderProblem(stroke.keyframes, duration, `Liquify stroke ${index}`);
    if (problem !== null) return problem;
    for (const key of stroke.keyframes) {
      if ((key.x !== undefined && !Number.isFinite(key.x)) || (key.y !== undefined && !Number.isFinite(key.y)) || !Number.isFinite(key.strength)) {
        return `Liquify stroke ${index} keyframes must be finite values.`;
      }
      if (key.strength < 0 || key.strength > 1) return `Liquify stroke ${index} keyframe strength must be between 0 and 1.`;
    }
  }
  return null;
}

function lerp(a: number, b: number, f: number): number {
  return a + (b - a) * f;
}

/** Piecewise-linear interpolation of a keyed value at clip-local time `at` (clamped ends). */
function sampleKeys<T extends { at: number }>(keys: readonly T[], at: number, mix: (a: T, b: T, f: number) => T): T | null {
  if (keys.length === 0) return null;
  const first = keys[0]!;
  if (keys.length === 1 || at <= first.at) return first;
  const last = keys[keys.length - 1]!;
  if (at >= last.at) return last;
  let lo = 0;
  let hi = keys.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (keys[mid]!.at <= at) lo = mid;
    else hi = mid;
  }
  const a = keys[lo]!;
  const b = keys[hi]!;
  const span = b.at - a.at;
  const f = span <= 0 ? 0 : (at - a.at) / span;
  return mix(a, b, f);
}

/** The pin's position at clip-local time `at` (rest position when it has no keyframes). */
export function warpPinAt(pin: Pick<WarpPin, 'x' | 'y' | 'keyframes'>, at: number): WarpPoint {
  const key = sampleKeys(pin.keyframes, at, (a, b, f) => ({ at, x: lerp(a.x, b.x, f), y: lerp(a.y, b.y, f) }));
  return key === null ? { x: pin.x, y: pin.y } : { x: key.x, y: key.y };
}

/** The mesh's grid points at clip-local time `at` (rest points when it has no keyframes). */
export function warpMeshAt(mesh: Pick<WarpMesh, 'points' | 'keyframes'>, at: number): WarpPoint[] {
  const key = sampleKeys(mesh.keyframes, at, (a, b, f) => ({
    at,
    points: a.points.map((point, index) => {
      const other = b.points[index]!;
      return { x: lerp(point.x, other.x, f), y: lerp(point.y, other.y, f) };
    }),
  }));
  const points = key === null ? mesh.points : key.points;
  return points.map((point) => ({ x: point.x, y: point.y }));
}

/** The liquify stroke's centre and strength at clip-local time `at` (base values when unkeyed). */
export function liquifyAt(stroke: Pick<LiquifyStroke, 'x' | 'y' | 'strength' | 'keyframes'>, at: number): { x: number; y: number; strength: number } {
  const xOf = (key: LiquifyKey): number => key.x ?? stroke.x;
  const yOf = (key: LiquifyKey): number => key.y ?? stroke.y;
  const key = sampleKeys(stroke.keyframes, at, (a, b, f) => ({
    at,
    x: lerp(xOf(a), xOf(b), f),
    y: lerp(yOf(a), yOf(b), f),
    strength: lerp(a.strength, b.strength, f),
  }));
  return key === null
    ? { x: stroke.x, y: stroke.y, strength: stroke.strength }
    : { x: xOf(key), y: yOf(key), strength: key.strength };
}

/** True when the warp leaves every pixel where it was at clip-local time `at`. */
export function warpIsIdentity(warp: Warp, at: number): boolean {
  for (const pin of warp.pins) {
    const moved = warpPinAt(pin, at);
    if (Math.abs(moved.x - pin.x) > 1e-9 || Math.abs(moved.y - pin.y) > 1e-9) return false;
  }
  if (warp.mesh !== null) {
    const moved = warpMeshAt(warp.mesh, at);
    for (let index = 0; index < moved.length; index += 1) {
      const rest = warp.mesh.points[index]!;
      if (Math.abs(moved[index]!.x - rest.x) > 1e-9 || Math.abs(moved[index]!.y - rest.y) > 1e-9) return false;
    }
  }
  for (const stroke of warp.liquify) {
    if (liquifyAt(stroke, at).strength > 1e-9) return false;
  }
  return true;
}

function trianglePoint(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  px: number,
  py: number,
): { u: number; v: number } | null {
  const v0x = bx - ax;
  const v0y = by - ay;
  const v1x = cx - ax;
  const v1y = cy - ay;
  const den = v0x * v1y - v1x * v0y;
  if (Math.abs(den) < 1e-9) return null;
  const v2x = px - ax;
  const v2y = py - ay;
  const u = (v2x * v1y - v1x * v2y) / den;
  const v = (v0x * v2y - v2x * v0y) / den;
  const eps = 1e-6;
  if (u < -eps || v < -eps || u + v > 1 + eps) return null;
  return { u, v };
}

/**
 * Inverse warp map: the source point (in box pixels) that the output point `(qx, qy)` samples.
 * The forward deformation applies the mesh, then the pins, then the liquify strokes, so the
 * inverse applies liquify (reverse order), then the moving-least-squares similarity pins, then
 * the triangular mesh. Returns null when the point falls outside the deformed mesh.
 */
export function warpInverse(warp: Warp, at: number, width: number, height: number, qx: number, qy: number): { x: number; y: number } | null {
  let x = qx;
  let y = qy;
  const short = Math.min(width, height);
  for (let index = warp.liquify.length - 1; index >= 0; index -= 1) {
    const stroke = warp.liquify[index]!;
    const state = liquifyAt(stroke, at);
    if (state.strength <= 0) continue;
    const cx = state.x * width;
    const cy = state.y * height;
    const radius = stroke.radius * short;
    if (radius <= 0) continue;
    const dx = x - cx;
    const dy = y - cy;
    const distance = Math.hypot(dx, dy);
    if (distance >= radius) continue;
    const t = distance / radius;
    const falloff = (1 - t * t) ** 2;
    if (stroke.mode === 'push') {
      x -= stroke.dx * width * state.strength * falloff;
      y -= stroke.dy * height * state.strength * falloff;
    } else if (stroke.mode === 'pinch') {
      const k = 1 + state.strength * falloff;
      x = cx + dx * k;
      y = cy + dy * k;
    } else if (stroke.mode === 'bulge') {
      const k = Math.max(0.05, 1 - state.strength * falloff);
      x = cx + dx * k;
      y = cy + dy * k;
    } else {
      const angle = -state.strength * falloff * Math.PI;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      x = cx + dx * cos - dy * sin;
      y = cy + dx * sin + dy * cos;
    }
  }
  if (warp.pins.length > 0) {
    let total = 0;
    let qsx = 0;
    let qsy = 0;
    let psx = 0;
    let psy = 0;
    const weights: number[] = [];
    const moved: { x: number; y: number }[] = [];
    const rest: { x: number; y: number }[] = [];
    for (const pin of warp.pins) {
      const target = warpPinAt(pin, at);
      const mx = target.x * width;
      const my = target.y * height;
      const rx = pin.x * width;
      const ry = pin.y * height;
      const d2 = (x - mx) * (x - mx) + (y - my) * (y - my);
      const w = 1 / (d2 + 1e-6);
      weights.push(w);
      moved.push({ x: mx, y: my });
      rest.push({ x: rx, y: ry });
      total += w;
      qsx += w * mx;
      qsy += w * my;
      psx += w * rx;
      psy += w * ry;
    }
    const qcx = qsx / total;
    const qcy = qsy / total;
    const pcx = psx / total;
    const pcy = psy / total;
    let den = 0;
    let numA = 0;
    let numB = 0;
    for (let index = 0; index < weights.length; index += 1) {
      const w = weights[index]!;
      const ax = moved[index]!.x - qcx;
      const ay = moved[index]!.y - qcy;
      const bx = rest[index]!.x - pcx;
      const by = rest[index]!.y - pcy;
      den += w * (ax * ax + ay * ay);
      numA += w * (bx * ax + by * ay);
      numB += w * (by * ax - bx * ay);
    }
    if (den < 1e-9) {
      x += pcx - qcx;
      y += pcy - qcy;
    } else {
      const a = numA / den;
      const b = numB / den;
      const vx = x - qcx;
      const vy = y - qcy;
      x = pcx + a * vx - b * vy;
      y = pcy + b * vx + a * vy;
    }
  }
  if (warp.mesh !== null) {
    const mesh = warp.mesh;
    const moved = warpMeshAt(mesh, at).map((point) => ({ x: point.x * width, y: point.y * height }));
    const rest = mesh.points.map((point) => ({ x: point.x * width, y: point.y * height }));
    let found: { x: number; y: number } | null = null;
    for (let row = 0; row < mesh.rows - 1 && found === null; row += 1) {
      for (let col = 0; col < mesh.cols - 1 && found === null; col += 1) {
        const i00 = row * mesh.cols + col;
        const i10 = i00 + 1;
        const i01 = i00 + mesh.cols;
        const i11 = i01 + 1;
        const m00 = moved[i00]!;
        const m10 = moved[i10]!;
        const m11 = moved[i11]!;
        const m01 = moved[i01]!;
        const r00 = rest[i00]!;
        const r10 = rest[i10]!;
        const r11 = rest[i11]!;
        const r01 = rest[i01]!;
        const first = trianglePoint(m00.x, m00.y, m10.x, m10.y, m11.x, m11.y, x, y);
        if (first !== null) {
          found = {
            x: r00.x + first.u * (r10.x - r00.x) + first.v * (r11.x - r00.x),
            y: r00.y + first.u * (r10.y - r00.y) + first.v * (r11.y - r00.y),
          };
          break;
        }
        const second = trianglePoint(m00.x, m00.y, m11.x, m11.y, m01.x, m01.y, x, y);
        if (second !== null) {
          found = {
            x: r00.x + second.u * (r11.x - r00.x) + second.v * (r01.x - r00.x),
            y: r00.y + second.u * (r11.y - r00.y) + second.v * (r01.y - r00.y),
          };
          break;
        }
      }
    }
    if (found === null) return null;
    x = found.x;
    y = found.y;
  }
  return { x, y };
}

/**
 * Warp an RGBA frame in place through the clip's warp at clip-local time `at`. `width × height`
 * is the canvas pixel size; `box` is the sub-rect of the clip box the canvas covers (box
 * fractions, default the whole box). Pixels whose source point falls outside the picture (or
 * outside a deformed mesh) become transparent; the rest are bilinearly sampled premultiplied.
 */
export function applyWarpRgba(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  warp: Warp,
  at: number,
  box: { x: number; y: number; width: number; height: number } = { x: 0, y: 0, width: 1, height: 1 },
): void {
  if (isNeutralWarp(warp) || width <= 0 || height <= 0) return;
  if (warpIsIdentity(warp, at)) return;
  const boxW = width / (box.width > 0 ? box.width : 1);
  const boxH = height / (box.height > 0 ? box.height : 1);
  const src = new Uint8ClampedArray(data);
  const left = box.x * boxW;
  const top = box.y * boxH;
  for (let cy = 0; cy < height; cy += 1) {
    for (let cx = 0; cx < width; cx += 1) {
      const o = (cy * width + cx) * 4;
      const p = warpInverse(warp, at, boxW, boxH, left + cx + 0.5, top + cy + 0.5);
      if (p === null) {
        data[o] = 0;
        data[o + 1] = 0;
        data[o + 2] = 0;
        data[o + 3] = 0;
        continue;
      }
      const sx = p.x - left;
      const sy = p.y - top;
      if (sx < 0 || sy < 0 || sx > width || sy > height) {
        data[o] = 0;
        data[o + 1] = 0;
        data[o + 2] = 0;
        data[o + 3] = 0;
        continue;
      }
      const fx = Math.min(width - 1, Math.max(0, sx - 0.5));
      const fy = Math.min(height - 1, Math.max(0, sy - 0.5));
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const x1 = Math.min(width - 1, x0 + 1);
      const y1 = Math.min(height - 1, y0 + 1);
      const tx = fx - x0;
      const ty = fy - y0;
      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;
      const i00 = (y0 * width + x0) * 4;
      const i10 = (y0 * width + x1) * 4;
      const i01 = (y1 * width + x0) * 4;
      const i11 = (y1 * width + x1) * 4;
      const a00 = src[i00 + 3]! / 255;
      const a10 = src[i10 + 3]! / 255;
      const a01 = src[i01 + 3]! / 255;
      const a11 = src[i11 + 3]! / 255;
      const alpha = a00 * w00 + a10 * w10 + a01 * w01 + a11 * w11;
      if (alpha <= 0.5 / 255) {
        data[o] = 0;
        data[o + 1] = 0;
        data[o + 2] = 0;
        data[o + 3] = 0;
        continue;
      }
      data[o] = Math.round((src[i00]! * a00 * w00 + src[i10]! * a10 * w10 + src[i01]! * a01 * w01 + src[i11]! * a11 * w11) / alpha);
      data[o + 1] = Math.round((src[i00 + 1]! * a00 * w00 + src[i10 + 1]! * a10 * w10 + src[i01 + 1]! * a01 * w01 + src[i11 + 1]! * a11 * w11) / alpha);
      data[o + 2] = Math.round((src[i00 + 2]! * a00 * w00 + src[i10 + 2]! * a10 * w10 + src[i01 + 2]! * a01 * w01 + src[i11 + 2]! * a11 * w11) / alpha);
      data[o + 3] = Math.round(alpha * 255);
    }
  }
}
