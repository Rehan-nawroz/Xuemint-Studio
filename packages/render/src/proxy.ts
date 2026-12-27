import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { XuemintError, type Project } from '@xuemint/schema';
import { resolveEncoder } from './encoder.js';
import { probeMedia, resolveFfmpeg } from './ffmpeg.js';

/**
 * Proxy media (A44): low-resolution H.264 copies of the project's video assets under
 * `<project>/.xuemint/proxies/<assetId>-<hash>.mp4`. A proxy is video-only — the graph keeps
 * reading sound from the original asset — and is content-addressed by the asset fingerprint, so
 * an unchanged source reuses its proxy and a replaced source gets a new one.
 */

/** Widest proxy the generator writes; smaller sources are kept at their own size. */
export const PROXY_MAX_WIDTH = 640;

/** What one proxy file turned out to be. */
export type ProxyFile = {
  assetId: string;
  file: string;
  bytes: number;
};

export type PreparedProxies = {
  /** Proxy file per video asset id that has one. */
  files: Record<string, string>;
  /** Proxy files written during this call (empty when every proxy was already fresh). */
  built: string[];
  cleanup(): Promise<void>;
};

export type PrepareProxiesOptions = {
  projectDir: string;
  ffmpeg?: string;
  signal?: AbortSignal;
  /** Widest proxy in pixels; defaults to PROXY_MAX_WIDTH. */
  width?: number;
};

export function proxyDir(projectDir: string): string {
  return join(projectDir, '.xuemint', 'proxies');
}

function cancelled(): XuemintError {
  return new XuemintError('RENDER_FAILED', 'Render cancelled.', { cancelled: true });
}

function runFfmpeg(bin: string, args: string[], signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(cancelled());
      return;
    }
    const child = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    const onAbort = (): void => {
      child.kill();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    const stderr: string[] = [];
    let rest = '';
    child.stderr.on('data', (chunk: Buffer) => {
      const lines = (rest + chunk.toString('utf8')).split(/\r?\n/);
      rest = lines.pop() ?? '';
      for (const line of lines) {
        if (line.trim() === '') continue;
        stderr.push(line);
        if (stderr.length > 20) stderr.shift();
      }
    });
    child.on('error', (error) => {
      signal?.removeEventListener('abort', onAbort);
      reject(new XuemintError('FFMPEG_MISSING', `Could not start ffmpeg at "${bin}".`, { bin, cause: String(error) }));
    });
    child.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort);
      if (rest.trim() !== '') stderr.push(rest);
      if (signal?.aborted) reject(cancelled());
      else if (code === 0) resolve();
      else reject(new XuemintError('RENDER_FAILED', `ffmpeg exited with code ${code}.`, { exitCode: code, stderr: stderr.join('\n') }));
    });
  });
}

/**
 * Transcode one video file into a low-resolution, video-only H.264 proxy. The proxy keeps the
 * source duration and frame rate so clips seek and trim against it exactly like the original.
 */
export async function makeProxy(
  input: string,
  output: string,
  options: { ffmpeg?: string; width?: number; signal?: AbortSignal } = {},
): Promise<{ path: string; width: number; height: number; duration: number | null }> {
  const ffmpeg = options.ffmpeg ?? (await resolveFfmpeg()).ffmpeg;
  const probe = await probeMedia(input);
  if (probe.kind !== 'video') {
    throw new XuemintError('INVALID_ARGS', 'Proxies are only made for video files; audio, images and models have no picture to shrink.');
  }
  const sourceWidth = probe.width ?? 0;
  const sourceHeight = probe.height ?? 0;
  if (sourceWidth <= 0 || sourceHeight <= 0) {
    throw new XuemintError('INVALID_ARGS', 'The video has no readable width and height to make a proxy from.');
  }
  const maxWidth = options.width ?? PROXY_MAX_WIDTH;
  const scale = sourceWidth > maxWidth ? maxWidth / sourceWidth : 1;
  const width = Math.max(2, Math.floor((sourceWidth * scale) / 2) * 2);
  const height = Math.max(2, Math.floor((sourceHeight * scale) / 2) * 2);
  const codec = await resolveEncoder(ffmpeg);
  const rate = codec.encoder === 'libx264' ? ['-preset', 'veryfast', '-crf', '30'] : ['-b:v', '1500k'];
  const part = `${output}.part`;
  await mkdir(dirname(output), { recursive: true });
  try {
    await runFfmpeg(
      ffmpeg,
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-nostats',
        '-y',
        '-i',
        input,
        '-vf',
        `scale=w=${width}:h=${height}:flags=bilinear,setsar=1`,
        '-c:v',
        codec.encoder,
        '-pix_fmt',
        'yuv420p',
        ...rate,
        '-an',
        '-movflags',
        '+faststart',
        '-f',
        'mp4',
        part,
      ],
      options.signal,
    );
    await rm(output, { force: true });
    await rename(part, output);
    return { path: output, width, height, duration: probe.duration };
  } catch (error) {
    await rm(part, { force: true });
    throw error;
  }
}

