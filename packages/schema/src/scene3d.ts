import { z } from 'zod';
import { EaseSchema, evaluateKeyframes, type Ease } from './keyframes.js';

/**
 * 2.5D scene model (A33): per-layer depth and tilt, a virtual camera with keyframed moves, point
 * lights that shade layers and depth-of-field blur. World units are canvas heights: x runs across
 * the canvas in aspect-scaled units, y down, z toward the viewer (positive is closer). The default
 * camera sits one canvas height in front of the canvas looking straight at it, so a layer at z=0
 * with no tilt projects exactly where the 2D transform puts it.
 */

export const CAMERA_KEYS_MAX = 24;
export const LIGHTS_MAX = 4;

const COLOR = /^#[0-9A-Fa-f]{6}$/;

/** Vertical field of view whose focal length is exactly one canvas height (53.13°). */
export const DEFAULT_FOV = (Math.atan(0.5) * 360) / Math.PI;

export const CAMERA_DEFAULTS = {
  enabled: false,
  x: 0.5,
  y: 0.5,
  z: 1,
  rotateX: 0,
  rotateY: 0,
  rotateZ: 0,
  fov: DEFAULT_FOV,
  focus: 1,
  aperture: 0,
  projection: 'perspective' as const,
  renderer: 'raster' as const,
  pathSamples: 8,
};

/** Named orthographic editing views (After Effects Front/Top/Left/Right) plus the custom camera. */
export const CAMERA_VIEWS = ['front', 'top', 'left', 'right', 'custom'] as const;

export const CameraViewSchema = z.enum(CAMERA_VIEWS);

export type CameraView = (typeof CAMERA_VIEWS)[number];

export const CameraKeySchema = z
  .object({
    at: z.number().finite().min(0).max(3600),
    x: z.number().finite().min(0).max(1).optional(),
    y: z.number().finite().min(0).max(1).optional(),
    z: z.number().finite().min(0.2).max(4).optional(),
    rotateX: z.number().finite().min(-90).max(90).optional(),
    rotateY: z.number().finite().min(-90).max(90).optional(),
    rotateZ: z.number().finite().min(-180).max(180).optional(),
    focus: z.number().finite().min(0.1).max(8).optional(),
    aperture: z.number().finite().min(0).max(1).optional(),
    ease: EaseSchema.default('linear'),
  })
  .strict();

export type CameraKey = z.infer<typeof CameraKeySchema>;

export const CameraSchema = z
  .object({
    /** Turn the virtual camera on; off keeps the flat 2D projection even when layers carry z or tilt. */
    enabled: z.boolean().default(CAMERA_DEFAULTS.enabled),
    /** Where the camera looks on the canvas plane, in canvas fractions. */
    x: z.number().finite().min(0).max(1).default(CAMERA_DEFAULTS.x),
    y: z.number().finite().min(0).max(1).default(CAMERA_DEFAULTS.y),
    /** Distance from the canvas plane in canvas heights; 1 is the default framing. */
    z: z.number().finite().min(0.2).max(4).default(CAMERA_DEFAULTS.z),
    /** Pitch (tilt up/down), yaw (pan left/right) and roll, in degrees. */
    rotateX: z.number().finite().min(-90).max(90).default(CAMERA_DEFAULTS.rotateX),
    rotateY: z.number().finite().min(-90).max(90).default(CAMERA_DEFAULTS.rotateY),
    rotateZ: z.number().finite().min(-180).max(180).default(CAMERA_DEFAULTS.rotateZ),
    /** Vertical field of view in degrees; 53.13 gives a focal length of one canvas height. */
    fov: z.number().finite().min(10).max(120).default(CAMERA_DEFAULTS.fov),
    /** Distance in front of the camera that stays sharp, in canvas heights. */
    focus: z.number().finite().min(0.1).max(8).default(CAMERA_DEFAULTS.focus),
    /** Depth-of-field strength: 0 keeps every depth sharp, 1 blurs far and near layers strongly. */
    aperture: z.number().finite().min(0).max(1).default(CAMERA_DEFAULTS.aperture),
    /** Projection: perspective (default) shrinks distant layers; orthographic keeps parallel lines parallel. */
    projection: z.enum(['perspective', 'orthographic']).default(CAMERA_DEFAULTS.projection),
    /** 3D renderer: raster warps each layer in turn; pathtrace traces camera rays through the 3D scene for stills. */
    renderer: z.enum(['raster', 'pathtrace']).default(CAMERA_DEFAULTS.renderer),
    /** Path-tracing samples per pixel when renderer is pathtrace (1..64). */
    pathSamples: z.number().int().min(1).max(64).default(CAMERA_DEFAULTS.pathSamples),
    /** Keyframed camera moves; each key overrides the fields it names and holds the rest. */
    keys: z.array(CameraKeySchema).max(CAMERA_KEYS_MAX).default([]),
  })
  .strict();

