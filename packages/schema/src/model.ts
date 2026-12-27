import { z } from 'zod';
import { XuemintError } from './errors.js';
import { EaseSchema, easeProgress } from './keyframes.js';
import { HexColourSchema, parseHex } from './selective.js';

/**
 * 3D model layers (A34): a picture clip whose picture is a 3D model imported as an asset
 * (`.obj`, `.gltf` or `.glb`). Geometry is parsed in pure JS and rasterised by a small software
 * renderer — perspective projection, z-buffer, flat Lambert shading and optional wireframe — so
 * the Studio stage and the renderer draw the same pixels. The renderer feeds the rasterised
 * frames to ffmpeg as an image sequence (like shape layers) and the stage paints the same raster
 * on a canvas.
 *
 * The model is normalised to its bounding sphere (radius 1) and viewed from a camera on the +z
 * axis at distance 3.2; `size` is the model's fit height as a fraction of the canvas height.
 */
export const MODEL_FORMATS = ['obj', 'gltf', 'glb'] as const;

export type ModelFormat = (typeof MODEL_FORMATS)[number];

/** At most this many rotation keyframes on one model layer. */
export const MODEL_KEYS_MAX = 24;

/** Safety caps so a huge file is refused at import instead of stalling a render. */
export const MODEL_MAX_TRIANGLES = 200000;

export const MODEL_MAX_VERTICES = 200000;

export const ModelKeySchema = z
  .object({
    at: z.number().finite().nonnegative().describe('Local clip time in seconds (0 is the clip start).'),
    yaw: z.number().finite().min(-360).max(360).optional().describe('Yaw at this key in degrees; the base yaw is kept when omitted.'),
    pitch: z.number().finite().min(-180).max(180).optional().describe('Pitch at this key in degrees; the base pitch is kept when omitted.'),
    roll: z.number().finite().min(-360).max(360).optional().describe('Roll at this key in degrees; the base roll is kept when omitted.'),
    ease: EaseSchema.default('linear').describe('Ease of the segment arriving at this key from the key before.'),
  })
  .strict();

export type ModelKey = z.infer<typeof ModelKeySchema>;

export const ModelLayerSchema = z
  .object({
    yaw: z
      .number()
      .finite()
      .min(-360)
      .max(360)
      .default(0)
      .describe('Rotation around the vertical axis in degrees; positive turns the right side toward the viewer.'),
    pitch: z
      .number()
      .finite()
      .min(-180)
      .max(180)
      .default(0)
      .describe('Rotation around the horizontal axis in degrees; positive tips the top toward the viewer.'),
    roll: z.number().finite().min(-360).max(360).default(0).describe('Rotation around the view axis in degrees.'),
    spin: z
      .number()
      .finite()
      .min(-720)
      .max(720)
      .default(0)
      .describe('Degrees per second added to yaw over the clip; ignored when keys are set.'),
    size: z.number().finite().min(0.05).max(4).default(0.8).describe('Model fit height as a fraction of the canvas height.'),
    color: HexColourSchema.default('#FFFFFF').describe('Base colour as #rrggbb; shading multiplies it.'),
    ambient: z
      .number()
      .finite()
      .min(0)
      .max(1)
      .default(0.35)
      .describe('Ambient light 0..1; the rest comes from a key light above-left of the camera.'),
    wireframe: z.boolean().default(false).describe('Draw triangle edges only.'),
    keys: z
      .array(ModelKeySchema)
      .max(MODEL_KEYS_MAX, { message: `at most ${MODEL_KEYS_MAX} model keyframes` })
      .default([])
      .describe('Rotation keyframes over clip-local seconds; each key overrides the base yaw/pitch/roll.'),
  })
  .strict();

export type ModelLayer = z.infer<typeof ModelLayerSchema>;

/** First problem on a model layer other than the per-field ranges; null when the layer is valid. */
export function modelKeyProblem(model: ModelLayer, duration?: number): string | null {
  let previous = Number.NEGATIVE_INFINITY;
  for (let index = 0; index < model.keys.length; index += 1) {
    const key = model.keys[index]!;
    if (index > 0 && key.at <= previous) return `model keyframe times must be strictly ascending (key ${index} at ${key.at}s).`;
    if (duration !== undefined && key.at > duration + 1e-9) {
      return `model keyframe time ${key.at}s is past the clip's end (${duration}s).`;
    }
    previous = key.at;
  }
  return null;
}

