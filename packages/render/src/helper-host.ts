import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { XuemintError } from '@xuemint/schema';
import {
  EffectHelper,
  type HelperCallbacks,
  type HelperEffect,
  type HelperHello,
  type HelperPaddingRequest,
  type HelperRenderRequest,
  type HelperRenderResult,
} from './effect-helper.js';

/**
 * Managed external effect helpers (BM19), following EffectCraft's helper host (MIT OR
 * Apache-2.0): effects that stop their helper repeatedly are turned off and recorded in
 * `helper_blocklist.txt`, restarts are limited per minute, idle helpers are pinged before use,
 * and loaded bundles are replayed after a restart.
 */

export const HELPER_CRASH_LIMIT = 3;
export const HELPER_MAX_RESTARTS_PER_MINUTE = 5;
export const HELPER_BLOCKLIST_FILE = 'helper_blocklist.txt';
const MAX_BLOCKLIST_BYTES = 1024 * 1024;
const RESTART_WINDOW_MS = 60_000;

/** Persistent blocklist of effect ids whose helper stopped too often. */
export class HelperBlocklist {
  private readonly file: string | null;
  private readonly crashes = new Map<string, number>();
  private readonly blockedIds = new Set<string>();
  private readonly crashLimit: number;

  constructor(options: { stateDir?: string; crashLimit?: number } = {}) {
    this.file = options.stateDir === undefined ? null : join(options.stateDir, HELPER_BLOCKLIST_FILE);
    this.crashLimit = options.crashLimit ?? HELPER_CRASH_LIMIT;
  }

  /** Read the blocklist file; a missing file is an empty blocklist. */
  static async open(options: { stateDir?: string; crashLimit?: number } = {}): Promise<HelperBlocklist> {
    const blocklist = new HelperBlocklist(options);
    await blocklist.load();
    return blocklist;
  }

  async load(): Promise<void> {
    if (this.file === null) return;
    let text: string;
    try {
      text = await readFile(this.file, 'utf8');
    } catch {
      return;
    }
    if (Buffer.byteLength(text, 'utf8') > MAX_BLOCKLIST_BYTES) return;
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (line === '' || line.startsWith('#')) continue;
      this.blockedIds.add(line);
      this.crashes.set(line, Math.max(this.crashes.get(line) ?? 0, this.crashLimit));
    }
  }

  isBlocked(id: string): boolean {
    return this.blockedIds.has(id);
  }

  blocked(): string[] {
    return [...this.blockedIds].sort();
  }

  crashCount(id: string): number {
    return this.crashes.get(id) ?? 0;
  }

  /** Record a crash for an effect id; returns true when it reaches the block limit. */
  async noteCrash(id: string): Promise<boolean> {
    if (this.blockedIds.has(id)) return true;
    const count = (this.crashes.get(id) ?? 0) + 1;
    this.crashes.set(id, count);
    if (count >= this.crashLimit) {
      this.blockedIds.add(id);
      await this.save();
      return true;
    }
    return false;
  }

  async clear(): Promise<void> {
    this.crashes.clear();
    this.blockedIds.clear();
    await this.save();
  }

  private async save(): Promise<void> {
    if (this.file === null) return;
    await mkdir(dirname(this.file), { recursive: true });
    const lines = [
      '# Effects turned off after their helper stopped repeatedly.',
      '# One effect id per line; delete a line to allow the effect again.',
      ...this.blocked().filter((id) => !id.includes('\n') && !id.includes('\r')),
      '',
    ];
    await writeFile(this.file, lines.join('\n'), 'utf8');
  }
}

export type ManagedHelperOptions = {
  command: string;
  args?: string[];
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
  heartbeatAfterMs?: number;
  heartbeatTimeoutMs?: number;
  maxRestartsPerMinute?: number;
  blocklist?: HelperBlocklist;
  now?: () => number;
};

export type ManagedHelperStatus = {
  program: string;
  name: string | null;
  version: string | null;
  loads: string[];
  running: boolean;
  effects: string[];
  restarts: number;
  error: string | null;
  blocked: string[];
};

