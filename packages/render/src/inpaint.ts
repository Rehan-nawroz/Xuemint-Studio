import { mkdir, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import {
  applyRotoRgba,
  isNeutralWarp,
  speedSourceSpan,
  stabilizeAt,
  type Clip,
  type Project,
  type RotoMask,
} from '@xuemint/schema';
import { encodePng } from './sticker-art.js';
import { runDecode, sourceFilter, warpStabilizeFrame } from './stabilize.js';

/**
 * Content-aware fill renderer (A39): every picture clip carrying a roto mask in `inpaint` mode is
 * decoded to canvas-sized RGBA frames (fit, crop and flips applied, `in`/`speed`/`fps` honoured),
 * warped through its A37 stabilisation correction when it has one, and its inpaint masks are
 * filled per frame at the clip-local time with the shared `applyRotoRgba` / `inpaintRgba` maths.
 * The filled frames are written as a PNG sequence under `<project>/.xuemint/inpaint/<clipId>/`
 * and read by the filter graph as the synthetic `inpaint:<clipId>` input, so placement, keyframes,
 * motion, parenting, grade, effects, the remaining roto masks, matte, blend, opacity, fades and
 * transitions still apply to the filled picture.
 */
export type InpaintFile = {
  /** Numbered PNG sequence pattern (`frame-%06d.png`) at the project frame rate. */
  file: string;
  width: number;
  height: number;
  duration: number;
};

export type PreparedInpaint = {
  files: Record<string, InpaintFile>;
  cleanup(): Promise<void>;
};

export type PrepareInpaintOptions = {
  projectDir: string;
  fps: number;
  ffmpeg: string;
};

/** The roto masks on a clip that ask for content-aware fill. */
export function inpaintMasksOf(clip: Clip): RotoMask[] {
  return clip.mask.filter((mask) => mask.mode === 'inpaint' && mask.opacity > 0);
}

function num(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(6)));
}

/**
 * Fill every clip with an `inpaint` roto mask into `<project>/.xuemint/inpaint/<clipId>/`; the
 * returned map is what `compile` reads for `inpaintFiles`. Clips inside compositions are included
 * (they decode their own asset), so comp mezzanines render the filled picture too.
 */
export async function prepareInpaint(project: Project, opts: PrepareInpaintOptions): Promise<PreparedInpaint> {
  const files: Record<string, InpaintFile> = {};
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
      const masks = inpaintMasksOf(clip);
      if (masks.length === 0) continue;
      /* A warped clip bakes its inpaint fill into the warp sequence instead. */
      if (clip.warp !== null && !isNeutralWarp(clip.warp)) continue;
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
      const dir = join(opts.projectDir, '.xuemint', 'inpaint', clip.id);
      await rm(dir, { recursive: true, force: true });
      await mkdir(dir, { recursive: true });
      created.push(dir);
      const stabilize = clip.stabilize;
      for (let frame = 0; frame < frames; frame += 1) {
        const index = Math.min(decoded - 1, frame);
        const src = raw.subarray(index * frameBytes, (index + 1) * frameBytes);
        const pixels =
          stabilize === null ? src : warpStabilizeFrame(src, width, height, stabilizeAt(stabilize, frame / fps));
        const data = new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, pixels.byteLength);
        const at = frame / fps;
        for (const mask of masks) applyRotoRgba(data, width, height, [mask], at);
        const file = join(dir, `frame-${String(frame + 1).padStart(6, '0')}.png`);
        await writeFile(file, encodePng(width, height, pixels));
      }
      files[clip.id] = { file: join(dir, 'frame-%06d.png'), width, height, duration: clip.duration };
    }
  }
  return { files, cleanup };
}
