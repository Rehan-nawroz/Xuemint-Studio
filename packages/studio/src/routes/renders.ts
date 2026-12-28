import type { IncomingMessage, ServerResponse } from 'node:http';
import { basename, join } from 'node:path';
import type { ProjectStore } from '@xuemint/core';
import {
  XuemintError,
  alphaProblem,
  colorProblem,
  exportFormatProblem,
  masteringProblem,
  renderWorkersProblem,
  resolveExportFormat,
  sampleRateProblem,
  type Compressor,
  type ExportFormat,
  type FilmRange,
  type JobEvent,
} from '@xuemint/schema';
import {
  PRESETS,
  clearProxies,
  clearRenderCache,
  exportStill,
  listProxies,
  prepareProxies,
  renderCacheStats,
  type PresetName,
} from '@xuemint/render';
import type { RenderResult, VfxPluginRegistry } from '@xuemint/render';
import type { JobStatus, RenderQueue } from '../jobs.js';

const STUDIO = 'default-src \'none\'; img-src \'self\' data:; media-src \'self\' blob:; style-src \'self\' \'unsafe-inline\'; script-src \'self\'; connect-src \'self\''; 

function terminal(event: JobEvent): boolean {
  return event.type === 'done' || event.type === 'error' || event.type === 'cancelled';
}

function isPreset(value: unknown): value is PresetName {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(PRESETS, value);
}

export function addRender(queue: RenderQueue, store: ProjectStore, projectDir: string, name: string, input: unknown, vfxPlugins?: VfxPluginRegistry): string {
  const body = (input ?? {}) as {
    preset?: unknown;
    format?: unknown;
    alpha?: unknown;
    loudness?: unknown;
    truePeak?: unknown;
    masterGain?: unknown;
    sampleRate?: unknown;
    loudnessRange?: unknown;
    compressor?: unknown;
    filename?: unknown;
    range?: unknown;
    workers?: unknown;
    cache?: unknown;
  };
  if (body.preset !== undefined && !isPreset(body.preset)) {
    throw new XuemintError('INVALID_ARGS', `Unknown preset "${String(body.preset)}".`, { preset: body.preset });
  }
  const formatError = exportFormatProblem(body.format);
  if (formatError !== null) throw new XuemintError('INVALID_ARGS', formatError, { format: body.format });
  const format = resolveExportFormat(body.format as ExportFormat | undefined);
  const alphaError = alphaProblem(format, body.alpha);
  if (alphaError !== null) throw new XuemintError('INVALID_ARGS', alphaError, { format: body.format, alpha: body.alpha });
  const project = store.read();
  const colorError = colorProblem(project.color, format);
  if (colorError !== null) throw new XuemintError('INVALID_ARGS', colorError, { format: body.format, color: project.color });
  const masteringFields = [
    ['loudness', 'Loudness must be a number in LUFS.'],
    ['truePeak', 'True peak must be a number in dBTP.'],
    ['masterGain', 'Master gain must be a number in dB.'],
    ['loudnessRange', 'Loudness range must be a number in LU.'],
  ] as const;
  for (const [field, message] of masteringFields) {
    const value = body[field];
    if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value))) {
      throw new XuemintError('INVALID_ARGS', message, { [field]: value });
    }
  }
  const mastering = {
    ...(body.loudness === undefined ? {} : { loudness: body.loudness as number }),
    ...(body.truePeak === undefined ? {} : { truePeak: body.truePeak as number }),
    ...(body.masterGain === undefined ? {} : { masterGain: body.masterGain as number }),
    ...(body.loudnessRange === undefined ? {} : { loudnessRange: body.loudnessRange as number }),
    ...(body.compressor === undefined ? {} : { compressor: body.compressor as Compressor | null }),
  };
  const problem = masteringProblem(mastering);
  if (problem !== null) throw new XuemintError('INVALID_ARGS', problem, mastering);
  let sampleRate: number | undefined;
  if (body.sampleRate !== undefined) {
    if (typeof body.sampleRate !== 'number' || !Number.isFinite(body.sampleRate)) {
      throw new XuemintError('INVALID_ARGS', 'Sample rate must be a number in Hz.', { sampleRate: body.sampleRate });
    }
    const rateProblem = sampleRateProblem(body.sampleRate);
    if (rateProblem !== null) throw new XuemintError('INVALID_ARGS', rateProblem, { sampleRate: body.sampleRate });
    sampleRate = body.sampleRate;
  }
  let range: FilmRange | undefined;
  if (body.range !== undefined) {
    const raw = body.range as { start?: unknown; end?: unknown };
    if (
      typeof raw !== 'object' || raw === null ||
      typeof raw.start !== 'number' || !Number.isFinite(raw.start) || raw.start < 0 ||
      typeof raw.end !== 'number' || !Number.isFinite(raw.end) || raw.end <= raw.start
    ) {
      throw new XuemintError('INVALID_ARGS', 'A render range needs a start at zero or later and an end after it.', { range: body.range });
    }
    range = { start: raw.start, end: raw.end };
  }
  const workersError = renderWorkersProblem(body.workers);
  if (workersError !== null) throw new XuemintError('INVALID_ARGS', workersError, { workers: body.workers });
  if (body.cache !== undefined && typeof body.cache !== 'boolean') {
    throw new XuemintError('INVALID_ARGS', 'Cache must be true or false.', { cache: body.cache });
  }
  const requested =
    typeof body.filename === 'string'
      ? basename(body.filename).replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '')
      : '';
  const job = queue.add({
    project,
    projectDir,
    name: requested === '' ? name : requested,
    projectDirName: name,
    ...(body.preset === undefined ? {} : { preset: body.preset }),
    ...(body.format === undefined ? {} : { format: body.format as ExportFormat }),
    ...(body.alpha === undefined ? {} : { alpha: body.alpha as boolean }),
    ...mastering,
    ...(sampleRate === undefined ? {} : { sampleRate }),
    ...(range === undefined ? {} : { range }),
    ...(body.workers === undefined ? {} : { workers: body.workers as number }),
    cache: body.cache !== false,
    ...(vfxPlugins === undefined ? {} : { vfxPlugins }),
  });
  return job.id;
}

