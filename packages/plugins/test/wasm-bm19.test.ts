import { describe, expect, it } from 'vitest';
import { flattenWasmParams, loadWasmEffect, WasmEffectManifestSchema } from '../src/index.js';

function uleb(value: number): number[] {
  const out: number[] = [];
  let v = value >>> 0;
  do {
    let byte = v & 0x7f;
    v >>>= 7;
    if (v !== 0) byte |= 0x80;
    out.push(byte);
  } while (v !== 0);
  return out;
}

function sleb(value: number): number[] {
  const out: number[] = [];
  let v = value;
  let more = true;
  while (more) {
    let byte = v & 0x7f;
    v >>= 7;
    if ((v === 0 && (byte & 0x40) === 0) || (v === -1 && (byte & 0x40) !== 0)) more = false;
    else byte |= 0x80;
    out.push(byte);
  }
  return out;
}

function section(id: number, bytes: number[]): number[] {
  return [id, ...uleb(bytes.length), ...bytes];
}

function vec(items: number[][]): number[] {
  return [...uleb(items.length), ...items.flat()];
}

function name(text: string): number[] {
  const bytes = [...new TextEncoder().encode(text)];
  return [...uleb(bytes.length), ...bytes];
}

const I32 = 0x7f;
const F32 = 0x7d;
const F64 = 0x7c;

type WasmSpec = { api: 1 | 2; manifest: Record<string, unknown>; omit?: string[] };

/** Hand-assembled effect module: ec_render multiplies pixel 0 by param 0; ABI 2 adds prev and next pixel 0. */
function buildWasm(spec: WasmSpec): Uint8Array {
  const manifestBytes = [...new TextEncoder().encode(JSON.stringify(spec.manifest))];
  const offset = 1024;
  const allocPtr = 4096;
  const omit = new Set(spec.omit ?? []);
  const types: number[][] = [
    [0x60, 0x00, 0x01, I32],
    [0x60, 0x01, I32, 0x01, I32],
    [0x60, 0x07, I32, I32, I32, I32, I32, F64, F64, 0x01, I32],
  ];
  if (spec.api === 2) types.push([0x60, 0x0c, I32, I32, I32, I32, I32, F64, F64, I32, F64, I32, F64, I32, 0x01, I32]);
  const funcTypes = spec.api === 2 ? [0, 0, 0, 1, 2, 3] : [0, 0, 0, 1, 2];
  const bodies: number[][] = [
    [0x41, ...sleb(spec.api), 0x0b],
    [0x41, ...sleb(offset), 0x0b],
    [0x41, ...sleb(manifestBytes.length), 0x0b],
    [0x41, ...sleb(allocPtr), 0x0b],
    [
      0x20, 0x00, // local.get 0 (store address)
      0x20, 0x00, 0x2a, 0x02, 0x00, // local.get 0; f32.load align 4 offset 0
      0x20, 0x03, 0x2b, 0x03, 0x00, // local.get 3 (params); f64.load align 8 offset 0
      0xb6, // f32.demote_f64
      0x94, // f32.mul
      0x38, 0x02, 0x00, // f32.store align 4 offset 0
      0x41, 0x00, // i32.const 0
      0x0b,
    ],
  ];
  if (spec.api === 2) {
    bodies.push([
      0x20, 0x00, // store address
      0x20, 0x00, 0x2a, 0x02, 0x00, // pixel[0]
      0x20, 0x07, 0x2a, 0x02, 0x00, // prev[0]
      0x92, // f32.add
      0x20, 0x09, 0x2a, 0x02, 0x00, // next[0]
      0x92, // f32.add
      0x38, 0x02, 0x00, // f32.store
      0x41, 0x00,
      0x0b,
    ]);
  }
  const exportsList: number[][] = [];
  const addExport = (exportName: string, kind: number, index: number): void => {
    if (!omit.has(exportName)) exportsList.push([...name(exportName), kind, ...uleb(index)]);
  };
  addExport('memory', 2, 0);
  addExport('ec_api_version', 0, 0);
  addExport('ec_manifest_ptr', 0, 1);
  addExport('ec_manifest_len', 0, 2);
  addExport('ec_alloc', 0, 3);
  addExport('ec_render', 0, 4);
  if (spec.api === 2) addExport('ec_render2', 0, 5);
  const code = vec(bodies.map((body) => {
    const content = [0x00, ...body];
    return [...uleb(content.length), ...content];
  }));
  const data = vec([[0x00, 0x41, ...sleb(offset), 0x0b, ...uleb(manifestBytes.length), ...manifestBytes]]);
  return new Uint8Array([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
    ...section(1, vec(types)),
    ...section(3, vec(funcTypes.map((index) => uleb(index)))),
    ...section(5, vec([[0x00, ...uleb(1)]])),
    ...section(7, vec(exportsList)),
    ...section(10, code),
    ...section(11, data),
  ]);
}

