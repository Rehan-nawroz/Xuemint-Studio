import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject } from '@xuemint/schema';
import {
  faceLandmarks,
  fetchModel,
  isolateSubject,
  loadOnnxModel,
  loadPresetModel,
  modelFromBytes,
  modelMatte,
  MODEL_PRESETS,
  parseOnnx,
  runOnnx,
  tensor,
  type SubjectFrame,
} from '../src/index.js';
import { encodePng } from '../src/sticker-art.js';

/* ---- Minimal ONNX protobuf writer for synthetic test models ---- */

function varint(value: number): number[] {
  if (value < 0) {
    let big = BigInt(value) + (1n << 64n);
    const out: number[] = [];
    while (big > 0x7fn) {
      out.push(Number(big & 0x7fn) | 0x80);
      big >>= 7n;
    }
    out.push(Number(big));
    return out;
  }
  const out: number[] = [];
  let v = value >>> 0;
  while (v > 0x7f) {
    out.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  out.push(v);
  return out;
}

function tag(field: number, wire: number): number[] {
  return varint(field * 8 + wire);
}

function bytesField(field: number, bytes: number[]): number[] {
  return [...tag(field, 2), ...varint(bytes.length), ...bytes];
}

function stringField(field: number, text: string): number[] {
  return bytesField(field, [...text].map((c) => c.charCodeAt(0)));
}

function varintField(field: number, value: number): number[] {
  return [...tag(field, 0), ...varint(value)];
}

function floatField(field: number, value: number): number[] {
  const buf = new ArrayBuffer(4);
  new DataView(buf).setFloat32(0, value, true);
  return [...tag(field, 5), ...new Uint8Array(buf)];
}

function packedFloats(field: number, values: number[]): number[] {
  const bytes: number[] = [];
  for (const value of values) {
    const buf = new ArrayBuffer(4);
    new DataView(buf).setFloat32(0, value, true);
    bytes.push(...new Uint8Array(buf));
  }
  return bytesField(field, bytes);
}

function packedInts(field: number, values: number[]): number[] {
  return bytesField(field, values.flatMap((value) => varint(value)));
}

function tensorProto(name: string, dims: number[], data: number[]): number[] {
  return [...dims.flatMap((dim) => varintField(1, dim)), ...varintField(2, 1), ...stringField(8, name), ...packedFloats(4, data)];
}

function attrTensor(name: string, tensorBytes: number[]): number[] {
  return [...stringField(1, name), ...bytesField(5, tensorBytes), ...varintField(20, 4)];
}

function attrInts(name: string, values: number[]): number[] {
  return [...stringField(1, name), ...packedInts(8, values), ...varintField(20, 7)];
}

function attrInt(name: string, value: number): number[] {
  return [...stringField(1, name), ...varintField(3, value), ...varintField(20, 2)];
}

function attrFloat(name: string, value: number): number[] {
  return [...stringField(1, name), ...floatField(2, value), ...varintField(20, 1)];
}

function attrString(name: string, value: string): number[] {
  return [...stringField(1, name), ...stringField(4, value), ...varintField(20, 3)];
}

function node(opType: string, inputs: string[], outputs: string[], attrs: number[][] = [], name = ''): number[] {
  return [
    ...inputs.flatMap((input) => stringField(1, input)),
    ...outputs.flatMap((output) => stringField(2, output)),
    ...(name === '' ? [] : stringField(3, name)),
    ...stringField(4, opType),
    ...attrs.flatMap((attr) => bytesField(5, attr)),
  ];
}

function valueInfo(name: string, dims: number[]): number[] {
  const shape = dims.flatMap((dim) => bytesField(1, varintField(1, dim)));
  const tensorType = [...varintField(1, 1), ...bytesField(2, shape)];
  return [...stringField(1, name), ...bytesField(2, bytesField(1, tensorType))];
}

function model(nodes: number[][], initializers: number[][], inputs: Array<[string, number[]]>, outputs: Array<[string, number[]]>): Uint8Array {
  const graph = [
    ...nodes.flatMap((n) => bytesField(1, n)),
    ...stringField(2, 'test'),
    ...initializers.flatMap((init) => bytesField(5, init)),
    ...inputs.flatMap(([name, dims]) => bytesField(11, valueInfo(name, dims))),
    ...outputs.flatMap(([name, dims]) => bytesField(12, valueInfo(name, dims))),
  ];
  return Uint8Array.from([...varintField(1, 7), ...bytesField(7, graph), ...bytesField(8, [...stringField(1, ''), varintField(2, 13)])]);
}

/** A 1x1 conv on the red channel followed by a sigmoid: red pixels become 1, others 0. */
function redMatteModel(): Uint8Array {
  return model(
    [node('Conv', ['x', 'w', 'b'], ['c']), node('Sigmoid', ['c'], ['y'])],
    [tensorProto('w', [1, 3, 1, 1], [1, 0, 0]), tensorProto('b', [1], [0])],
    [['x', [1, 3, 4, 4]]],
    [['y', [1, 1, 4, 4]]],
  );
}

/** A model whose output is a constant 2 x 2 landmark tensor. */
function landmarkModel(): Uint8Array {
  return model(
    [node('Constant', [], ['y'], [attrTensor('value', tensorProto('v', [1, 2, 2], [0.25, 0.5, 0.75, 0.25]))])],
    [],
    [['x', [1, 3, 4, 4]]],
    [['y', [1, 2, 2]]],
  );
}

function frameOf(width: number, height: number, fill: (x: number, y: number) => [number, number, number]): SubjectFrame {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = fill(x, y);
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  }
  return { width, height, data };
}

