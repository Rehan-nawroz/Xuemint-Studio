import { describe, expect, it } from 'vitest';
import { capWasmMemory, loadWasmEffectSandboxed } from '../src/index.js';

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

type WasmSpec = {
  api: 1 | 2;
  manifest: Record<string, unknown>;
  omit?: string[];
  mode?: 'scale' | 'loop' | 'trap';
  memory?: { min: number; max?: number; flags?: number };
};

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
  ];
  if (spec.mode === 'loop') {
    bodies.push([0x03, 0x40, 0x0c, 0x00, 0x0b, 0x41, 0x00, 0x0b]);
  } else if (spec.mode === 'trap') {
    bodies.push([0x00, 0x41, 0x00, 0x0b]);
  } else {
    bodies.push([
      0x20, 0x00,
      0x20, 0x00, 0x2a, 0x02, 0x00,
      0x20, 0x03, 0x2b, 0x03, 0x00,
      0xb6,
      0x94,
      0x38, 0x02, 0x00,
      0x41, 0x00,
      0x0b,
    ]);
  }
  if (spec.api === 2) {
    if (spec.mode === 'loop') bodies.push([0x03, 0x40, 0x0c, 0x00, 0x0b, 0x41, 0x00, 0x0b]);
    else if (spec.mode === 'trap') bodies.push([0x00, 0x41, 0x00, 0x0b]);
    else {
      bodies.push([
        0x20, 0x00,
        0x20, 0x00, 0x2a, 0x02, 0x00,
        0x20, 0x07, 0x2a, 0x02, 0x00,
        0x92,
        0x20, 0x09, 0x2a, 0x02, 0x00,
        0x92,
        0x38, 0x02, 0x00,
        0x41, 0x00,
        0x0b,
      ]);
    }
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
  const code = vec(
    bodies.map((body) => {
      const content = [0x00, ...body];
      return [...uleb(content.length), ...content];
    }),
  );
  const data = vec([[0x00, 0x41, ...sleb(offset), 0x0b, ...uleb(manifestBytes.length), ...manifestBytes]]);
  const memory = spec.memory ?? { min: 1 };
  const flags = memory.flags ?? (memory.max === undefined ? 0x00 : 0x01);
  const memoryEntry = [...uleb(flags), ...uleb(memory.min), ...(memory.max === undefined ? [] : uleb(memory.max))];
  return new Uint8Array([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
    ...section(1, vec(types)),
    ...section(3, vec(funcTypes.map((index) => uleb(index)))),
    ...section(5, vec([memoryEntry])),
    ...section(7, vec(exportsList)),
    ...section(10, code),
    ...section(11, data),
  ]);
}

function memoryLimits(bytes: Uint8Array): { flags: number; min: number; max: number | null } {
  let offset = 8;
  const readUleb = (start: number): { value: number; next: number } => {
    let value = 0;
    let shift = 0;
    let position = start;
    for (;;) {
      const byte = bytes[position]!;
      position += 1;
      value |= (byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) return { value, next: position };
      shift += 7;
    }
  };
  while (offset < bytes.length) {
    const id = bytes[offset]!;
    offset += 1;
    const size = readUleb(offset);
    offset = size.next;
    const end = offset + size.value;
    if (id === 5) {
      let cursor = offset;
      const count = readUleb(cursor);
      cursor = count.next;
      expect(count.value).toBe(1);
      const flags = bytes[cursor]!;
      cursor += 1;
      const min = readUleb(cursor);
      cursor = min.next;
      const max = (flags & 0x01) !== 0 ? readUleb(cursor).value : null;
      return { flags, min: min.value, max };
    }
    offset = end;
  }
  throw new Error('memory section not found');
}

const MANIFEST = {
  api: 1,
  id: 'test.sandbox.scale',
  name: 'Sandbox Scale',
  category: 'Stylize',
  params: [{ id: 'factor', name: 'Factor', type: 'slider', default: 0.5, min: 0, max: 2 }],
};

