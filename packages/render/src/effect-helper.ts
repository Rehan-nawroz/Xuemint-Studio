import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { XuemintError } from '@xuemint/schema';

/**
 * External effect helper protocol (BM19), following EffectCraft's helper protocol v1
 * (MIT OR Apache-2.0): a helper is a child process started with `--xuemint-helper` that speaks
 * JSON lines on stdin/stdout (replies prefixed with `@xm-helper `) and exchanges frames through
 * a shared file of premultiplied RGBA float pixels. Helpers run native code outside the app;
 * a crash or timeout fails only the request.
 */

export const HELPER_PROTOCOL_VERSION = 1;
export const HELPER_PREFIX = '@xm-helper ';
export const HELPER_FLAG = '--xuemint-helper';
export const HELPER_MAX_PIXELS = 2 ** 28;
export const HELPER_MAX_PADDING = 4096;

export type HelperImageRef = {
  offset: number;
  width: number;
  height: number;
  origin: [number, number];
  scale: number;
};

export type HelperEffect = { manifest: Record<string, unknown>; padding?: boolean };

export type HelperHello = { name: string; helper_version?: string; loads?: string[] };

export type HelperRenderRequest = {
  effect: string;
  instance: number;
  time: number;
  frame: HelperImageRef;
  layer_size: [number, number];
  flat: number[];
  texts?: string[];
  key_times?: Record<string, number[]>;
  frame_rate?: number;
  frame_range?: [number, number] | null;
};

export type HelperRenderResult = { ok: true } | { ok: false; error: string };

export type HelperImage = {
  pixels: Float32Array;
  width: number;
  height: number;
  origin?: [number, number];
  scale?: number;
};

export type HelperParams = { flat: number[]; texts?: string[] };

export type HelperCallbacks = {
  /** Answer `input_at`: the input clip frame at that time, or null when the clip has no frame. */
  inputAt?: (time: number) => HelperImage | null | Promise<HelperImage | null>;
  /** Answer `layer_input`: another layer's rendered frame, or null when absent. */
  layerInput?: (param: string, time: number) => HelperImage | null | Promise<HelperImage | null>;
  /** Answer `params_at`: animated parameter values at that time, or null for defaults. */
  paramsAt?: (time: number) => HelperParams | null | Promise<HelperParams | null>;
};

export type HelperPaddingRequest = {
  effect: string;
  instance: number;
  time: number;
  scale?: number;
  layer_size: [number, number];
  flat: number[];
  texts?: string[];
};

/** Write premultiplied RGBA float pixels into the frame exchange file at the image ref's offset. */
export async function writeHelperFrame(framesPath: string, ref: HelperImageRef, pixels: Float32Array): Promise<void> {
  const expected = ref.width * ref.height * 4;
  if (pixels.length !== expected) {
    throw new XuemintError('INVALID_ARGS', `A helper frame needs ${expected} pixel values, got ${pixels.length}.`, {
      expected,
      got: pixels.length,
    });
  }
  const handle = await open(framesPath, 'r+');
  try {
    const buffer = Buffer.alloc(expected * 4);
    for (let i = 0; i < expected; i += 1) buffer.writeFloatLE(pixels[i]!, i * 4);
    await handle.write(buffer, 0, buffer.length, ref.offset);
  } finally {
    await handle.close();
  }
}

/** Read premultiplied RGBA float pixels back from the frame exchange file. */
export async function readHelperFrame(framesPath: string, ref: HelperImageRef): Promise<Float32Array> {
  const expected = ref.width * ref.height * 4;
  const handle = await open(framesPath, 'r');
  try {
    const buffer = Buffer.alloc(expected * 4);
    await handle.read(buffer, 0, buffer.length, ref.offset);
    const pixels = new Float32Array(expected);
    for (let i = 0; i < expected; i += 1) pixels[i] = buffer.readFloatLE(i * 4);
    return pixels;
  } finally {
    await handle.close();
  }
}

function align64(value: number): number {
  return Math.ceil(value / 64) * 64;
}

type Waiter = {
  resolve: (message: Record<string, unknown>) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
  expect: string[];
};

export class EffectHelper {
  private readonly child: ChildProcess;
  private readonly framesDir: string;
  readonly framesPath: string;
  private readonly timeoutMs: number;
  private buffer = '';
  private stderr = '';
  private waiter: Waiter | null = null;
  private inbox: Record<string, unknown>[] = [];
  private busy = false;
  private closed = false;

