import { stat } from 'node:fs/promises';
import { basename, join, resolve, sep } from 'node:path';
import type { ProjectStore } from '@xuemint/core';
import { describeFilm } from '@xuemint/core';
import { XuemintError } from '@xuemint/schema';
import {
  compareToReference,
  contactSheetTimes,
  detectCuts,
  exportContactSheet,
  exportStill,
  matchReferenceShot,
} from '@xuemint/render';
import type { TaskQueue } from '../tasks.js';

function cacheName(raw: unknown): string {
  if (typeof raw !== 'string' || raw === '') throw new XuemintError('INVALID_ARGS', 'A cache name is required.');
  const name = basename(raw);
  if (name !== raw || !/^[A-Za-z0-9._-]+\.png$/.test(name)) {
    throw new XuemintError('INVALID_ARGS', 'That film cache file is not a still.');
  }
  return name;
}

export async function filmOverview(store: ProjectStore, projectDir: string) {
  const project = store.read();
  const summary = describeFilm(project);
  const missingFiles: string[] = [];
  for (const asset of project.assets) {
    try {
      await stat(join(projectDir, asset.path));
    } catch {
      missingFiles.push(asset.id);
    }
  }
  return { ...summary, missingFiles };
}

export async function filmStill(store: ProjectStore, projectDir: string, input: unknown): Promise<{ path: string; name: string }> {
  const body = (input ?? {}) as { at?: unknown; width?: unknown };
  const project = store.read();
  const duration = describeFilm(project).duration;
  if (typeof body.at !== 'number' || !Number.isFinite(body.at) || body.at < 0) {
    throw new XuemintError('INVALID_ARGS', 'A frame needs a non-negative time in seconds.', { at: body.at });
  }
  if (body.at > duration + 0.001) {
    throw new XuemintError('INVALID_ARGS', `That time is past the end of the film (${duration.toFixed(2)}s).`, { at: body.at, duration });
  }
  const width = body.width === undefined ? undefined : Number(body.width);
  if (width !== undefined && (!Number.isFinite(width) || width < 160 || width > 3840)) {
    throw new XuemintError('INVALID_ARGS', 'The still width must be between 160 and 3840 pixels.');
  }
  const name = `still-${Date.now()}-${Math.round(body.at * 1000)}.png`;
  const outPath = join(projectDir, '.xuemint', 'cache', 'film', name);
  await exportStill(project, { projectDir, outPath, at: body.at, ...(width === undefined ? {} : { width }) });
  return { path: outPath, name };
}

export function filmContactSheet(tasks: TaskQueue, store: ProjectStore, projectDir: string, input: unknown): string {
  const body = (input ?? {}) as { count?: unknown; columns?: unknown; width?: unknown };
  const count = body.count === undefined ? 12 : Number(body.count);
  if (!Number.isInteger(count) || count < 2 || count > 48) {
    throw new XuemintError('INVALID_ARGS', 'A contact sheet needs between 2 and 48 frames.');
  }
  const columns = body.columns === undefined ? 4 : Number(body.columns);
  if (!Number.isInteger(columns) || columns < 1 || columns > 6) {
    throw new XuemintError('INVALID_ARGS', 'Columns must be between 1 and 6.');
  }
  const width = body.width === undefined ? 320 : Number(body.width);
  if (!Number.isInteger(width) || width < 160 || width > 1280) {
    throw new XuemintError('INVALID_ARGS', 'Frame width must be between 160 and 1280 pixels.');
  }
  const project = store.read();
  const summary = describeFilm(project);
  const name = `sheet-${Date.now()}-${count}.png`;
  const outPath = join(projectDir, '.xuemint', 'cache', 'film', name);
  const task = tasks.add('contact-sheet', async (signal, report) => {
    const times = contactSheetTimes(summary.duration, count, summary.fps);
    await exportContactSheet(project, {
      projectDir,
      outPath,
      times,
      columns,
      width,
      signal,
      onProgress: (done, total) => report({ done, total, message: 'Rendering frames' }),
    });
    return { path: outPath, name };
  });
  return task.id;
}