/** True when the model draws the same pixels for the whole clip: no keys and no spin. */
export function modelLayerIsStatic(model: ModelLayer): boolean {
  return model.keys.length === 0 && model.spin === 0;
}

export type ModelRotation = { yaw: number; pitch: number; roll: number };

/** Rotation at clip-local time `at`: keyframes when present, otherwise base + spin. */
export function modelRotationAt(model: ModelLayer, at: number): ModelRotation {
  const keys = model.keys;
  if (keys.length === 0) return { yaw: model.yaw + model.spin * at, pitch: model.pitch, roll: model.roll };
  const atKey = (key: ModelKey): ModelRotation => ({
    yaw: key.yaw ?? model.yaw,
    pitch: key.pitch ?? model.pitch,
    roll: key.roll ?? model.roll,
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
      return {
        yaw: a.yaw + (b.yaw - a.yaw) * u,
        pitch: a.pitch + (b.pitch - a.pitch) * u,
        roll: a.roll + (b.roll - a.roll) * u,
      };
    }
  }
  return atKey(last);
}

/* ------------------------------------------------------------------ parsing */

export type ModelGeometry = {
  /** Vertex positions as x, y, z triples in model space. */
  positions: number[];
  /** Triangle vertex indices (3 per triangle). */
  indices: number[];
  vertices: number;
  triangles: number;
};

/** The model format named by a file path, or null when the extension is not a 3D model. */
export function modelFormatOf(path: string): ModelFormat | null {
  const lower = path.toLowerCase();
  if (lower.endsWith('.obj')) return 'obj';
  if (lower.endsWith('.gltf')) return 'gltf';
  if (lower.endsWith('.glb')) return 'glb';
  return null;
}

function unreadable(message: string, details?: Record<string, unknown>): XuemintError {
  return new XuemintError('MODEL_UNREADABLE', message, details);
}

function parseObj(text: string): ModelGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const lines = text.split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    const tag = parts[0];
    if (tag === 'v') {
      const x = Number(parts[1]);
      const y = Number(parts[2]);
      const z = Number(parts[3]);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        throw unreadable(`OBJ vertex is not numeric: ${line}`, { line });
      }
      positions.push(x, y, z);
    } else if (tag === 'f') {
      const face: number[] = [];
      for (let i = 1; i < parts.length; i += 1) {
        const token = parts[i]!;
        const rawIndex = token.split('/')[0]!;
        const index = Number(rawIndex);
        if (!Number.isInteger(index) || index === 0) throw unreadable(`OBJ face index is invalid: ${token}`, { token });
        const count = positions.length / 3;
        const vertex = index > 0 ? index - 1 : count + index;
        if (vertex < 0 || vertex >= count) throw unreadable(`OBJ face index ${index} is out of range.`, { index });
        face.push(vertex);
      }
      for (let i = 1; i < face.length - 1; i += 1) indices.push(face[0]!, face[i]!, face[i + 1]!);
    }
  }
  return finishGeometry(positions, indices);
}

function finishGeometry(positions: number[], indices: number[]): ModelGeometry {
  const vertices = positions.length / 3;
  const triangles = indices.length / 3;
  if (vertices === 0 || triangles === 0) throw unreadable('The model has no triangles.');
  if (vertices > MODEL_MAX_VERTICES) {
    throw unreadable(`The model has ${vertices} vertices; the limit is ${MODEL_MAX_VERTICES}.`, { vertices });
  }
  if (triangles > MODEL_MAX_TRIANGLES) {
    throw unreadable(`The model has ${triangles} triangles; the limit is ${MODEL_MAX_TRIANGLES}.`, { triangles });
  }
  return { positions, indices, vertices, triangles };
}

type GltfBuffer = { uri?: string; byteLength?: number };
type GltfBufferView = { buffer?: number; byteOffset?: number; byteLength?: number; byteStride?: number };
type GltfAccessor = {
  bufferView?: number;
  byteOffset?: number;
  componentType?: number;
  count?: number;
  type?: string;
};
type GltfPrimitive = { attributes?: Record<string, number>; indices?: number; mode?: number };
type GltfMesh = { primitives?: GltfPrimitive[] };
type GltfNode = {
  mesh?: number;
  children?: number[];
  matrix?: number[];
  translation?: number[];
  rotation?: number[];
  scale?: number[];
};
type GltfScene = { nodes?: number[] };
type GltfDoc = {
  buffers?: GltfBuffer[];
  bufferViews?: GltfBufferView[];
  accessors?: GltfAccessor[];
  meshes?: GltfMesh[];
  nodes?: GltfNode[];
  scenes?: GltfScene[];
  scene?: number;
};

