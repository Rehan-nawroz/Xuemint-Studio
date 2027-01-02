import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import {
  XuemintError,
  clipNeeds3d,
  particleLayerIsStatic,
  rasterizeParticleLayer,
  scene3dActive,
  type Asset,
  type ParticleLayer,
  type ParticleSprite,
  type Project,
} from '@xuemint/schema';
import { artFingerprint, artFrameRange, openArtCache, pruneArtCache, removeDir, writeArtCacheMeta } from './art-cache.js';
import { resolveFfmpeg } from './ffmpeg.js';
import { encodePng } from './sticker-art.js';
import { clipWindowInfo, windowProject } from './window.js';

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
  /** Clip frame index of sequence frame 1 (0 when the sequence starts at the clip start). */
  firstFrame: number;
};

export type PreparedParticles = {
  files: Record<string, ParticleFile>;
  cleanup(): Promise<void>;
};

export type PrepareParticlesOptions = {
  projectDir: string;
  fps: number;
  /** Render window: only clips in the window are prepared and only the frames the graph reads. */
  window?: { start: number; duration: number };
  /** ffmpeg binary used to decode custom sprite artwork; resolved on demand when omitted. */
  ffmpeg?: string;
};

const SPRITE_MAX_SIDE = 512;

/** Decode a project image asset to straight-alpha RGBA for custom particle sprites. */
export async function loadParticleSprite(projectDir: string, asset: Asset, ffmpeg: string): Promise<ParticleSprite | null> {
  if (asset.width === null || asset.height === null || asset.width <= 0 || asset.height <= 0) return null;
  const scale = Math.min(1, SPRITE_MAX_SIDE / Math.max(asset.width, asset.height));
  const width = Math.max(1, Math.round(asset.width * scale));
  const height = Math.max(1, Math.round(asset.height * scale));
  const file = isAbsolute(asset.path) ? asset.path : join(projectDir, asset.path);
  const args = [
    '-hide_banner', '-loglevel', 'error', '-nostats',
    '-i', file,
    '-frames:v', '1',
    '-vf', `scale=${width}:${height}:flags=lanczos,format=rgba`,
    '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1',
  ];
  const data = await new Promise<Buffer>((resolve, reject) => {
    execFile(ffmpeg, args, { encoding: 'buffer', maxBuffer: 64 << 20 }, (error, stdout, stderr) => {
      if (error) {
        reject(
          new XuemintError('RENDER_FAILED', `Could not decode particle sprite ${asset.id}: ${stderr.toString('utf8').trim() || error.message}`, {
            assetId: asset.id,
          }),
        );
      } else {
        resolve(stdout);
      }
    });
  });
  const expected = width * height * 4;
  if (data.length < expected) {
    throw new XuemintError('RENDER_FAILED', `Particle sprite ${asset.id} decoded to ${data.length} bytes; expected ${expected}.`, {
      assetId: asset.id,
    });
  }
  return { width, height, data: new Uint8ClampedArray(data.subarray(0, expected)) };
}

/** One frame of a particle layer as an RGBA PNG at the given canvas size. */
export function particlePng(layer: ParticleLayer, at: number, width: number, height: number, sprite: ParticleSprite | null = null): Buffer {
  const raster = rasterizeParticleLayer(layer, at, width, height, sprite);
  return encodePng(width, height, Buffer.from(raster.data.buffer, raster.data.byteOffset, raster.data.byteLength));
}

/**
 * Rasterise the particle clips the graph reads under `<project>/.xuemint/particles/<clipId>/`;
 * the returned map is what `compile` reads for `particleFiles`. Clips the 2.5D camera warps are
 * skipped: the scene pass rasterises them itself. Frames are cached by input fingerprint and clip
 * frame range, so a still only rasterises the frames it shows and a later render reuses them.
 */
export async function prepareParticles(project: Project, opts: PrepareParticlesOptions): Promise<PreparedParticles> {
  const files: Record<string, ParticleFile> = {};
  const created: string[] = [];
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
  let ffmpeg = opts.ffmpeg;
  const sprites = new Map<string, ParticleSprite | null>();
  const spriteFor = async (layer: ParticleLayer): Promise<ParticleSprite | null> => {
    if (layer.sprite === null || layer.sprite === undefined) return null;
    if (sprites.has(layer.sprite)) return sprites.get(layer.sprite) ?? null;
    const asset = project.assets.find((candidate) => candidate.id === layer.sprite);
    if (asset === undefined || asset.kind !== 'image') {
      sprites.set(layer.sprite, null);
      return null;
    }
    if (ffmpeg === undefined) ffmpeg = (await resolveFfmpeg()).ffmpeg;
    const sprite = await loadParticleSprite(opts.projectDir, asset, ffmpeg);
    sprites.set(layer.sprite, sprite);
    return sprite;
  };
  const rootTracks = new Set(project.tracks.map((track) => track.id));
  const tracks = [...project.tracks, ...project.compositions.flatMap((comp) => comp.tracks)];
  for (const track of tracks) {
    const windowed = plan !== null && rootTracks.has(track.id);
    for (const clip of track.clips) {
      if (clip.particles === null) continue;
      if (warped && clipNeeds3d(clip, project)) continue;
      if (windowed && !windows.has(clip.id)) continue;
      const info = windowed ? windows.get(clip.id)! : null;
      const head = info?.head ?? 0;
      /* Only the part of the clip the graph shows: a clip that starts after the graph start
         reads from its own start for the rest of the graph, not for the whole graph duration. */
      const span = info === null ? clip.duration : Math.min(info.duration, Math.max(0, plan!.graphDuration - info.start));
      const totalFrames = Math.max(1, Math.ceil(clip.duration * opts.fps - 1e-9));
      const dir = join(opts.projectDir, '.xuemint', 'particles', clip.id);
      const sprite = await spriteFor(clip.particles);
      const spriteId = clip.particles.sprite;
      const spriteAsset = spriteId === null || spriteId === undefined
        ? undefined
        : project.assets.find((candidate) => candidate.id === spriteId);
      const fingerprint = artFingerprint({
        particles: clip.particles,
        width,
        height,
        fps: opts.fps,
        sprite: spriteAsset === undefined ? null : `${spriteAsset.id}:${spriteAsset.sha256 ?? spriteAsset.path}:${spriteAsset.width}x${spriteAsset.height}`,
      });
      if (particleLayerIsStatic(clip.particles)) {
        const cache = await openArtCache(dir, fingerprint, { firstFrame: 0, lastFrame: 0 });
        const file = join(dir, 'frame.png');
        if (!cache.hit) {
          await writeFile(file, particlePng(clip.particles, 0, width, height, sprite));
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
          await writeFile(file, particlePng(clip.particles, frame / opts.fps, width, height, sprite));
        }
        await writeArtCacheMeta(dir, fingerprint, cache.firstFrame, cache.lastFrame);
        created.push(dir);
      }
      files[clip.id] = { file: join(dir, 'frame-%06d.png'), animated: true, width, height, duration: clip.duration, firstFrame: cache.firstFrame };
    }
  }
  await pruneArtCache(join(opts.projectDir, '.xuemint', 'particles'), 2000);
  return {
    files,
    cleanup: async () => {
      for (const dir of created) await removeDir(dir);
    },
  };
}
