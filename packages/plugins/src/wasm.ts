/// <reference lib="dom" />
import { XuemintError } from '@xuemint/schema';
import { z } from 'zod';

/**
 * WebAssembly effect ABI (BM19): third-party effects run as `.wasm` modules with no imports
 * (no files, clock or network), processing premultiplied RGBA float pixels in place. The ABI
 * follows EffectCraft's plug-in ABI 1/2 (MIT OR Apache-2.0): ABI 1 gets the current frame, ABI 2
 * also gets the previous and next frames for temporal effects.
 */

export const WASM_ABI_VERSION = 2;

const PARAM_TYPES = ['slider', 'angle', 'checkbox', 'popup', 'point', 'color'] as const;
export type WasmParamType = (typeof PARAM_TYPES)[number];

export const WasmParamSchema = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9_]{1,64}$/, 'a parameter id is letters, digits or underscores'),
    name: z.string().min(1).max(80),
    type: z.enum(PARAM_TYPES),
    default: z.unknown().optional(),
    min: z.number().finite().optional(),
    max: z.number().finite().optional(),
    decimals: z.number().int().min(0).max(8).optional(),
    options: z.array(z.string().max(80)).max(64).optional(),
  })
  .strict();

export type WasmParam = z.infer<typeof WasmParamSchema>;

export const WasmEffectManifestSchema = z
  .object({
    api: z.number().int().min(1).max(2).default(1),
    id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$/, 'an effect id is letters, digits, dots, dashes or underscores'),
    name: z.string().min(1).max(80),
    category: z.string().max(60).default('Stylize'),
    version: z.string().max(40).default('1.0.0'),
    author: z.string().max(100).optional(),
    description: z.string().max(500).default(''),
    params: z.array(WasmParamSchema).max(256).default([]),
  })
  .strict();

export type WasmEffectManifest = z.infer<typeof WasmEffectManifestSchema>;

export type WasmFrame = {
  /** Premultiplied RGBA float pixels, row major, processed in place. */
  pixels: Float32Array;
  width: number;
  height: number;
  /** Layer time in seconds. */
  time: number;
  /** Buffer pixels per layer pixel (1 at full resolution). */
  scale?: number;
  /** Parameter values by declared order; missing entries use the manifest defaults. */
  params?: readonly number[];
  /** ABI 2: previous and next frames resampled onto this frame's grid, or null when absent. */
  prev?: Float32Array | null;
  next?: Float32Array | null;
  prevTime?: number;
  nextTime?: number;
};

export type WasmRenderResult = { ok: boolean; code: number; error?: string };

export type WasmEffect = {
  manifest: WasmEffectManifest;
  apiVersion: 1 | 2;
  /** Flatten parameters to the f64 list the ABI passes to the module. */
  flattenParams(values?: readonly number[]): number[];
  render(frame: WasmFrame): WasmRenderResult;
};

type Exports = {
  memory: WebAssembly.Memory;
  ec_api_version: () => number;
  ec_manifest_ptr: () => number;
  ec_manifest_len: () => number;
  ec_alloc: (bytes: number) => number;
  ec_render: (
    pixels: number,
    width: number,
    height: number,
    params: number,
    nparams: number,
    time: number,
    scale: number,
  ) => number;
  ec_render2?: (
    pixels: number,
    width: number,
    height: number,
    params: number,
    nparams: number,
    time: number,
    scale: number,
    prev: number,
    prevTime: number,
    next: number,
    nextTime: number,
    flags: number,
  ) => number;
};

function invalid(message: string, details: Record<string, unknown> = {}): XuemintError {
  return new XuemintError('PLUGIN_INVALID', message, details);
}

function defaultNumber(param: WasmParam): number {
  if (typeof param.default === 'number' && Number.isFinite(param.default)) return param.default;
  if (typeof param.default === 'boolean') return param.default ? 1 : 0;
  if (param.type === 'checkbox') return 0;
  if (param.type === 'popup') return 0;
  return 0;
}