type Mat4 = number[];

function mat4Identity(): Mat4 {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

function mat4Multiply(a: Mat4, b: Mat4): Mat4 {
  const out = new Array<number>(16).fill(0);
  for (let col = 0; col < 4; col += 1) {
    for (let row = 0; row < 4; row += 1) {
      let sum = 0;
      for (let k = 0; k < 4; k += 1) sum += a[k * 4 + row]! * b[col * 4 + k]!;
      out[col * 4 + row] = sum;
    }
  }
  return out;
}

function mat4FromNode(node: GltfNode): Mat4 {
  if (Array.isArray(node.matrix) && node.matrix.length === 16) return node.matrix.slice();
  const [tx, ty, tz] = node.translation ?? [0, 0, 0];
  const [qx, qy, qz, qw] = node.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = node.scale ?? [1, 1, 1];
  const x2 = qx! + qx!;
  const y2 = qy! + qy!;
  const z2 = qz! + qz!;
  const xx = qx! * x2;
  const xy = qx! * y2;
  const xz = qx! * z2;
  const yy = qy! * y2;
  const yz = qy! * z2;
  const zz = qz! * z2;
  const wx = qw! * x2;
  const wy = qw! * y2;
  const wz = qw! * z2;
  return [
    (1 - (yy + zz)) * sx!,
    (xy + wz) * sx!,
    (xz - wy) * sx!,
    0,
    (xy - wz) * sy!,
    (1 - (xx + zz)) * sy!,
    (yz + wx) * sy!,
    0,
    (xz + wy) * sz!,
    (yz - wx) * sz!,
    (1 - (xx + yy)) * sz!,
    0,
    tx!,
    ty!,
    tz!,
    1,
  ];
}

function decodeDataUri(uri: string): Uint8Array {
  const comma = uri.indexOf(',');
  if (comma < 0) throw unreadable('glTF data URI is malformed.');
  const meta = uri.slice(0, comma);
  if (!meta.includes(';base64')) throw unreadable('glTF data URI must be base64 encoded.');
  const binary = atob(uri.slice(comma + 1));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

function glbChunks(buffer: Uint8Array): { json: string; bin: Uint8Array | null } {
  if (buffer.byteLength < 12) throw unreadable('GLB file is too short.');
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  if (view.getUint32(0, true) !== 0x46546c67) throw unreadable('Not a GLB file (bad magic).');
  const version = view.getUint32(4, true);
  if (version !== 2) throw unreadable(`Unsupported GLB version ${version}; glTF 2.0 is required.`);
  let offset = 12;
  let json: string | null = null;
  let bin: Uint8Array | null = null;
  while (offset + 8 <= buffer.byteLength) {
    const length = view.getUint32(offset, true);
    const type = view.getUint32(offset + 4, true);
    const start = offset + 8;
    const end = start + length;
    if (end > buffer.byteLength) throw unreadable('GLB chunk runs past the end of the file.');
    if (type === 0x4e4f534a) json = new TextDecoder().decode(buffer.subarray(start, end));
    else if (type === 0x004e4942) bin = buffer.subarray(start, end);
    offset = end;
  }
  if (json === null) throw unreadable('GLB file has no JSON chunk.');
  return { json, bin };
}

const COMPONENT_SIZES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };

function readAccessor(doc: GltfDoc, buffers: Uint8Array[], index: number): { values: number[]; components: number } {
  const accessor = doc.accessors?.[index];
  if (accessor === undefined) throw unreadable(`glTF accessor ${index} is missing.`, { index });
  const count = accessor.count ?? 0;
  const type = accessor.type ?? 'SCALAR';
  const components = type === 'VEC3' ? 3 : type === 'VEC2' ? 2 : type === 'VEC4' ? 4 : 1;
  const componentType = accessor.componentType ?? 5126;
  const size = COMPONENT_SIZES[componentType];
  if (size === undefined) throw unreadable(`glTF accessor ${index} has an unsupported component type ${componentType}.`, { index });
  const view = accessor.bufferView === undefined ? undefined : doc.bufferViews?.[accessor.bufferView];
  const buffer = view === undefined ? undefined : buffers[view.buffer ?? 0];
  if (view === undefined || buffer === undefined) throw unreadable(`glTF accessor ${index} has no buffer view.`, { index });
  const stride = view.byteStride ?? size * components;
  const base = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const data = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const values: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const at = base + i * stride;
    if (at + size * components > buffer.byteLength) {
      throw unreadable(`glTF accessor ${index} reads past the end of its buffer.`, { index });
    }
    for (let c = 0; c < components; c += 1) {
      const o = at + c * size;
      let value: number;
      if (componentType === 5126) value = data.getFloat32(o, true);
      else if (componentType === 5123) value = data.getUint16(o, true);
      else if (componentType === 5125) value = data.getUint32(o, true);
      else if (componentType === 5121) value = data.getUint8(o);
      else if (componentType === 5122) value = data.getInt16(o, true);
      else value = data.getInt8(o);
      values.push(value);
    }
  }
  return { values, components };
}