export type Camera = z.infer<typeof CameraSchema>;

export const LightSchema = z
  .object({
    id: z.string().min(1).max(40),
    /** Position in world units: x/y canvas fractions, z canvas heights toward the viewer. */
    x: z.number().finite().min(0).max(1),
    y: z.number().finite().min(0).max(1),
    z: z.number().finite().min(-4).max(4),
    color: z.string().regex(COLOR),
    /** Light strength; 1 adds a full white light at the lit point. */
    intensity: z.number().finite().min(0).max(2),
    /** Falloff radius in canvas heights. */
    radius: z.number().finite().min(0.1).max(8),
    /** Cast ray-traced shadows: other 3D layers block this light (soft penumbra from the light radius). */
    shadows: z.boolean().default(false),
  })
  .strict();

export type Light = z.infer<typeof LightSchema>;

export const LightsSchema = z
  .array(LightSchema)
  .max(LIGHTS_MAX, { message: `at most ${LIGHTS_MAX} lights` })
  .superRefine((list, ctx) => {
    const seen = new Set<string>();
    for (const [index, light] of list.entries()) {
      if (seen.has(light.id)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [index, 'id'], message: `light id ${light.id} is used twice` });
      }
      seen.add(light.id);
    }
  });

export type CameraState = {
  x: number;
  y: number;
  z: number;
  rotateX: number;
  rotateY: number;
  rotateZ: number;
  fov: number;
  focus: number;
  aperture: number;
  projection: 'perspective' | 'orthographic';
  renderer: 'raster' | 'pathtrace';
  pathSamples: number;
};

/** The camera at film time `at`: base values with each keyed field interpolated through `keys`. */
export function cameraAt(camera: Camera, at: number): CameraState {
  const base: CameraState = {
    x: camera.x,
    y: camera.y,
    z: camera.z,
    rotateX: camera.rotateX,
    rotateY: camera.rotateY,
    rotateZ: camera.rotateZ,
    fov: camera.fov,
    focus: camera.focus,
    aperture: camera.aperture,
    projection: camera.projection,
    renderer: camera.renderer,
    pathSamples: camera.pathSamples,
  };
  if (camera.keys.length === 0) return base;
  const keys = [...camera.keys].sort((a, b) => a.at - b.at);
  const fields = ['x', 'y', 'z', 'rotateX', 'rotateY', 'rotateZ', 'focus', 'aperture'] as const;
  const out: CameraState = { ...base };
  for (const field of fields) {
    const track = keys.filter((key) => key[field] !== undefined);
    if (track.length === 0) continue;
    const list = track.map((key) => ({ at: key.at, value: key[field]!, ease: key.ease as Ease }));
    out[field] = evaluateKeyframes(list, base[field], at);
  }
  return out;
}

export type LayerWorld = {
  x: number;
  y: number;
  z: number;
  scale: number;
  rotation: number;
  rotateX: number;
  rotateY: number;
};

