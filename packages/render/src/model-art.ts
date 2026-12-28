import { readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import {
  XuemintError,
  clipNeeds3d,
  modelFormatOf,
  modelLayerIsStatic,
  parseModel,
  rasterizeModelLayer,
  scene3dActive,
  type Asset,
  type ModelFormat,
  type ModelGeometry,
  type ModelLayer,
  type Project,
} from '@xuemint/schema';
import { artFingerprint, artFrameRange, openArtCache, pruneArtCache, removeDir, writeArtCacheMeta } from './art-cache.js';
import { encodePng } from './sticker-art.js';
import { clipWindowInfo, windowProject } from './window.js';

/**
 * 3D model layers (A34) are rasterised in pure Node: one RGBA PNG for a static layer, or a
 * numbered frame sequence at the project frame rate when rotation keys or spin animate it. The
 * renderer feeds the PNG (or the sequence) to ffmpeg as an ordinary picture input, so the whole
 * clip pipeline — fit, crop, transforms, keyframes, links, motion, grade, effects, masks, roto,
 * matte, blend, transitions, groups and parenting — applies to a model layer unchanged.
 */
export type ModelFile = {
  /** A single PNG for a static layer, or an image-sequence pattern (`frame-%06d.png`) when animated. */
  file: string;
  animated: boolean;
  width: number;
  height: number;
  duration: number;
  /** Clip frame index of sequence frame 1 (0 when the sequence starts at the clip start). */
  firstFrame: number;
};

export type PreparedModels = {
  files: Record<string, ModelFile>;
  cleanup(): Promise<void>;
};

export type PrepareModelsOptions = {
  projectDir: string;
  fps: number;
  /** Render window: only clips in the window are prepared and only the frames the graph reads. */
  window?: { start: number; duration: number };
};

/** One frame of a model layer as an RGBA PNG at the given canvas size. */
export function modelPng(model: ModelLayer, geometry: ModelGeometry, at: number, width: number, height: number): Buffer {
  const raster = rasterizeModelLayer(model, geometry, at, width, height);
  return encodePng(width, height, Buffer.from(raster.data.buffer, raster.data.byteOffset, raster.data.byteLength));
}

/** Read and parse one model asset from disk; throws MODEL_UNREADABLE when it cannot be used. */
export async function readModelGeometry(projectDir: string, asset: Asset): Promise<ModelGeometry> {
  const format: ModelFormat | null = modelFormatOf(asset.path);
  if (format === null) {
    throw new XuemintError('MODEL_UNREADABLE', `Asset ${asset.id} (${asset.path}) is not an .obj, .gltf or .glb model.`, {
      assetId: asset.id,
    });
  }
  const path = isAbsolute(asset.path) ? asset.path : join(projectDir, asset.path);
  let buffer: Buffer;
  try {
    buffer = await readFile(path);
  } catch (error) {
    throw new XuemintError('MODEL_UNREADABLE', `Could not read model asset ${asset.id} at ${path}.`, {
      assetId: asset.id,
      cause: String(error),
    });
  }
  return parseModel(new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength), format);
}

/**
 * Rasterise the model clips the graph reads under `<project>/.xuemint/models/<clipId>/`; the
 * returned map is what `compile` reads for `modelFiles`. Clips the 2.5D camera warps are skipped:
 * the scene pass rasterises them itself. Frames are cached by input fingerprint and clip frame
 * range, so a still only rasterises the frames it shows and a later render reuses them.
 */
export async function prepareModels(project: Project, opts: PrepareModelsOptions): Promise<PreparedModels> {
  const files: Record<string, ModelFile> = {};
  const created: string[] = [];
  const geometries = new Map<string, ModelGeometry>();
  const warped = scene3dActive(project);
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
      if (clip.model === null) continue;
      if (warped && clipNeeds3d(clip, project)) continue;
      if (windowed && !windows.has(clip.id)) continue;
      const asset = project.assets.find((candidate) => candidate.id === clip.assetId);
      if (asset === undefined) {
        throw new XuemintError('ASSET_NOT_FOUND', `Model clip ${clip.id} points at asset ${clip.assetId}, which this project does not have.`, {
          clipId: clip.id,
          assetId: clip.assetId,
        });
      }
      let geometry = geometries.get(asset.id);
      if (geometry === undefined) {
        geometry = await readModelGeometry(opts.projectDir, asset);
        geometries.set(asset.id, geometry);
      }
      const info = windowed ? windows.get(clip.id)! : null;
      const head = info?.head ?? 0;
      /* Only the part of the clip the graph shows: a clip that starts after the graph start
         reads from its own start for the rest of the graph, not for the whole graph duration. */
      const span = info === null ? clip.duration : Math.min(info.duration, Math.max(0, plan!.graphDuration - info.start));
      const totalFrames = Math.max(1, Math.ceil(clip.duration * opts.fps - 1e-9));
      const dir = join(opts.projectDir, '.xuemint', 'models', clip.id);
      const fingerprint = artFingerprint({ model: clip.model, asset: asset.sha256 ?? asset.path, width, height, fps: opts.fps });
      if (modelLayerIsStatic(clip.model)) {
        const cache = await openArtCache(dir, fingerprint, { firstFrame: 0, lastFrame: 0 });
        const file = join(dir, 'frame.png');
        if (!cache.hit) {
          await writeFile(file, modelPng(clip.model, geometry, 0, width, height));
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
          await writeFile(file, modelPng(clip.model, geometry, frame / opts.fps, width, height));
        }
        await writeArtCacheMeta(dir, fingerprint, cache.firstFrame, cache.lastFrame);
        created.push(dir);
      }
      files[clip.id] = { file: join(dir, 'frame-%06d.png'), animated: true, width, height, duration: clip.duration, firstFrame: cache.firstFrame };
    }
  }
  await pruneArtCache(join(opts.projectDir, '.xuemint', 'models'), 2000);
  return {
    files,
    cleanup: async () => {
      for (const dir of created) await removeDir(dir);
    },
  };
}