describe('BM8 ONNX engine', () => {
  it('parses a model and runs Conv, Sigmoid, Add, Mul, Relu, MaxPool and Concat', () => {
    const bytes = model(
      [
        node('Conv', ['x', 'w'], ['c'], [attrInts('kernel_shape', [1, 1])]),
        node('Relu', ['c'], ['r']),
        node('Add', ['r', 'bias'], ['a']),
        node('Mul', ['a', 'scale'], ['m']),
        node('MaxPool', ['m'], ['p'], [attrInts('kernel_shape', [2, 2]), attrInts('strides', [2, 2])]),
        node('Concat', ['p', 'p'], ['y'], [attrInt('axis', 1)]),
      ],
      [
        tensorProto('w', [1, 1, 1, 1], [2]),
        tensorProto('bias', [1], [1]),
        tensorProto('scale', [1], [0.5]),
      ],
      [['x', [1, 1, 2, 2]]],
      [['y', [1, 2, 1, 1]]],
    );
    const parsed = parseOnnx(bytes);
    expect(parsed.inputs).toEqual([{ name: 'x', dims: [1, 1, 2, 2] }]);
    expect(parsed.outputs).toEqual(['y']);
    const out = runOnnx(parsed, { x: tensor([1, 1, 2, 2], [-1, 2, 3, 4]) });
    /* relu(-2,4,6,8) + 1 = (-1,5,7,9) * 0.5 = (-0.5, 2.5, 3.5, 4.5); max pool 2x2 -> 4.5; concat -> [4.5, 4.5]. */
    expect([...out.y!.data]).toEqual([4.5, 4.5]);
    expect(out.y!.dims).toEqual([1, 2, 1, 1]);
  });

  it('runs BatchNormalization, AveragePool, Resize, Transpose, Reshape, Gemm and Softmax', () => {
    const bytes = model(
      [
        node('BatchNormalization', ['x', 's', 'b', 'm', 'v'], ['bn'], [attrFloat('epsilon', 1e-5)]),
        node('AveragePool', ['bn'], ['ap'], [attrInts('kernel_shape', [1, 1]), attrInts('strides', [1, 1])]),
        node('Resize', ['ap', '', '', 'sizes'], ['rs'], [attrString('mode', 'nearest')]),
        node('Transpose', ['rs'], ['tp'], [attrInts('perm', [0, 2, 3, 1])]),
        node('Reshape', ['tp', 'shape'], ['fl']),
        node('Gemm', ['fl', 'gw', 'gb'], ['gm'], [attrInt('transB', 1)]),
        node('Softmax', ['gm'], ['y'], [attrInt('axis', -1)]),
      ],
      [
        tensorProto('s', [1], [1]),
        tensorProto('b', [1], [0]),
        tensorProto('m', [1], [0]),
        tensorProto('v', [1], [1]),
        tensorProto('sizes', [4], [1, 1, 2, 2]),
        tensorProto('shape', [2], [1, 4]),
        tensorProto('gw', [2, 4], [1, 0, 0, 0, 0, 1, 0, 0]),
        tensorProto('gb', [2], [0, 0]),
      ],
      [['x', [1, 1, 2, 2]]],
      [['y', [1, 2]]],
    );
    const out = runOnnx(parseOnnx(bytes), { x: tensor([1, 1, 2, 2], [1, 2, 3, 4]) });
    /* Resize 2x2 -> 2x2, transpose to NHWC, flatten [1,4], Gemm picks channels 0 and 1, softmax over 2. */
    const data = [...out.y!.data];
    expect(data[0]).toBeCloseTo(1 / (1 + Math.exp(1)), 5);
    expect(data[1]).toBeCloseTo(1 / (1 + Math.exp(-1)), 5);
  });

  it('runs Pad, Slice, Gather, ReduceMean, Cast, Where, Expand, Tile, Split and DepthToSpace', () => {
    const bytes = model(
      [
        node('Pad', ['x', 'pads'], ['pd']),
        node('Slice', ['pd', 'starts', 'ends', 'axes'], ['sl']),
        node('Gather', ['sl', 'idx'], ['ga'], [attrInt('axis', 1)]),
        node('ReduceMean', ['ga'], ['rm'], [attrInts('axes', [2, 3]), attrInt('keepdims', 1)]),
        node('Cast', ['rm'], ['cs'], [attrInt('to', 1)]),
        node('Where', ['cond', 'cs', 'zero'], ['wh']),
        node('Expand', ['wh', 'eshape'], ['ex']),
        node('Tile', ['ex', 'reps'], ['tl']),
        node('Split', ['tl'], ['s1', 's2'], [attrInt('axis', 1)]),
        node('DepthToSpace', ['s1'], ['y'], [attrInt('blocksize', 1)]),
      ],
      [
        tensorProto('pads', [8], [0, 0, 1, 1, 0, 0, 1, 1]),
        tensorProto('starts', [2], [0, 0]),
        tensorProto('ends', [2], [1, 1]),
        tensorProto('axes', [2], [2, 3]),
        tensorProto('idx', [1], [0]),
        tensorProto('cond', [1], [1]),
        tensorProto('zero', [1], [0]),
        tensorProto('eshape', [2], [1, 1]),
        tensorProto('reps', [2], [1, 2]),
      ],
      [['x', [1, 1, 2, 2]]],
      [['y', [1, 1, 1, 1]], ['s2', [1, 1, 1, 1]]],
    );
    const out = runOnnx(parseOnnx(bytes), { x: tensor([1, 1, 2, 2], [2, 4, 6, 8]) });
    /* Pad adds a 1px zero border (4x4), Slice keeps the top-left 1x1 (value 0), ReduceMean -> 0, Where -> 0, Expand/Tile/Split -> 0. */
    expect([...out.y!.data]).toEqual([0]);
    expect([...out.s2!.data]).toEqual([0]);
  });

  it('slices with a negative step and flattens the result', () => {
    const bytes = model(
      [
        node('Slice', ['x', 'starts', 'ends', 'axes', 'steps'], ['sl']),
        node('Reshape', ['sl', 'shape'], ['y']),
      ],
      [
        tensorProto('starts', [1], [-1]),
        tensorProto('ends', [1], [-9223372036854775808]),
        tensorProto('axes', [1], [0]),
        tensorProto('steps', [1], [-1]),
        tensorProto('shape', [1], [-1]),
      ],
      [['x', [4, 2]]],
      [['y', [8]]],
    );
    const out = runOnnx(parseOnnx(bytes), { x: tensor([4, 2], [0, 0, 0, 0, 0, 1, 0, 1]) });
    expect([...out.y!.data]).toEqual([0, 1, 0, 1, 0, 0, 0, 0]);
  });
});