/** Flatten parameter values by the manifest's declared order (point → 2, color → 4 values). */
export function flattenWasmParams(manifest: WasmEffectManifest, values: readonly number[] = []): number[] {
  const flat: number[] = [];
  manifest.params.forEach((param, index) => {
    const value = values[index];
    if (param.type === 'point') {
      const fallback = Array.isArray(param.default) ? (param.default as number[]) : [0.5, 0.5];
      const x = typeof value === 'number' ? value : (fallback[0] ?? 0.5);
      const y = typeof value === 'number' ? value : (fallback[1] ?? 0.5);
      flat.push(x, y);
    } else if (param.type === 'color') {
      const fallback = Array.isArray(param.default) ? (param.default as number[]) : [1, 1, 1, 1];
      const color = typeof value === 'number' ? [value, value, value, 1] : fallback;
      flat.push(color[0] ?? 1, color[1] ?? 1, color[2] ?? 1, color[3] ?? 1);
    } else if (param.type === 'checkbox') {
      flat.push(value === undefined ? defaultNumber(param) : value !== 0 ? 1 : 0);
    } else {
      flat.push(value === undefined ? defaultNumber(param) : value);
    }
  });
  return flat;
}

/**
 * Load a WebAssembly effect module: compile it with no imports, check the ABI exports and read
 * its JSON manifest from linear memory. Throws PLUGIN_INVALID for anything that does not fit.
 */