describe('rank 9 sandboxed WebAssembly effects', () => {
  it('adds or clamps a memory maximum and refuses shared or oversized memories', () => {
    const minOnly = buildWasm({ api: 1, manifest: MANIFEST, memory: { min: 1 } });
    expect(memoryLimits(minOnly)).toEqual({ flags: 0, min: 1, max: null });
    expect(memoryLimits(capWasmMemory(minOnly, 2))).toEqual({ flags: 1, min: 1, max: 2 });

    const bigMax = buildWasm({ api: 1, manifest: MANIFEST, memory: { min: 1, max: 100 } });
    expect(memoryLimits(capWasmMemory(bigMax, 8))).toEqual({ flags: 1, min: 1, max: 8 });
    const smallMax = buildWasm({ api: 1, manifest: MANIFEST, memory: { min: 1, max: 4 } });
    expect(memoryLimits(capWasmMemory(smallMax, 8))).toEqual({ flags: 1, min: 1, max: 4 });

    expect(() => capWasmMemory(buildWasm({ api: 1, manifest: MANIFEST, memory: { min: 9 } }), 8)).toThrow(/memory pages/);
    const shared = buildWasm({ api: 1, manifest: MANIFEST, memory: { min: 1, max: 4, flags: 0x03 } });
    expect(() => capWasmMemory(shared, 8)).toThrow(/shared memory/);
    expect(() => capWasmMemory(new Uint8Array([1, 2, 3, 4]), 8)).toThrow(/did not compile/);
  });

  it('renders ABI 1 and ABI 2 modules in a worker and enforces the memory cap', async () => {
    const sandbox = await loadWasmEffectSandboxed(buildWasm({ api: 1, manifest: MANIFEST }));
    try {
      expect(sandbox.apiVersion).toBe(1);
      expect(sandbox.manifest).toMatchObject({ id: 'test.sandbox.scale', name: 'Sandbox Scale' });
      expect(sandbox.flattenParams()).toEqual([0.5]);
      const pixels = new Float32Array([1, 0.5, 0.25, 1, 0.8, 0.8, 0.8, 1]);
      const result = await sandbox.render({ pixels, width: 2, height: 1, time: 0, params: [0.5] });
      expect(result).toEqual({ ok: true, code: 0 });
      expect(pixels[0]).toBeCloseTo(0.5, 6);
      expect(pixels[1]).toBeCloseTo(0.5, 6);
      expect(pixels[4]).toBeCloseTo(0.8, 6);
    } finally {
      await sandbox.close();
    }

    const temporal = await loadWasmEffectSandboxed(
      buildWasm({ api: 2, manifest: { ...MANIFEST, api: 2, id: 'test.sandbox.temporal', name: 'Temporal' } }),
    );
    try {
      const pixels = new Float32Array([0.2, 0, 0, 1]);
      const result = await temporal.render({
        pixels,
        width: 1,
        height: 1,
        time: 1,
        prev: new Float32Array([0.1, 0, 0, 1]),
        next: new Float32Array([0.3, 0, 0, 1]),
        prevTime: 0.9,
        nextTime: 1.1,
      });
      expect(result.ok).toBe(true);
      expect(pixels[0]).toBeCloseTo(0.6, 5);
    } finally {
      await temporal.close();
    }

    await expect(
      loadWasmEffectSandboxed(buildWasm({ api: 1, manifest: MANIFEST, memory: { min: 2 } }), { memoryLimitBytes: 65536 }),
    ).rejects.toMatchObject({ code: 'PLUGIN_INVALID', message: expect.stringContaining('memory pages') });

    const capped = await loadWasmEffectSandboxed(buildWasm({ api: 1, manifest: MANIFEST, memory: { min: 1, max: 50 } }), {
      memoryLimitBytes: 65536 * 4,
    });
    try {
      const pixels = new Float32Array([1, 1, 1, 1]);
      expect((await capped.render({ pixels, width: 1, height: 1, time: 0, params: [0.25] })).ok).toBe(true);
      expect(pixels[0]).toBeCloseTo(0.25, 6);
    } finally {
      await capped.close();
    }
  });

  it('refuses modules with imports, missing exports, bad manifests and oversized modules', async () => {
    const withImport = new Uint8Array([
      0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
      ...section(1, vec([[0x60, 0x00, 0x00]])),
      ...section(2, vec([[...name('env'), ...name('log'), 0x00, 0x00]])),
    ]);
    await expect(loadWasmEffectSandboxed(withImport)).rejects.toMatchObject({
      code: 'PLUGIN_INVALID',
      message: expect.stringContaining('no imports'),
    });
    await expect(
      loadWasmEffectSandboxed(buildWasm({ api: 1, manifest: MANIFEST, omit: ['ec_render'] })),
    ).rejects.toMatchObject({ code: 'PLUGIN_INVALID', message: expect.stringContaining('ec_render') });
    await expect(loadWasmEffectSandboxed(buildWasm({ api: 1, manifest: { id: 'bad id!', name: '' } }))).rejects.toMatchObject({
      code: 'PLUGIN_INVALID',
    });
    await expect(loadWasmEffectSandboxed(buildWasm({ api: 1, manifest: MANIFEST }), { maxModuleBytes: 16 })).rejects.toMatchObject({
      code: 'PLUGIN_INVALID',
      message: expect.stringContaining('limit'),
    });
  });

  it('times out a looping render, survives a trap and closes cleanly', async () => {
    const looping = await loadWasmEffectSandboxed(buildWasm({ api: 1, manifest: MANIFEST, mode: 'loop' }), { timeoutMs: 150 });
    try {
      const pixels = new Float32Array([1, 1, 1, 1]);
      const result = await looping.render({ pixels, width: 1, height: 1, time: 0, params: [0.5] });
      expect(result).toMatchObject({ ok: false, code: -1, error: expect.stringContaining('timed out') });
    } finally {
      await looping.close();
    }
    const afterClose = await looping.render({ pixels: new Float32Array([1, 1, 1, 1]), width: 1, height: 1, time: 0 });
    expect(afterClose).toMatchObject({ ok: false, error: expect.stringContaining('closed') });

    const trapping = await loadWasmEffectSandboxed(buildWasm({ api: 1, manifest: MANIFEST, mode: 'trap' }));
    try {
      const result = await trapping.render({ pixels: new Float32Array([1, 1, 1, 1]), width: 1, height: 1, time: 0 });
      expect(result).toMatchObject({ ok: false, code: -1 });
      expect(typeof result.error).toBe('string');
    } finally {
      await trapping.close();
    }

    const small = await loadWasmEffectSandboxed(buildWasm({ api: 1, manifest: MANIFEST }), { maxPixels: 1 });
    try {
      await expect(small.render({ pixels: new Float32Array(8), width: 2, height: 1, time: 0 })).rejects.toMatchObject({
        code: 'PLUGIN_INVALID',
        message: expect.stringContaining('pixel limit'),
      });
    } finally {
      await small.close();
    }
  });
});
