import { spawn } from 'node:child_process';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { MintditError, type Project } from '@mintdit/schema';
import { resolveFfmpeg } from './ffmpeg.js';
import { exportStill } from './still.js';

export type ContactSheetOptions = {
  projectDir: string;
  outPath: string;
  times: number[];
  columns?: number;
  width?: number;
  ffmpegPath?: string;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
};

/** Evenly spaced still times inside the film; the last one stops one frame before the end. */
export function contactSheetTimes(duration: number, count: number, fps = 30): number[] {
  const total = Math.max(1, Math.min(48, Math.floor(count)));
  if (!Number.isFinite(duration) || duration <= 0) return [0];
  const last = Math.max(0, duration - 1 / Math.max(1, fps));
  if (total === 1) return [Number((last / 2).toFixed(6))];
  return Array.from({ length: total }, (_, index) => Number(((last * index) / (total - 1)).toFixed(6)));
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted === true) throw new MintditError('RENDER_FAILED', 'Contact sheet cancelled.');
}

function tile(bin: string, pattern: string, outPath: string, columns: number, rows: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, [
      '-hide_banner',
      '-loglevel',
      'error',
      '-nostats',
      '-y',
      '-framerate',
      '1',
      '-start_number',
      '1',
      '-i',
      pattern,
      '-vf',
      `tile=${columns}x${rows}:padding=8:margin=8:color=#17191b`,
      '-frames:v',
      '1',
      outPath,
    ], { stdio: ['ignore', 'ignore', 'pipe'] });
    const stderr: string[] = [];
    let rest = '';
    const abort = () => child.kill('SIGKILL');
    signal?.addEventListener('abort', abort, { once: true });
    child.stderr.on('data', (chunk: Buffer) => {
      const lines = (rest + chunk.toString('utf8')).split(/\r?\n/);
      rest = lines.pop() ?? '';
      stderr.push(...lines.filter((line) => line.trim() !== ''));
    });
    child.on('error', (error) => {
      signal?.removeEventListener('abort', abort);
      reject(new MintditError('FFMPEG_MISSING', `Could not start ffmpeg at "${bin}".`, { bin, cause: String(error) }));
    });
    child.on('close', (code) => {
      signal?.removeEventListener('abort', abort);
      if (rest.trim() !== '') stderr.push(rest);
      if (signal?.aborted === true) {
        reject(new MintditError('RENDER_FAILED', 'Contact sheet cancelled.'));
      } else if (code === 0) resolve();
      else reject(new MintditError('RENDER_FAILED', `ffmpeg exited with code ${code}.`, { exitCode: code, stderr: stderr.join('\n') }));
    });
  });
}

/** Render evenly spaced stills through the film graph, then tile them into one image. */
export async function exportContactSheet(project: Project, opts: ContactSheetOptions): Promise<{ outPath: string; frames: number }> {
  if (opts.times.length === 0) throw new MintditError('INVALID_ARGS', 'A contact sheet needs at least one time.');
  if (opts.times.length > 48) throw new MintditError('INVALID_ARGS', 'A contact sheet can hold at most 48 frames.');
  const columns = Math.max(1, Math.min(6, Math.floor(opts.columns ?? 4)));
  const rows = Math.ceil(opts.times.length / columns);
  const temp = join(opts.projectDir, '.mintdit', 'cache', 'film', `sheet-${process.pid}-${Date.now()}`);
  await mkdir(temp, { recursive: true });
  try {
    for (const [index, at] of opts.times.entries()) {
      throwIfAborted(opts.signal);
      await exportStill(project, {
        projectDir: opts.projectDir,
        outPath: join(temp, `frame-${String(index + 1).padStart(3, '0')}.png`),
        at,
        width: opts.width ?? 320,
        ...(opts.ffmpegPath === undefined ? {} : { ffmpegPath: opts.ffmpegPath }),
      });
      opts.onProgress?.(index + 1, opts.times.length);
    }
    throwIfAborted(opts.signal);
    const ffmpeg = opts.ffmpegPath ?? (await resolveFfmpeg()).ffmpeg;
    await tile(ffmpeg, join(temp, 'frame-%03d.png'), opts.outPath, columns, rows, opts.signal);
    return { outPath: opts.outPath, frames: opts.times.length };
  } catch (error) {
    await rm(opts.outPath, { force: true });
    throw error;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}