describe('BM8 learned models: matte and face landmarks', () => {
  let dir = '';
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'xuemint-learned-'));
  });
  afterAll(async () => {
    if (dir !== '') await rm(dir, { recursive: true, force: true });
  });

  it('lists permissive model presets with URLs and licenses', () => {
    const matte = MODEL_PRESETS.find((preset) => preset.kind === 'matte')!;
    expect(matte.id).toBe('u2netp');
    expect(matte.url).toContain('u2netp.onnx');
    expect(matte.sha256).toHaveLength(64);
    expect(matte.license).toContain('Apache-2.0');
    const landmarks = MODEL_PRESETS.find((preset) => preset.kind === 'landmarks')!;
    expect(landmarks.url).toContain('face_mesh');
    expect(landmarks.license).toContain('Apache-2.0');
  });

  it('segments a frame with a learned ONNX matte model', () => {
    const model = modelFromBytes(redMatteModel());
    const frame = frameOf(8, 8, (x) => (x < 4 ? [255, 0, 0] : [0, 0, 255]));
    const result = modelMatte(frame, model, { inputSize: 4 });
    expect(result.width).toBe(8);
    expect(result.height).toBe(8);
    expect(result.mask[0]).toBe(1);
    expect(result.mask[7]).toBe(0);
    expect(result.coverage).toBeGreaterThan(0.4);
    expect(result.coverage).toBeLessThan(0.6);
  });

  it('detects face landmarks with a learned ONNX landmark model', () => {
    const model = modelFromBytes(landmarkModel());
    const frame = frameOf(16, 16, () => [128, 128, 128]);
    const result = faceLandmarks(frame, model, { inputSize: 4 });
    expect(result.count).toBe(2);
    expect(result.points[0]).toEqual({ x: 0.25, y: 0.5 });
    expect(result.points[1]).toEqual({ x: 0.75, y: 0.25 });
  });

  it('downloads and verifies a model with fetchModel and caches presets', async () => {
    const bytes = redMatteModel();
    const fakeFetch = (async () => new Response(bytes, { status: 200 })) as unknown as typeof fetch;
    const dest = join(dir, 'models', 'red.onnx');
    const downloaded = await fetchModel('https://example.test/red.onnx', dest, { fetch: fakeFetch });
    expect(downloaded.bytes).toBe(bytes.length);
    expect(downloaded.sha256).toHaveLength(64);
    await expect(fetchModel('https://example.test/red.onnx', join(dir, 'bad.onnx'), { sha256: '0'.repeat(64), fetch: fakeFetch })).rejects.toThrow(/SHA-256/);
    const loaded = await loadOnnxModel(dest);
    expect(loaded.inputName).toBe('x');
    const projectDir = join(dir, 'proj');
    await mkdir(join(projectDir, '.xuemint', 'models'), { recursive: true });
    await writeFile(join(projectDir, '.xuemint', 'models', 'face-mesh.onnx'), redMatteModel());
    let calls = 0;
    const countingFetch = (async () => {
      calls += 1;
      return new Response(redMatteModel(), { status: 200 });
    }) as unknown as typeof fetch;
    const preset = await loadPresetModel(projectDir, 'face-mesh', { fetch: countingFetch });
    expect(preset.inputName).toBe('x');
    expect(calls).toBe(0);
    const fresh = join(dir, 'fresh');
    await expect(loadPresetModel(fresh, 'face-mesh', { fetch: countingFetch })).rejects.toThrow(/SHA-256/);
    expect(calls).toBe(1);
    for (const entry of MODEL_PRESETS) expect(entry.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('isolates a subject with a learned ONNX matte model through isolateSubject', async () => {
    const projectDir = join(dir, 'film');
    await mkdir(join(projectDir, 'assets'), { recursive: true });
    const width = 64;
    const height = 36;
    const rgba = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const inside = x >= 20 && x < 44 && y >= 8 && y < 28;
        const i = (y * width + x) * 4;
        rgba[i] = inside ? 255 : 0;
        rgba[i + 1] = 0;
        rgba[i + 2] = inside ? 0 : 255;
        rgba[i + 3] = 255;
      }
    }
    await writeFile(join(projectDir, 'assets', 'card.png'), encodePng(width, height, Buffer.from(rgba)));
    await writeFile(join(projectDir, '.xuemint-model.onnx'), redMatteModel());
    const project = parseProject({
      schemaVersion: 4,
      revision: 0,
      updatedAt: new Date(0).toISOString(),
      id: 'prj_learned',
      name: 'Learned',
      width,
      height,
      fps: 10,
      background: '#000000',
      assets: [{ id: 'ast_card', kind: 'image', path: 'assets/card.png', duration: 2, width, height }],
      tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_card', assetId: 'ast_card', start: 0, duration: 1, in: 0 }] }],
    });
    const solved = await isolateSubject(project, projectDir, {
      clipId: 'clp_card',
      model: { path: '.xuemint-model.onnx', inputSize: 4 },
      points: 12,
    });
    expect(solved.subject.sampleCount).toBe(1);
    expect(solved.coverage).toBeGreaterThan(0.1);
    expect(solved.coverage).toBeLessThan(0.6);
    expect(solved.samples[0]!.points.length).toBe(12);
  });
});
