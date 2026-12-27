import { describe, expect, it } from 'vitest';
import {
  MODEL_KEYS_MAX,
  ModelLayerSchema,
  SCHEMA_VERSION,
  modelFormatOf,
  modelKeyProblem,
  modelLayerIsStatic,
  modelRotationAt,
  parseModel,
  parseProject,
  rasterizeModelLayer,
  type ModelGeometry,
  type ModelLayer,
} from '../src/index.js';

const CUBE_OBJ = `# unit cube
v -1 -1 -1
v 1 -1 -1
v 1 1 -1
v -1 1 -1
v -1 -1 1
v 1 -1 1
v 1 1 1
v -1 1 1
f 1 4 3 2
f 5 6 7 8
f 1 2 6 5
f 2 3 7 6
f 3 4 8 7
f 4 1 5 8
`;

const TRIANGLE_OBJ = `v 0 0 0
v 1 0 0
v 0 1 0
f 1 2 3
`;

function baseDoc(extra: Record<string, unknown> = {}) {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: 'prj_abc12345',
    name: 'Demo',
    width: 640,
    height: 360,
    fps: 30,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [{ id: 'ast_m1', kind: 'model', path: 'assets/ast_m1.obj', duration: null, width: null, height: null }],
    tracks: [],
    ...extra,
  };
}

function clipDoc(clip: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  return baseDoc({
    ...extra,
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [{ id: 'clp_a', assetId: 'ast_m1', start: 0, duration: 4, in: 0, model: {}, ...clip }],
      },
    ],
  });
}

function model(patch: Partial<ModelLayer> = {}): ModelLayer {
  return { ...ModelLayerSchema.parse({}), ...patch };
}

/** Build a minimal GLB: one triangle with a float32 POSITION accessor and uint16 indices. */
function makeGlb(options: { translation?: number[]; scale?: number[]; externalUri?: string } = {}): Uint8Array {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const indices = new Uint16Array([0, 1, 2]);
  const positionBytes = new Uint8Array(positions.buffer);
  const indexBytes = new Uint8Array(indices.buffer);
  const indexOffset = positionBytes.length;
  const bin = new Uint8Array(indexOffset + indexBytes.length);
  bin.set(positionBytes, 0);
  bin.set(indexBytes, indexOffset);
  const doc = {
    asset: { version: '2.0' },
    buffers: [options.externalUri === undefined ? { byteLength: bin.length } : { byteLength: bin.length, uri: options.externalUri }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: positionBytes.length },
      { buffer: 0, byteOffset: indexOffset, byteLength: indexBytes.length },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    nodes: [
      {
        mesh: 0,
        ...(options.translation === undefined ? {} : { translation: options.translation }),
        ...(options.scale === undefined ? {} : { scale: options.scale }),
      },
    ],
    scenes: [{ nodes: [0] }],
    scene: 0,
  };
  const jsonBytes = new TextEncoder().encode(JSON.stringify(doc));
  const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
  const binPad = (4 - (bin.length % 4)) % 4;
  const jsonLength = jsonBytes.length + jsonPad;
  const binLength = bin.length + binPad;
  const total = 12 + 8 + jsonLength + 8 + binLength;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonLength, true);
  view.setUint32(16, 0x4e4f534a, true);
  out.set(jsonBytes, 20);
  for (let i = 0; i < jsonPad; i += 1) out[20 + jsonBytes.length + i] = 0x20;
  const binStart = 20 + jsonLength;
  view.setUint32(binStart, binLength, true);
  view.setUint32(binStart + 4, 0x004e4942, true);
  out.set(bin, binStart + 8);
  return out;
}

function makeGltfDataUri(): Uint8Array {
  const positions = new Float32Array([0, 0, 0, 2, 0, 0, 0, 2, 0]);
  const bytes = new Uint8Array(positions.buffer);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const doc = {
    asset: { version: '2.0' },
    buffers: [{ byteLength: bytes.length, uri: `data:application/octet-stream;base64,${btoa(binary)}` }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bytes.length }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
  };
  return new TextEncoder().encode(JSON.stringify(doc));
}

function opaqueCount(raster: { data: Uint8ClampedArray }): number {
  let count = 0;
  for (let i = 3; i < raster.data.length; i += 4) if (raster.data[i]! > 0) count += 1;
  return count;
}

function pixel(raster: { data: Uint8ClampedArray; width: number }, x: number, y: number): number[] {
  const o = (y * raster.width + x) * 4;
  return [raster.data[o]!, raster.data[o + 1]!, raster.data[o + 2]!, raster.data[o + 3]!];
}