function parseGltf(buffer: Uint8Array, format: 'gltf' | 'glb'): ModelGeometry {
  let json: string;
  let bin: Uint8Array | null = null;
  if (format === 'glb') {
    const chunks = glbChunks(buffer);
    json = chunks.json;
    bin = chunks.bin;
  } else {
    json = new TextDecoder().decode(buffer);
  }
  let doc: GltfDoc;
  try {
    doc = JSON.parse(json) as GltfDoc;
  } catch {
    throw unreadable('glTF JSON is malformed.');
  }
  const buffers = (doc.buffers ?? []).map((entry, index) => {
    if (entry.uri === undefined) {
      if (index === 0 && bin !== null) return bin;
      throw unreadable('glTF buffer has no uri and no GLB binary chunk.');
    }
    if (entry.uri.startsWith('data:')) return decodeDataUri(entry.uri);
    throw unreadable(`glTF references external buffer "${entry.uri}"; export the model as .glb or embed the buffer.`, {
      uri: entry.uri,
    });
  });
  const positions: number[] = [];
  const indices: number[] = [];
  const nodes = doc.nodes ?? [];
  const sceneNodes = doc.scenes?.[doc.scene ?? 0]?.nodes ?? (doc.scenes === undefined ? nodes.map((_, i) => i) : []);
  const visited = new Set<number>();
  const visit = (nodeIndex: number, parent: Mat4): void => {
    if (visited.has(nodeIndex)) return;
    visited.add(nodeIndex);
    const node = nodes[nodeIndex];
    if (node === undefined) return;
    const world = mat4Multiply(parent, mat4FromNode(node));
    if (node.mesh !== undefined) {
      const mesh = doc.meshes?.[node.mesh];
      for (const primitive of mesh?.primitives ?? []) {
        const mode = primitive.mode ?? 4;
        if (mode !== 4) continue;
        const positionIndex = primitive.attributes?.POSITION;
        if (positionIndex === undefined) continue;
        const position = readAccessor(doc, buffers, positionIndex);
        const base = positions.length / 3;
        for (let i = 0; i < position.values.length; i += 3) {
          const x = position.values[i]!;
          const y = position.values[i + 1]!;
          const z = position.values[i + 2]!;
          positions.push(
            world[0]! * x + world[4]! * y + world[8]! * z + world[12]!,
            world[1]! * x + world[5]! * y + world[9]! * z + world[13]!,
            world[2]! * x + world[6]! * y + world[10]! * z + world[14]!,
          );
        }
        if (primitive.indices === undefined) {
          for (let i = 0; i + 2 < position.values.length / 3; i += 3) indices.push(base + i, base + i + 1, base + i + 2);
        } else {
          const index = readAccessor(doc, buffers, primitive.indices);
          for (let i = 0; i + 2 < index.values.length; i += 3) {
            indices.push(base + index.values[i]!, base + index.values[i + 1]!, base + index.values[i + 2]!);
          }
        }
      }
    }
    for (const child of node.children ?? []) visit(child, world);
  };
  for (const nodeIndex of sceneNodes) visit(nodeIndex, mat4Identity());
  return finishGeometry(positions, indices);
}

/** Parse a model file (`.obj`, `.gltf` or `.glb`) into triangle geometry. */
export function parseModel(buffer: Uint8Array, format: ModelFormat): ModelGeometry {
  if (format === 'obj') return parseObj(new TextDecoder().decode(buffer));
  return parseGltf(buffer, format);
}

/* --------------------------------------------------------------- rasteriser */

export type ModelRaster = { data: Uint8ClampedArray; width: number; height: number };

/** Supersampling factor: the model renders at 2x and box-filters down for smoother edges. */
export const MODEL_SUPERSAMPLE = 2;

