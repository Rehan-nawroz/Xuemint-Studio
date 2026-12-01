import type { IncomingMessage, ServerResponse } from 'node:http';
import { basename, join } from 'node:path';
import type { ProjectStore } from '@mintdit/core';
import { MintditError, type FilmRange, type JobEvent } from '@mintdit/schema';
import { PRESETS, exportStill, type PresetName } from '@mintdit/render';
import type { RenderQueue } from '../jobs.js';

const STUDIO = 'default-src \'none\'; img-src \'self\' data:; media-src \'self\' blob:; style-src \'self\' \'unsafe-inline\'; script-src \'self\'; connect-src \'self\''; 

function terminal(event: JobEvent): boolean {
  return event.type === 'done' || event.type === 'error' || event.type === 'cancelled';
}

function isPreset(value: unknown): value is PresetName {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(PRESETS, value);
}

export function addRender(queue: RenderQueue, store: ProjectStore, projectDir: string, name: string, input: unknown): string {
  const body = (input ?? {}) as { preset?: unknown; loudness?: unknown; filename?: unknown; range?: unknown };
  if (body.preset !== undefined && !isPreset(body.preset)) {
    throw new MintditError('INVALID_ARGS', `Unknown preset "${String(body.preset)}".`, { preset: body.preset });
  }
  if (body.loudness !== undefined && (typeof body.loudness !== 'number' || !Number.isFinite(body.loudness))) {
    throw new MintditError('INVALID_ARGS', 'Loudness must be a number in LUFS.', { loudness: body.loudness });
  }
  let range: FilmRange | undefined;
  if (body.range !== undefined) {
    const raw = body.range as { start?: unknown; end?: unknown };
    if (
      typeof raw !== 'object' || raw === null ||
      typeof raw.start !== 'number' || !Number.isFinite(raw.start) || raw.start < 0 ||
      typeof raw.end !== 'number' || !Number.isFinite(raw.end) || raw.end <= raw.start
    ) {
      throw new MintditError('INVALID_ARGS', 'A render range needs a start at zero or later and an end after it.', { range: body.range });
    }
    range = { start: raw.start, end: raw.end };
  }
  const requested =
    typeof body.filename === 'string'
      ? basename(body.filename).replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '')
      : '';
  const job = queue.add({
    project: store.read(),
    projectDir,
    name: requested === '' ? name : requested,
    ...(body.preset === undefined ? {} : { preset: body.preset }),
    ...(body.loudness === undefined ? {} : { loudness: body.loudness }),
    ...(range === undefined ? {} : { range }),
  });
  return job.id;
}

export async function addStill(projectDir: string, store: ProjectStore, input: unknown): Promise<string> {
  const body = (input ?? {}) as { at?: unknown };
  if (typeof body.at !== 'number' || !Number.isFinite(body.at) || body.at < 0) {
    throw new MintditError('INVALID_ARGS', 'A poster needs a non-negative time in seconds.', { at: body.at });
  }
  const outPath = join(projectDir, 'out', `still-${Date.now()}.png`);
  await exportStill(store.read(), { projectDir, outPath, at: body.at });
  return outPath;
}

export function sendJobEvents(
  queue: RenderQueue,
  id: string,
  req: IncomingMessage,
  res: ServerResponse,
): void {
  const job = queue.get(id);
  if (job === undefined) {
    throw new MintditError('JOB_NOT_FOUND', 'No render has that id.', { jobId: id });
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