describe('model formats and parsing (A34)', () => {
  it('names the model format from the file extension', () => {
    expect(modelFormatOf('cube.obj')).toBe('obj');
    expect(modelFormatOf('C:/models/Logo.GLTF')).toBe('gltf');
    expect(modelFormatOf('scene.glb')).toBe('glb');
    expect(modelFormatOf('clip.mp4')).toBeNull();
    expect(modelFormatOf('model')).toBeNull();
  });

  it('parses an OBJ cube, triangulating quads', () => {
    const geometry = parseModel(new TextEncoder().encode(CUBE_OBJ), 'obj');
    expect(geometry.vertices).toBe(8);
    expect(geometry.triangles).toBe(12);
    expect(geometry.positions.slice(0, 3)).toEqual([-1, -1, -1]);
    expect(geometry.indices.slice(0, 6)).toEqual([0, 3, 2, 0, 2, 1]);
  });

  it('parses OBJ negative indices, comments and face tokens with slashes', () => {
    const text = `# tri\nv 0 0 0\nv 1 0 0\nv 0 1 0\nvt 0 0\nvn 0 0 1\nf -3/1/1 -2/1/1 -1/1/1\n`;
    const geometry = parseModel(new TextEncoder().encode(text), 'obj');
    expect(geometry.triangles).toBe(1);
    expect(geometry.indices).toEqual([0, 1, 2]);
  });

  it('refuses unreadable OBJ files', () => {
    expect(() => parseModel(new TextEncoder().encode('v 0 0 0\n'), 'obj')).toThrow(/no triangles/i);
    expect(() => parseModel(new TextEncoder().encode('v a b c\nf 1 2 3\n'), 'obj')).toThrow(/not numeric/i);
    expect(() => parseModel(new TextEncoder().encode('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 9\n'), 'obj')).toThrow(/out of range/i);
    expect(() => parseModel(new TextEncoder().encode('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 0\n'), 'obj')).toThrow(/invalid/i);
  });

  it('parses a GLB triangle and applies node translation and scale', () => {
    const plain = parseModel(makeGlb(), 'glb');
    expect(plain.triangles).toBe(1);
    expect(plain.positions).toEqual([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const moved = parseModel(makeGlb({ translation: [10, 20, 30], scale: [2, 2, 2] }), 'glb');
    expect(moved.positions).toEqual([10, 20, 30, 12, 20, 30, 10, 22, 30]);
  });

  it('parses a glTF with an embedded data URI buffer', () => {
    const geometry = parseModel(makeGltfDataUri(), 'gltf');
    expect(geometry.triangles).toBe(1);
    expect(geometry.positions).toEqual([0, 0, 0, 2, 0, 0, 0, 2, 0]);
  });

  it('refuses external glTF buffers, bad GLB containers and empty meshes', () => {
    expect(() => parseModel(makeGlb({ externalUri: 'cube.bin' }), 'glb')).toThrow(/external buffer/i);
    expect(() => parseModel(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), 'glb')).toThrow(/bad magic/i);
    expect(() => parseModel(new TextEncoder().encode('{not json'), 'gltf')).toThrow(/malformed/i);
    const empty = { asset: { version: '2.0' }, meshes: [{ primitives: [{ attributes: {}, mode: 1 }] }], nodes: [{ mesh: 0 }] };
    expect(() => parseModel(new TextEncoder().encode(JSON.stringify(empty)), 'gltf')).toThrow(/no triangles/i);
  });
});

describe('model layer schema and rotation (A34)', () => {
  it('defaults a model layer and refuses out-of-range fields', () => {
    const parsed = ModelLayerSchema.parse({});
    expect(parsed).toEqual({ yaw: 0, pitch: 0, roll: 0, spin: 0, size: 0.8, color: '#ffffff', ambient: 0.35, wireframe: false, keys: [] });
    expect(ModelLayerSchema.safeParse({ yaw: 400 }).success).toBe(false);
    expect(ModelLayerSchema.safeParse({ pitch: 200 }).success).toBe(false);
    expect(ModelLayerSchema.safeParse({ size: 0.01 }).success).toBe(false);
    expect(ModelLayerSchema.safeParse({ ambient: 2 }).success).toBe(false);
    expect(ModelLayerSchema.safeParse({ color: 'white' }).success).toBe(false);
    expect(ModelLayerSchema.safeParse({ spin: 900 }).success).toBe(false);
    const keys = Array.from({ length: MODEL_KEYS_MAX + 1 }, (_, i) => ({ at: i }));
    expect(ModelLayerSchema.safeParse({ keys }).success).toBe(false);
  });

  it('checks keyframe order and clip bounds', () => {
    expect(modelKeyProblem(model())).toBeNull();
    expect(modelKeyProblem(model({ keys: [{ at: 0, ease: 'linear' }, { at: 1, ease: 'linear' }] }), 4)).toBeNull();
    expect(modelKeyProblem(model({ keys: [{ at: 1, ease: 'linear' }, { at: 1, ease: 'linear' }] }))).toMatch(/strictly ascending/);
    expect(modelKeyProblem(model({ keys: [{ at: 5, ease: 'linear' }] }), 4)).toMatch(/past the clip's end/);
  });

  it('rotates by base + spin without keys and interpolates keys with ease', () => {
    expect(modelRotationAt(model({ yaw: 10, spin: 90 }), 2)).toEqual({ yaw: 190, pitch: 0, roll: 0 });
    const keyed = model({
      yaw: 5,
      pitch: 10,
      keys: [
        { at: 0, yaw: 0, ease: 'linear' },
        { at: 2, yaw: 180, ease: 'linear' },
        { at: 4, yaw: 360, ease: 'hold' },
      ],
    });
    expect(modelRotationAt(keyed, 0)).toEqual({ yaw: 0, pitch: 10, roll: 0 });
    expect(modelRotationAt(keyed, 1)).toEqual({ yaw: 90, pitch: 10, roll: 0 });
    expect(modelRotationAt(keyed, 3)).toEqual({ yaw: 180, pitch: 10, roll: 0 });
    expect(modelRotationAt(keyed, 9)).toEqual({ yaw: 360, pitch: 10, roll: 0 });
    const eased = model({ keys: [{ at: 0, yaw: 0, ease: 'linear' }, { at: 2, yaw: 100, ease: 'ease-in' }] });
    expect(modelRotationAt(eased, 1).yaw).toBeCloseTo(25, 6);
  });

  it('knows when a model layer is static', () => {
    expect(modelLayerIsStatic(model())).toBe(true);
    expect(modelLayerIsStatic(model({ spin: 30 }))).toBe(false);
    expect(modelLayerIsStatic(model({ keys: [{ at: 0, ease: 'linear' }] }))).toBe(false);
  });
});

describe('model rasteriser (A34)', () => {
  const cube = parseModel(new TextEncoder().encode(CUBE_OBJ), 'obj');
  const W = 160;
  const H = 90;

  it('draws an opaque cube on a transparent canvas, centred', () => {
    const raster = rasterizeModelLayer(model({ size: 0.8 }), cube, 0, W, H);
    expect(raster.width).toBe(W);
    expect(raster.height).toBe(H);
    expect(pixel(raster, 0, 0)[3]).toBe(0);
    const centre = pixel(raster, W / 2, H / 2);
    expect(centre[3]).toBe(255);
    expect(centre[0]).toBeGreaterThan(150);
    let minX = W;
    let maxX = 0;
    let minY = H;
    let maxY = 0;
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        if (pixel(raster, x, y)[3] === 0) continue;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    expect(Math.abs((minX + maxX) / 2 - W / 2)).toBeLessThanOrEqual(1);
    expect(Math.abs((minY + maxY) / 2 - H / 2)).toBeLessThanOrEqual(1);
    expect(maxX - minX).toBeGreaterThan(30);
  });

  it('shades the top face brighter than the front face under the key light and tints by colour', () => {
    const raster = rasterizeModelLayer(model({ size: 0.8, pitch: 25 }), cube, 0, W, H);
    const front = pixel(raster, W / 2, H / 2 + 8);
    const top = pixel(raster, W / 2, H / 2 - 20);
    expect(top[3]).toBe(255);
    expect(front[3]).toBe(255);
    expect(top[0]).toBeGreaterThan(front[0]);
    const red = rasterizeModelLayer(model({ size: 0.8, color: '#FF0000' }), cube, 0, W, H);
    const redCentre = pixel(red, W / 2, H / 2);
    expect(redCentre[0]).toBeGreaterThan(150);
    expect(redCentre[1]).toBe(0);
    expect(redCentre[2]).toBe(0);
  });

  it('changes the silhouette when the model rotates', () => {
    const front = rasterizeModelLayer(model({ size: 0.8 }), cube, 0, W, H);
    const turned = rasterizeModelLayer(model({ size: 0.8, yaw: 45 }), cube, 0, W, H);
    const spun = rasterizeModelLayer(model({ size: 0.8, spin: 45 }), cube, 1, W, H);
    expect(opaqueCount(turned)).not.toBe(opaqueCount(front));
    expect(opaqueCount(spun)).toBe(opaqueCount(turned));
    const keyed = rasterizeModelLayer(model({ size: 0.8, keys: [{ at: 0, yaw: 0, ease: 'linear' }, { at: 1, yaw: 45, ease: 'linear' }] }), cube, 1, W, H);
    expect(opaqueCount(keyed)).toBe(opaqueCount(turned));
  });

  it('draws a wireframe with fewer pixels than the filled faces', () => {
    const filled = rasterizeModelLayer(model({ size: 0.8 }), cube, 0, W, H);
    const wire = rasterizeModelLayer(model({ size: 0.8, wireframe: true }), cube, 0, W, H);
    expect(opaqueCount(wire)).toBeGreaterThan(0);
    expect(opaqueCount(wire)).toBeLessThan(opaqueCount(filled) / 2);
  });

  it('keeps the nearer triangle in front with the z-buffer', () => {
    /* A near triangle tilted away from the key light overlaps a far triangle facing the camera. */
    const geometry: ModelGeometry = {
      positions: [-0.1, -0.6, 1, 0.9, -0.6, 0.2, -0.1, 0.6, 0.2, -1, -1, -0.5, 1, -1, -0.5, 0, 1, -0.5],
      indices: [0, 1, 2, 3, 4, 5],
      vertices: 6,
      triangles: 2,
    };
    const raster = rasterizeModelLayer(model({ size: 0.8, ambient: 0.2 }), geometry, 0, W, H);
    const centre = pixel(raster, W / 2, H / 2);
    expect(centre[3]).toBe(255);
    /* The far triangle alone would be about 0.2 + 0.8 * 0.76 = 0.81 -> ~206; the near one is darker. */
    expect(centre[0]).toBeLessThan(190);
    expect(centre[0]).toBeGreaterThan(120);
  });

  it('returns an empty raster for an empty geometry or zero canvas', () => {
    const empty: ModelGeometry = { positions: [], indices: [], vertices: 0, triangles: 0 };
    const raster = rasterizeModelLayer(model(), empty, 0, 8, 8);
    expect(opaqueCount(raster)).toBe(0);
    const zero = rasterizeModelLayer(model(), cube, 0, 0, 0);
    expect(zero.data.length).toBe(0);
  });
});

describe('model clip schema (A34)', () => {
  it('accepts a model clip with a model asset and defaults the layer', () => {
    const project = parseProject(clipDoc());
    const clip = project.tracks[0]!.clips[0]!;
    expect(clip.model).not.toBeNull();
    expect(clip.model!.yaw).toBe(0);
    expect(clip.model!.size).toBe(0.8);
    expect(project.assets[0]!.kind).toBe('model');
  });

  it('refuses a model layer without an asset, with text or a shape, or on an audio track', () => {
    expect(() => parseProject(clipDoc({ assetId: null }))).toThrow(/model asset/i);
    expect(() => parseProject(clipDoc({ text: { value: 'hi' } }))).toThrow(/either a text layer or a model layer/i);
    expect(() => parseProject(clipDoc({ shape: { shapes: [{ kind: 'rect', center: { x: 0.5, y: 0.5 }, size: { w: 0.2, h: 0.2 } }] } }))).toThrow(/either a shape layer or a model layer/i);
    expect(() =>
      parseProject(
        baseDoc({
          tracks: [{ id: 'trk_a1', kind: 'audio', clips: [{ id: 'clp_a', assetId: 'ast_m1', start: 0, duration: 4, model: {} }] }],
        }),
      ),
    ).toThrow(/model layer and can only sit on a video track/i);
  });

  it('refuses model layers on adjustment layers, null objects and composition clips', () => {
    expect(() => parseProject(clipDoc({ adjustment: true, model: {} }))).toThrow(/adjustment layer has no model/i);
    expect(() => parseProject(clipDoc({ nullObject: true, model: {} }))).toThrow(/null object has no model/i);
    expect(() =>
      parseProject(
        baseDoc({
          compositions: [{ id: 'cmp_1', name: 'Comp', tracks: [] }],
          tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_a', compId: 'cmp_1', start: 0, duration: 2, model: {} }] }],
        }),
      ),
    ).toThrow(/composition clip has no model layer/i);
  });

  it('refuses model keys past the clip end and non-ascending keys', () => {
    expect(() => parseProject(clipDoc({ model: { keys: [{ at: 9, yaw: 90 }] } }))).toThrow(/past the clip's end/i);
    expect(() => parseProject(clipDoc({ model: { keys: [{ at: 2 }, { at: 1 }] } }))).toThrow(/strictly ascending/i);
  });

  it('refuses media-only fields on a model layer', () => {
    expect(() => parseProject(clipDoc({ in: 1 }))).toThrow(/in stays 0/i);
    expect(() => parseProject(clipDoc({ speed: 2 }))).toThrow(/speed stays 1/i);
    expect(() => parseProject(clipDoc({ volume: 0.5 }))).toThrow(/sound controls are for media clips/i);
  });
});
