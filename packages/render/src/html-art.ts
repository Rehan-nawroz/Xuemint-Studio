import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { XuemintError, type Project } from '@xuemint/schema';
import { artFingerprint, artFrameRange, openArtCache, pruneArtCache, removeDir, writeArtCacheMeta } from './art-cache.js';
import { clipWindowInfo, windowProject } from './window.js';

/**
 * HTML/WebGL layers (BM1): an `.html` asset is captured frame by frame in headless Chrome or
 * Edge through the DevTools protocol and written as a PNG sequence the filtergraph reads like
 * any other picture. The page drives its own animation through `window.__seek(seconds)` (or
 * `window.__xuemint.seek(seconds)`); a page without either still renders its static DOM, and
 * `window.__ready` (a promise) is awaited once before the first frame.
 */

export type HtmlFile = {
  file: string;
  animated: boolean;
  width: number;
  height: number;
  duration: number;
  /** Clip frame index of sequence frame 1 (0 when the sequence starts at the clip start). */
  firstFrame: number;
};

export type PreparedHtml = {
  files: Record<string, HtmlFile>;
  cleanup: () => Promise<void>;
};

export type PrepareHtmlOptions = {
  projectDir: string;
  fps: number;
  /** Render window: only clips in the window are captured and only the frames the graph reads. */
  window?: { start: number; duration: number };
  /** Browser executable override; defaults to XUEMINT_CHROME, then Chrome/Edge on this machine. */
  chrome?: string;
  /** Per-frame capture timeout in milliseconds. */
  timeoutMs?: number;
};

const CHROME_CANDIDATES: Record<string, string[]> = {
  win32: [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ],
  darwin: [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ],
  linux: ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge'],
};

