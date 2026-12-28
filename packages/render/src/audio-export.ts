import { spawn } from 'node:child_process';
import { mkdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { XuemintError, type Project } from '@xuemint/schema';
import { resolveFfmpeg } from './ffmpeg.js';
import { filterComplexArgs } from './filter-script.js';
import { compile } from './filtergraph.js';

export type AudioExportFormat = 'wav' | 'aiff';

export type AudioExportOptions = {
  projectDir: string;
  outPath: string;
  format?: AudioExportFormat;
  sampleRate?: number;
  ffmpegPath?: string;
  signal?: AbortSignal;
};

export type AudioExportResult = { outPath: string; format: AudioExportFormat; duration: number; sampleRate: number };

/** FFmpeg output arguments for a WAV (16-bit PCM) or AIFF (16-bit big-endian PCM) audio-only export. */
export function audioExportArgs(format: AudioExportFormat, sampleRate: number): string[] {
  return format === 'aiff'
    ? ['-vn', '-c:a', 'pcm_s16be', '-ar', String(sampleRate), '-f', 'aiff']
    : ['-vn', '-c:a', 'pcm_s16le', '-ar', String(sampleRate), '-f', 'wav'];
}

/**
 * Export the film's finished mix (grade, clip audio effects, ducking, mastering) as a WAV or AIFF
 * file with no picture. Uses the same audio-only filtergraph as the video render's audio pass.
 */
export async function exportAudio(project: Project, opts: AudioExportOptions): Promise<AudioExportResult> {
  const format = opts.format ?? 'wav';
  const sampleRate = opts.sampleRate ?? 48000;
  const graph = compile(project, { projectDir: opts.projectDir, audioOnly: true, sampleRate });
  if (graph.audioLabel === null) {
    throw new XuemintError('RENDER_FAILED', 'The film has no sound to export.', {});
  }
  const ffmpeg = opts.ffmpegPath ?? (await resolveFfmpeg()).ffmpeg;
  await mkdir(dirname(opts.outPath), { recursive: true });
  const filter = await filterComplexArgs(
    graph.filterComplex,
    join(opts.projectDir, '.xuemint', `filter-graph-${process.pid}-audio-export.txt`),
  );
  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(
        ffmpeg,
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-nostats',
          '-y',
          ...graph.inputs,
          ...filter.args,
          ...graph.maps,
          '-t',
          String(Number(graph.duration.toFixed(6))),
          ...audioExportArgs(format, sampleRate),
          opts.outPath,
        ],
        { stdio: ['ignore', 'ignore', 'pipe'] },
      );
      let err = '';
      child.stderr.on('data', (chunk: Buffer) => {
        err += chunk.toString('utf8');
      });
      child.on('error', (error) => {
        reject(new XuemintError('FFMPEG_MISSING', `Could not start ffmpeg at "${ffmpeg}".`, { bin: ffmpeg, cause: String(error) }));
      });
      child.on('close', (code) => {
        if (code === 0) resolve();
        else {
          reject(
            new XuemintError('RENDER_FAILED', `Audio export failed: ${err.trim().split(/\r?\n/).slice(-4).join(' ')}`, { code }),
          );
        }
      });
      opts.signal?.addEventListener('abort', () => child.kill(), { once: true });
    });
  } finally {
    if (filter.script !== null) await rm(filter.script, { force: true });
  }
  return { outPath: opts.outPath, format, duration: graph.duration, sampleRate };
}
