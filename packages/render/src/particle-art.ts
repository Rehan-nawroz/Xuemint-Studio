import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  clipNeeds3d,
  particleLayerIsStatic,
  rasterizeParticleLayer,
  scene3dActive,
  type ParticleLayer,
  type Project,
} from '@xuemint/schema';
import { encodePng } from './sticker-art.js';

/**
 * Particle layers (A35) are rasterised in pure Node: one RGBA PNG for a static layer, or a
 * numbered frame sequence at the project frame rate when the system moves or fades. The renderer
 * feeds the PNG (or the sequence) to ffmpeg as an ordinary picture input, so the whole clip
 * pipeline — fit, crop, transforms, keyframes, links, motion, grade, effects, masks, roto,
 * matte, blend, transitions, groups and parenting — applies to a particle layer unchanged.
 */
export type ParticleFile = {
  /** A single PNG for a static layer, or an image-sequence pattern (`frame-%06d.png`) when animated. */
  file: string;
  animated: boolean;
  width: number;
  height: number;
  duration: number;
};

export type PreparedParticles = {
  files: Record<string, ParticleFile>;
  cleanup(): Promise<void>;
};

export type PrepareParticlesOptions = {
  projectDir: string;
  fps: number;
};

/** One frame of a particle layer as an RGBA PNG at the given canvas size. */
export function particlePng(layer: ParticleLayer, at: number, width: number, height: number): Buffer {
  const raster = rasterizeParticleLayer(layer, at, width, height);
  return encodePng(width, height, Buffer.from(raster.data.buffer, raster.data.byteOffset, raster.data.byteLength));
}

/**
 * Rasterise every particle clip in the film (root tracks and compositions) under
 * `<project>/.xuemint/particles/<clipId>/`; the returned map is what `compile` reads for
 * `particleFiles`. Clips the 2.5D camera warps are skipped: the scene pass rasterises them itself.
 */
export async function prepareParticles(project: Project, opts: PrepareParticlesOptions): Promise<PreparedParticles> {
  const files: Record<string, ParticleFile> = {};
  const created: string[] = [];
  const warped = scene3dActive(project);
  const tracks = [...project.tracks, ...project.compositions.flatMap((comp) => comp.tracks)];
  for (const track of tracks) {
    for (const clip of track.clips) {
      if (clip.particles === null) continue;
      if (warped && clipNeeds3d(clip, project)) continue;
      const dir = join(opts.projectDir, '.xuemint', 'particles', clip.id);
      await rm(dir, { recursive: true, force: true });
      await mkdir(dir, { recursive: true });
      created.push(dir);
      const width = project.width;
      const height = project.height;
      if (particleLayerIsStatic(clip.particles)) {
        const file = join(dir, 'frame.png');
        await writeFile(file, particlePng(clip.particles, 0, width, height));
        files[clip.id] = { file, animated: false, width, height, duration: clip.duration };
      } else {
        const frames = Math.max(1, Math.ceil(clip.duration * opts.fps - 1e-9));
        for (let frame = 0; frame < frames; frame += 1) {
          const file = join(dir, `frame-${String(frame + 1).padStart(6, '0')}.png`);
          await writeFile(file, particlePng(clip.particles, frame / opts.fps, width, height));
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