export type ManagedHelperLoad = { effects: HelperEffect[]; errors: string[] };

/** One helper process with restart bookkeeping, crash blocklisting and callback-aware renders. */
export class ManagedHelper {
  readonly blocklist: HelperBlocklist;
  private readonly options: ManagedHelperOptions;
  private helper: EffectHelper | null = null;
  private helloInfo: HelperHello | null = null;
  private effects: HelperEffect[] = [];
  private effectErrors: string[] = [];
  private loadedPaths: string[] = [];
  private restartTimes: number[] = [];
  private restarts = 0;
  private hasStarted = false;
  private lastUsed = 0;
  private lastError: string | null = null;
  private starting: Promise<void> | null = null;

  constructor(options: ManagedHelperOptions) {
    this.options = options;
    this.blocklist = options.blocklist ?? new HelperBlocklist();
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  /** Frame exchange file of the running helper, or null when it is stopped. */
  get framesPath(): string | null {
    return this.helper !== null && this.helper.alive ? this.helper.framesPath : null;
  }

  private mergeEffects(effects: HelperEffect[]): void {
    for (const effect of effects) {
      const id = typeof effect.manifest?.id === 'string' ? effect.manifest.id : '';
      const index = id === '' ? -1 : this.effects.findIndex((entry) => entry.manifest?.id === id);
      if (index >= 0) this.effects[index] = effect;
      else this.effects.push(effect);
    }
  }

  private effectIds(): string[] {
    return this.effects
      .map((effect) => (typeof effect.manifest?.id === 'string' ? effect.manifest.id : ''))
      .filter((id) => id !== '');
  }

  private async spawn(): Promise<void> {
    const helper = await EffectHelper.start({
      command: this.options.command,
      ...(this.options.args === undefined ? {} : { args: this.options.args }),
      ...(this.options.env === undefined ? {} : { env: this.options.env }),
      ...(this.options.timeoutMs === undefined ? {} : { timeoutMs: this.options.timeoutMs }),
    });
    try {
      const hello = await helper.hello();
      const described = await helper.describe();
      this.helloInfo = hello;
      this.effects = [...described.effects];
      this.effectErrors = [...described.errors];
      for (const path of this.loadedPaths) {
        try {
          const loaded = await helper.load(path);
          this.mergeEffects(loaded.effects);
          this.effectErrors.push(...loaded.errors);
        } catch (error) {
          this.effectErrors.push(`${path}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      this.helper = helper;
      this.lastError = null;
      this.lastUsed = this.now();
    } catch (error) {
      await helper.close().catch(() => undefined);
      throw error;
    }
  }

  /** Start the helper if needed; enforces the per-minute restart budget. */
  async ensureRunning(): Promise<void> {
    if (this.helper !== null && this.helper.alive) return;
    if (this.starting !== null) {
      await this.starting;
      return;
    }
    const attempt = (async () => {
      const now = this.now();
      if (this.hasStarted) {
        this.restartTimes = this.restartTimes.filter((stamp) => now - stamp < RESTART_WINDOW_MS);
        const maxRestarts = this.options.maxRestartsPerMinute ?? HELPER_MAX_RESTARTS_PER_MINUTE;
        if (this.restartTimes.length >= maxRestarts) {
          this.lastError = 'The effect helper keeps stopping and stays off until a retry scan.';
          throw new XuemintError('IO_FAILED', this.lastError, { restarts: this.restarts });
        }
        this.restartTimes.push(now);
        this.restarts += 1;
      }
      this.hasStarted = true;
      await this.spawn();
    })();
    this.starting = attempt;
    try {
      await attempt;
    } finally {
      if (this.starting === attempt) this.starting = null;
    }
  }

  /** Start the helper and report its identity and effects. */
  async start(): Promise<ManagedHelperStatus> {
    await this.ensureRunning();
    return this.status();
  }

  status(): ManagedHelperStatus {
    return {
      program: this.options.command,
      name: this.helloInfo?.name ?? null,
      version: this.helloInfo?.helper_version ?? null,
      loads: [...(this.helloInfo?.loads ?? [])],
      running: this.helper !== null && this.helper.alive,
      effects: this.effectIds(),
      restarts: this.restarts,
      error: this.lastError,
      blocked: this.blocklist.blocked(),
    };
  }

  /** Ping an idle helper before using it; a helper that misses the ping is stopped and restarted. */
  private async heartbeatIfIdle(): Promise<void> {
    if (this.helper === null || !this.helper.alive) return;
    const heartbeatAfter = this.options.heartbeatAfterMs ?? 30_000;
    if (this.lastUsed === 0 || this.now() - this.lastUsed <= heartbeatAfter) return;
    try {
      await this.helper.ping(this.options.heartbeatTimeoutMs ?? 10_000);
      this.lastUsed = this.now();
    } catch {
      await this.stop();
    }
  }

  private async chargeCrash(effectId: string, message: string): Promise<boolean> {
    await this.stop();
    this.lastError = message;
    return await this.blocklist.noteCrash(effectId);
  }

  /**
   * Render an effect through the managed helper. A refused frame returns the helper's error
   * without restarting; a crash or timeout stops the helper and charges a crash against the
   * effect, turning it off once it reaches the block limit.
   */
  async render(effectId: string, request: HelperRenderRequest, callbacks: HelperCallbacks = {}): Promise<HelperRenderResult> {
    if (this.blocklist.isBlocked(effectId)) {
      return {
        ok: false,
        error: `Effect ${effectId} is turned off because its helper stopped ${HELPER_CRASH_LIMIT} times.`,
      };
    }
    try {
      await this.ensureRunning();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.lastError = message;
      return { ok: false, error: message };
    }
    await this.heartbeatIfIdle();
    try {
      if (this.helper === null) await this.ensureRunning();
      const helper = this.helper;
      if (helper === null) throw new XuemintError('IO_FAILED', 'The effect helper is not running.', {});
      const result = await helper.render(request, callbacks);
      this.lastUsed = this.now();
      if (!result.ok) this.lastError = result.error;
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const blocked = await this.chargeCrash(effectId, message);
      return {
        ok: false,
        error: blocked
          ? `${message} Effect ${effectId} is turned off after ${HELPER_CRASH_LIMIT} crashes.`
          : message,
      };
    }
  }

  /** Load an effect bundle and remember it so a restarted helper replays the load. */
  async load(path: string): Promise<ManagedHelperLoad> {
    await this.ensureRunning();
    const helper = this.helper;
    if (helper === null) throw new XuemintError('IO_FAILED', 'The effect helper is not running.', {});
    try {
      const loaded = await helper.load(path);
      this.mergeEffects(loaded.effects);
      this.effectErrors.push(...loaded.errors);
      if (!this.loadedPaths.includes(path)) this.loadedPaths.push(path);
      this.lastUsed = this.now();
      return loaded;
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error);
      if (!(error instanceof XuemintError) || error.code !== 'PLUGIN_INVALID') await this.stop();
      throw error;
    }
  }

  /** Ask how many padding pixels an effect needs; returns 0 when blocked or the helper fails. */
  async padding(effectId: string, request: HelperPaddingRequest): Promise<number> {
    if (this.blocklist.isBlocked(effectId)) return 0;
    try {
      await this.ensureRunning();
      await this.heartbeatIfIdle();
      if (this.helper === null) await this.ensureRunning();
      const helper = this.helper;
      if (helper === null) throw new XuemintError('IO_FAILED', 'The effect helper is not running.', {});
      const pixels = await helper.padding(request);
      this.lastUsed = this.now();
      return pixels;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const refused = error instanceof XuemintError && error.code === 'PLUGIN_INVALID';
      if (!refused) await this.chargeCrash(effectId, message);
      else this.lastError = message;
      return 0;
    }
  }

  /** Remove every effect id from the blocklist and reset crash counts. */
  async clearBlocklist(): Promise<void> {
    await this.blocklist.clear();
  }

  /** Stop the helper process if one is running. */
  async stop(): Promise<void> {
    const helper = this.helper;
    this.helper = null;
    if (helper !== null) await helper.close().catch(() => undefined);
  }
}
