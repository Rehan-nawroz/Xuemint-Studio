import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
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
import { encodePng } from './sticker-art.js';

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
};

export type PreparedModels = {
  files: Record<string, ModelFile>;
  cleanup(): Promise<void>;
};

export type PrepareModelsOptions = {
  projectDir: string;
  fps: number;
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
 * Rasterise every model clip in the film (root tracks and compositions) under
 * `<project>/.xuemint/models/<clipId>/`; the returned map is what `compile` reads for
 * `modelFiles`. Clips the 2.5D camera warps are skipped: the scene pass rasterises them itself.
 */
export async function prepareModels(project: Project, opts: PrepareModelsOptions): Promise<PreparedModels> {
  const files: Record<string, ModelFile> = {};
  const created: string[] = [];
  const geometries = new Map<string, ModelGeometry>();
  const warped = scene3dActive(project);
  const tracks = [...project.tracks, ...project.compositions.flatMap((comp) => comp.tracks)];
  for (const track of tracks) {
    for (const clip of track.clips) {
      if (clip.model === null) continue;
      if (warped && clipNeeds3d(clip, project)) continue;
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
      const dir = join(opts.projectDir, '.xuemint', 'models', clip.id);
      await rm(dir, { recursive: true, force: true });
      await mkdir(dir, { recursive: true });
      created.push(dir);
      const width = project.width;
      const height = project.height;
      if (modelLayerIsStatic(clip.model)) {
        const file = join(dir, 'frame.png');
        await writeFile(file, modelPng(clip.model, geometry, 0, width, height));
        files[clip.id] = { file, animated: false, width, height, duration: clip.duration };
      } else {
        const frames = Math.max(1, Math.ceil(clip.duration * opts.fps - 1e-9));
        for (let frame = 0; frame < frames; frame += 1) {
          const file = join(dir, `frame-${String(frame + 1).padStart(6, '0')}.png`);
          await writeFile(file, modelPng(clip.model, geometry, frame / opts.fps, width, height));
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
