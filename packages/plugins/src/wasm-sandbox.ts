import { Worker } from 'node:worker_threads';
import { XuemintError } from '@xuemint/schema';
import {
  flattenWasmParams,
  WasmEffectManifestSchema,
  type WasmEffectManifest,
  type WasmFrame,
  type WasmRenderResult,
} from './wasm.js';

/**
 * Sandboxed WebAssembly effect host (BM19), following EffectCraft's plug-in isolation model
 * (MIT OR Apache-2.0): modules run in a worker thread with a capped linear memory (1 GiB by
 * default), a module size cap and a wall-clock budget per frame. A module that traps, hangs or
 * exhausts its memory is terminated without taking the host process down; the next render starts
 * a fresh worker from the original bytes.
 */

export const WASM_SANDBOX_MEMORY_LIMIT = 1024 * 1024 * 1024;
export const WASM_SANDBOX_MODULE_LIMIT = 64 * 1024 * 1024;
export const WASM_SANDBOX_MAX_PIXELS = 2 ** 28;
export const WASM_SANDBOX_TIMEOUT_MS = 5000;
const WASM_PAGE_BYTES = 65536;

export type WasmSandboxOptions = {
  /** Wall-clock budget for one render call (and for startup), default 5000 ms. */
  timeoutMs?: number;
  /** Cap on the module's linear memory, default 1 GiB. */
  memoryLimitBytes?: number;
  /** Largest module accepted, default 64 MiB. */
  maxModuleBytes?: number;
  /** Largest frame accepted, default 2^28 pixels. */
  maxPixels?: number;
};

function invalid(message: string, details: Record<string, unknown> = {}): XuemintError {
  return new XuemintError('PLUGIN_INVALID', message, details);
}

function readUleb(bytes: Uint8Array, offset: number): { value: number; next: number } {
  let value = 0;
  let shift = 0;
  let position = offset;
  for (let count = 0; count < 5; count += 1) {
    if (position >= bytes.length) throw invalid('The WebAssembly module is truncated.');
    const byte = bytes[position]!;
    position += 1;
    value |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return { value: value >>> 0, next: position };
    shift += 7;
  }
  throw invalid('The WebAssembly module has a malformed length.');
}

