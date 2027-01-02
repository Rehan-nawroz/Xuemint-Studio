import { mkdir, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import {
  applyRotoRgba,
  applyWarpRgba,
  isNeutralWarp,
  speedSourceSpan,
  stabilizeAt,
  warpIsIdentity,
  type Clip,
  type Project,
  type Warp,
} from '@xuemint/schema';
import { encodePng } from './sticker-art.js';
import { runDecode, sourceFilter, warpStabilizeFrame } from './stabilize.js';
import { inpaintMasksOf } from './inpaint.js';

/**
 * Control-point warp renderer (A40): every picture clip carrying a non-neutral `warp` (puppet
 * pins, a control mesh or liquify strokes) is decoded to canvas-sized RGBA frames (fit, crop and
 * flips applied, `in`/`speed`/`fps` honoured), warped through its A37 stabilisation correction
 * when it has one, its A39 inpaint masks are filled, and the frame is deformed through the
 * shared `applyWarpRgba` inverse map at the clip-local time. The deformed frames are written as
 * a PNG sequence under `<project>/.xuemint/warp/<clipId>/` and read by the filter graph as the
 * synthetic `warp:<clipId>` input, so placement, keyframes, motion, parenting, grade, effects,
 * the remaining roto masks, matte, blend, opacity, fades and transitions still apply to the
 * deformed picture.
 */
export type WarpFile = {
  /** Numbered PNG sequence pattern (`frame-%06d.png`) at the project frame rate. */
  file: string;
  width: number;
  height: number;
  duration: number;
};

export type PreparedWarp = {
  files: Record<string, WarpFile>;
  cleanup(): Promise<void>;
};

export type PrepareWarpOptions = {
  projectDir: string;
  fps: number;
  ffmpeg: string;
};

/** True when a clip carries a warp that deforms its picture. */
export function hasWarp(clip: Clip): boolean {
  return !isNeutralWarp(clip.warp);
}

function num(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(6)));
}

/** Warp one canvas-sized RGBA frame through the clip's warp at clip-local time `at`. */
export function warpFrame(src: Buffer, width: number, height: number, warp: Warp, at: number): Buffer {
  const out = Buffer.from(src);
  const data = new Uint8ClampedArray(out.buffer, out.byteOffset, out.byteLength);
  applyWarpRgba(data, width, height, warp, at);
  return out;
}

/**
 * Warp every clip with a non-neutral warp into `<project>/.xuemint/warp/<clipId>/`; the returned
 * map is what `compile` reads for `warpFiles`. Clips inside compositions are included (they
 * decode their own asset), so comp mezzanines render the deformed picture too.
 */
export async function prepareWarp(project: Project, opts: PrepareWarpOptions): Promise<PreparedWarp> {
  const files: Record<string, WarpFile> = {};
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
      if (clip.warp === null || isNeutralWarp(clip.warp)) continue;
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
      const dir = join(opts.projectDir, '.xuemint', 'warp', clip.id);
      await rm(dir, { recursive: true, force: true });
      await mkdir(dir, { recursive: true });
      created.push(dir);
      const stabilize = clip.stabilize;
      const masks = inpaintMasksOf(clip);
      const warp = clip.warp;
      for (let frame = 0; frame < frames; frame += 1) {
        const index = Math.min(decoded - 1, frame);
        const src = raw.subarray(index * frameBytes, (index + 1) * frameBytes);
        const pixels =
          stabilize === null ? src : warpStabilizeFrame(src, width, height, stabilizeAt(stabilize, frame / fps));
        const data = new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, pixels.byteLength);
        const at = frame / fps;
        for (const mask of masks) applyRotoRgba(data, width, height, [mask], at);
        if (!warpIsIdentity(warp, at)) applyWarpRgba(data, width, height, warp, at);
        const file = join(dir, `frame-${String(frame + 1).padStart(6, '0')}.png`);
        await writeFile(file, encodePng(width, height, pixels));
      }
      files[clip.id] = { file: join(dir, 'frame-%06d.png'), width, height, duration: clip.duration };
    }
  }
  return { files, cleanup };
}
