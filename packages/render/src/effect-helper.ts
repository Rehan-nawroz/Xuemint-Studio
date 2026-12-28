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

type Pending = {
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
  private pending: Pending | null = null;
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
      const pending = this.pending;
      if (pending === null) return;
      this.pending = null;
      clearTimeout(pending.timer);
      pending.reject(new XuemintError('IO_FAILED', `${message}${this.stderr.trim() === '' ? '' : ` ${this.stderr.trim()}`}`, {}));
    };
    this.child.on('exit', (code) => fail(`The effect helper exited (code ${String(code)}) before replying.`));
    this.child.on('error', (error) => fail(`The effect helper could not start: ${error.message}`));
  }

  private handleMessage(message: Record<string, unknown>): void {
    const pending = this.pending;
    if (pending === null) return;
    const op = typeof message.op === 'string' ? message.op : '';
    if (!pending.expect.includes(op)) return;
    clearTimeout(pending.timer);
    this.pending = null;
    pending.resolve(message);
  }

  private request(payload: Record<string, unknown>, expect: string[], timeoutMs = this.timeoutMs): Promise<Record<string, unknown>> {
    if (this.closed) return Promise.reject(new XuemintError('IO_FAILED', 'The effect helper is not running.', {}));
    if (this.pending !== null) {
      return Promise.reject(new XuemintError('IO_FAILED', 'The effect helper is busy with another request.', {}));
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending !== null) this.pending = null;
        this.child.kill();
        reject(new XuemintError('IO_FAILED', `The effect helper did not reply within ${timeoutMs} ms.`, {}));
      }, timeoutMs);
      this.pending = { resolve, reject, timer, expect };
      this.child.stdin?.write(`${JSON.stringify(payload)}\n`);
    });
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

  /** Ask the helper to process one frame in place; the caller reads the pixels back afterwards. */
  async render(request: HelperRenderRequest): Promise<HelperRenderResult> {
    const reply = await this.request({ op: 'render', ...request }, ['done', 'error']);
    if (reply.op === 'error') return { ok: false, error: typeof reply.message === 'string' ? reply.message : 'The effect helper failed.' };
    return { ok: true };
  }

  /** Tell the helper an applied effect instance is gone (no reply). */
  destroy(instance: number): void {
    if (this.closed) return;
    this.child.stdin?.write(`${JSON.stringify({ op: 'destroy', instance })}\n`);
  }

  /** Heartbeat: resolves when the helper answers pong. */
  async ping(): Promise<void> {
    await this.request({ op: 'ping' }, ['pong']);
  }

  /** Shut the helper down and remove the frame exchange file. */
  async close(): Promise<void> {
    if (!this.closed) {
      try {
        this.child.stdin?.write(`${JSON.stringify({ op: 'shutdown' })}\n`);
        this.child.stdin?.end();
      } catch {
        // Already gone.
      }
      await new Promise<void>((resolve) => {
        if (this.closed) {
          resolve();
          return;
        }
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