function insideDir(projectDir: string, raw: unknown, field: string): string {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new XuemintError('INVALID_ARGS', `${field} must be a project-relative video path.`);
  }
  const root = resolve(projectDir);
  const full = resolve(root, raw);
  if (full !== root && !full.startsWith(root + sep)) {
    throw new XuemintError('INVALID_ARGS', `${field} "${raw}" must stay inside the project directory.`, {
      [field]: raw,
    });
  }
  return full;
}

export async function filmCompare(projectDir: string, input: unknown) {
  const body = (input ?? {}) as {
    file?: unknown;
    reference?: unknown;
    fps?: unknown;
    start?: unknown;
    end?: unknown;
    detectCuts?: unknown;
    cutsFps?: unknown;
    cutsThreshold?: unknown;
    matchSource?: { file?: unknown; at?: unknown; searchStart?: unknown; searchEnd?: unknown } | null;
  };
  const filePath = insideDir(projectDir, body.file, 'file');
  const refPath = body.reference === undefined || body.reference === null || body.reference === ''
    ? undefined
    : insideDir(projectDir, body.reference, 'reference');
  const fps = body.fps === undefined ? undefined : Number(body.fps);
  const start = body.start === undefined ? undefined : Number(body.start);
  const end = body.end === undefined ? undefined : Number(body.end);
  const cutsFps = body.cutsFps === undefined ? undefined : Number(body.cutsFps);
  const cutsThreshold = body.cutsThreshold === undefined ? undefined : Number(body.cutsThreshold);

  if (fps !== undefined && (!Number.isFinite(fps) || fps < 1 || fps > 60)) {
    throw new XuemintError('INVALID_ARGS', 'fps must be between 1 and 60.');
  }
  if (start !== undefined && (!Number.isFinite(start) || start < 0)) {
    throw new XuemintError('INVALID_ARGS', 'start must be a non-negative number of seconds.');
  }
  if (end !== undefined && (!Number.isFinite(end) || end <= (start ?? 0))) {
    throw new XuemintError('INVALID_ARGS', 'end must be after start.');
  }

  const comparison =
    refPath === undefined
      ? undefined
      : await compareToReference({
          file: filePath,
          reference: refPath,
          ...(fps === undefined ? {} : { fps }),
          ...(start === undefined ? {} : { start }),
          ...(end === undefined ? {} : { end }),
        });

  const cuts =
    body.detectCuts === true
      ? await detectCuts({
          file: refPath ?? filePath,
          ...(cutsFps === undefined ? {} : { fps: cutsFps }),
          ...(cutsThreshold === undefined ? {} : { threshold: cutsThreshold }),
          ...(start === undefined ? {} : { start }),
          ...(end === undefined ? {} : { end }),
        })
      : undefined;

  let match;
  if (body.matchSource !== undefined && body.matchSource !== null) {
    const srcPath = insideDir(projectDir, body.matchSource.file, 'matchSource.file');
    const at = Number(body.matchSource.at);
    if (!Number.isFinite(at) || at < 0) {
      throw new XuemintError('INVALID_ARGS', 'matchSource.at must be a non-negative number of seconds.');
    }
    const searchStart =
      body.matchSource.searchStart === undefined ? undefined : Number(body.matchSource.searchStart);
    const searchEnd = body.matchSource.searchEnd === undefined ? undefined : Number(body.matchSource.searchEnd);
    match = await matchReferenceShot({
      reference: refPath ?? filePath,
      source: srcPath,
      at,
      ...(searchStart === undefined ? {} : { searchStart }),
      ...(searchEnd === undefined ? {} : { searchEnd }),
    });
  }

  if (comparison === undefined && cuts === undefined && match === undefined) {
    throw new XuemintError('INVALID_ARGS', 'Pass reference, detectCuts: true, or matchSource.');
  }

  return {
    ...(comparison === undefined ? {} : { comparison }),
    ...(cuts === undefined ? {} : { cuts }),
    ...(match === undefined ? {} : { match }),
  };
}

export function filmCachePath(projectDir: string, raw: unknown): string {
  return join(projectDir, '.xuemint', 'cache', 'film', cacheName(raw));
}