/** Camera distance from the model centre in bounding-sphere radii. */
const MODEL_CAMERA_Z = 3.2;

/** Key light direction (from the surface toward the light), normalised. */
const LIGHT_RAW: [number, number, number] = [-0.35, 0.55, 0.76];
const LIGHT_LEN = Math.hypot(LIGHT_RAW[0], LIGHT_RAW[1], LIGHT_RAW[2]);
const LIGHT: [number, number, number] = [LIGHT_RAW[0] / LIGHT_LEN, LIGHT_RAW[1] / LIGHT_LEN, LIGHT_RAW[2] / LIGHT_LEN];

type Bounds = { cx: number; cy: number; cz: number; radius: number };

function geometryBounds(geometry: ModelGeometry): Bounds {
  const pos = geometry.positions;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i]!;
    const y = pos[i + 1]!;
    const z = pos[i + 2]!;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const cz = (minZ + maxZ) / 2;
  let radius = 0;
  for (let i = 0; i < pos.length; i += 3) {
    const d = Math.hypot(pos[i]! - cx, pos[i + 1]! - cy, pos[i + 2]! - cz);
    if (d > radius) radius = d;
  }
  return { cx, cy, cz, radius: radius > 0 ? radius : 1 };
}

/**
 * Rasterise one frame of a model layer to straight-alpha RGBA at `width` x `height`: the model is
 * rotated by `modelRotationAt`, normalised to its bounding sphere, projected through a pinhole
 * camera on the +z axis, shaded with flat Lambert lighting (ambient + key light) and drawn with a
 * z-buffer. `wireframe` draws the triangle edges instead of filled faces.
 */
