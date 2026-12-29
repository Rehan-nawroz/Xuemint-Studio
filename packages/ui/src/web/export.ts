import { XuemintError, type JobEvent, type Project } from '@xuemint/schema';
import { loadKernel } from './kernel.js';
import { MediaCache } from './media.js';
import { filmSeconds, visibleLayers } from './timeline.js';

export type BrowserRenderOptions = {
  format?: string;
  filename?: string;
  width?: number;
  height?: number;
  fps?: number;
  workers?: number;
  cache?: boolean;
  preset?: string;
  loudness?: number;
  truePeak?: number;
  masterGain?: number;
  sampleRate?: number;
  loudnessRange?: number;
  compressor?: unknown;
};

export type BrowserRenderResult = { path: string; duration: number; frames: number };

export type BrowserRenderFn = (
  project: Project,
  dir: string,
  media: MediaCache,
  options: BrowserRenderOptions,
  onEvent: (event: JobEvent) => void,
  signal: AbortSignal,
) => Promise<BrowserRenderResult>;

function parseHexColor(value: string): { r: number; g: number; b: number } {
  const match = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value.trim());
  if (match === null) return { r: 0, g: 0, b: 0 };
  return { r: parseInt(match[1]!, 16) / 255, g: parseInt(match[2]!, 16) / 255, b: parseInt(match[3]!, 16) / 255 };
}

function pickMime(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  const candidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type));
}

type Drawable = HTMLImageElement | HTMLVideoElement;

async function loadImage(url: string): Promise<HTMLImageElement | null> {
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
    return image;
  } catch {
    return null;
  }
}

async function loadVideo(url: string): Promise<HTMLVideoElement | null> {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;
  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadeddata = () => resolve();
      video.onerror = () => reject(new Error('The video could not be decoded.'));
    });
    return video;
  } catch {
    return null;
  }
}

async function seekVideo(video: HTMLVideoElement, time: number): Promise<void> {
  if (Math.abs(video.currentTime - time) < 0.001) return;
  await new Promise<void>((resolve) => {
    const done = (): void => resolve();
    video.onseeked = done;
    setTimeout(done, 250);
    video.currentTime = time;
  });
}

/**
 * Render the timeline to a video file in the browser (BM13): draw each frame on a canvas
 * (background, picture clips with their transforms and opacity) and record it with
 * MediaRecorder, then download the result. No server or FFmpeg is involved.
 */
export async function renderInBrowser(
  project: Project,
  dir: string,
  media: MediaCache,
  options: BrowserRenderOptions,
  onEvent: (event: JobEvent) => void,
  signal: AbortSignal,
): Promise<BrowserRenderResult> {
  if (typeof document === 'undefined' || typeof MediaRecorder === 'undefined') {
    throw new XuemintError('RENDER_FAILED', 'This browser cannot record video: MediaRecorder is unavailable.', {});
  }
  const mime = pickMime();
  if (mime === undefined) throw new XuemintError('RENDER_FAILED', 'This browser has no supported MediaRecorder video format.', {});
  const width = Math.max(2, Math.round(options.width ?? project.width));
  const height = Math.max(2, Math.round(options.height ?? project.height));
  const fps = Math.max(1, Math.round(options.fps ?? project.fps));
  const duration = filmSeconds(project);
  const frames = Math.max(1, Math.round(duration * fps));
  const kernel = await loadKernel();
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx === null) throw new XuemintError('RENDER_FAILED', 'The browser has no 2D canvas context.', {});
  const layerCanvas = document.createElement('canvas');
  layerCanvas.width = width;
  layerCanvas.height = height;
  const layerCtx = layerCanvas.getContext('2d', { willReadFrequently: true });
  if (layerCtx === null) throw new XuemintError('RENDER_FAILED', 'The browser has no 2D canvas context.', {});
  const background = parseHexColor(project.background);
  const frame = new Float32Array(width * height * 4);
  const stream = canvas.captureStream(fps);
  const recorder = new MediaRecorder(stream, { mimeType: mime });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) chunks.push(event.data);
  };
  const stopped = new Promise<void>((resolve) => {
    recorder.onstop = () => resolve();
  });
  recorder.start();
  const urls = new Map<string, string>();
  const drawables = new Map<string, Drawable | null>();
  const urlFor = async (assetId: string): Promise<string | null> => {
    const existing = urls.get(assetId);
    if (existing !== undefined) return existing;
    const blob = await media.blob(dir, assetId);
    if (blob === undefined) return null;
    const url = URL.createObjectURL(blob);
    urls.set(assetId, url);
    return url;
  };
  const drawableFor = async (assetId: string, kind: string): Promise<Drawable | null> => {
    if (drawables.has(assetId)) return drawables.get(assetId) ?? null;
    const url = await urlFor(assetId);
    if (url === null) {
      drawables.set(assetId, null);
      return null;
    }
    const drawable = kind === 'image' ? await loadImage(url) : kind === 'video' ? await loadVideo(url) : null;
    drawables.set(assetId, drawable);
    return drawable;
  };
  try {
    for (let frameIndex = 0; frameIndex < frames; frameIndex += 1) {
      if (signal.aborted) throw new XuemintError('RENDER_FAILED', 'The render was cancelled.', {});
      const time = frameIndex / fps;
      /* The background and every layer are composited as premultiplied RGBA floats by the wasm kernel. */
      kernel.fill(frame, background.r, background.g, background.b, 1);
      for (const layer of visibleLayers(project, time)) {
        if (layer.asset === null) continue;
        const drawable = await drawableFor(layer.asset.id, layer.asset.kind);
        if (drawable === null) continue;
        if (drawable instanceof HTMLVideoElement) await seekVideo(drawable, layer.localTime);
        layerCtx.clearRect(0, 0, width, height);
        layerCtx.save();
        layerCtx.translate(layer.clip.x * width, layer.clip.y * height);
        layerCtx.rotate((layer.clip.rotation * Math.PI) / 180);
        const drawWidth = width * layer.clip.scale;
        const drawHeight = height * layer.clip.scale;
        layerCtx.drawImage(drawable, -drawWidth / 2, -drawHeight / 2, drawWidth, drawHeight);
        layerCtx.restore();
        const image = layerCtx.getImageData(0, 0, width, height);
        const pixels = new Float32Array(width * height * 4);
        for (let i = 0; i < pixels.length; i += 4) {
          const alpha = image.data[i + 3]! / 255;
          pixels[i] = (image.data[i]! / 255) * alpha;
          pixels[i + 1] = (image.data[i + 1]! / 255) * alpha;
          pixels[i + 2] = (image.data[i + 2]! / 255) * alpha;
          pixels[i + 3] = alpha;
        }
        kernel.composite(frame, pixels, layer.opacity);
      }
      const out = ctx.createImageData(width, height);
      for (let i = 0; i < frame.length; i += 4) {
        const alpha = frame[i + 3]!;
        out.data[i] = alpha > 0 ? Math.round(Math.max(0, Math.min(1, frame[i]! / alpha)) * 255) : 0;
        out.data[i + 1] = alpha > 0 ? Math.round(Math.max(0, Math.min(1, frame[i + 1]! / alpha)) * 255) : 0;
        out.data[i + 2] = alpha > 0 ? Math.round(Math.max(0, Math.min(1, frame[i + 2]! / alpha)) * 255) : 0;
        out.data[i + 3] = Math.round(Math.max(0, Math.min(1, alpha)) * 255);
      }
      ctx.putImageData(out, 0, 0);
      onEvent({ type: 'progress', frame: frameIndex + 1, outTime: time });
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, Math.round(1000 / fps))));
    }
    recorder.stop();
    await stopped;
  } catch (error) {
    if (recorder.state !== 'inactive') recorder.stop();
    await stopped;
    throw error;
  } finally {
    for (const url of urls.values()) URL.revokeObjectURL(url);
  }
  const blob = new Blob(chunks, { type: mime });
  const filename = options.filename ?? `film.${mime.includes('mp4') ? 'mp4' : 'webm'}`;
  const downloadUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = downloadUrl;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
  return { path: filename, duration, frames };
}