/** Video assets a clip actually reads: root tracks and every composition. */
function usedVideoAssets(project: Project): string[] {
  const kinds = new Map(project.assets.map((asset) => [asset.id, asset.kind]));
  const used = new Set<string>();
  const tracks = [...project.tracks, ...project.compositions.flatMap((comp) => comp.tracks)];
  for (const track of tracks) {
    if (track.hidden) continue;
    for (const clip of track.clips) {
      if (clip.assetId !== null && kinds.get(clip.assetId) === 'video') used.add(clip.assetId);
    }
  }
  return [...used].sort();
}

async function assetFingerprint(project: Project, projectDir: string, assetId: string): Promise<string> {
  const asset = project.assets.find((candidate) => candidate.id === assetId);
  if (!asset) return `${assetId}:missing`;
  const path = isAbsolute(asset.path) ? asset.path : join(projectDir, asset.path);
  let size = 0;
  let mtime = 0;
  try {
    const info = await stat(path);
    size = info.size;
    mtime = Math.round(info.mtimeMs);
  } catch {
    // A missing file is caught when the render reads it; the hash just stays stable.
  }
  return `${asset.id}:${asset.path}:${asset.sha256 ?? ''}:${size}:${mtime}`;
}

/** The proxy file name for one asset at its current fingerprint. */
export async function proxyTarget(project: Project, projectDir: string, assetId: string): Promise<string> {
  const fingerprint = await assetFingerprint(project, projectDir, assetId);
  const hash = createHash('sha256').update(fingerprint).digest('hex').slice(0, 12);
  return join(proxyDir(projectDir), `${assetId}-${hash}.mp4`);
}

async function pruneProxies(dir: string, keep: Set<string>): Promise<void> {
  try {
    const entries = await readdir(dir);
    for (const name of entries) {
      if (!name.endsWith('.mp4')) continue;
      const full = join(dir, name);
      if (!keep.has(full)) await rm(full, { force: true });
    }
  } catch {
    // Pruning is housekeeping; a missing folder is fine.
  }
}

/**
 * Make sure every video asset the film uses has a fresh proxy under `.xuemint/proxies/`.
 * Existing proxies whose fingerprint still matches are reused; stale ones are removed.
 */
export async function prepareProxies(project: Project, opts: PrepareProxiesOptions): Promise<PreparedProxies> {
  const assetIds = usedVideoAssets(project);
  if (assetIds.length === 0) return { files: {}, built: [], cleanup: async () => undefined };
  const ffmpeg = opts.ffmpeg ?? (await resolveFfmpeg()).ffmpeg;
  const files: Record<string, string> = {};
  const built: string[] = [];
  for (const assetId of assetIds) {
    if (opts.signal?.aborted) throw cancelled();
    const asset = project.assets.find((candidate) => candidate.id === assetId);
    if (!asset) continue;
    const target = await proxyTarget(project, opts.projectDir, assetId);
    let fresh = false;
    try {
      const info = await stat(target);
      fresh = info.size > 0;
    } catch {
      fresh = false;
    }
    if (!fresh) {
      const source = isAbsolute(asset.path) ? asset.path : join(opts.projectDir, asset.path);
      await makeProxy(source, target, {
        ffmpeg,
        ...(opts.width === undefined ? {} : { width: opts.width }),
        ...(opts.signal === undefined ? {} : { signal: opts.signal }),
      });
      built.push(target);
    }
    files[assetId] = target;
  }
  await pruneProxies(proxyDir(opts.projectDir), new Set(Object.values(files)));
  return { files, built, cleanup: async () => undefined };
}

/** Proxy files currently on disk under `.xuemint/proxies/`. */
export async function listProxies(projectDir: string): Promise<ProxyFile[]> {
  const dir = proxyDir(projectDir);
  let names: string[] = [];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const out: ProxyFile[] = [];
  for (const name of names.filter((entry) => entry.endsWith('.mp4')).sort()) {
    const info = await stat(join(dir, name)).catch(() => null);
    if (info === null) continue;
    const stem = name.slice(0, -4);
    const dash = stem.lastIndexOf('-');
    out.push({ assetId: dash > 0 ? stem.slice(0, dash) : stem, file: join(dir, name), bytes: info.size });
  }
  return out;
}

/** Remove every generated proxy. */
export async function clearProxies(projectDir: string): Promise<void> {
  await rm(proxyDir(projectDir), { recursive: true, force: true });
}
