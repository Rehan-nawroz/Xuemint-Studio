import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { rasterizeShapeLayer, shapeLayerIsStatic, type Project, type ShapeLayer } from '@xuemint/schema';
import { encodePng } from './sticker-art.js';

/**
 * Shape layers (A31) are rasterised in pure Node: one RGBA PNG for a static layer, or a numbered
 * frame sequence at the project frame rate when path keys, a wiggle or trim keys animate it. The
 * renderer feeds the PNG (or the sequence) to ffmpeg as an ordinary picture input, so the whole
 * clip pipeline — fit, crop, transforms, keyframes, links, motion, grade, effects, masks, roto,
 * matte, blend, transitions, groups and parenting — applies to a shape layer unchanged.
 */
export type ShapeFile = {
  /** A single PNG for a static layer, or an image-sequence pattern (`frame-%06d.png`) when animated. */
  file: string;
  animated: boolean;
  width: number;
  height: number;
  duration: number;
};

export type PreparedShapes = {
  files: Record<string, ShapeFile>;
  cleanup(): Promise<void>;
};

export type PrepareShapesOptions = {
  projectDir: string;
  fps: number;
  /** Folder suffix so a template instance's variant rasterises beside the base clip (A46). */
  suffix?: string;
};

/** One frame of a shape layer as an RGBA PNG at the given canvas size. */
export function shapePng(layer: ShapeLayer, at: number, width: number, height: number): Buffer {
  const raster = rasterizeShapeLayer(layer, at, width, height);
  return encodePng(width, height, Buffer.from(raster.data.buffer, raster.data.byteOffset, raster.data.byteLength));
}

/**
 * Rasterise every shape clip in the film (root tracks and compositions) under
 * `<project>/.xuemint/shapes/<clipId>/`; the returned map is what `compile` reads for `shapeFiles`.
 */
export async function prepareShapes(project: Project, opts: PrepareShapesOptions): Promise<PreparedShapes> {
  const files: Record<string, ShapeFile> = {};
  const created: string[] = [];
  const tracks = [...project.tracks, ...project.compositions.flatMap((comp) => comp.tracks)];
  for (const track of tracks) {
    for (const clip of track.clips) {
      if (clip.shape === null) continue;
      const dir = join(opts.projectDir, '.xuemint', 'shapes', `${clip.id}${opts.suffix ?? ''}`);
      await rm(dir, { recursive: true, force: true });
      await mkdir(dir, { recursive: true });
      created.push(dir);
      const width = project.width;
      const height = project.height;
      if (shapeLayerIsStatic(clip.shape)) {
        const file = join(dir, 'frame.png');
        await writeFile(file, shapePng(clip.shape, 0, width, height));
        files[clip.id] = { file, animated: false, width, height, duration: clip.duration };
      } else {
        const frames = Math.max(1, Math.ceil(clip.duration * opts.fps - 1e-9));
        for (let frame = 0; frame < frames; frame += 1) {
          const file = join(dir, `frame-${String(frame + 1).padStart(6, '0')}.png`);
          await writeFile(file, shapePng(clip.shape, frame / opts.fps, width, height));
        }
        files[clip.id] = { file: join(dir, 'frame-%06d.png'), animated: true, width, height, duration: clip.duration };
      }
    }
  }
  return {
    files,
    cleanup: async () => {
      for (const dir of created) await rm(dir, { recursive: true, force: true });
    },
  };
}