type KeyList = readonly { at: number; value: number; ease: Ease; bezier?: [number, number, number, number] }[];

type LayerLike = {
  x: number;
  y: number;
  z: number;
  scale: number;
  rotation: number;
  rotateX: number;
  rotateY: number;
  keyframes: {
    x?: KeyList;
    y?: KeyList;
    z?: KeyList;
    scale?: KeyList;
    rotation?: KeyList;
    rotateX?: KeyList;
    rotateY?: KeyList;
  };
};

/** A clip's 3D placement at clip-local time `at`, folding its keyframes over the base fields. */
export function layerWorld(clip: LayerLike, at: number): LayerWorld {
  const keys = clip.keyframes;
  return {
    x: evaluateKeyframes(keys.x, clip.x, at),
    y: evaluateKeyframes(keys.y, clip.y, at),
    z: evaluateKeyframes(keys.z, clip.z, at),
    scale: evaluateKeyframes(keys.scale, clip.scale, at),
    rotation: evaluateKeyframes(keys.rotation, clip.rotation, at),
    rotateX: evaluateKeyframes(keys.rotateX, clip.rotateX, at),
    rotateY: evaluateKeyframes(keys.rotateY, clip.rotateY, at),
  };
}

export type Mat3 = [number, number, number, number, number, number, number, number, number];

export function mat3Multiply(a: Mat3, b: Mat3): Mat3 {
  const out = new Array<number>(9).fill(0);
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      out[row * 3 + col] = a[row * 3]! * b[col]! + a[row * 3 + 1]! * b[3 + col]! + a[row * 3 + 2]! * b[6 + col]!;
    }
  }
  return out as Mat3;
}

export function mat3Invert(m: Mat3): Mat3 | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
  const inv = 1 / det;
  return [
    (e * i - f * h) * inv,
    (c * h - b * i) * inv,
    (b * f - c * e) * inv,
    (f * g - d * i) * inv,
    (a * i - c * g) * inv,
    (c * d - a * f) * inv,
    (d * h - e * g) * inv,
    (b * g - a * h) * inv,
    (a * e - b * d) * inv,
  ];
}

export function mat3Apply(m: Mat3, x: number, y: number): { x: number; y: number; w: number } {
  const w = m[6] * x + m[7] * y + m[8];
  return { x: (m[0] * x + m[1] * y + m[2]) / w, y: (m[3] * x + m[4] * y + m[5]) / w, w };
}

type Mat4 = [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number];

function mat4Multiply(a: Mat4, b: Mat4): Mat4 {
  const out = new Array<number>(16).fill(0);
  for (let row = 0; row < 4; row += 1) {
    for (let col = 0; col < 4; col += 1) {
      let sum = 0;
      for (let k = 0; k < 4; k += 1) sum += a[row * 4 + k]! * b[k * 4 + col]!;
      out[row * 4 + col] = sum;
    }
  }
  return out as Mat4;
}

function rot4X(deg: number): Mat4 {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return [1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0, 0, 0, 0, 1];
}

function rot4Y(deg: number): Mat4 {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return [c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, 0, 0, 0, 1];
}

