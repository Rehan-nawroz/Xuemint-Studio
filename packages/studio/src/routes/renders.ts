import type { IncomingMessage, ServerResponse } from 'node:http';
import { basename, join } from 'node:path';
import type { ProjectStore } from '@xuemint/core';
import {
  XuemintError,
  alphaProblem,
  colorProblem,
  exportFormatProblem,
  masteringProblem,
  resolveExportFormat,
  sampleRateProblem,
  type ExportFormat,
  type FilmRange,
  type JobEvent,
} from '@xuemint/schema';
import { PRESETS, exportStill, type PresetName } from '@xuemint/render';
import type { RenderResult } from '@xuemint/render';
import type { JobStatus, RenderQueue } from '../jobs.js';

const STUDIO = 'default-src \'none\'; img-src \'self\' data:; media-src \'self\' blob:; style-src \'self\' \'unsafe-inline\'; script-src \'self\'; connect-src \'self\''; 

function terminal(event: JobEvent): boolean {
  return event.type === 'done' || event.type === 'error' || event.type === 'cancelled';
}

function isPreset(value: unknown): value is PresetName {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(PRESETS, value);
}

export function addRender(queue: RenderQueue, store: ProjectStore, projectDir: string, name: string, input: unknown): string {
  const body = (input ?? {}) as {
    preset?: unknown;
    format?: unknown;
    alpha?: unknown;
    loudness?: unknown;
    truePeak?: unknown;
    masterGain?: unknown;
    sampleRate?: unknown;
    loudnessRange?: unknown;
    filename?: unknown;
    range?: unknown;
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
  const requested =
    typeof body.filename === 'string'
      ? basename(body.filename).replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '')
      : '';
  const job = queue.add({
    project,
    projectDir,
    name: requested === '' ? name : requested,
    ...(body.preset === undefined ? {} : { preset: body.preset }),
    ...(body.format === undefined ? {} : { format: body.format as ExportFormat }),
    ...(body.alpha === undefined ? {} : { alpha: body.alpha as boolean }),
    ...mastering,
    ...(sampleRate === undefined ? {} : { sampleRate }),
    ...(range === undefined ? {} : { range }),
  });
  return job.id;
}

export async function addStill(projectDir: string, store: ProjectStore, input: unknown): Promise<string> {
  const body = (input ?? {}) as { at?: unknown };
  if (typeof body.at !== 'number' || !Number.isFinite(body.at) || body.at < 0) {
    throw new XuemintError('INVALID_ARGS', 'A poster needs a non-negative time in seconds.', { at: body.at });
  }
  const outPath = join(projectDir, 'out', `still-${Date.now()}.png`);
  await exportStill(store.read(), { projectDir, outPath, at: body.at });
  return outPath;
}

export type JobSnapshot = {
  id: string;
  status: JobStatus;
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
  return { id: job.id, status: job.status, outPath: job.outPath, result: job.result, progress, error };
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