/** The Chrome/Edge executable to capture HTML layers with, or null when none is installed. */
export function findChrome(env: Record<string, string | undefined> = process.env, platform: string = process.platform): string | null {
  const override = env.XUEMINT_CHROME?.trim();
  if (override !== undefined && override !== '') return existsSync(override) ? override : null;
  const candidates = CHROME_CANDIDATES[platform] ?? CHROME_CANDIDATES.linux!;
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

type CdpMessage = { id?: number; method?: string; params?: Record<string, unknown>; result?: Record<string, unknown>; error?: { message?: string } };

export class CdpSession {
  private nextId = 0;
  private readonly pending = new Map<number, (message: CdpMessage) => void>();
  private readonly events: { method: string; params: Record<string, unknown> }[] = [];
  private readonly waiters: { method: string; resolve: (params: Record<string, unknown>) => void }[] = [];

  constructor(private readonly socket: WebSocket) {
    socket.onmessage = (event) => {
      const message = JSON.parse(String(event.data)) as CdpMessage;
      if (message.id !== undefined) {
        const resolve = this.pending.get(message.id);
        if (resolve !== undefined) {
          this.pending.delete(message.id);
          resolve(message);
        }
        return;
      }
      if (message.method === undefined) return;
      const params = message.params ?? {};
      const waiter = this.waiters.findIndex((entry) => entry.method === message.method);
      if (waiter >= 0) {
        const [entry] = this.waiters.splice(waiter, 1);
        entry!.resolve(params);
      } else {
        this.events.push({ method: message.method, params });
      }
    };
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<CdpMessage> {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, (message) => {
        if (message.error !== undefined) reject(new Error(message.error.message ?? `CDP ${method} failed`));
        else resolve(message);
      });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  waitFor(method: string, timeoutMs: number): Promise<Record<string, unknown>> {
    const queued = this.events.findIndex((event) => event.method === method);
    if (queued >= 0) {
      const [event] = this.events.splice(queued, 1);
      return Promise.resolve(event!.params);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${method}`)), timeoutMs);
      this.waiters.push({
        method,
        resolve: (params) => {
          clearTimeout(timer);
          resolve(params);
        },
      });
    });
  }
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export async function waitForPageTarget(port: number, timeoutMs: number): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      const targets = (await response.json()) as { type?: string; webSocketDebuggerUrl?: string }[];
      const page = targets.find((target) => target.type === 'page' && target.webSocketDebuggerUrl !== undefined);
      if (page?.webSocketDebuggerUrl !== undefined) return page.webSocketDebuggerUrl;
    } catch {
      // The browser is still starting.
    }
    await sleep(120);
  }
  throw new Error('The browser did not open a DevTools page target in time.');
}

export async function evaluate(session: CdpSession, expression: string, timeoutMs: number): Promise<unknown> {
  const message = await session.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  const result = message.result as { result?: { value?: unknown }; exceptionDetails?: { text?: string; exception?: { description?: string } } } | undefined;
  if (result?.exceptionDetails !== undefined) {
    throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? 'Page script failed.');
  }
  return result?.result?.value;
}

/**
 * Capture frames [firstFrame..firstFrame+count-1] of an HTML page into `outDir/frame-000001.png...`
 * with headless Chrome/Edge over the DevTools protocol.
 */
export async function captureHtmlFrames(opts: {
  chrome: string;
  pagePath: string;
  width: number;
  height: number;
  fps: number;
  firstFrame: number;
  count: number;
  outDir: string;
  timeoutMs?: number;
}): Promise<void> {
  const timeoutMs = opts.timeoutMs ?? 30000;
  const profile = await mkdtemp(join(tmpdir(), 'xuemint-html-'));
  const port = 9400 + Math.floor(Math.random() * 400);
  const child: ChildProcess = spawn(
    opts.chrome,
    [
      '--headless=new',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${join(profile, 'profile')}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--hide-scrollbars',
      '--mute-audio',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      `--window-size=${opts.width},${opts.height}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  let stderr = '';
  child.stderr?.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8');
    if (stderr.length > 4000) stderr = stderr.slice(-2000);
  });
  let socket: WebSocket | null = null;
  try {
    const wsUrl = await waitForPageTarget(port, timeoutMs);
    socket = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      socket!.onopen = () => resolve();
      socket!.onerror = () => reject(new Error('Could not connect to the browser DevTools socket.'));
    });
    const session = new CdpSession(socket);
    await session.send('Page.enable');
    await session.send('Runtime.enable');
    await session.send('Emulation.setDeviceMetricsOverride', {
      width: opts.width,
      height: opts.height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    const url = `file:///${opts.pagePath.replace(/\\/g, '/').replace(/^\/+/, '')}`;
    const loaded = session.waitFor('Page.loadEventFired', timeoutMs);
    await session.send('Page.navigate', { url });
    await loaded;
    await evaluate(session, 'Promise.resolve(window.__ready).then(() => true)', timeoutMs);
    for (let index = 0; index < opts.count; index += 1) {
      const at = (opts.firstFrame + index) / opts.fps;
      await evaluate(
        session,
        `(() => { const s = window.__seek ?? (window.__xuemint && window.__xuemint.seek); if (typeof s === 'function') return s(${at}); document.documentElement.style.setProperty('--xuemint-time', '${at}'); window.dispatchEvent(new CustomEvent('xuemint-seek', { detail: ${at} })); return true; })()`,
        timeoutMs,
      );
      const shot = await session.send('Page.captureScreenshot', { format: 'png' });
      const data = (shot.result as { data?: string } | undefined)?.data;
      if (data === undefined) throw new Error('The browser returned no screenshot data.');
      await writeFile(join(opts.outDir, `frame-${String(index + 1).padStart(6, '0')}.png`), Buffer.from(data, 'base64'));
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new XuemintError('IO_FAILED', `HTML capture failed: ${detail}`, { cause: detail, stderr: stderr.trim() });
  } finally {
    try {
      socket?.close();
    } catch {
      // Already closed.
    }
    child.kill();
    await rm(profile, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * Screenshot one page (the Studio UI, a share page, any http/https/file URL) with headless
 * Chrome or Edge over the DevTools protocol, for the control channel's `screenshot` action.
 */
export async function capturePageScreenshot(opts: {
  url: string;
  outPath: string;
  width?: number;
  height?: number;
  chrome?: string;
  timeoutMs?: number;
  waitMs?: number;
}): Promise<{ outPath: string; width: number; height: number }> {
  const chrome = opts.chrome ?? findChrome();
  if (chrome === null) {
    throw new XuemintError('CHROME_MISSING', 'No Chrome or Edge was found for screenshots; set XUEMINT_CHROME.', {});
  }
  const width = opts.width ?? 1440;
  const height = opts.height ?? 900;
  const timeoutMs = opts.timeoutMs ?? 30000;
  const waitMs = opts.waitMs ?? 500;
  const profile = await mkdtemp(join(tmpdir(), 'xuemint-shot-'));
  const port = 9800 + Math.floor(Math.random() * 400);
  const child: ChildProcess = spawn(
    chrome,
    [
      '--headless=new',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${join(profile, 'profile')}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--hide-scrollbars',
      '--mute-audio',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      `--window-size=${width},${height}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  let stderr = '';
  child.stderr?.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8');
    if (stderr.length > 4000) stderr = stderr.slice(-2000);
  });
  let socket: WebSocket | null = null;
  try {
    const wsUrl = await waitForPageTarget(port, timeoutMs);
    socket = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      socket!.onopen = () => resolve();
      socket!.onerror = () => reject(new Error('Could not connect to the browser DevTools socket.'));
    });
    const session = new CdpSession(socket);
    await session.send('Page.enable');
    await session.send('Runtime.enable');
    await session.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    const loaded = session.waitFor('Page.loadEventFired', timeoutMs);
    await session.send('Page.navigate', { url: opts.url });
    await loaded;
    if (waitMs > 0) await sleep(waitMs);
    const shot = await session.send('Page.captureScreenshot', { format: 'png' });
    const data = (shot.result as { data?: string } | undefined)?.data;
    if (data === undefined) throw new Error('The browser returned no screenshot data.');
    await writeFile(opts.outPath, Buffer.from(data, 'base64'));
    return { outPath: opts.outPath, width, height };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new XuemintError('IO_FAILED', `Screenshot failed: ${detail}`, { cause: detail, stderr: stderr.trim() });
  } finally {
    try {
      socket?.close();
    } catch {
      // Already closed.
    }
    child.kill();
    await rm(profile, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * Capture the HTML layers the graph reads into `<project>/.xuemint/html/<clipId>/`; the returned
 * map is what `compile` reads for `htmlFiles`. Frames are cached by page fingerprint and clip
 * frame range, so a still captures only the frames it shows and a later render reuses them.
 */
export async function prepareHtml(project: Project, opts: PrepareHtmlOptions): Promise<PreparedHtml> {
  const files: Record<string, HtmlFile> = {};
  const created: string[] = [];
  const cleanup = async (): Promise<void> => {
    for (const dir of created) await removeDir(dir);
  };
  const assets = new Map(project.assets.map((asset) => [asset.id, asset]));
  const width = project.width;
  const height = project.height;
  const fps = opts.fps;
  const plan = opts.window === undefined ? null : windowProject(project, opts.window.start, opts.window.duration, fps);
  const windows = new Map<string, { head: number; start: number; duration: number }>();
  if (plan !== null) {
    for (const track of plan.project.tracks) {
      for (const clip of track.clips) {
        windows.set(clip.id, { head: clipWindowInfo(clip)?.head ?? 0, start: clip.start, duration: clip.duration });
      }
    }
  }
  const rootTracks = new Set(project.tracks.map((track) => track.id));
  const tracks = [...project.tracks, ...project.compositions.flatMap((comp) => comp.tracks)];
  let chrome: string | null | undefined;
  for (const track of tracks) {
    const windowed = plan !== null && rootTracks.has(track.id);
    for (const clip of track.clips) {
      if (clip.assetId === null) continue;
      const asset = assets.get(clip.assetId);
      if (asset?.kind !== 'html') continue;
      if (windowed && !windows.has(clip.id)) continue;
      const info = windowed ? windows.get(clip.id)! : null;
      const head = info?.head ?? 0;
      const span = info === null ? clip.duration : Math.min(info.duration, Math.max(0, plan!.graphDuration - info.start));
      const totalFrames = Math.max(1, Math.ceil(clip.duration * fps - 1e-9));
      const range = artFrameRange(head, span, fps, totalFrames);
      const dir = join(opts.projectDir, '.xuemint', 'html', clip.id);
      const fingerprint = artFingerprint({ html: asset.sha256 ?? asset.path, width, height, fps, duration: clip.duration });
      const cache = await openArtCache(dir, fingerprint, range);
      if (!cache.hit) {
        if (chrome === undefined) chrome = opts.chrome ?? findChrome();
        if (chrome === null) {
          throw new XuemintError(
            'CHROME_MISSING',
            'HTML layers need Chrome or Edge for headless capture. Install Chrome or Edge, or set XUEMINT_CHROME to the browser executable.',
            { assetId: asset.id },
          );
        }
        const pagePath = isAbsolute(asset.path) ? asset.path : join(opts.projectDir, asset.path);
        await captureHtmlFrames({
          chrome,
          pagePath,
          width,
          height,
          fps,
          firstFrame: cache.firstFrame,
          count: cache.lastFrame - cache.firstFrame + 1,
          outDir: dir,
          ...(opts.timeoutMs === undefined ? {} : { timeoutMs: opts.timeoutMs }),
        });
        await writeArtCacheMeta(dir, fingerprint, cache.firstFrame, cache.lastFrame);
        created.push(dir);
      }
      files[clip.id] = { file: join(dir, 'frame-%06d.png'), animated: true, width, height, duration: clip.duration, firstFrame: cache.firstFrame };
    }
  }
  await pruneArtCache(join(opts.projectDir, '.xuemint', 'html'), 2000);
  return { files, cleanup };
}