type JobRecord = {
  id: string;
  dir: string;
  status: 'queued' | 'running' | 'done' | 'error' | 'cancelled';
  createdAt: string;
  events: JobEvent[];
  listeners: Set<(event: JobEvent) => void>;
  controller: AbortController;
  path?: string;
};

/** The browser build's render queue: one job per export, events streamed to subscribers. */
export class BrowserJobs {
  private readonly jobs = new Map<string, JobRecord>();
  private readonly render: BrowserRenderFn;
  private readonly now: () => Date;
  private counter = 0;

  constructor(options: { render?: BrowserRenderFn; now?: () => Date } = {}) {
    this.render = options.render ?? renderInBrowser;
    this.now = options.now ?? (() => new Date());
  }

  start(project: Project, dir: string, media: MediaCache, options: BrowserRenderOptions = {}): { jobId: string } {
    this.counter += 1;
    const id = `job_${this.counter}_${Math.random().toString(36).slice(2, 8)}`;
    const record: JobRecord = {
      id,
      dir,
      status: 'queued',
      createdAt: this.now().toISOString(),
      events: [],
      listeners: new Set(),
      controller: new AbortController(),
    };
    this.jobs.set(id, record);
    const emit = (event: JobEvent): void => {
      record.events.push(event);
      for (const listener of record.listeners) listener(event);
    };
    emit({ type: 'queued', jobId: id });
    record.status = 'running';
    void (async () => {
      try {
        const result = await this.render(project, dir, media, options, emit, record.controller.signal);
        record.status = 'done';
        record.path = result.path;
        emit({ type: 'done', path: result.path, duration: result.duration, frames: result.frames });
      } catch (error) {
        if (record.controller.signal.aborted) {
          record.status = 'cancelled';
          emit({ type: 'cancelled' });
          return;
        }
        record.status = 'error';
        emit({
          type: 'error',
          code: error instanceof XuemintError ? error.code : 'RENDER_FAILED',
          message: error instanceof Error ? error.message : String(error),
        });
      }
    })();
    return { jobId: id };
  }

  subscribe(id: string, listener: (event: JobEvent) => void): () => void {
    const record = this.jobs.get(id);
    if (record === undefined) return () => undefined;
    for (const event of record.events) listener(event);
    record.listeners.add(listener);
    return () => {
      record.listeners.delete(listener);
    };
  }

  cancel(id: string): void {
    const record = this.jobs.get(id);
    if (record === undefined) return;
    if (record.status === 'queued' || record.status === 'running') record.controller.abort();
  }

  list(): Array<{ id: string; dir: string; status: string; createdAt: string; path?: string }> {
    return [...this.jobs.values()].map((record) => ({
      id: record.id,
      dir: record.dir,
      status: record.status,
      createdAt: record.createdAt,
      ...(record.path === undefined ? {} : { path: record.path }),
    }));
  }
}
