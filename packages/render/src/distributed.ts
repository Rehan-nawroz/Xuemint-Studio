import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { XuemintError, durationOf, parseProject, type ExportFormat } from '@xuemint/schema';
import { resolveFfmpeg } from './ffmpeg.js';
import type { PresetName } from './presets.js';
import { renderProject } from './render.js';

/**
 * Distributed render over a shared job queue: a coordinator splits the film into range chunks
 * and writes one job file per chunk; workers (on any machine that sees the queue directory)
 * claim a job, render its range and write a result file; the coordinator joins the chunks with
 * FFmpeg's concat demuxer. The same protocol works on a shared drive, NFS, SMB or a synced
 * cloud folder, and `local: true` runs a worker in the same process.
 */

export type RenderJob = {
  id: string;
  projectDir: string;
  outPath: string;
  range: { start: number; end: number };
  format?: ExportFormat;
  preset?: PresetName;
  workers?: number;
  createdAt: string;
};

export type RenderJobResult = {
  id: string;
  ok: boolean;
  outPath: string;
  durationMs: number;
  error: string | null;
  finishedAt: string;
};

export type WorkerOptions = {
  queueDir: string;
  /** Jobs to process before returning; 0 keeps polling until the signal aborts (default 1). */
  maxJobs?: number;
  pollMs?: number;
  signal?: AbortSignal;
  /** Only claim jobs whose id is in this set. */
  onlyIds?: ReadonlySet<string>;
  onJob?: (result: RenderJobResult) => void;
};

export type DistributeOptions = {
  projectDir: string;
  outPath: string;
  queueDir: string;
  /** Number of range chunks to split the film into (default 4). */
  chunks?: number;
  format?: ExportFormat;
  preset?: PresetName;
  /** Parallel frame workers per chunk, 1..8. */
  workers?: number;
  /** Run a worker in this process to process the chunks locally. */
  local?: boolean;
  timeoutMs?: number;
  pollMs?: number;
};

export type DistributeResult = {
  outPath: string;
  chunks: number;
  results: RenderJobResult[];
  manifestPath: string;
};

const CONCAT_FORMATS: readonly ExportFormat[] = ['h264', 'h265', 'av1', 'prores', 'prores4444', 'dnxhr', 'webm'];

function round(value: number, digits = 3): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

function chunkExtension(format: ExportFormat): string {
  if (format === 'prores' || format === 'prores4444' || format === 'dnxhr') return 'mov';
  if (format === 'webm') return 'webm';
  return 'mp4';
}

/** Split a duration into evenly sized half-open ranges, at least 0.5 s each. */
export function planRenderChunks(duration: number, count: number): Array<{ start: number; end: number }> {
  if (!(duration > 0)) throw new XuemintError('INVALID_ARGS', 'Cannot split a film with no duration.', { duration });
  const most = Math.max(1, Math.floor(duration / 0.5));
  const total = Math.max(1, Math.min(Math.round(count), most));
  const ranges: Array<{ start: number; end: number }> = [];
  for (let i = 0; i < total; i += 1) {
    const start = i === 0 ? 0 : round((duration * i) / total);
    const end = i === total - 1 ? round(duration) : round((duration * (i + 1)) / total);
    if (end > start) ranges.push({ start, end });
  }
  return ranges;
}

/** Write job files into the queue directory; returns the written paths. */
export async function writeRenderJobs(queueDir: string, jobs: readonly RenderJob[]): Promise<string[]> {
  await mkdir(queueDir, { recursive: true });
  const paths: string[] = [];
  for (const job of jobs) {
    const path = join(queueDir, `${job.id}.job.json`);
    await writeFile(path, `${JSON.stringify(job, null, 2)}\n`, 'utf8');
    paths.push(path);
  }
  return paths;
}