function rot4Z(deg: number): Mat4 {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return [c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

function trans4(x: number, y: number, z: number): Mat4 {
  return [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z, 0, 0, 0, 1];
}

function apply4(m: Mat4, x: number, y: number, z: number): { x: number; y: number; z: number } {
  return {
    x: m[0] * x + m[1] * y + m[2] * z + m[3],
    y: m[4] * x + m[5] * y + m[6] * z + m[7],
    z: m[8] * x + m[9] * y + m[10] * z + m[11],
  };
}

function transpose4(m: Mat4): Mat4 {
  return [
    m[0], m[4], m[8], m[12],
    m[1], m[5], m[9], m[13],
    m[2], m[6], m[10], m[14],
    m[3], m[7], m[11], m[15],
  ];
}

/** Focal length in canvas heights for a vertical field of view in degrees. */
export function focalLength(fov: number): number {
  return 1 / (2 * Math.tan((fov * Math.PI) / 360));
}

/**
 * World position and normal of a layer-plane point: `u`, `v` are box pixels relative to the box
 * centre, `boxW`/`boxH` the layer box size in canvas pixels.
 */
export function layerPointWorld(
  world: LayerWorld,
  aspect: number,
  boxW: number,
  boxH: number,
  u: number,
  v: number,
): { x: number; y: number; z: number; nx: number; ny: number; nz: number } {
  const lx = (u / boxW) * aspect * world.scale;
  const ly = (v / boxH) * world.scale;
  const layerRot = mat4Multiply(rot4Z(world.rotation), mat4Multiply(rot4X(world.rotateX), rot4Y(world.rotateY)));
  const local = apply4(layerRot, lx, ly, 0);
  const normal = apply4(layerRot, 0, 0, 1);
  return {
    x: (world.x - 0.5) * aspect + local.x,
    y: world.y - 0.5 + local.y,
    z: world.z + local.z,
    nx: normal.x,
    ny: normal.y,
    nz: normal.z,
  };
}

/** Project a world point to canvas fractions; `depth` is the distance in front of the camera. */
export function projectWorld(
  point: { x: number; y: number; z: number },
  camera: CameraState,
  aspect: number,
): { x: number; y: number; depth: number } {
  const camRot = mat4Multiply(rot4Z(camera.rotateZ), mat4Multiply(rot4X(camera.rotateX), rot4Y(camera.rotateY)));
  const rel = { x: point.x - (camera.x - 0.5) * aspect, y: point.y - (camera.y - 0.5), z: point.z - camera.z };
  const cam = apply4(transpose4(camRot), rel.x, rel.y, rel.z);
  const depth = -cam.z;
  const f = focalLength(camera.fov);
  if (depth <= 1e-4) return { x: 0.5, y: 0.5, depth };
  if (camera.projection === 'orthographic') {
    const scale = f / Math.max(0.05, camera.z);
    return { x: 0.5 + cam.x * (scale / aspect), y: 0.5 + cam.y * scale, depth };
  }
  return { x: 0.5 + (cam.x / depth) * (f / aspect), y: 0.5 + (cam.y / depth) * f, depth };
}

/**
 * The camera for a named editing view: Front/Top/Left/Right are orthographic views around the
 * canvas plane (rotation only, no perspective), `custom` returns the camera unchanged.
 */
export function cameraView(view: CameraView, camera: Camera): Camera {
  if (view === 'custom') return camera;
  const rotation: Record<Exclude<CameraView, 'custom'>, { rotateX: number; rotateY: number; rotateZ: number }> = {
    front: { rotateX: 0, rotateY: 0, rotateZ: 0 },
    top: { rotateX: 90, rotateY: 0, rotateZ: 0 },
    left: { rotateX: 0, rotateY: -90, rotateZ: 0 },
    right: { rotateX: 0, rotateY: 90, rotateZ: 0 },
  };
  return { ...camera, ...rotation[view], projection: 'orthographic', keys: [] };
}

/**
 * The 3×3 homography from layer-box pixels (u, v relative to the box's top-left) to canvas pixels,
 * for a layer at clip-local time `at` seen through `camera`. Returns null when the layer plane
 * crosses the camera (a degenerate projection).
 */
export function layerHomography(
  clip: LayerLike,
  at: number,
  camera: CameraState,
  aspect: number,
  width: number,
  height: number,
): { matrix: Mat3; world: LayerWorld; depth: number; boxW: number; boxH: number } | null {
  const world = layerWorld(clip, at);
  const boxW = width * world.scale;
  const boxH = height * world.scale;
  const f = focalLength(camera.fov);
  const camRot = mat4Multiply(rot4Z(camera.rotateZ), mat4Multiply(rot4X(camera.rotateX), rot4Y(camera.rotateY)));
  const camInv = transpose4(camRot);
  const layerRot = mat4Multiply(rot4Z(world.rotation), mat4Multiply(rot4X(world.rotateX), rot4Y(world.rotateY)));
  const cx = (world.x - 0.5) * aspect;
  const cy = world.y - 0.5;
  const cz = world.z;
  const toWorld = mat4Multiply(trans4(cx, cy, cz), layerRot);
  const toCam = mat4Multiply(camInv, trans4(-((camera.x - 0.5) * aspect), -(camera.y - 0.5), -camera.z));
  const full = mat4Multiply(toCam, toWorld);
  const src = [
    [0, 0],
    [boxW, 0],
    [boxW, boxH],
    [0, boxH],
  ] as const;
  const corners: { x: number; y: number }[] = [];
  for (const [u, v] of src) {
    const lx = (u / boxW - 0.5) * aspect * world.scale;
    const ly = (v / boxH - 0.5) * world.scale;
    const cam = apply4(full, lx, ly, 0);
    const depth = -cam.z;
    if (depth <= 1e-4) return null;
    if (camera.projection === 'orthographic') {
      const scale = f / Math.max(0.05, camera.z);
      corners.push({ x: (0.5 + cam.x * (scale / aspect)) * width, y: (0.5 + cam.y * scale) * height });
    } else {
      corners.push({ x: (0.5 + (cam.x / depth) * (f / aspect)) * width, y: (0.5 + (cam.y / depth) * f) * height });
    }
  }
  const center = projectWorld({ x: cx, y: cy, z: cz }, camera, aspect);
  const a: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i += 1) {
    const [u, v] = src[i]!;
    const { x, y } = corners[i]!;
    a.push([u, v, 1, 0, 0, 0, -u * x, -v * x]);
    b.push(x);
    a.push([0, 0, 0, u, v, 1, -u * y, -v * y]);
    b.push(y);
  }
  const h = solveLinear(a, b);
  if (h === null) return null;
  return { matrix: [h[0]!, h[1]!, h[2]!, h[3]!, h[4]!, h[5]!, h[6]!, h[7]!, 1], world, depth: center.depth, boxW, boxH };
}

function solveLinear(a: number[][], b: number[]): number[] | null {
  const n = b.length;
  const m = a.map((row, index) => [...row, b[index]!]);
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < n; row += 1) {
      if (Math.abs(m[row]![col]!) > Math.abs(m[pivot]![col]!)) pivot = row;
    }
    if (Math.abs(m[pivot]![col]!) < 1e-12) return null;
    [m[col], m[pivot]] = [m[pivot]!, m[col]!];
    const div = m[col]![col]!;
    for (let k = col; k <= n; k += 1) m[col]![k] = m[col]![k]! / div;
    for (let row = 0; row < n; row += 1) {
      if (row === col) continue;
      const factor = m[row]![col]!;
      if (factor === 0) continue;
      for (let k = col; k <= n; k += 1) m[row]![k] = m[row]![k]! - factor * m[col]![k]!;
    }
  }
  return m.map((row) => row[n]!);
}