export function rasterizeModelLayer(
  model: ModelLayer,
  geometry: ModelGeometry,
  at: number,
  width: number,
  height: number,
): ModelRaster {
  const out = new Uint8ClampedArray(width * height * 4);
  if (width <= 0 || height <= 0 || geometry.triangles === 0) return { data: out, width, height };
  const ss = MODEL_SUPERSAMPLE;
  const w = width * ss;
  const h = height * ss;
  const color = new Uint8ClampedArray(w * h * 4);
  const depth = new Float32Array(w * h);
  const rotation = modelRotationAt(model, at);
  const [baseR, baseG, baseB] = parseHex(model.color);
  const bounds = geometryBounds(geometry);
  const yaw = (rotation.yaw * Math.PI) / 180;
  const pitch = (rotation.pitch * Math.PI) / 180;
  const roll = (rotation.roll * Math.PI) / 180;
  const cyw = Math.cos(yaw);
  const syw = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);
  const m00 = cr * cyw - sr * sp * syw;
  const m01 = -sr * cp;
  const m02 = cr * syw + sr * sp * cyw;
  const m10 = sr * cyw + cr * sp * syw;
  const m11 = cr * cp;
  const m12 = sr * syw - cr * sp * cyw;
  const m20 = -cp * syw;
  const m21 = sp;
  const m22 = cp * cyw;
  const focal = 1.6 * model.size * h;
  const halfW = w / 2;
  const halfH = h / 2;
  const pos = geometry.positions;
  const idx = geometry.indices;
  const ambient = model.ambient;
  const wire = model.wireframe;

  const project = (vertex: number): { x: number; y: number; inv: number; wx: number; wy: number; wz: number } => {
    const o = vertex * 3;
    const nx = (pos[o]! - bounds.cx) / bounds.radius;
    const ny = (pos[o + 1]! - bounds.cy) / bounds.radius;
    const nz = (pos[o + 2]! - bounds.cz) / bounds.radius;
    const wx = m00 * nx + m01 * ny + m02 * nz;
    const wy = m10 * nx + m11 * ny + m12 * nz;
    const wz = m20 * nx + m21 * ny + m22 * nz;
    const inv = 1 / (MODEL_CAMERA_Z - wz);
    return { x: halfW + wx * focal * inv, y: halfH - wy * focal * inv, inv, wx, wy, wz };
  };

  const plot = (px: number, py: number, r: number, g: number, b: number, inv: number, testDepth: boolean): void => {
    if (px < 0 || py < 0 || px >= w || py >= h) return;
    const index = py * w + px;
    if (testDepth && inv <= depth[index]!) return;
    if (testDepth) depth[index] = inv;
    const c = index * 4;
    color[c] = r;
    color[c + 1] = g;
    color[c + 2] = b;
    color[c + 3] = 255;
  };

  const line = (
    x0: number,
    y0: number,
    inv0: number,
    x1: number,
    y1: number,
    inv1: number,
    r: number,
    g: number,
    b: number,
  ): void => {
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
    for (let i = 0; i <= steps; i += 1) {
      const u = i / steps;
      const px = Math.round(x0 + (x1 - x0) * u);
      const py = Math.round(y0 + (y1 - y0) * u);
      const inv = inv0 + (inv1 - inv0) * u;
      /* A 2x2 supersampled block: one output pixel wide, so the line survives the box filter. */
      plot(px, py, r, g, b, inv, false);
      plot(px + 1, py, r, g, b, inv, false);
      plot(px, py + 1, r, g, b, inv, false);
      plot(px + 1, py + 1, r, g, b, inv, false);
    }
  };

  for (let t = 0; t < idx.length; t += 3) {
    const a = project(idx[t]!);
    const b = project(idx[t + 1]!);
    const c = project(idx[t + 2]!);
    const e1x = b.wx - a.wx;
    const e1y = b.wy - a.wy;
    const e1z = b.wz - a.wz;
    const e2x = c.wx - a.wx;
    const e2y = c.wy - a.wy;
    const e2z = c.wz - a.wz;
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const nlen = Math.hypot(nx, ny, nz);
    if (nlen < 1e-12) continue;
    nx /= nlen;
    ny /= nlen;
    nz /= nlen;
    const viewX = -(a.wx + b.wx + c.wx) / 3;
    const viewY = -(a.wy + b.wy + c.wy) / 3;
    const viewZ = MODEL_CAMERA_Z - (a.wz + b.wz + c.wz) / 3;
    if (nx * viewX + ny * viewY + nz * viewZ < 0) {
      nx = -nx;
      ny = -ny;
      nz = -nz;
    }
    const diffuse = Math.max(0, nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]);
    const shade = ambient + (1 - ambient) * diffuse;
    const r = Math.round(baseR * shade);
    const g = Math.round(baseG * shade);
    const bl = Math.round(baseB * shade);
    if (wire) {
      const wr = Math.round(baseR * (0.45 + 0.55 * shade));
      const wg = Math.round(baseG * (0.45 + 0.55 * shade));
      const wb = Math.round(baseB * (0.45 + 0.55 * shade));
      line(a.x, a.y, a.inv, b.x, b.y, b.inv, wr, wg, wb);
      line(b.x, b.y, b.inv, c.x, c.y, c.inv, wr, wg, wb);
      line(c.x, c.y, c.inv, a.x, a.y, a.inv, wr, wg, wb);
      continue;
    }
    const denom = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
    if (Math.abs(denom) < 1e-9) continue;
    const minX = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x)));
    const maxX = Math.min(w - 1, Math.ceil(Math.max(a.x, b.x, c.x)));
    const minY = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y)));
    const maxY = Math.min(h - 1, Math.ceil(Math.max(a.y, b.y, c.y)));
    for (let py = minY; py <= maxY; py += 1) {
      const y = py + 0.5;
      for (let px = minX; px <= maxX; px += 1) {
        const x = px + 0.5;
        const w0 = ((b.y - c.y) * (x - c.x) + (c.x - b.x) * (y - c.y)) / denom;
        const w1 = ((c.y - a.y) * (x - c.x) + (a.x - c.x) * (y - c.y)) / denom;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const inv = w0 * a.inv + w1 * b.inv + w2 * c.inv;
        plot(px, py, r, g, bl, inv, true);
      }
    }
  }

  /* Box-filter the supersampled buffer down to the output size (premultiplied average). */
  const area = ss * ss;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let sa = 0;
      for (let dy = 0; dy < ss; dy += 1) {
        for (let dx = 0; dx < ss; dx += 1) {
          const c = ((y * ss + dy) * w + (x * ss + dx)) * 4;
          const alpha = color[c + 3]!;
          if (alpha === 0) continue;
          sr += color[c]! * alpha;
          sg += color[c + 1]! * alpha;
          sb += color[c + 2]! * alpha;
          sa += alpha;
        }
      }
      if (sa === 0) continue;
      const o = (y * width + x) * 4;
      out[o] = Math.round(sr / sa);
      out[o + 1] = Math.round(sg / sa);
      out[o + 2] = Math.round(sb / sa);
      out[o + 3] = Math.round(sa / area);
    }
  }
  return { data: out, width, height };
}