const MANIFEST = {
  api: 1,
  id: 'test.scale',
  name: 'Scale Pixels',
  category: 'Stylize',
  params: [{ id: 'factor', name: 'Factor', type: 'slider', default: 0.5, min: 0, max: 2 }],
};

describe('BM19 WebAssembly effect ABI', () => {
  it('loads an ABI 1 module, reads its manifest and renders pixels in place with params', async () => {
    const effect = await loadWasmEffect(buildWasm({ api: 1, manifest: MANIFEST }));
    expect(effect.apiVersion).toBe(1);
    expect(effect.manifest).toMatchObject({ id: 'test.scale', name: 'Scale Pixels', category: 'Stylize' });
    expect(effect.manifest.params[0]).toMatchObject({ id: 'factor', type: 'slider', default: 0.5 });
    expect(effect.flattenParams()).toEqual([0.5]);
    expect(effect.flattenParams([0.25])).toEqual([0.25]);

    const pixels = new Float32Array([1, 0.5, 0.25, 1, 0.8, 0.8, 0.8, 1]);
    const result = effect.render({ pixels, width: 2, height: 1, time: 0, params: [0.5] });
    expect(result).toEqual({ ok: true, code: 0 });
    expect(pixels[0]).toBeCloseTo(0.5, 6);
    expect(pixels[1]).toBeCloseTo(0.5, 6);
    expect(pixels[4]).toBeCloseTo(0.8, 6);
  });

  it('passes previous and next frames to an ABI 2 module', async () => {
    const effect = await loadWasmEffect(buildWasm({ api: 2, manifest: { ...MANIFEST, id: 'test.temporal', name: 'Temporal' } }));
    expect(effect.apiVersion).toBe(2);
    const pixels = new Float32Array([0.2, 0, 0, 1]);
    const prev = new Float32Array([0.1, 0, 0, 1]);
    const next = new Float32Array([0.3, 0, 0, 1]);
    const result = effect.render({ pixels, width: 1, height: 1, time: 1, prev, next, prevTime: 0.9, nextTime: 1.1 });
    expect(result.ok).toBe(true);
    expect(pixels[0]).toBeCloseTo(0.6, 5);

    const alone = new Float32Array([0.2, 0, 0, 1]);
    expect(effect.render({ pixels: alone, width: 1, height: 1, time: 0 }).ok).toBe(true);
    expect(alone[0]).toBeCloseTo(0.2, 5);
  });

  it('refuses modules with imports, missing exports, bad manifests or garbage bytes', async () => {
    const withImport = new Uint8Array([
      0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
      ...section(1, vec([[0x60, 0x00, 0x00]])),
      ...section(2, vec([[...name('env'), ...name('log'), 0x00, 0x00]])),
    ]);
    await expect(loadWasmEffect(withImport)).rejects.toMatchObject({ code: 'PLUGIN_INVALID', message: expect.stringContaining('no imports') });
    await expect(loadWasmEffect(buildWasm({ api: 1, manifest: MANIFEST, omit: ['ec_render'] }))).rejects.toMatchObject({
      code: 'PLUGIN_INVALID',
      message: expect.stringContaining('ec_render'),
    });
    await expect(loadWasmEffect(buildWasm({ api: 1, manifest: { id: 'bad id!', name: '' } }))).rejects.toMatchObject({ code: 'PLUGIN_INVALID' });
    await expect(loadWasmEffect(new Uint8Array([1, 2, 3, 4]))).rejects.toMatchObject({ code: 'PLUGIN_INVALID' });
  });

  it('flattens point, color, checkbox and popup params by declared order', () => {
    const manifest = WasmEffectManifestSchema.parse({
      id: 'test.params',
      name: 'Params',
      params: [
        { id: 'amount', name: 'Amount', type: 'slider', default: 1 },
        { id: 'center', name: 'Center', type: 'point', default: [0.25, 0.75] },
        { id: 'tint', name: 'Tint', type: 'color', default: [1, 0.5, 0.25, 1] },
        { id: 'invert', name: 'Invert', type: 'checkbox', default: true },
        { id: 'mode', name: 'Mode', type: 'popup', options: ['a', 'b'], default: 1 },
      ],
    });
    expect(flattenWasmParams(manifest)).toEqual([1, 0.25, 0.75, 1, 0.5, 0.25, 1, 1, 1]);
    expect(flattenWasmParams(manifest, [2, 0.5, 0.5, 0, 0])).toEqual([2, 0.5, 0.5, 0.5, 0.5, 0.5, 1, 0, 0]);
  });
});