/** Depth-of-field blur radius in canvas pixels for a layer at `depth` in front of the camera. */
export function dofBlurPx(depth: number, camera: CameraState, height: number): number {
  if (camera.aperture <= 0) return 0;
  const coc = (camera.aperture * 0.09 * Math.abs(depth - camera.focus)) / Math.max(0.2, depth);
  return Math.min(height * 0.12, coc * height);
}

/** Diffuse shading multiplier from the scene's point lights at a world point with a normal. */
export function lightShade(
  point: { x: number; y: number; z: number },
  normal: { x: number; y: number; z: number },
  lights: readonly Light[],
  aspect: number,
  occluders: readonly LayerQuad[] = [],
  shadowSamples = 4,
): { r: number; g: number; b: number } {
  if (lights.length === 0) return { r: 1, g: 1, b: 1 };
  let r = 0.8;
  let g = 0.8;
  let b = 0.8;
  for (const light of lights) {
    const lx = (light.x - 0.5) * aspect - point.x;
    const ly = light.y - 0.5 - point.y;
    const lz = light.z - point.z;
    const dist = Math.sqrt(lx * lx + ly * ly + lz * lz);
    if (dist < 1e-6) continue;
    const dot = (normal.x * lx + normal.y * ly + normal.z * lz) / dist;
    if (dot <= 0) continue;
    const falloff = 1 / (1 + (dist / light.radius) ** 2);
    let amount = dot * light.intensity * falloff;
    if (light.shadows && occluders.length > 0) amount *= shadowVisibility(point, light, occluders, aspect, shadowSamples);
    if (amount <= 0) continue;
    const cr = parseInt(light.color.slice(1, 3), 16) / 255;
    const cg = parseInt(light.color.slice(3, 5), 16) / 255;
    const cb = parseInt(light.color.slice(5, 7), 16) / 255;
    r += amount * cr;
    g += amount * cg;
    b += amount * cb;
  }
  return { r: Math.min(2.5, r), g: Math.min(2.5, g), b: Math.min(2.5, b) };
}