function encodeUleb(value: number): number[] {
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

/**
 * Rewrite a module's memory section so every defined memory declares a maximum no larger than
 * `maxPages`. Modules that declare only a minimum (the rustc default) get the cap added; modules
 * with a larger maximum are clamped. Shared and 64-bit memories are refused.
 */
export function capWasmMemory(bytes: Uint8Array, maxPages: number): Uint8Array {
  if (bytes.length < 8 || bytes[0] !== 0x00 || bytes[1] !== 0x61 || bytes[2] !== 0x73 || bytes[3] !== 0x6d) {
    throw invalid('The WebAssembly module did not compile: bad magic header.');
  }
  if (bytes[4] !== 0x01 || bytes[5] !== 0x00 || bytes[6] !== 0x00 || bytes[7] !== 0x00) {
    throw invalid('The WebAssembly module did not compile: unsupported version.');
  }
  const chunks: number[][] = [[0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]];
  let offset = 8;
  while (offset < bytes.length) {
    const id = bytes[offset]!;
    offset += 1;
    const size = readUleb(bytes, offset);
    offset = size.next;
    const end = offset + size.value;
    if (end > bytes.length) throw invalid('The WebAssembly module is truncated.');
    const payload = bytes.subarray(offset, end);
    offset = end;
    if (id !== 5) {
      chunks.push([id, ...encodeUleb(size.value), ...Array.from(payload)]);
      continue;
    }
    let cursor = 0;
    const count = readUleb(payload, cursor);
    cursor = count.next;
    const rewritten: number[] = [...encodeUleb(count.value)];
    for (let index = 0; index < count.value; index += 1) {
      if (cursor >= payload.length) throw invalid('The WebAssembly module has a truncated memory section.');
      const flags = payload[cursor]!;
      cursor += 1;
      if ((flags & 0x02) !== 0) throw invalid('A WebAssembly effect cannot use shared memory.');
      if ((flags & 0x04) !== 0) throw invalid('A WebAssembly effect cannot use 64-bit memory.');
      if ((flags & ~0x01) !== 0) throw invalid(`Unsupported WebAssembly memory flags 0x${flags.toString(16)}.`);
      const min = readUleb(payload, cursor);
      cursor = min.next;
      let max: number | null = null;
      if ((flags & 0x01) !== 0) {
        const parsedMax = readUleb(payload, cursor);
        cursor = parsedMax.next;
        max = parsedMax.value;
      }
      if (min.value > maxPages) {
        throw invalid(`The WebAssembly effect needs ${min.value} memory pages, more than the ${maxPages}-page limit.`);
      }
      const capped = max === null ? maxPages : Math.min(max, maxPages);
      rewritten.push(0x01, ...encodeUleb(min.value), ...encodeUleb(capped));
    }
    chunks.push([id, ...encodeUleb(rewritten.length), ...rewritten]);
  }
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let cursor = 0;
  for (const chunk of chunks) {
    out.set(chunk, cursor);
    cursor += chunk.length;
  }
  return out;
}

const WORKER_SOURCE = `
const { parentPort, workerData } = require('node:worker_threads');

function fail(message) {
  parentPort.postMessage({ type: 'startup-error', message });
}

(async () => {
  try {
    const module = await WebAssembly.compile(workerData.bytes);
    const imports = WebAssembly.Module.imports(module);
    if (imports.length > 0) {
      fail('A WebAssembly effect must have no imports (no files, clock or network).');
      return;
    }
    const instance = await WebAssembly.instantiate(module, {});
    const raw = instance.exports;
    const memory = raw.memory;
    if (!(memory instanceof WebAssembly.Memory)) {
      fail('A WebAssembly effect must export its linear memory as "memory".');
      return;
    }
    const fn = (name) => (typeof raw[name] === 'function' ? raw[name] : null);
    const apiVersionFn = fn('ec_api_version');
    const manifestPtr = fn('ec_manifest_ptr');
    const manifestLen = fn('ec_manifest_len');
    const alloc = fn('ec_alloc');
    const render1 = fn('ec_render');
    const render2 = fn('ec_render2');
    if (!apiVersionFn || !manifestPtr || !manifestLen || !alloc || !render1) {
      fail('A WebAssembly effect must export ec_api_version, ec_manifest_ptr, ec_manifest_len, ec_alloc and ec_render.');
      return;
    }
    const apiVersion = apiVersionFn();
    if (apiVersion !== 1 && apiVersion !== 2) {
      fail('Unsupported WebAssembly effect ABI version ' + apiVersion + '; this build runs ABI 1 and 2.');
      return;
    }
    if (apiVersion === 2 && !render2) {
      fail('An ABI 2 WebAssembly effect must export ec_render2.');
      return;
    }
    let manifestText;
    try {
      const ptr = manifestPtr();
      const len = manifestLen();
      if (len <= 0 || len > 1048576 || ptr < 0 || ptr + len > memory.buffer.byteLength) {
        throw new Error('manifest pointer or length is outside linear memory');
      }
      manifestText = new TextDecoder().decode(new Uint8Array(memory.buffer, ptr, len));
    } catch (error) {
      fail('Could not read the effect manifest: ' + (error && error.message ? error.message : String(error)));
      return;
    }
    parentPort.postMessage({ type: 'ready', apiVersion, manifestText, hasRender2: !!render2 });

    function render(frame) {
      const width = frame.width;
      const height = frame.height;
      const pixelCount = width * height * 4;
      const flat = frame.params;
      const paramsBytes = flat.length * 8;
      const pixelsBytes = pixelCount * 4;
      const neighbourBytes = apiVersion === 2 ? pixelsBytes * 2 : 0;
      const total = paramsBytes + pixelsBytes + neighbourBytes;
      const base = alloc(total);
      if (base <= 0 || base + total > memory.buffer.byteLength) {
        return { ok: false, code: -1, error: 'ec_alloc returned a buffer outside linear memory' };
      }
      const view = new DataView(memory.buffer);
      for (let i = 0; i < flat.length; i += 1) view.setFloat64(base + i * 8, flat[i], true);
      const pixelsPtr = base + paramsBytes;
      const pixels = frame.pixels;
      for (let i = 0; i < pixelCount; i += 1) view.setFloat32(pixelsPtr + i * 4, pixels[i], true);
      const prevPtr = pixelsPtr + pixelsBytes;
      const nextPtr = prevPtr + pixelsBytes;
      if (apiVersion === 2) {
        const prev = frame.prev;
        const next = frame.next;
        for (let i = 0; i < pixelCount; i += 1) {
          view.setFloat32(prevPtr + i * 4, prev && i < prev.length ? prev[i] : 0, true);
          view.setFloat32(nextPtr + i * 4, next && i < next.length ? next[i] : 0, true);
        }
      }
      let code;
      try {
        if (apiVersion === 2) {
          const flags = (frame.prev ? 1 : 0) | (frame.next ? 2 : 0);
          code = render2(pixelsPtr, width, height, base, flat.length, frame.time, frame.scale, prevPtr, frame.prevTime, nextPtr, frame.nextTime, flags);
        } else {
          code = render1(pixelsPtr, width, height, base, flat.length, frame.time, frame.scale);
        }
      } catch (error) {
        return { ok: false, code: -1, error: error && error.message ? error.message : String(error) };
      }
      if (code !== 0) return { ok: false, code, error: 'ec_render returned ' + code };
      const out = new DataView(memory.buffer);
      const result = new Float32Array(pixelCount);
      for (let i = 0; i < pixelCount; i += 1) result[i] = out.getFloat32(pixelsPtr + i * 4, true);
      return { ok: true, code: 0, pixels: result };
    }

    parentPort.on('message', (message) => {
      if (!message || message.type !== 'render') return;
      try {
        const result = render(message.frame);
        const transfer = result.pixels ? [result.pixels.buffer] : [];
        parentPort.postMessage({ type: 'rendered', id: message.id, result }, transfer);
      } catch (error) {
        parentPort.postMessage({
          type: 'rendered',
          id: message.id,
          result: { ok: false, code: -1, error: error && error.message ? error.message : String(error) },
        });
      }
    });
  } catch (error) {
    fail(error && error.message ? error.message : String(error));
  }
})();
`;

type WorkerReply =
  | { type: 'ready'; apiVersion: number; manifestText: string; hasRender2: boolean }
  | { type: 'startup-error'; message: string }
  | { type: 'rendered'; id: number; result: WasmRenderResult & { pixels?: Float32Array } };

type StartupReply = Extract<WorkerReply, { type: 'ready' } | { type: 'startup-error' }>;

type RenderPending = {
  resolve: (result: WasmRenderResult) => void;
  timer: NodeJS.Timeout;
  target: Float32Array;
};

export class WasmSandbox {
  readonly manifest: WasmEffectManifest;
  readonly apiVersion: 1 | 2;
  private readonly bytes: Uint8Array;
  private readonly timeoutMs: number;
  private readonly maxPixels: number;
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, RenderPending>();
  private closed = false;

  private constructor(
    bytes: Uint8Array,
    manifest: WasmEffectManifest,
    apiVersion: 1 | 2,
    options: WasmSandboxOptions,
  ) {
    this.bytes = bytes;
    this.manifest = manifest;
    this.apiVersion = apiVersion;
    this.timeoutMs = options.timeoutMs ?? WASM_SANDBOX_TIMEOUT_MS;
    this.maxPixels = options.maxPixels ?? WASM_SANDBOX_MAX_PIXELS;
  }

  /** Compile and validate a module inside a worker, capping its memory before it runs. */
  static async load(bytes: Uint8Array | ArrayBuffer, options: WasmSandboxOptions = {}): Promise<WasmSandbox> {
    const source = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const maxModuleBytes = options.maxModuleBytes ?? WASM_SANDBOX_MODULE_LIMIT;
    if (source.byteLength > maxModuleBytes) {
      throw invalid(`The WebAssembly module is ${source.byteLength} bytes, over the ${maxModuleBytes}-byte limit.`);
    }
    const memoryLimitBytes = options.memoryLimitBytes ?? WASM_SANDBOX_MEMORY_LIMIT;
    const maxPages = Math.max(1, Math.floor(memoryLimitBytes / WASM_PAGE_BYTES));
    const capped = capWasmMemory(source, maxPages);
    const timeoutMs = options.timeoutMs ?? WASM_SANDBOX_TIMEOUT_MS;
    const worker = new Worker(WORKER_SOURCE, {
      eval: true,
      workerData: { bytes: capped },
    });
    const ready = await new Promise<StartupReply>((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        void worker.terminate();
        reject(invalid(`The WebAssembly effect did not start within ${timeoutMs} ms.`));
      }, timeoutMs);
      const onMessage = (message: WorkerReply): void => {
        if (message.type === 'ready' || message.type === 'startup-error') {
          cleanup();
          resolve(message);
        }
      };
      const onError = (error: Error): void => {
        cleanup();
        reject(invalid(`The WebAssembly effect could not start: ${error.message}`));
      };
      const onExit = (code: number): void => {
        cleanup();
        reject(invalid(`The WebAssembly effect exited (code ${code}) during startup.`));
      };
      const cleanup = (): void => {
        clearTimeout(timer);
        worker.off('message', onMessage);
        worker.off('error', onError);
        worker.off('exit', onExit);
      };
      worker.on('message', onMessage);
      worker.on('error', onError);
      worker.on('exit', onExit);
    }).catch((error: unknown) => {
      throw error;
    });
    if (ready.type === 'startup-error') {
      await worker.terminate().catch(() => undefined);
      throw invalid(ready.message);
    }
    if (ready.apiVersion !== 1 && ready.apiVersion !== 2) {
      await worker.terminate().catch(() => undefined);
      throw invalid(`Unsupported WebAssembly effect ABI version ${ready.apiVersion}; this build runs ABI 1 and 2.`);
    }
    if (ready.apiVersion === 2 && !ready.hasRender2) {
      await worker.terminate().catch(() => undefined);
      throw invalid('An ABI 2 WebAssembly effect must export ec_render2.');
    }
    let manifestJson: unknown;
    try {
      manifestJson = JSON.parse(ready.manifestText);
    } catch {
      await worker.terminate().catch(() => undefined);
      throw invalid('The effect manifest is not valid JSON.');
    }
    const parsed = WasmEffectManifestSchema.safeParse(manifestJson);
    if (!parsed.success) {
      await worker.terminate().catch(() => undefined);
      throw invalid(`The effect manifest is invalid: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`, {
        issues: parsed.error.issues,
      });
    }
    const sandbox = new WasmSandbox(capped, parsed.data, ready.apiVersion, options);
    sandbox.worker = worker;
    sandbox.attachWorker(worker);
    return sandbox;
  }

  flattenParams(values?: readonly number[]): number[] {
    return flattenWasmParams(this.manifest, values);
  }

  private attachWorker(worker: Worker): void {
    worker.on('message', (message: WorkerReply) => {
      if (message.type !== 'rendered') return;
      const pending = this.pending.get(message.id);
      if (pending === undefined) return;
      this.pending.delete(message.id);
      clearTimeout(pending.timer);
      const result = message.result;
      if (result.ok) {
        if (result.pixels) pending.target.set(result.pixels);
        pending.resolve({ ok: true, code: 0 });
      } else {
        pending.resolve({ ok: false, code: result.code, ...(result.error === undefined ? {} : { error: result.error }) });
      }
    });
    const broken = (reason: string): void => {
      if (this.worker === worker) this.worker = null;
      for (const [id, pending] of this.pending) {
        this.pending.delete(id);
        clearTimeout(pending.timer);
        pending.resolve({ ok: false, code: -1, error: reason });
      }
    };
    worker.on('error', (error: Error) => broken(`The WebAssembly effect crashed: ${error.message}`));
    worker.on('exit', (code) => broken(`The WebAssembly effect stopped (code ${code}).`));
  }

  private async ensureWorker(): Promise<Worker | null> {
    if (this.closed) return null;
    if (this.worker !== null) return this.worker;
    try {
      const worker = new Worker(WORKER_SOURCE, { eval: true, workerData: { bytes: this.bytes } });
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          cleanup();
          void worker.terminate();
          reject(invalid(`The WebAssembly effect did not start within ${this.timeoutMs} ms.`));
        }, this.timeoutMs);
        const onMessage = (message: WorkerReply): void => {
          if (message.type === 'ready') {
            cleanup();
            resolve();
          } else if (message.type === 'startup-error') {
            cleanup();
            reject(invalid(message.message));
          }
        };
        const onError = (error: Error): void => {
          cleanup();
          reject(invalid(`The WebAssembly effect could not start: ${error.message}`));
        };
        const onExit = (code: number): void => {
          cleanup();
          reject(invalid(`The WebAssembly effect exited (code ${code}) during startup.`));
        };
        const cleanup = (): void => {
          clearTimeout(timer);
          worker.off('message', onMessage);
          worker.off('error', onError);
          worker.off('exit', onExit);
        };
        worker.on('message', onMessage);
        worker.on('error', onError);
        worker.on('exit', onExit);
      });
      this.worker = worker;
      this.attachWorker(worker);
      return worker;
    } catch {
      return null;
    }
  }

  /** Render one frame in the worker; the caller's pixels are updated in place on success. */
  async render(frame: WasmFrame): Promise<WasmRenderResult> {
    if (this.closed) return { ok: false, code: -1, error: 'The WebAssembly sandbox is closed.' };
    const { width, height } = frame;
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
      throw invalid('A frame needs positive integer width and height.', { width, height });
    }
    const pixelCount = width * height * 4;
    if (pixelCount / 4 > this.maxPixels) {
      throw invalid(`A frame of ${width}x${height} is over the ${this.maxPixels}-pixel limit.`);
    }
    if (frame.pixels.length !== pixelCount) {
      throw invalid(`The frame buffer has ${frame.pixels.length} values; ${pixelCount} were expected.`, { expected: pixelCount });
    }
    const worker = await this.ensureWorker();
    if (worker === null) {
      return { ok: false, code: -1, error: this.closed ? 'The WebAssembly sandbox is closed.' : 'The WebAssembly effect could not be started.' };
    }
    const id = this.nextId;
    this.nextId += 1;
    const flat = this.flattenParams(frame.params);
    const pixels = new Float32Array(frame.pixels);
    const prev = frame.prev ? new Float32Array(frame.prev) : null;
    const next = frame.next ? new Float32Array(frame.next) : null;
    const result = await new Promise<WasmRenderResult>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        if (this.worker === worker) this.worker = null;
        void worker.terminate();
        resolve({ ok: false, code: -1, error: `The WebAssembly effect timed out after ${this.timeoutMs} ms.` });
      }, this.timeoutMs);
      this.pending.set(id, { timer, resolve, target: frame.pixels });
      worker.postMessage(
        {
          type: 'render',
          id,
          frame: {
            pixels,
            width,
            height,
            time: frame.time,
            scale: frame.scale ?? 1,
            params: flat,
            prev,
            next,
            prevTime: frame.prevTime ?? 0,
            nextTime: frame.nextTime ?? 0,
          },
        },
      );
    });
    return result;
  }

  /** Terminate the worker and release its resources. */
  async close(): Promise<void> {
    this.closed = true;
    const worker = this.worker;
    this.worker = null;
    for (const [id, pending] of this.pending) {
      this.pending.delete(id);
      clearTimeout(pending.timer);
      pending.resolve({ ok: false, code: -1, error: 'The WebAssembly sandbox is closed.' });
    }
    if (worker !== null) await worker.terminate().catch(() => undefined);
  }
}

/** Load a WebAssembly effect inside a capped worker-thread sandbox. */
export async function loadWasmEffectSandboxed(
  bytes: Uint8Array | ArrayBuffer,
  options: WasmSandboxOptions = {},
): Promise<WasmSandbox> {
  return WasmSandbox.load(bytes, options);
}
