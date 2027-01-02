import { spawn } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import {
  XuemintError,
  speedSourceSpan,
  stabilizeAt,
  stabilizeInverse,
  type Clip,
  type Project,
  type StabilizeValue,
} from '@xuemint/schema';
import { encodePng } from './sticker-art.js';

/**
 * Warp stabilisation renderer (A37): every stabilised picture clip is decoded to raw RGBA frames
 * at canvas size (fit, crop and flips applied), warped through its stored correction path in pure
 * Node (bilinear sampling, translation, rotation, scale and rolling-shutter shear) and written as
 * a canvas-sized PNG sequence under `<project>/.xuemint/stabilize/<clipId>/`. The filter graph
 * reads the sequence as a synthetic `stabilize:<clipId>` input, so placement, keyframes, motion,
 * parenting, grade, effects, masks, roto, matte, blend, opacity, fades and transitions still
 * apply to the stabilised picture.
 */
export type StabilizeFile = {
  /** Numbered PNG sequence pattern (`frame-%06d.png`) at the project frame rate. */
  file: string;
  width: number;
  height: number;
  duration: number;
};

export type PreparedStabilize = {
  files: Record<string, StabilizeFile>;
  cleanup(): Promise<void>;
};

export type PrepareStabilizeOptions = {
  projectDir: string;
  fps: number;
  ffmpeg: string;
};

export function runDecode(ffmpeg: string, args: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks: Buffer[] = [];
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-4000);
    });
    child.on('error', (error) =>
      reject(new XuemintError('FFMPEG_MISSING', `Could not start ffmpeg at "${ffmpeg}".`, { bin: ffmpeg, cause: String(error) })),
    );
    child.on('close', (code) => {
      if (code === 0) resolve(Buffer.concat(chunks));
      else
        reject(
          new XuemintError('RENDER_FAILED', `ffmpeg exited with code ${code} while decoding a stabilised clip.`, {
            exitCode: code,
            stderr,
          }),
        );
    });
  });
}

function num(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(6)));
}

/** The filter that turns a source into canvas-sized RGBA frames: flips, fit, crop, refit. */
export function sourceFilter(clip: Clip, width: number, height: number): string {
  const parts: string[] = [];
  if (clip.flipH) parts.push('hflip');
  if (clip.flipV) parts.push('vflip');
  const fit = `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black@0`;
  parts.push(fit);
  const crop = clip.crop;
  if (crop.left > 0 || crop.top > 0 || crop.right > 0 || crop.bottom > 0) {
    const w = Math.max(1, Math.round(width * (1 - crop.left - crop.right)));
    const h = Math.max(1, Math.round(height * (1 - crop.top - crop.bottom)));
    const x = Math.round(width * crop.left);
    const y = Math.round(height * crop.top);
    parts.push(`crop=${w}:${h}:${x}:${y}`, fit);
  }
  parts.push('setsar=1', 'format=rgba');
  return parts.join(',');
}

function samplePremul(src: Buffer, width: number, height: number, sx: number, sy: number, out: Float32Array, o: number): void {
  const x = Math.min(width - 1, Math.max(0, sx - 0.5));
  const y = Math.min(height - 1, Math.max(0, sy - 0.5));
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const fx = x - x0;
  const fy = y - y0;
  const w00 = (1 - fx) * (1 - fy);
  const w10 = fx * (1 - fy);
  const w01 = (1 - fx) * fy;
  const w11 = fx * fy;
  const i00 = (y0 * width + x0) * 4;
  const i10 = (y0 * width + x1) * 4;
  const i01 = (y1 * width + x0) * 4;
  const i11 = (y1 * width + x1) * 4;
  const a00 = src[i00 + 3]! / 255;
  const a10 = src[i10 + 3]! / 255;
  const a01 = src[i01 + 3]! / 255;
  const a11 = src[i11 + 3]! / 255;
  out[o] = src[i00]! * a00 * w00 + src[i10]! * a10 * w10 + src[i01]! * a01 * w01 + src[i11]! * a11 * w11;
  out[o + 1] = src[i00 + 1]! * a00 * w00 + src[i10 + 1]! * a10 * w10 + src[i01 + 1]! * a01 * w01 + src[i11 + 1]! * a11 * w11;
  out[o + 2] = src[i00 + 2]! * a00 * w00 + src[i10 + 2]! * a10 * w10 + src[i01 + 2]! * a01 * w01 + src[i11 + 2]! * a11 * w11;
  out[o + 3] = (a00 * w00 + a10 * w10 + a01 * w01 + a11 * w11) * 255;
}

function toStraight(premul: Float32Array, width: number, height: number): Buffer {
  const out = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const a = premul[i * 4 + 3]!;
    if (a <= 0.5) continue;
    const alpha = Math.min(1, a / 255);
    out[i * 4] = Math.max(0, Math.min(255, Math.round(premul[i * 4]! / alpha)));
    out[i * 4 + 1] = Math.max(0, Math.min(255, Math.round(premul[i * 4 + 1]! / alpha)));
    out[i * 4 + 2] = Math.max(0, Math.min(255, Math.round(premul[i * 4 + 2]! / alpha)));
    out[i * 4 + 3] = Math.round(alpha * 255);
  }
  return out;
}