export type Vec3 = { x: number; y: number; z: number };

/** A layer's world-space rectangle: corners top-left, top-right, bottom-right, bottom-left. */
export type LayerQuad = {
  corners: [Vec3, Vec3, Vec3, Vec3];
  normal: Vec3;
  center: Vec3;
};

/** The world-space quad of a layer's box at clip-local time `at`. */
export function layerQuad(clip: LayerLike, at: number, aspect: number, width: number, height: number): LayerQuad | null {
  const world = layerWorld(clip, at);
  const boxW = width * world.scale;
  const boxH = height * world.scale;
  if (boxW <= 0 || boxH <= 0) return null;
  const corner = (u: number, v: number): Vec3 => {
    const p = layerPointWorld(world, aspect, boxW, boxH, u, v);
    return { x: p.x, y: p.y, z: p.z };
  };
  const tl = corner(-boxW / 2, -boxH / 2);
  const tr = corner(boxW / 2, -boxH / 2);
  const br = corner(boxW / 2, boxH / 2);
  const bl = corner(-boxW / 2, boxH / 2);
  const mid = layerPointWorld(world, aspect, boxW, boxH, 0, 0);
  return {
    corners: [tl, tr, br, bl],
    normal: { x: mid.nx, y: mid.ny, z: mid.nz },
    center: { x: mid.x, y: mid.y, z: mid.z },
  };
}

export type RayHit = { t: number; s: number; v: number; point: Vec3 };

/** Ray-quad intersection: `t` along `dir` (which need not be unit length), `s`/`v` in 0..1 across the quad. */
export function rayQuadHit(origin: Vec3, dir: Vec3, quad: LayerQuad): RayHit | null {
  const [tl, tr, , bl] = quad.corners;
  const e1 = { x: tr.x - tl.x, y: tr.y - tl.y, z: tr.z - tl.z };
  const e2 = { x: bl.x - tl.x, y: bl.y - tl.y, z: bl.z - tl.z };
  const n = { x: e1.y * e2.z - e1.z * e2.y, y: e1.z * e2.x - e1.x * e2.z, z: e1.x * e2.y - e1.y * e2.x };
  const denom = n.x * dir.x + n.y * dir.y + n.z * dir.z;
  if (Math.abs(denom) < 1e-12) return null;
  const rel = { x: tl.x - origin.x, y: tl.y - origin.y, z: tl.z - origin.z };
  const t = (n.x * rel.x + n.y * rel.y + n.z * rel.z) / denom;
  if (t <= 1e-6) return null;
  const point = { x: origin.x + dir.x * t, y: origin.y + dir.y * t, z: origin.z + dir.z * t };
  const d = { x: point.x - tl.x, y: point.y - tl.y, z: point.z - tl.z };
  const a = e1.x * e1.x + e1.y * e1.y + e1.z * e1.z;
  const b = e1.x * e2.x + e1.y * e2.y + e1.z * e2.z;
  const c = e2.x * e2.x + e2.y * e2.y + e2.z * e2.z;
  const dd = d.x * e1.x + d.y * e1.y + d.z * e1.z;
  const ee = d.x * e2.x + d.y * e2.y + d.z * e2.z;
  const det = a * c - b * b;
  if (Math.abs(det) < 1e-12) return null;
  const s = (dd * c - ee * b) / det;
  const v = (ee * a - dd * b) / det;
  if (s < -1e-6 || s > 1 + 1e-6 || v < -1e-6 || v > 1 + 1e-6) return null;
  return { t, s, v, point };
}