async function renderJob(job: RenderJob): Promise<RenderJobResult> {
  const started = Date.now();
  try {
    const raw = await readFile(join(job.projectDir, 'project.json'), 'utf8');
    const project = parseProject(JSON.parse(raw) as unknown);
    await mkdir(dirname(job.outPath), { recursive: true });
    await renderProject(project, {
      projectDir: job.projectDir,
      outPath: job.outPath,
      range: job.range,
      ...(job.format === undefined ? {} : { format: job.format }),
      ...(job.preset === undefined ? {} : { preset: job.preset }),
      ...(job.workers === undefined ? {} : { workers: job.workers }),
    });
    return { id: job.id, ok: true, outPath: job.outPath, durationMs: Date.now() - started, error: null, finishedAt: new Date().toISOString() };
  } catch (error) {
    return {
      id: job.id,
      ok: false,
      outPath: job.outPath,
      durationMs: Date.now() - started,
      error: error instanceof Error ? error.message : String(error),
      finishedAt: new Date().toISOString(),
    };
  }
}

/**
 * Claim and render jobs from the queue directory. A job is claimed by renaming its `.job.json`
 * file to `.running.json`, so two workers never render the same chunk.
 */
export async function runRenderWorker(options: WorkerOptions): Promise<RenderJobResult[]> {
  const maxJobs = options.maxJobs ?? 1;
  const pollMs = Math.max(10, options.pollMs ?? 250);
  const results: RenderJobResult[] = [];
  for (;;) {
    if (options.signal?.aborted) break;
    if (maxJobs > 0 && results.length >= maxJobs) break;
    let names: string[] = [];
    try {
      names = (await readdir(options.queueDir)).filter((name) => name.endsWith('.job.json')).sort();
    } catch {
      names = [];
    }
    const candidates = names.filter((name) => {
      if (options.onlyIds === undefined) return true;
      const id = name.slice(0, -'.job.json'.length);
      return options.onlyIds.has(id);
    });
    if (candidates.length === 0) {
      if (maxJobs === 0) {
        await sleep(pollMs);
        continue;
      }
      break;
    }
    const name = candidates[0]!;
    const id = name.slice(0, -'.job.json'.length);
    const jobPath = join(options.queueDir, name);
    const runningPath = join(options.queueDir, `${id}.running.json`);
    try {
      await rename(jobPath, runningPath);
    } catch {
      continue;
    }
    let result: RenderJobResult;
    try {
      const job = JSON.parse(await readFile(runningPath, 'utf8')) as RenderJob;
      result = await renderJob(job);
    } catch (error) {
      result = {
        id,
        ok: false,
        outPath: '',
        durationMs: 0,
        error: error instanceof Error ? error.message : String(error),
        finishedAt: new Date().toISOString(),
      };
    }
    await writeFile(join(options.queueDir, `${id}.result.json`), `${JSON.stringify(result, null, 2)}\n`, 'utf8');
    await rm(runningPath, { force: true });
    results.push(result);
    options.onJob?.(result);
    if (maxJobs === 0) await sleep(pollMs);
  }
  return results;
}

function runFfmpeg(bin: string, args: string[]): Promise<{ code: number; stderr: string }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    let err = '';
    child.stderr.on('data', (chunk: Buffer) => {
      err += chunk.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', (code) => resolvePromise({ code: code ?? 1, stderr: err }));
  });
}

