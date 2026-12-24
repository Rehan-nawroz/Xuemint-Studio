import { spawn } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { XuemintError, type Project } from '@xuemint/schema';
import { resolveFfmpeg } from './ffmpeg.js';
import { compile } from './filtergraph.js';
import { filterComplexArgs } from './filter-script.js';
import { readImportedCubes, removeCubes, writeCubes } from './imported-cubes.js';

export type StillOptions = {
  projectDir: string;
  outPath: string;
  /* Seconds into the film; the frame at that time is the poster. */
  at: number;
  width?: number;
  ffmpegPath?: string;
};

function run(bin: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    const stderr: string[] = [];
    let rest = '';
    child.stderr.on('data', (chunk: Buffer) => {
      const lines = (rest + chunk.toString('utf8')).split(/\r?\n/);
      rest = lines.pop() ?? '';
      stderr.push(...lines.filter((line) => line.trim() !== ''));
    });
    child.on('error', (error) =>
      reject(new XuemintError('FFMPEG_MISSING', `Could not start ffmpeg at "${bin}".`, { bin, cause: String(error) })),
    );
    child.on('close', (code) => {
      if (rest.trim() !== '') stderr.push(rest);
      if (code === 0) resolve();
      else
        reject(new XuemintError('RENDER_FAILED', `ffmpeg exited with code ${code}.`, { exitCode: code, stderr: stderr.join('\n') }));
    });
  });
}

/**
 * One frame through the same graph as the film, so a poster matches what a viewer will see.
 * Seeking is on the output side, after the overlays have been composed.
 */
export async function exportStill(project: Project, opts: StillOptions): Promise<{ outPath: string }> {
  const cubes = await readImportedCubes(project, opts.projectDir);
  const graph = compile(project, { projectDir: opts.projectDir, includeAudio: false, cubes });
  const captionsPath = join(opts.projectDir, '.xuemint', 'captions.ass');
  if (graph.ass !== null) {
    await mkdir(dirname(captionsPath), { recursive: true });
    await writeFile(captionsPath, graph.ass, 'utf8');
  }

  let graphScript: string | null = null;
  try {
    await writeCubes(graph.cubes);
    const ffmpeg = opts.ffmpegPath ?? (await resolveFfmpeg()).ffmpeg;
    await mkdir(dirname(opts.outPath), { recursive: true });
    const filter =
      opts.width === undefined
        ? graph.filterComplex
        : `${graph.filterComplex};[vout]scale=${opts.width}:-2[vstill]`;
    const label = opts.width === undefined ? '[vout]' : '[vstill]';
    const script = await filterComplexArgs(filter, join(opts.projectDir, '.xuemint', `filter-graph-${process.pid}.txt`));
    graphScript = script.script;
    await run(ffmpeg, [
      '-hide_banner',
      '-loglevel',
      'error',
      '-nostats',
      '-y',
      ...graph.inputs,
      ...script.args,
      '-map',
      label,
      '-ss',
      String(opts.at),
      '-frames:v',
      '1',
      opts.outPath,
    ]);
    return { outPath: opts.outPath };
  } catch (error) {
    await rm(opts.outPath, { force: true });
    throw error;
  } finally {
    if (graph.ass !== null) await rm(captionsPath, { force: true });
    if (graphScript !== null) await rm(graphScript, { force: true });
    await removeCubes(graph.cubes);
  }
}