/** The camera ray through canvas pixel (px, py), in world units; `dir` is unit length. */
export function cameraRay(
  camera: CameraState,
  aspect: number,
  px: number,
  py: number,
  width: number,
  height: number,
): { origin: Vec3; dir: Vec3 } {
  const camRot = mat4Multiply(rot4Z(camera.rotateZ), mat4Multiply(rot4X(camera.rotateX), rot4Y(camera.rotateY)));
  const camPos = { x: (camera.x - 0.5) * aspect, y: camera.y - 0.5, z: camera.z };
  const f = focalLength(camera.fov);
  const ndcX = ((px + 0.5) / width - 0.5) * aspect;
  const ndcY = (py + 0.5) / height - 0.5;
  if (camera.projection === 'orthographic') {
    const scale = f / Math.max(0.05, camera.z);
    const offset = apply4(camRot, ndcX / scale, ndcY / scale, 0);
    const dir = apply4(camRot, 0, 0, -1);
    const len = Math.hypot(dir.x, dir.y, dir.z) || 1;
    return {
      origin: { x: camPos.x + offset.x, y: camPos.y + offset.y, z: camPos.z + offset.z },
      dir: { x: dir.x / len, y: dir.y / len, z: dir.z / len },
    };
  }
  const local = { x: ndcX / f, y: ndcY / f, z: -1 };
  const dir = apply4(camRot, local.x, local.y, local.z);
  const len = Math.hypot(dir.x, dir.y, dir.z) || 1;
  return { origin: camPos, dir: { x: dir.x / len, y: dir.y / len, z: dir.z / len } };
}

/**
 * Fraction of a light visible from `point` (0 fully shadowed, 1 fully lit): rays are cast toward
 * the light centre and a ring of jittered points around it, blocked by any occluder quad.
 */
export function shadowVisibility(
  point: Vec3,
  light: Light,
  occluders: readonly LayerQuad[],
  aspect: number,
  samples = 4,
): number {
  if (occluders.length === 0) return 1;
  const lx = (light.x - 0.5) * aspect;
  const ly = light.y - 0.5;
  const lz = light.z;
  const spread = Math.max(0.01, light.radius * 0.08);
  const n = Math.max(1, Math.round(samples));
  let visible = 0;
  for (let i = 0; i < n; i += 1) {
    let ox = 0;
    let oy = 0;
    let oz = 0;
    if (i > 0) {
      const angle = (i / n) * Math.PI * 2;
      ox = Math.cos(angle) * spread;
      oy = Math.sin(angle) * spread;
      oz = Math.cos(angle * 1.7) * spread * 0.5;
    }
    const dx = lx + ox - point.x;
    const dy = ly + oy - point.y;
    const dz = lz + oz - point.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 1e-6) {
      visible += 1;
      continue;
    }
    const dir = { x: dx / dist, y: dy / dist, z: dz / dist };
    let blocked = false;
    for (const quad of occluders) {
      const hit = rayQuadHit(point, dir, quad);
      if (hit !== null && hit.t < dist - 1e-3) {
        blocked = true;
        break;
      }
    }
    if (!blocked) visible += 1;
  }
  return visible / n;
}