export async function addStill(projectDir: string, store: ProjectStore, input: unknown, vfxPlugins?: VfxPluginRegistry): Promise<string> {
  const body = (input ?? {}) as { at?: unknown; cache?: unknown };
  if (typeof body.at !== 'number' || !Number.isFinite(body.at) || body.at < 0) {
    throw new XuemintError('INVALID_ARGS', 'A poster needs a non-negative time in seconds.', { at: body.at });
  }
  if (body.cache !== undefined && typeof body.cache !== 'boolean') {
    throw new XuemintError('INVALID_ARGS', 'Cache must be true or false.', { cache: body.cache });
  }
  const outPath = join(projectDir, 'out', `still-${Date.now()}.png`);
  await exportStill(store.read(), { projectDir, outPath, at: body.at, cache: body.cache !== false, ...(vfxPlugins === undefined ? {} : { vfxPlugins }) });
  return outPath;
}

/** Render cache stats for a project (A44): how many stills and renders are cached and their size. */
export async function cacheStats(projectDir: string): Promise<{ stills: { count: number; bytes: number }; renders: { count: number; bytes: number } }> {
  return renderCacheStats(projectDir);
}

/** Empty the project's render cache (A44). */
export async function clearCache(projectDir: string): Promise<{ stills: { count: number; bytes: number }; renders: { count: number; bytes: number } }> {
  await clearRenderCache(projectDir);
  return renderCacheStats(projectDir);
}

/** Build fresh proxies for every video asset the film uses (A44). */
export async function buildProxies(projectDir: string, store: ProjectStore): Promise<{ files: Record<string, string>; built: string[] }> {
  const prepared = await prepareProxies(store.read(), { projectDir });
  return { files: prepared.files, built: prepared.built };
}

/** Proxy files currently on disk for a project (A44). */
export async function proxiesList(projectDir: string): Promise<Array<{ assetId: string; file: string; bytes: number }>> {
  return listProxies(projectDir);
}

/** Remove every generated proxy for a project (A44). */
export async function proxiesClear(projectDir: string): Promise<void> {
  await clearProxies(projectDir);
}

export type JobSnapshot = {
  id: string;
  status: JobStatus;
  name: string;
  project: string;
  outPath: string;
  result: RenderResult | null;
  progress: { frame: number; outTime: number } | null;
  error: { code: string; message: string } | null;
};

/**
 * Plain JSON view of a render job for scripted clients (B4): no SSE stream, just the current
 * status, the last progress line seen, the output path and the error once one happened.
 */
export function jobSnapshot(queue: RenderQueue, id: string): JobSnapshot {
  const job = queue.get(id);
  if (job === undefined) {
    throw new XuemintError('JOB_NOT_FOUND', 'No render has that id.', { jobId: id });
  }
  let progress: JobSnapshot['progress'] = null;
  let error: JobSnapshot['error'] = null;
  for (const event of job.events) {
    if (event.type === 'progress') progress = { frame: event.frame, outTime: event.outTime };
    else if (event.type === 'error') error = { code: event.code, message: event.message };
  }
  return { id: job.id, status: job.status, name: job.name, project: job.project, outPath: job.outPath, result: job.result, progress, error };
}

/** Every retained job as plain JSON, newest first (the render queue list, A44). */
export function listJobs(queue: RenderQueue): JobSnapshot[] {
  return queue
    .list()
    .map((job) => jobSnapshot(queue, job.id))
    .reverse();
}

export function sendJobEvents(
  queue: RenderQueue,
  id: string,
  req: IncomingMessage,
  res: ServerResponse,
): void {
  const job = queue.get(id);
  if (job === undefined) {
    throw new XuemintError('JOB_NOT_FOUND', 'No render has that id.', { jobId: id });
  }
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
    'content-security-policy': STUDIO,
  });
  let closed = false;
  const send = (event: JobEvent): void => {
    if (closed) return;
    res.write(`data: ${JSON.stringify(event)}\n\n`);
    if (terminal(event)) {
      closed = true;
      res.end();
    }
  };
  for (const event of job.events) {
    send(event);
    if (closed) return;
  }
  if (job.status === 'done' || job.status === 'error' || job.status === 'cancelled') {
    res.end();
    return;
  }
  const off = queue.subscribe(id, send);
  req.on('close', () => {
    closed = true;
    off?.();
  });
}