/** True when the correction leaves every pixel where it was. */
export function stabilizeIsIdentity(value: StabilizeValue): boolean {
  return (
    Math.abs(value.x) < 1e-9 &&
    Math.abs(value.y) < 1e-9 &&
    Math.abs(value.scale - 1) < 1e-9 &&
    Math.abs(value.rotation) < 1e-9 &&
    Math.abs(value.shear) < 1e-9
  );
}

/**
 * Warp one canvas-sized source frame through a stabilisation correction: every output pixel maps
 * back through the inverse correction (translation, rotation, scale and shear around the frame
 * centre) and bilinearly samples the source. Pixels whose source point falls outside the frame
 * stay transparent; the solver's edge-cover clamp keeps that from happening on a solved path.
 */
export function warpStabilizeFrame(src: Buffer, width: number, height: number, value: StabilizeValue): Buffer {
  if (stabilizeIsIdentity(value)) return Buffer.from(src);
  const premul = new Float32Array(width * height * 4);
  for (let py = 0; py < height; py += 1) {
    for (let px = 0; px < width; px += 1) {
      const p = stabilizeInverse(value, width, height, px + 0.5, py + 0.5);
      if (p.x < 0 || p.y < 0 || p.x > width || p.y > height) continue;
      samplePremul(src, width, height, p.x, p.y, premul, (py * width + px) * 4);
    }
  }
  return toStraight(premul, width, height);
}

/**
 * Warp every stabilised picture clip into `<project>/.xuemint/stabilize/<clipId>/`; the returned
 * map is what `compile` reads for `stabilizeFiles`. Clips inside compositions are included (they
 * decode their own asset), so comp mezzanines render the stabilised picture too.
 */
export async function prepareStabilize(project: Project, opts: PrepareStabilizeOptions): Promise<PreparedStabilize> {
  const files: Record<string, StabilizeFile> = {};
  const created: string[] = [];
  const cleanup = async (): Promise<void> => {
    for (const dir of created) await rm(dir, { recursive: true, force: true });
  };
  const width = project.width;
  const height = project.height;
  const fps = opts.fps;
  const assets = new Map(project.assets.map((asset) => [asset.id, asset]));
  const tracks = [...project.tracks, ...project.compositions.flatMap((comp) => comp.tracks)];
  for (const track of tracks) {
    if (track.hidden) continue;
    for (const clip of track.clips) {
      if (clip.stabilize === null) continue;
      if (clip.text !== null || clip.shape !== null || clip.model !== null || clip.particles !== null || clip.waveform !== null) continue;
      if (clip.adjustment || clip.nullObject || clip.compId !== null || clip.assetId === null) continue;
      const asset = assets.get(clip.assetId);
      if (asset === undefined || asset.kind === 'audio') continue;
      const frames = Math.max(1, Math.ceil(clip.duration * fps - 1e-9));
      const span = speedSourceSpan(clip.speed, clip.keyframes.speed, 0, clip.duration);
      const path = isAbsolute(asset.path) ? asset.path : join(opts.projectDir, asset.path);
      const filter = sourceFilter(clip, width, height);
      const args = ['-hide_banner', '-loglevel', 'error', '-nostats'];
      if (asset.kind === 'image') {
        args.push('-loop', '1', '-framerate', num(fps), '-t', num(clip.duration), '-i', path);
        args.push('-vf', filter, '-frames:v', String(frames), '-f', 'rawvideo', '-pix_fmt', 'rgba', '-');
      } else {
        if (clip.in > 0) args.push('-ss', num(clip.in));
        args.push('-t', num(span + 0.5), '-i', path);
        const vf = [
          'setpts=PTS-STARTPTS',
          clip.speed === 1 ? null : `setpts=(PTS-STARTPTS)/${num(clip.speed)}`,
          `fps=${num(fps)}`,
          filter,
        ].filter((part): part is string => part !== null);
        args.push('-vf', vf.join(','), '-frames:v', String(frames), '-f', 'rawvideo', '-pix_fmt', 'rgba', '-');
      }
      const raw = await runDecode(opts.ffmpeg, args);
      const frameBytes = width * height * 4;
      const decoded = Math.floor(raw.length / frameBytes);
      if (decoded === 0) continue;
      const dir = join(opts.projectDir, '.xuemint', 'stabilize', clip.id);
      await rm(dir, { recursive: true, force: true });
      await mkdir(dir, { recursive: true });
      created.push(dir);
      for (let frame = 0; frame < frames; frame += 1) {
        const index = Math.min(decoded - 1, frame);
        const src = raw.subarray(index * frameBytes, (index + 1) * frameBytes);
        const value = stabilizeAt(clip.stabilize, frame / fps);
        const out = warpStabilizeFrame(src, width, height, value);
        const file = join(dir, `frame-${String(frame + 1).padStart(6, '0')}.png`);
        await writeFile(file, encodePng(width, height, out));
      }
      files[clip.id] = { file: join(dir, 'frame-%06d.png'), width, height, duration: clip.duration };
    }
  }
  return { files, cleanup };
}