/** True when another layer quad sits in front of `point` along the camera ray (intersecting layers). */
export function occludedAt(ray: { origin: Vec3; dir: Vec3 }, point: Vec3, occluders: readonly LayerQuad[]): boolean {
  if (occluders.length === 0) return false;
  const dx = point.x - ray.origin.x;
  const dy = point.y - ray.origin.y;
  const dz = point.z - ray.origin.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 1e-6) return false;
  for (const quad of occluders) {
    const hit = rayQuadHit(ray.origin, ray.dir, quad);
    if (hit !== null && hit.t < dist - 1e-3) return true;
  }
  return false;
}

type SceneClipLike = {
  compId?: string | null;
  z: number;
  rotateX: number;
  rotateY: number;
  keyframes: { z?: readonly unknown[]; rotateX?: readonly unknown[]; rotateY?: readonly unknown[] };
};

type SceneProjectLike = {
  camera: Camera;
  lights: readonly Light[];
  tracks: readonly { clips: readonly SceneClipLike[] }[];
  compositions?: readonly { tracks: readonly { clips: readonly SceneClipLike[] }[] }[];
};

/** True when the camera is not at its default framing (moved, tilted, rolled, zoomed or blurred). */
export function cameraMoved(camera: Camera): boolean {
  return (
    camera.keys.length > 0 ||
    camera.x !== CAMERA_DEFAULTS.x ||
    camera.y !== CAMERA_DEFAULTS.y ||
    camera.z !== CAMERA_DEFAULTS.z ||
    camera.rotateX !== 0 ||
    camera.rotateY !== 0 ||
    camera.rotateZ !== 0 ||
    camera.fov !== CAMERA_DEFAULTS.fov ||
    camera.projection !== CAMERA_DEFAULTS.projection ||
    camera.renderer !== CAMERA_DEFAULTS.renderer ||
    camera.focus !== CAMERA_DEFAULTS.focus ||
    camera.aperture !== 0
  );
}

/** True when a clip carries its own depth or tilt (base fields or keyframes). */
export function clipHasOwn3d(clip: SceneClipLike): boolean {
  return (
    clip.z !== 0 ||
    clip.rotateX !== 0 ||
    clip.rotateY !== 0 ||
    (clip.keyframes.z?.length ?? 0) > 0 ||
    (clip.keyframes.rotateX?.length ?? 0) > 0 ||
    (clip.keyframes.rotateY?.length ?? 0) > 0
  );
}

/**
 * True when the project projects any layer through the 2.5D camera: the camera is on and either
 * moved, lighting a layer, or some clip carries depth or tilt. A camera that is on but still at
 * its default framing with flat layers and no lights projects exactly like the flat 2D path.
 */
export function scene3dActive(project: SceneProjectLike): boolean {
  if (!project.camera.enabled) return false;
  if (project.lights.length > 0 || cameraMoved(project.camera)) return true;
  const tracks = [...project.tracks, ...(project.compositions ?? []).flatMap((comp) => comp.tracks)];
  return tracks.some((track) => track.clips.some((clip) => clipHasOwn3d(clip)));
}

/**
 * True when this clip's picture must be warped through the 2.5D projection. Composition clips
 * render their own 3D inside the comp, so they only warp on the outer timeline when they carry
 * their own depth or tilt.
 */
export function clipNeeds3d(clip: SceneClipLike, project: SceneProjectLike): boolean {
  if (!project.camera.enabled) return false;
  if (clipHasOwn3d(clip)) return true;
  if (clip.compId != null) return false;
  return project.lights.length > 0 || cameraMoved(project.camera);
}
