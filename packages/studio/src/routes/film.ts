import { stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { ProjectStore } from '@mintdit/core';
import { describeFilm } from '@mintdit/core';
import { MintditError } from '@mintdit/schema';
import { contactSheetTimes, exportContactSheet, exportStill } from '@mintdit/render';
import type { TaskQueue } from '../tasks.js';

function cacheName(raw: unknown): string {
  if (typeof raw !== 'string' || raw === '') throw new MintditError('INVALID_ARGS', 'A cache name is required.');
  const name = basename(raw);
  if (name !== raw || !/^[A-Za-z0-9._-]+\.png$/.test(name)) {
    throw new MintditError('INVALID_ARGS', 'That film cache file is not a still.');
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
    throw new MintditError('INVALID_ARGS', 'A frame needs a non-negative time in seconds.', { at: body.at });
  }
  if (body.at > duration + 0.001) {
    throw new MintditError('INVALID_ARGS', `That time is past the end of the film (${duration.toFixed(2)}s).`, { at: body.at, duration });
  }
  const width = body.width === undefined ? undefined : Number(body.width);
  if (width !== undefined && (!Number.isFinite(width) || width < 160 || width > 3840)) {
    throw new MintditError('INVALID_ARGS', 'The still width must be between 160 and 3840 pixels.');
  }
  const name = `still-${Date.now()}-${Math.round(body.at * 1000)}.png`;
  const outPath = join(projectDir, '.mintdit', 'cache', 'film', name);
  await exportStill(project, { projectDir, outPath, at: body.at, ...(width === undefined ? {} : { width }) });
  return { path: outPath, name };
}

export function filmContactSheet(tasks: TaskQueue, store: ProjectStore, projectDir: string, input: unknown): string {
  const body = (input ?? {}) as { count?: unknown; columns?: unknown; width?: unknown };
  const count = body.count === undefined ? 12 : Number(body.count);
  if (!Number.isInteger(count) || count < 2 || count > 48) {
    throw new MintditError('INVALID_ARGS', 'A contact sheet needs between 2 and 48 frames.');
  }
  const columns = body.columns === undefined ? 4 : Number(body.columns);
  if (!Number.isInteger(columns) || columns < 1 || columns > 6) {
    throw new MintditError('INVALID_ARGS', 'Columns must be between 1 and 6.');
  }
  const width = body.width === undefined ? 320 : Number(body.width);
  if (!Number.isInteger(width) || width < 160 || width > 1280) {
    throw new MintditError('INVALID_ARGS', 'Frame width must be between 160 and 1280 pixels.');
  }
  const project = store.read();
  const summary = describeFilm(project);
  const name = `sheet-${Date.now()}-${count}.png`;
  const outPath = join(projectDir, '.mintdit', 'cache', 'film', name);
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

export function filmCachePath(projectDir: string, raw: unknown): string {
  return join(projectDir, '.mintdit', 'cache', 'film', cacheName(raw));
}