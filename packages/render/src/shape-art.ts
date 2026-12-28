import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { rasterizeShapeLayer, shapeLayerIsStatic, type Project, type ShapeLayer } from '@xuemint/schema';
import { artFingerprint, artFrameRange, openArtCache, pruneArtCache, removeDir, writeArtCacheMeta } from './art-cache.js';
import { encodePng } from './sticker-art.js';
import { clipWindowInfo, windowProject } from './window.js';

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
  /** Clip frame index of sequence frame 1 (0 when the sequence starts at the clip start). */
  firstFrame: number;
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
  /** Render window: only clips in the window are prepared and only the frames the graph reads. */
  window?: { start: number; duration: number };
};

/** One frame of a shape layer as an RGBA PNG at the given canvas size. */
export function shapePng(layer: ShapeLayer, at: number, width: number, height: number): Buffer {
  const raster = rasterizeShapeLayer(layer, at, width, height);
  return encodePng(width, height, Buffer.from(raster.data.buffer, raster.data.byteOffset, raster.data.byteLength));
}

/**
 * Rasterise the shape clips the graph reads under `<project>/.xuemint/shapes/<clipId>/`; the
 * returned map is what `compile` reads for `shapeFiles`. Frames are cached by input fingerprint
 * and clip frame range, so a still only rasterises the frames it shows and a later render reuses
 * them until the shape changes.
 */
export async function prepareShapes(project: Project, opts: PrepareShapesOptions): Promise<PreparedShapes> {
  const files: Record<string, ShapeFile> = {};
  const created: string[] = [];
  const width = project.width;
  const height = project.height;
  const plan = opts.window === undefined ? null : windowProject(project, opts.window.start, opts.window.duration, opts.fps);
  const windows = new Map<string, { head: number; start: number; duration: number }>();
  if (plan !== null) {
    for (const track of plan.project.tracks) {
      for (const clip of track.clips) {
        windows.set(clip.id, { head: clipWindowInfo(clip)?.head ?? 0, start: clip.start, duration: clip.duration });
      }
    }
  }
  const rootTracks = new Set(project.tracks.map((track) => track.id));
  const tracks = [...project.tracks, ...project.compositions.flatMap((comp) => comp.tracks)];
  for (const track of tracks) {
    const windowed = plan !== null && rootTracks.has(track.id);
    for (const clip of track.clips) {
      if (clip.shape === null) continue;
      if (windowed && !windows.has(clip.id)) continue;
      const info = windowed ? windows.get(clip.id)! : null;
      const head = info?.head ?? 0;
      /* Only the part of the clip the graph shows: a clip that starts after the graph start
         reads from its own start for the rest of the graph, not for the whole graph duration. */
      const span = info === null ? clip.duration : Math.min(info.duration, Math.max(0, plan!.graphDuration - info.start));
      const totalFrames = Math.max(1, Math.ceil(clip.duration * opts.fps - 1e-9));
      const dir = join(opts.projectDir, '.xuemint', 'shapes', `${clip.id}${opts.suffix ?? ''}`);
      const fingerprint = artFingerprint({ shape: clip.shape, width, height, fps: opts.fps, suffix: opts.suffix ?? '' });
      if (shapeLayerIsStatic(clip.shape)) {
        const cache = await openArtCache(dir, fingerprint, { firstFrame: 0, lastFrame: 0 });
        const file = join(dir, 'frame.png');
        if (!cache.hit) {
          await writeFile(file, shapePng(clip.shape, 0, width, height));
          await writeArtCacheMeta(dir, fingerprint, 0, 0);
          created.push(dir);
        }
        files[clip.id] = { file, animated: false, width, height, duration: clip.duration, firstFrame: 0 };
        continue;
      }
      const range = artFrameRange(head, span, opts.fps, totalFrames);
      const cache = await openArtCache(dir, fingerprint, range);
      if (!cache.hit) {
        for (let frame = cache.firstFrame; frame <= cache.lastFrame; frame += 1) {
          const file = join(dir, `frame-${String(frame - cache.firstFrame + 1).padStart(6, '0')}.png`);
          await writeFile(file, shapePng(clip.shape, frame / opts.fps, width, height));
        }
        await writeArtCacheMeta(dir, fingerprint, cache.firstFrame, cache.lastFrame);
        created.push(dir);
      }
      files[clip.id] = { file: join(dir, 'frame-%06d.png'), animated: true, width, height, duration: clip.duration, firstFrame: cache.firstFrame };
    }
  }
  await pruneArtCache(join(opts.projectDir, '.xuemint', 'shapes'), 2000);
  return {
    files,
    cleanup: async () => {
      for (const dir of created) await removeDir(dir);
    },
  };
}
