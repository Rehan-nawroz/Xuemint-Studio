import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { XuemintError, modelFormatOf, parseModel } from '@xuemint/schema';

export type FfmpegPaths = { ffmpeg: string; ffprobe: string };

/** What a probe reports about one file; the store's `AssetProbe` has the same shape. */
export type MediaProbe = {
  kind: 'video' | 'audio' | 'image' | 'model' | 'html';
  duration: number | null;
  width: number | null;
  height: number | null;
  /** Frames per second for a moving image; stills and audio keep this null. */
  fps: number | null;
  hasAudio: boolean;
};

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.tif', '.tiff']);

/**
 * A binary that answers `-version` is usable; anything else is reported by name before a render
 * starts, which is far easier to act on than a spawn error halfway through.
 */
async function verify(bin: string, label: 'ffmpeg' | 'ffprobe'): Promise<void> {
  const ok = await new Promise<boolean>((resolve) => {
    const child = spawn(bin, ['-version'], { stdio: ['ignore', 'ignore', 'ignore'] });
    child.on('error', () => resolve(false));
    child.on('close', (code) => resolve(code === 0));
  });
  if (ok) return;
  throw new XuemintError('FFMPEG_MISSING', `${label} was not found at "${bin}". Set XUEMINT_FFMPEG and XUEMINT_FFPROBE, or install ffmpeg.`, {
    bin,
    label,
  });
}

/** Honour the two environment overrides, then fall back to the names on PATH. */
export async function resolveFfmpeg(env: Record<string, string | undefined> = process.env): Promise<FfmpegPaths> {
  const ffmpeg = env.XUEMINT_FFMPEG ?? 'ffmpeg';
  const ffprobe = env.XUEMINT_FFPROBE ?? 'ffprobe';
  await verify(ffmpeg, 'ffmpeg');
  await verify(ffprobe, 'ffprobe');
  return { ffmpeg, ffprobe };
}

type ProbeJson = {
  format?: { duration?: string };
  streams?: Array<{
    codec_type?: string;
    width?: number;
    height?: number;
    duration?: string;
    avg_frame_rate?: string;
    r_frame_rate?: string;
    disposition?: { attached_pic?: number };
  }>;
};

function toSeconds(value: string | undefined): number | null {
  if (value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** ffprobe reports rates as `30000/1001` or `0/0`; keep a stable decimal for project matching. */
export function parseFrameRate(value: string | undefined): number | null {
  if (value === undefined || value === 'N/A') return null;
  const [numerator, denominator = '1'] = value.split('/');
  const top = Number(numerator);
  const bottom = Number(denominator);
  if (!Number.isFinite(top) || !Number.isFinite(bottom) || top <= 0 || bottom <= 0) return null;
  const rate = top / bottom;
  return Math.round(rate * 1000) / 1000;
}

/**
 * Read one media file with ffprobe. The extension decides a still image, because ffprobe reports
 * a png as a one-frame video stream, and everything else falls out of the streams themselves.
 */
export async function probeMedia(file: string, opts: { ffprobePath?: string } = {}): Promise<MediaProbe> {
  /* HTML layers are captured by headless Chrome at render time, not probed as media. */
  const extension = extname(file).toLowerCase();
  if (extension === '.html' || extension === '.htm') {
    return { kind: 'html', duration: null, width: null, height: null, fps: null, hasAudio: false };
  }
  /* 3D models are not media ffprobe can read: validate the geometry with the pure-JS parser. */
  const modelFormat = modelFormatOf(file);
  if (modelFormat !== null) {
    const buffer = await readFile(file);
    parseModel(new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength), modelFormat);
    return { kind: 'model', duration: null, width: null, height: null, fps: null, hasAudio: false };
  }
  const ffprobe = opts.ffprobePath ?? (await resolveFfmpeg()).ffprobe;
  const args = ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file];
  const stdout = await new Promise<string>((resolve, reject) => {
    const child = spawn(ffprobe, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      err += chunk.toString('utf8');
    });
    child.on('error', (error) =>
      reject(new XuemintError('FFMPEG_MISSING', `Could not start ffprobe at "${ffprobe}".`, { bin: ffprobe, cause: String(error) })),
    );
    child.on('close', (code) => {
      if (code === 0) resolve(out);
      else reject(new XuemintError('ASSET_UNREADABLE', `ffprobe could not read ${file}.`, { file, stderr: err.trim() }));
    });
  });

  const info = JSON.parse(stdout) as ProbeJson;
  const video = info.streams?.find((stream) => stream.codec_type === 'video' && stream.disposition?.attached_pic !== 1);
  const hasAudio = info.streams?.some((stream) => stream.codec_type === 'audio') ?? false;
  const isImage = IMAGE_EXTENSIONS.has(extname(file).toLowerCase());
  const kind: MediaProbe['kind'] = isImage ? 'image' : video ? 'video' : hasAudio ? 'audio' : 'video';
  const fps =
    kind === 'video'
      ? (parseFrameRate(video?.avg_frame_rate) ?? parseFrameRate(video?.r_frame_rate))
      : null;

  return {
    kind,
    duration: kind === 'image' ? null : toSeconds(info.format?.duration ?? video?.duration),
    width: kind === 'audio' ? null : (video?.width ?? null),
    height: kind === 'audio' ? null : (video?.height ?? null),
    fps,
    hasAudio,
  };
}