  private constructor(child: ChildProcess, framesDir: string, framesPath: string, timeoutMs: number) {
    this.child = child;
    this.framesDir = framesDir;
    this.framesPath = framesPath;
    this.timeoutMs = timeoutMs;
    this.attach();
  }

  /** Start a helper process: `<command> [...args] --xuemint-helper` with piped stdio. */
  static async start(options: {
    command: string;
    args?: string[];
    timeoutMs?: number;
    env?: Record<string, string | undefined>;
  }): Promise<EffectHelper> {
    const framesDir = await mkdtemp(join(tmpdir(), 'xuemint-helper-'));
    const framesPath = join(framesDir, 'frames.bin');
    await writeFile(framesPath, '');
    const stateDir = join(framesDir, 'state');
    await mkdir(stateDir, { recursive: true });
    const child = spawn(options.command, [...(options.args ?? []), HELPER_FLAG], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...options.env, XUEMINT_HELPER_STATE_DIR: stateDir },
      windowsHide: true,
    });
    return new EffectHelper(child, framesDir, framesPath, options.timeoutMs ?? 120_000);
  }

  get alive(): boolean {
    return !this.closed;
  }

  private attach(): void {
    this.child.stdout?.setEncoding('utf8');
    this.child.stdout?.on('data', (chunk: string) => {
      this.buffer += chunk;
      let index = this.buffer.indexOf('\n');
      while (index >= 0) {
        const line = this.buffer.slice(0, index).replace(/\r$/, '');
        this.buffer = this.buffer.slice(index + 1);
        if (line.startsWith(HELPER_PREFIX)) {
          try {
            const message = JSON.parse(line.slice(HELPER_PREFIX.length)) as Record<string, unknown>;
            this.handleMessage(message);
          } catch {
            // A malformed reply is ignored; the pending request times out.
          }
        }
        index = this.buffer.indexOf('\n');
      }
    });
    this.child.stderr?.setEncoding('utf8');
    this.child.stderr?.on('data', (chunk: string) => {
      this.stderr = (this.stderr + chunk).slice(-4000);
    });
    const fail = (message: string): void => {
      this.closed = true;
      const waiter = this.waiter;
      if (waiter === null) return;
      this.waiter = null;
      clearTimeout(waiter.timer);
      waiter.reject(new XuemintError('IO_FAILED', `${message}${this.stderr.trim() === '' ? '' : ` ${this.stderr.trim()}`}`, {}));
    };
    this.child.on('exit', (code) => fail(`The effect helper exited (code ${String(code)}) before replying.`));
    this.child.on('error', (error) => fail(`The effect helper could not start: ${error.message}`));
  }

  private handleMessage(message: Record<string, unknown>): void {
    const op = typeof message.op === 'string' ? message.op : '';
    const waiter = this.waiter;
    if (waiter !== null && waiter.expect.includes(op)) {
      clearTimeout(waiter.timer);
      this.waiter = null;
      waiter.resolve(message);
      return;
    }
    if (op !== '') {
      if (this.inbox.length >= 64) this.inbox.shift();
      this.inbox.push(message);
    }
  }

  private send(payload: Record<string, unknown>): void {
    try {
      this.child.stdin?.write(`${JSON.stringify(payload)}\n`);
    } catch (error) {
      throw new XuemintError('IO_FAILED', `The effect helper could not be written to: ${error instanceof Error ? error.message : String(error)}`, {});
    }
  }

  private nextMessage(expect: string[], timeoutMs: number): Promise<Record<string, unknown>> {
    const index = this.inbox.findIndex((message) => expect.includes(String(message.op ?? '')));
    if (index >= 0) return Promise.resolve(this.inbox.splice(index, 1)[0]!);
    if (this.closed) return Promise.reject(new XuemintError('IO_FAILED', 'The effect helper is not running.', {}));
    if (this.waiter !== null) {
      return Promise.reject(new XuemintError('IO_FAILED', 'The effect helper is busy with another request.', {}));
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.waiter === null) return;
        this.waiter = null;
        this.closed = true;
        this.child.kill();
        reject(new XuemintError('IO_FAILED', `The effect helper did not reply within ${timeoutMs} ms.`, {}));
      }, timeoutMs);
      this.waiter = { resolve, reject, timer, expect };
    });
  }

  private async request(payload: Record<string, unknown>, expect: string[], timeoutMs = this.timeoutMs): Promise<Record<string, unknown>> {
    if (this.closed) throw new XuemintError('IO_FAILED', 'The effect helper is not running.', {});
    if (this.busy) throw new XuemintError('IO_FAILED', 'The effect helper is busy with another request.', {});
    this.busy = true;
    try {
      this.send(payload);
      return await this.nextMessage(expect, timeoutMs);
    } finally {
      this.busy = false;
    }
  }

  /** First message: hand the helper the frame exchange file path and read its identity. */
  async hello(): Promise<HelperHello> {
    const reply = await this.request({ op: 'hello', version: HELPER_PROTOCOL_VERSION, frames: this.framesPath }, ['hello']);
    if (reply.version !== HELPER_PROTOCOL_VERSION) {
      throw new XuemintError(
        'PLUGIN_INVALID',
        `The effect helper speaks protocol version ${String(reply.version)}; this build speaks ${HELPER_PROTOCOL_VERSION}.`,
        { version: reply.version },
      );
    }
    return {
      name: typeof reply.name === 'string' ? reply.name : 'helper',
      ...(typeof reply.helper_version === 'string' ? { helper_version: reply.helper_version } : {}),
      ...(Array.isArray(reply.loads) ? { loads: reply.loads.filter((entry): entry is string => typeof entry === 'string') } : {}),
    };
  }

  /** List the effects the helper offers (manifests in plug-in API shape). */
  async describe(): Promise<{ effects: HelperEffect[]; errors: string[] }> {
    const reply = await this.request({ op: 'describe' }, ['effects', 'error']);
    if (reply.op === 'error') {
      throw new XuemintError('PLUGIN_INVALID', `The effect helper refused describe: ${String(reply.message ?? 'unknown error')}`, {});
    }
    const effects = Array.isArray(reply.effects) ? (reply.effects as HelperEffect[]) : [];
    const errors = Array.isArray(reply.errors) ? reply.errors.filter((entry): entry is string => typeof entry === 'string') : [];
    return { effects, errors };
  }

  /** Ask a helper to load an effect bundle; merges into what the helper already offers. */
  async load(path: string): Promise<{ effects: HelperEffect[]; errors: string[] }> {
    if (typeof path !== 'string' || path.trim() === '') {
      throw new XuemintError('INVALID_ARGS', 'A helper load needs a non-empty bundle path.', {});
    }
    const reply = await this.request({ op: 'load', path }, ['effects', 'error']);
    if (reply.op === 'error') {
      throw new XuemintError('PLUGIN_INVALID', `The effect helper refused load: ${String(reply.message ?? 'unknown error')}`, {});
    }
    const effects = Array.isArray(reply.effects) ? (reply.effects as HelperEffect[]) : [];
    const errors = Array.isArray(reply.errors) ? reply.errors.filter((entry): entry is string => typeof entry === 'string') : [];
    return { effects, errors };
  }

  /** Ask the helper how many extra padding pixels the effect needs for this frame. */
  async padding(request: HelperPaddingRequest): Promise<number> {
    const reply = await this.request({ op: 'padding', ...request }, ['padding', 'error']);
    if (reply.op === 'error') {
      throw new XuemintError('PLUGIN_INVALID', `The effect helper refused padding: ${String(reply.message ?? 'unknown error')}`, {});
    }
    const pixels = typeof reply.pixels === 'number' && Number.isFinite(reply.pixels) ? Math.trunc(reply.pixels) : 0;
    if (pixels < 0 || pixels > HELPER_MAX_PADDING) {
      throw new XuemintError('PLUGIN_INVALID', `The effect helper asked for ${pixels} padding pixels; at most ${HELPER_MAX_PADDING} are allowed.`, {
        pixels,
      });
    }
    return pixels;
  }

  private async answerImage(
    image: HelperImage | null | undefined,
    top: number,
  ): Promise<{ message: Record<string, unknown>; top: number }> {
    if (image === null || image === undefined) return { message: { op: 'image', image: null }, top };
    const { width, height, pixels } = image;
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
      throw new XuemintError('INVALID_ARGS', 'A helper callback image needs positive integer width and height.', { width, height });
    }
    const expected = width * height * 4;
    if (pixels.length !== expected) {
      throw new XuemintError('INVALID_ARGS', `A helper callback image needs ${expected} pixel values, got ${pixels.length}.`, {
        expected,
        got: pixels.length,
      });
    }
    if (width * height > HELPER_MAX_PIXELS) {
      throw new XuemintError('INVALID_ARGS', `A helper callback image of ${width}x${height} is over the ${HELPER_MAX_PIXELS}-pixel limit.`, {});
    }
    const ref: HelperImageRef = {
      offset: top,
      width,
      height,
      origin: image.origin ?? [0, 0],
      scale: image.scale ?? 1,
    };
    await writeHelperFrame(this.framesPath, ref, pixels);
    return { message: { op: 'image', image: ref }, top: align64(top + width * height * 16) };
  }

  /**
   * Ask the helper to process one frame in place; the caller reads the pixels back afterwards.
   * While the helper renders it may ask for `input_at`, `layer_input` or `params_at`; each callback
   * is answered from the host (an image is written above the frame in the exchange file).
   */
  async render(request: HelperRenderRequest, callbacks: HelperCallbacks = {}): Promise<HelperRenderResult> {
    if (this.closed) throw new XuemintError('IO_FAILED', 'The effect helper is not running.', {});
    if (this.busy) throw new XuemintError('IO_FAILED', 'The effect helper is busy with another request.', {});
    this.busy = true;
    try {
      this.send({ op: 'render', ...request });
      let top = align64(request.frame.offset + request.frame.width * request.frame.height * 16);
      let callbackError: string | null = null;
      for (;;) {
        const reply = await this.nextMessage(['done', 'error', 'input_at', 'layer_input', 'params_at'], this.timeoutMs);
        const op = String(reply.op ?? '');
        if (op === 'done') {
          return callbackError === null ? { ok: true } : { ok: false, error: callbackError };
        }
        if (op === 'error') {
          return { ok: false, error: typeof reply.message === 'string' ? reply.message : 'The effect helper failed.' };
        }
        const time = typeof reply.time === 'number' && Number.isFinite(reply.time) ? reply.time : 0;
        if (op === 'input_at') {
          let image: HelperImage | null | undefined = null;
          try {
            image = callbacks.inputAt === undefined ? null : await callbacks.inputAt(time);
            const answer = await this.answerImage(image, top);
            top = answer.top;
            this.send(answer.message);
          } catch (error) {
            callbackError = `input_at callback failed: ${error instanceof Error ? error.message : String(error)}`;
            this.send({ op: 'image', image: null });
          }
          continue;
        }
        if (op === 'layer_input') {
          const param = typeof reply.param === 'string' ? reply.param : '';
          try {
            const image = callbacks.layerInput === undefined ? null : await callbacks.layerInput(param, time);
            const answer = await this.answerImage(image, top);
            top = answer.top;
            this.send(answer.message);
          } catch (error) {
            callbackError = `layer_input callback failed: ${error instanceof Error ? error.message : String(error)}`;
            this.send({ op: 'image', image: null });
          }
          continue;
        }
        if (op === 'params_at') {
          try {
            const params = callbacks.paramsAt === undefined ? null : await callbacks.paramsAt(time);
            this.send({
              op: 'params',
              values: params === null ? null : [params.flat, params.texts ?? []],
            });
          } catch (error) {
            callbackError = `params_at callback failed: ${error instanceof Error ? error.message : String(error)}`;
            this.send({ op: 'params', values: null });
          }
        }
      }
    } finally {
      this.busy = false;
    }
  }

  /** Tell the helper an applied effect instance is gone (no reply). */
  destroy(instance: number): void {
    if (this.closed) return;
    try {
      this.child.stdin?.write(`${JSON.stringify({ op: 'destroy', instance })}\n`);
    } catch {
      // Already gone.
    }
  }

  /** Heartbeat: resolves when the helper answers pong. */
  async ping(timeoutMs = this.timeoutMs): Promise<void> {
    await this.request({ op: 'ping' }, ['pong'], timeoutMs);
  }

  /** Shut the helper down and remove the frame exchange file. */
  async close(): Promise<void> {
    if (!this.closed) {
      this.closed = true;
      const waiter = this.waiter;
      if (waiter !== null) {
        this.waiter = null;
        clearTimeout(waiter.timer);
        waiter.reject(new XuemintError('IO_FAILED', 'The effect helper was closed before replying.', {}));
      }
      try {
        this.child.stdin?.write(`${JSON.stringify({ op: 'shutdown' })}\n`);
        this.child.stdin?.end();
      } catch {
        // Already gone.
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          this.child.kill();
          resolve();
        }, 2000);
        this.child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    await rm(this.framesDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