/** Join rendered chunks into one file with FFmpeg's concat demuxer (stream copy). */
export async function concatChunks(chunkPaths: readonly string[], outPath: string, options: { ffmpegPath?: string } = {}): Promise<void> {
  if (chunkPaths.length === 0) throw new XuemintError('INVALID_ARGS', 'No chunks to join.', {});
  if (chunkPaths.length === 1) {
    await mkdir(dirname(outPath), { recursive: true });
    await writeFile(outPath, await readFile(chunkPaths[0]!));
    return;
  }
  const { ffmpeg } = await resolveFfmpeg({ ...process.env, ...(options.ffmpegPath === undefined ? {} : { XUEMINT_FFMPEG: options.ffmpegPath }) });
  await mkdir(dirname(outPath), { recursive: true });
  const listPath = join(dirname(outPath), `.xuemint-concat-${Date.now().toString(36)}.txt`);
  const lines = chunkPaths.map((path) => `file '${resolve(path).replace(/'/g, "'\\''")}'`);
  await writeFile(listPath, `${lines.join('\n')}\n`, 'utf8');
  try {
    const result = await runFfmpeg(ffmpeg, ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', listPath, '-c', 'copy', outPath]);
    if (result.code !== 0) {
      throw new XuemintError('RENDER_FAILED', `Could not join rendered chunks: ${result.stderr.trim() || 'ffmpeg failed'}`, { outPath });
    }
  } finally {
    await rm(listPath, { force: true });
  }
}

/**
 * Split a film into range chunks, queue the jobs, wait for every result (running a local worker
 * when `local` is true), then join the chunks into `outPath`.
 */
export async function distributeRender(options: DistributeOptions): Promise<DistributeResult> {
  const format = options.format ?? 'h264';
  if (!CONCAT_FORMATS.includes(format)) {
    throw new XuemintError('INVALID_ARGS', `Distributed render supports ${CONCAT_FORMATS.join(', ')}; ${format} cannot be joined by stream copy.`, { format });
  }
  const projectDir = resolve(options.projectDir);
  const outPath = resolve(options.outPath);
  const queueDir = resolve(options.queueDir);
  const project = parseProject(JSON.parse(await readFile(join(projectDir, 'project.json'), 'utf8')) as unknown);
  const duration = durationOf(project);
  const ranges = planRenderChunks(duration, options.chunks ?? 4);
  const runId = `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const chunkDir = join(dirname(outPath), `.xuemint-distribute-${runId}`);
  await mkdir(chunkDir, { recursive: true });
  const extension = chunkExtension(format);
  const jobs: RenderJob[] = ranges.map((range, index) => ({
    id: `${runId}-${String(index).padStart(3, '0')}`,
    projectDir,
    outPath: join(chunkDir, `chunk-${String(index).padStart(3, '0')}.${extension}`),
    range,
    format,
    ...(options.preset === undefined ? {} : { preset: options.preset }),
    ...(options.workers === undefined ? {} : { workers: options.workers }),
    createdAt: new Date().toISOString(),
  }));
  await writeRenderJobs(queueDir, jobs);
  const onlyIds = new Set(jobs.map((job) => job.id));
  if (options.local === true) {
    await runRenderWorker({ queueDir, maxJobs: jobs.length, onlyIds, pollMs: options.pollMs ?? 50 });
  }
  const timeoutMs = options.timeoutMs ?? 600_000;
  const started = Date.now();
  const results: RenderJobResult[] = [];
  for (;;) {
    results.length = 0;
    let missing = 0;
    for (const job of jobs) {
      const resultPath = join(queueDir, `${job.id}.result.json`);
      if (!existsSync(resultPath)) {
        missing += 1;
        continue;
      }
      results.push(JSON.parse(await readFile(resultPath, 'utf8')) as RenderJobResult);
    }
    if (missing === 0) break;
    if (Date.now() - started > timeoutMs) {
      throw new XuemintError('RENDER_FAILED', `Distributed render timed out waiting for ${missing} chunk(s) in ${queueDir}.`, { queueDir, missing });
    }
    await sleep(Math.max(20, options.pollMs ?? 100));
  }
  const failed = results.find((result) => !result.ok);
  if (failed !== undefined) {
    throw new XuemintError('RENDER_FAILED', `Chunk ${failed.id} failed: ${failed.error ?? 'unknown error'}`, { id: failed.id });
  }
  const ordered = jobs.map((job) => results.find((result) => result.id === job.id)!);
  await concatChunks(
    ordered.map((result) => result.outPath),
    outPath,
  );
  await rm(chunkDir, { recursive: true, force: true });
  const manifestPath = join(queueDir, `${runId}.manifest.json`);
  await writeFile(manifestPath, `${JSON.stringify({ version: 1, runId, projectDir, outPath, duration, jobs, results: ordered }, null, 2)}\n`, 'utf8');
  return { outPath, chunks: jobs.length, results: ordered, manifestPath };
}