export async function loadWasmEffect(bytes: Uint8Array | ArrayBuffer): Promise<WasmEffect> {
  const source = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const copy = new Uint8Array(source.byteLength);
  copy.set(source);
  let module: WebAssembly.Module;
  try {
    module = await WebAssembly.compile(copy);
  } catch (error) {
    throw invalid(`The WebAssembly module did not compile: ${error instanceof Error ? error.message : String(error)}`);
  }
  const imports = WebAssembly.Module.imports(module);
  if (imports.length > 0) {
    throw invalid('A WebAssembly effect must have no imports (no files, clock or network).', {
      imports: imports.map((entry) => `${entry.module}.${entry.name}`),
    });
  }
  let instance: WebAssembly.Instance;
  try {
    instance = await WebAssembly.instantiate(module, {});
  } catch (error) {
    throw invalid(`The WebAssembly module did not instantiate: ${error instanceof Error ? error.message : String(error)}`);
  }
  const raw = instance.exports as Record<string, unknown>;
  const memory = raw.memory;
  if (!(memory instanceof WebAssembly.Memory)) throw invalid('A WebAssembly effect must export its linear memory as "memory".');
  const fn = (name: string): ((...args: number[]) => number) | null =>
    typeof raw[name] === 'function' ? (raw[name] as (...args: number[]) => number) : null;
  const apiVersionFn = fn('ec_api_version');
  const manifestPtr = fn('ec_manifest_ptr');
  const manifestLen = fn('ec_manifest_len');
  const alloc = fn('ec_alloc');
  const render1 = fn('ec_render');
  const render2 = fn('ec_render2');
  if (apiVersionFn === null || manifestPtr === null || manifestLen === null || alloc === null || render1 === null) {
    throw invalid('A WebAssembly effect must export ec_api_version, ec_manifest_ptr, ec_manifest_len, ec_alloc and ec_render.');
  }
  const apiVersion = apiVersionFn();
  if (apiVersion !== 1 && apiVersion !== 2) {
    throw invalid(`Unsupported WebAssembly effect ABI version ${apiVersion}; this build runs ABI 1 and 2.`, { apiVersion });
  }
  if (apiVersion === 2 && render2 === null) {
    throw invalid('An ABI 2 WebAssembly effect must export ec_render2.');
  }
  let manifestText: string;
  try {
    const ptr = manifestPtr();
    const len = manifestLen();
    if (len <= 0 || len > 1024 * 1024 || ptr < 0 || ptr + len > memory.buffer.byteLength) {
      throw new Error('manifest pointer or length is outside linear memory');
    }
    manifestText = new TextDecoder().decode(new Uint8Array(memory.buffer, ptr, len));
  } catch (error) {
    throw invalid(`Could not read the effect manifest: ${error instanceof Error ? error.message : String(error)}`);
  }
  let manifestJson: unknown;
  try {
    manifestJson = JSON.parse(manifestText);
  } catch {
    throw invalid('The effect manifest is not valid JSON.');
  }
  const parsed = WasmEffectManifestSchema.safeParse(manifestJson);
  if (!parsed.success) {
    throw invalid(`The effect manifest is invalid: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`, {
      issues: parsed.error.issues,
    });
  }
  const manifest = parsed.data;
  const exports: Exports = {
    memory,
    ec_api_version: apiVersionFn,
    ec_manifest_ptr: manifestPtr,
    ec_manifest_len: manifestLen,
    ec_alloc: alloc,
    ec_render: render1,
    ...(render2 === null ? {} : { ec_render2: render2 }),
  };

  const effect: WasmEffect = {
    manifest,
    apiVersion: apiVersion as 1 | 2,
    flattenParams: (values = []) => flattenWasmParams(manifest, values),
    render(frame: WasmFrame): WasmRenderResult {
      const { width, height } = frame;
      if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
        throw invalid('A frame needs positive integer width and height.', { width, height });
      }
      const pixelCount = width * height * 4;
      if (frame.pixels.length !== pixelCount) {
        throw invalid(`The frame buffer has ${frame.pixels.length} values; ${pixelCount} were expected.`, { expected: pixelCount });
      }
      const flat = effect.flattenParams(frame.params);
      const paramsBytes = flat.length * 8;
      const pixelsBytes = pixelCount * 4;
      const neighbourBytes = apiVersion === 2 ? pixelsBytes * 2 : 0;
      const total = paramsBytes + pixelsBytes + neighbourBytes;
      const base = exports.ec_alloc(total);
      if (base <= 0 || base + total > exports.memory.buffer.byteLength) {
        return { ok: false, code: -1, error: 'ec_alloc returned a buffer outside linear memory' };
      }
      const view = new DataView(exports.memory.buffer);
      flat.forEach((value, index) => view.setFloat64(base + index * 8, value, true));
      const pixelsPtr = base + paramsBytes;
      for (let i = 0; i < pixelCount; i += 1) view.setFloat32(pixelsPtr + i * 4, frame.pixels[i]!, true);
      const prevPtr = pixelsPtr + pixelsBytes;
      const nextPtr = prevPtr + pixelsBytes;
      if (apiVersion === 2) {
        const prev = frame.prev ?? null;
        const next = frame.next ?? null;
        for (let i = 0; i < pixelCount; i += 1) {
          view.setFloat32(prevPtr + i * 4, prev !== null && i < prev.length ? prev[i]! : 0, true);
          view.setFloat32(nextPtr + i * 4, next !== null && i < next.length ? next[i]! : 0, true);
        }
      }
      let code: number;
      try {
        if (apiVersion === 2) {
          const flags = (frame.prev != null ? 1 : 0) | (frame.next != null ? 2 : 0);
          code = exports.ec_render2!(
            pixelsPtr,
            width,
            height,
            base,
            flat.length,
            frame.time,
            frame.scale ?? 1,
            prevPtr,
            frame.prevTime ?? 0,
            nextPtr,
            frame.nextTime ?? 0,
            flags,
          );
        } else {
          code = exports.ec_render(pixelsPtr, width, height, base, flat.length, frame.time, frame.scale ?? 1);
        }
      } catch (error) {
        return { ok: false, code: -1, error: error instanceof Error ? error.message : String(error) };
      }
      if (code !== 0) return { ok: false, code, error: `ec_render returned ${code}` };
      const out = new DataView(exports.memory.buffer);
      for (let i = 0; i < pixelCount; i += 1) frame.pixels[i] = out.getFloat32(pixelsPtr + i * 4, true);
      return { ok: true, code: 0 };
    },
  };
  return effect;
}
