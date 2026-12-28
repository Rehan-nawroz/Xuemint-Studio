import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Compressor, ExportFormat, FilmRange, JobEvent, Project } from '@xuemint/schema';
import { XuemintError, exportFormatSpec, resolveExportFormat } from '@xuemint/schema';
import { renderProject, type PresetName, type RenderResult, type VfxPluginRegistry } from '@xuemint/render';

export type JobStatus = 'queued' | 'running' | 'done' | 'error' | 'cancelled';

export type RenderRequest = {
  project: Project;
  projectDir: string;
  name: string;
  /** Project directory name as the Studio routes know it (the queue list filters on it). */
  projectDirName?: string;
  preset?: PresetName;
  /** Delivery format: H.264 MP4 (default), H.265 MP4, ProRes MOV, ProRes 4444 MOV, DNxHR MOV, WebM VP9 or a PNG frame folder. */
  format?: ExportFormat;
  /** Write an alpha channel (ProRes 4444, WebM VP9, PNG); defaults to the project's transparent background. */
  alpha?: boolean;
  loudness?: number;
  truePeak?: number;
  masterGain?: number;
  sampleRate?: number;
  loudnessRange?: number;
  /** Master-bus compressor (A18): a downward compressor on the finished mix before the gain and limiter. */
  compressor?: Compressor | null;
  range?: FilmRange;
  /** Parallel frame workers, 1..8 (Multi-Frame Rendering, A44). */
  workers?: number;
  /** Reuse and fill the render cache (A44); the Studio turns it on unless the caller says false. */
  cache?: boolean;
  /** Available VFX plug-in contributions keyed by pluginId/effectId (A45). */
  vfxPlugins?: VfxPluginRegistry;
};

export type Job = {
  id: string;
  status: JobStatus;
  events: JobEvent[];
  outPath: string;
  result: RenderResult | null;
  name: string;
  project: string;
};

type Listener = (event: JobEvent) => void;

type InternalJob = Job & {
  request: RenderRequest;
  controller: AbortController;
  listeners: Set<Listener>;
  timer: NodeJS.Timeout | null;
};

export type RenderQueueOptions = {
  retentionMs?: number;
  render?: typeof renderProject;
};

/** At most one render runs; the rest wait in order, and finished jobs linger for ten minutes. */
export class RenderQueue {
  private readonly jobs = new Map<string, InternalJob>();
  private readonly waiting: InternalJob[] = [];
  private readonly retentionMs: number;
  private readonly render: typeof renderProject;
  private running: InternalJob | null = null;

  constructor(options: RenderQueueOptions = {}) {
    this.retentionMs = options.retentionMs ?? 10 * 60 * 1000;
    this.render = options.render ?? renderProject;
  }

  add(request: RenderRequest): Job {
    const id = `job_${randomUUID()}`;
    const spec = exportFormatSpec(resolveExportFormat(request.format));
    const suffix = spec.sequence ? '-frames' : spec.extension;
    const outPath = join(request.projectDir, 'out', `${request.name}-${request.preset ?? 'native'}-${Date.now()}${suffix}`);
    const job: InternalJob = {
      id,
      status: 'queued',
      events: [],
      outPath,
      result: null,
      name: request.name,
      project: request.projectDirName ?? '',
      request,
      controller: new AbortController(),
      listeners: new Set(),
      timer: null,
    };
    this.jobs.set(id, job);
    this.waiting.push(job);
    this.emit(job, { type: 'queued', jobId: id });
    this.pump();
    return job;
  }

  get(id: string): Job | undefined {
    return this.jobs.get(id);
  }

  /** Every retained job, oldest first (the queue list). */
  list(): Job[] {
    return [...this.jobs.values()];
  }

  /** Replay the retained events and keep listening until the caller unsubscribes. */
  subscribe(id: string, listener: Listener): (() => void) | undefined {
    const job = this.jobs.get(id);
    if (job === undefined) return undefined;
    job.listeners.add(listener);
    return () => job.listeners.delete(listener);
  }

  /** Stop every queued or running job; the Studio is closing. */
  shutdown(): void {
    this.waiting.length = 0;
    for (const job of this.jobs.values()) {
      if (job.status === 'running' || job.status === 'queued') job.controller.abort();
      if (job.timer !== null) clearTimeout(job.timer);
    }
    this.jobs.clear();
  }

  async cancel(id: string): Promise<boolean> {
    const job = this.jobs.get(id);
    if (job === undefined) return false;
    if (job.status === 'queued') {
      job.status = 'cancelled';
      const index = this.waiting.indexOf(job);
      if (index >= 0) this.waiting.splice(index, 1);
      this.emit(job, { type: 'cancelled' });
      this.finish(job);
      return true;
    }
    if (job.status === 'running') {
      job.controller.abort();
      return true;
    }
    return false;
  }

  private pump(): void {
    if (this.running !== null) return;
    const next = this.waiting.shift();
    if (next === undefined) return;
    if (next.status !== 'queued') {
      this.pump();
      return;
    }
    this.running = next;
    next.status = 'running';
    void this.run(next);
  }

  private async run(job: InternalJob): Promise<void> {
    const { request } = job;
    try {
      const result = await this.render(request.project, {
        projectDir: request.projectDir,
        outPath: job.outPath,
        ...(request.preset === undefined ? {} : { preset: request.preset }),
        ...(request.format === undefined ? {} : { format: request.format }),
        ...(request.alpha === undefined ? {} : { alpha: request.alpha }),
        ...(request.loudness === undefined ? {} : { loudness: request.loudness }),
        ...(request.truePeak === undefined ? {} : { truePeak: request.truePeak }),
        ...(request.masterGain === undefined ? {} : { masterGain: request.masterGain }),
        ...(request.sampleRate === undefined ? {} : { sampleRate: request.sampleRate }),
        ...(request.loudnessRange === undefined ? {} : { loudnessRange: request.loudnessRange }),
        ...(request.compressor === undefined ? {} : { compressor: request.compressor }),
        ...(request.range === undefined ? {} : { range: request.range }),
        ...(request.workers === undefined ? {} : { workers: request.workers }),
        ...(request.cache === undefined ? {} : { cache: request.cache }),
        ...(request.vfxPlugins === undefined ? {} : { vfxPlugins: request.vfxPlugins }),
        signal: job.controller.signal,
        onProgress: (progress) => this.emit(job, { type: 'progress', ...progress }),
      });
      job.result = result;
      job.status = 'done';
      this.emit(job, { type: 'done', path: result.outPath, duration: result.duration, frames: result.frames });
    } catch (error) {
      await Promise.all([
        rm(job.outPath, { recursive: true, force: true }),
        rm(`${job.outPath}.part`, { recursive: true, force: true }),
      ]);
      if (job.controller.signal.aborted) {
        job.status = 'cancelled';
        this.emit(job, { type: 'cancelled' });
      } else {
        job.status = 'error';
        const code = error instanceof XuemintError ? error.code : 'RENDER_FAILED';
        const message = error instanceof Error ? error.message : 'The render failed.';
        this.emit(job, { type: 'error', code, message });
      }
    } finally {
      this.running = null;
      this.finish(job);
      this.pump();
    }
  }

  private finish(job: InternalJob): void {
    if (job.timer !== null) return;
    job.timer = setTimeout(() => {
      this.jobs.delete(job.id);
      job.listeners.clear();
    }, this.retentionMs);
    job.timer.unref?.();
  }

  private emit(job: InternalJob, event: JobEvent): void {
    job.events.push(event);
    if (job.events.length > 200) job.events.shift();
    for (const listener of job.listeners) listener(event);
  }
}