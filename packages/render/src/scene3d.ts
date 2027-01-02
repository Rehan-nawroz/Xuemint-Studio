import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import {
  XuemintError,
  cameraAt,
  cameraRay,
  clipNeeds3d,
  dofBlurPx,
  layerHomography,
  layerPointWorld,
  layerQuad,
  lightShade,
  mat3Apply,
  mat3Invert,
  occludedAt,
  rasterizeModelLayer,
  rasterizeParticleLayer,
  scene3dActive,
  speedSourceSpan,
  type CameraState,
  type Clip,
  type LayerQuad,
  type Light,
  type ModelGeometry,
  type ParticleSprite,
  type Project,
} from '@xuemint/schema';
import { artFingerprint, artFrameRange, openArtCache, pruneArtCache, removeDir, writeArtCacheMeta } from './art-cache.js';
import { readModelGeometry } from './model-art.js';
import { loadParticleSprite } from './particle-art.js';
import { encodePng } from './sticker-art.js';
import { clipWindowInfo, windowProject } from './window.js';

/**
 * 2.5D scene renderer (A33): every picture clip the virtual camera projects is decoded to raw
 * RGBA frames at canvas size, warped through its layer homography in pure Node (bilinear
 * sampling, per-pixel light shading and depth-of-field blur) and written as a canvas-sized PNG
 * sequence under `<project>/.xuemint/scene/<clipId>/`. The filter graph reads the sequence as a
 * synthetic `scene:<clipId>` input placed at identity, so grade, effects, masks, roto, matte,
 * blend, opacity, fades and transitions still apply to the warped picture.
 */
export type SceneFile = {
  /** Numbered PNG sequence pattern (`frame-%06d.png`) at the project frame rate. */
  file: string;
  width: number;
  height: number;
  duration: number;
  /** Clip frame index of sequence frame 1 (0 when the sequence starts at the clip start). */
  firstFrame: number;
};

export type PreparedScene = {
  files: Record<string, SceneFile>;
  cleanup(): Promise<void>;
};

export type PrepareSceneOptions = {
  projectDir: string;
  fps: number;
  ffmpeg: string;
  /** Rendered composition mezzanines; when given, only composition clips are warped (second pass). */
  compFiles?: Record<string, { file: string; duration: number; width: number; height: number }>;
  /** Render window: only clips in the window are warped and only the frames the graph reads. */
  window?: { start: number; duration: number };
};

function runDecode(ffmpeg: string, args: string[]): Promise<Buffer> {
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
          new XuemintError('RENDER_FAILED', `ffmpeg exited with code ${code} while decoding a 3D layer.`, {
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
function sourceFilter(clip: Clip, width: number, height: number): string {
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

function boxBlur(data: Float32Array, width: number, height: number, radius: number): void {
  const tmp = new Float32Array(data.length);
  const win = radius * 2 + 1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width * 4;
    for (let c = 0; c < 4; c += 1) {
      let sum = 0;
      for (let k = -radius; k <= radius; k += 1) if (k >= 0 && k < width) sum += data[row + k * 4 + c]!;
      for (let x = 0; x < width; x += 1) {
        tmp[row + x * 4 + c] = sum / win;
        const add = x + radius + 1;
        if (add < width) sum += data[row + add * 4 + c]!;
        const sub = x - radius;
        if (sub >= 0) sum -= data[row + sub * 4 + c]!;
      }
    }
  }
  for (let x = 0; x < width; x += 1) {
    for (let c = 0; c < 4; c += 1) {
      let sum = 0;
      for (let k = -radius; k <= radius; k += 1) if (k >= 0 && k < height) sum += tmp[(k * width + x) * 4 + c]!;
      for (let y = 0; y < height; y += 1) {
        data[(y * width + x) * 4 + c] = sum / win;
        const add = y + radius + 1;
        if (add < height) sum += tmp[(add * width + x) * 4 + c]!;
        const sub = y - radius;
        if (sub >= 0) sum -= tmp[(sub * width + x) * 4 + c]!;
      }
    }
  }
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

/** Warp one canvas-sized source frame through the layer homography, shading and blurring it. */
export function warpSceneFrame(
  src: Buffer,
  width: number,
  height: number,
  homography: NonNullable<ReturnType<typeof layerHomography>>,
  camera: CameraState,
  lights: readonly Light[],
  options: { occluders?: readonly LayerQuad[]; shadowSamples?: number } = {},
): Buffer {
  const inv = mat3Invert(homography.matrix);
  if (inv === null) return Buffer.alloc(width * height * 4);
  const { world, boxW, boxH, depth } = homography;
  const aspect = width / height;
  const scale = world.scale;
  const corners = [
    mat3Apply(homography.matrix, 0, 0),
    mat3Apply(homography.matrix, boxW, 0),
    mat3Apply(homography.matrix, boxW, boxH),
    mat3Apply(homography.matrix, 0, boxH),
  ];
  const minX = Math.max(0, Math.floor(Math.min(...corners.map((p) => p.x))) - 1);
  const maxX = Math.min(width - 1, Math.ceil(Math.max(...corners.map((p) => p.x))) + 1);
  const minY = Math.max(0, Math.floor(Math.min(...corners.map((p) => p.y))) - 1);
  const maxY = Math.min(height - 1, Math.ceil(Math.max(...corners.map((p) => p.y))) + 1);
  const premul = new Float32Array(width * height * 4);
  const lit = lights.length > 0;
  const occluders = options.occluders ?? [];
  const shadowSamples = options.shadowSamples ?? 4;
  const halfW = boxW / 2;
  const halfH = boxH / 2;
  for (let py = minY; py <= maxY; py += 1) {
    for (let px = minX; px <= maxX; px += 1) {
      const p = mat3Apply(inv, px + 0.5, py + 0.5);
      const u = p.x;
      const v = p.y;
      if (u < 0 || v < 0 || u >= boxW || v >= boxH) continue;
      const point = lit || occluders.length > 0 ? layerPointWorld(world, aspect, boxW, boxH, u - halfW, v - halfH) : null;
      if (point !== null && occluders.length > 0) {
        const ray = cameraRay(camera, aspect, px, py, width, height);
        if (occludedAt(ray, point, occluders)) continue;
      }
      const o = (py * width + px) * 4;
      samplePremul(src, width, height, u / scale, v / scale, premul, o);
      if (premul[o + 3]! <= 0.5) continue;
      if (lit && point !== null) {
        const shade = lightShade(point, { x: point.nx, y: point.ny, z: point.nz }, lights, aspect, occluders, shadowSamples);
        premul[o] = premul[o]! * shade.r;
        premul[o + 1] = premul[o + 1]! * shade.g;
        premul[o + 2] = premul[o + 2]! * shade.b;
      }
    }
  }
  const blur = dofBlurPx(depth, camera, height);
  if (blur >= 0.5) boxBlur(premul, width, height, Math.max(1, Math.round(blur)));
  return toStraight(premul, width, height);
}

function isIdentity(h: NonNullable<ReturnType<typeof layerHomography>>): boolean {
  const m = h.matrix;
  const eps = 1e-6;
  return (
    Math.abs(m[0] - 1) < eps &&
    Math.abs(m[1]) < eps &&
    Math.abs(m[2]) < eps &&
    Math.abs(m[3]) < eps &&
    Math.abs(m[4] - 1) < eps &&
    Math.abs(m[5]) < eps &&
    Math.abs(m[6]) < eps &&
    Math.abs(m[7]) < eps &&
    Math.abs(m[8] - 1) < eps &&
    h.world.scale === 1
  );
}

/** The clip fields the warp reads: a change to any of them re-warps the clip. */
function sceneClipKey(clip: Clip): unknown {
  return {
    id: clip.id,
    assetId: clip.assetId,
    compId: clip.compId,
    particles: clip.particles,
    model: clip.model,
    start: clip.start,
    duration: clip.duration,
    in: clip.in,
    speed: clip.speed,
    keyframes: clip.keyframes,
    x: clip.x,
    y: clip.y,
    z: clip.z,
    rotateX: clip.rotateX,
    rotateY: clip.rotateY,
    scale: clip.scale,
    rotation: clip.rotation,
    motion: clip.motion,
    motionStrength: clip.motionStrength,
    crop: clip.crop,
    flipH: clip.flipH,
    flipV: clip.flipV,
  };
}

/**
 * Warp the 3D-projected picture clips the graph reads into `<project>/.xuemint/scene/<clipId>/`;
 * the returned map is what `compile` reads for `sceneFiles`. Without `compFiles` only asset clips
 * are warped; with it only composition clips are warped from their rendered mezzanines. Frames
 * are cached by input fingerprint (clip, camera, lights, source) and clip frame range, so a still
 * only warps the frames it shows and a later render reuses them until an input changes.
 */
export async function prepareScene3d(project: Project, opts: PrepareSceneOptions): Promise<PreparedScene> {
  const files: Record<string, SceneFile> = {};
  const created: string[] = [];
  const cleanup = async (): Promise<void> => {
    for (const dir of created) await removeDir(dir);
  };
  if (!scene3dActive(project)) return { files, cleanup };
  const width = project.width;
  const height = project.height;
  const fps = opts.fps;
  const assets = new Map(project.assets.map((asset) => [asset.id, asset]));
  const modelGeometries = new Map<string, ModelGeometry>();
  const particleSprites = new Map<string, ParticleSprite | null>();
  const spriteFor = async (spriteId: string | null | undefined): Promise<ParticleSprite | null> => {
    if (spriteId === null || spriteId === undefined) return null;
    if (particleSprites.has(spriteId)) return particleSprites.get(spriteId) ?? null;
    const spriteAsset = assets.get(spriteId);
    if (spriteAsset === undefined || spriteAsset.kind !== 'image') {
      particleSprites.set(spriteId, null);
      return null;
    }
    const sprite = await loadParticleSprite(opts.projectDir, spriteAsset, opts.ffmpeg);
    particleSprites.set(spriteId, sprite);
    return sprite;
  };
  const plan = opts.window === undefined ? null : windowProject(project, opts.window.start, opts.window.duration, fps);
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
  const compPass = opts.compFiles !== undefined;
  const aspect = width / height;
  /* Every clip the camera projects: each one occludes and shadows the others where their planes cross. */
  const sceneClips: Clip[] = [];
  for (const track of tracks) {
    if (track.hidden) continue;
    for (const clip of track.clips) {
      if (clip.text !== null || clip.shape !== null || clip.adjustment || clip.nullObject) continue;
      if (clip.assetId === null && clip.compId === null && clip.particles === null) continue;
      if (!clipNeeds3d(clip, project)) continue;
      sceneClips.push(clip);
    }
  }
  const occludersAt = (self: Clip, filmTime: number): LayerQuad[] => {
    const quads: LayerQuad[] = [];
    for (const other of sceneClips) {
      if (other.id === self.id) continue;
      const local = filmTime - other.start;
      if (local < -1e-6 || local > other.duration + 1e-6) continue;
      const quad = layerQuad(other, Math.min(other.duration, Math.max(0, local)), aspect, width, height);
      if (quad !== null) quads.push(quad);
    }
    return quads;
  };
  for (const track of tracks) {
    if (track.hidden) continue;
    const windowed = plan !== null && rootTracks.has(track.id);
    for (const clip of track.clips) {
      if (clip.text !== null || clip.shape !== null || clip.adjustment || clip.nullObject) continue;
      if (clip.assetId === null && clip.compId === null && clip.particles === null) continue;
      if (!clipNeeds3d(clip, project)) continue;
      const isComp = clip.compId !== null;
      if (isComp !== compPass) continue;
      const info = windowed ? windows.get(clip.id) : undefined;
      if (windowed && info === undefined) continue;
      const asset = clip.assetId === null ? undefined : assets.get(clip.assetId);
      const compFile = isComp ? opts.compFiles![clip.compId!] : undefined;
      if (!isComp && clip.particles === null && clip.model === null && (asset === undefined || asset.kind === 'audio' || asset.kind === 'html')) continue;
      const head = info?.head ?? 0;
      const span = info === undefined ? clip.duration : Math.min(info.duration, Math.max(0, plan!.graphDuration - info.start));
      const totalFrames = Math.max(1, Math.ceil(clip.duration * fps - 1e-9));
      const range = artFrameRange(head, span, fps, totalFrames);
      const spriteAsset = clip.particles?.sprite == null ? undefined : assets.get(clip.particles.sprite);
      const fingerprint = artFingerprint({
        clip: sceneClipKey(clip),
        camera: project.camera,
        lights: project.lights,
        width,
        height,
        fps,
        source: asset === undefined ? null : (asset.sha256 ?? asset.path),
        sprite: spriteAsset === undefined ? null : `${spriteAsset.id}:${spriteAsset.sha256 ?? spriteAsset.path}:${spriteAsset.width}x${spriteAsset.height}`,
        comp: compFile === undefined ? null : compFile.file,
        scene: sceneClips.map((other) => sceneClipKey(other)),
      });
      const dir = join(opts.projectDir, '.xuemint', 'scene', clip.id);
      const cache = await openArtCache(dir, fingerprint, range);
      if (cache.hit) {
        files[clip.id] = { file: join(dir, 'frame-%06d.png'), width, height, duration: clip.duration, firstFrame: cache.firstFrame };
        continue;
      }
      const firstFrame = cache.firstFrame;
      const lastFrame = cache.lastFrame;
      const count = lastFrame - firstFrame + 1;
      const startAt = firstFrame / fps;
      const endAt = (lastFrame + 1) / fps;
      const sourceSeek = clip.in + speedSourceSpan(clip.speed, clip.keyframes.speed, 0, startAt);
      const sourceSpan = speedSourceSpan(clip.speed, clip.keyframes.speed, startAt, endAt);
      let raw: Buffer;
      if (isComp) {
        const comp = compFile!;
        const path = isAbsolute(comp.file) ? comp.file : join(opts.projectDir, comp.file);
        const args = ['-hide_banner', '-loglevel', 'error', '-nostats'];
        if (sourceSeek > 0) args.push('-ss', num(sourceSeek));
        args.push('-t', num(sourceSpan + 0.5), '-i', path);
        const vf = [
          'setpts=PTS-STARTPTS',
          clip.speed === 1 ? null : `setpts=(PTS-STARTPTS)/${num(clip.speed)}`,
          `fps=${num(fps)}`,
          'format=rgba',
        ].filter((part): part is string => part !== null);
        args.push('-vf', vf.join(','), '-frames:v', String(count), '-f', 'rawvideo', '-pix_fmt', 'rgba', '-');
        raw = await runDecode(opts.ffmpeg, args);
      } else if (clip.particles !== null) {
        /* A particle layer rasterises straight to canvas-sized RGBA frames; no ffmpeg decode. */
        const sprite = await spriteFor(clip.particles.sprite);
        raw = Buffer.alloc(count * width * height * 4);
        for (let j = 0; j < count; j += 1) {
          const raster = rasterizeParticleLayer(clip.particles, (firstFrame + j) / fps, width, height, sprite);
          Buffer.from(raster.data.buffer, raster.data.byteOffset, raster.data.byteLength).copy(raw, j * width * height * 4);
        }
      } else if (clip.model !== null) {
        /* A model layer rasterises straight to canvas-sized RGBA frames; no ffmpeg decode. */
        if (asset === undefined) continue;
        let geometry = modelGeometries.get(asset.id);
        if (geometry === undefined) {
          geometry = await readModelGeometry(opts.projectDir, asset);
          modelGeometries.set(asset.id, geometry);
        }
        raw = Buffer.alloc(count * width * height * 4);
        for (let j = 0; j < count; j += 1) {
          const raster = rasterizeModelLayer(clip.model, geometry, (firstFrame + j) / fps, width, height);
          Buffer.from(raster.data.buffer, raster.data.byteOffset, raster.data.byteLength).copy(raw, j * width * height * 4);
        }
      } else {
        const source = asset!;
        const path = isAbsolute(source.path) ? source.path : join(opts.projectDir, source.path);
        const filter = sourceFilter(clip, width, height);
        const args = ['-hide_banner', '-loglevel', 'error', '-nostats'];
        if (source.kind === 'image') {
          args.push('-loop', '1', '-framerate', num(fps), '-t', num(endAt - startAt), '-i', path);
          args.push('-vf', filter, '-frames:v', String(count), '-f', 'rawvideo', '-pix_fmt', 'rgba', '-');
        } else {
          if (sourceSeek > 0) args.push('-ss', num(sourceSeek));
          args.push('-t', num(sourceSpan + 0.5), '-i', path);
          const vf = [
            'setpts=PTS-STARTPTS',
            clip.speed === 1 ? null : `setpts=(PTS-STARTPTS)/${num(clip.speed)}`,
            `fps=${num(fps)}`,
            filter,
          ].filter((part): part is string => part !== null);
          args.push('-vf', vf.join(','), '-frames:v', String(count), '-f', 'rawvideo', '-pix_fmt', 'rgba', '-');
        }
        raw = await runDecode(opts.ffmpeg, args);
      }
      const frameBytes = width * height * 4;
      const decoded = Math.floor(raw.length / frameBytes);
      if (decoded === 0) continue;
      for (let j = 0; j < count; j += 1) {
        const index = Math.min(decoded - 1, j);
        const src = raw.subarray(index * frameBytes, (index + 1) * frameBytes);
        const frame = firstFrame + j;
        const at = frame / fps;
        const camera = cameraAt(project.camera, clip.start + at);
        const homography = layerHomography(clip, at, camera, aspect, width, height);
        const occluders = sceneClips.length > 1 ? occludersAt(clip, clip.start + at) : [];
        let out: Buffer;
        if (homography === null) out = Buffer.alloc(frameBytes);
        else if (isIdentity(homography) && project.lights.length === 0 && occluders.length === 0 && dofBlurPx(homography.depth, camera, height) < 0.5) {
          out = Buffer.from(src);
        } else {
          out = warpSceneFrame(src, width, height, homography, camera, project.lights, { occluders });
        }
        const file = join(dir, `frame-${String(j + 1).padStart(6, '0')}.png`);
        await writeFile(file, encodePng(width, height, out));
      }
      await writeArtCacheMeta(dir, fingerprint, firstFrame, lastFrame);
      created.push(dir);
      files[clip.id] = { file: join(dir, 'frame-%06d.png'), width, height, duration: clip.duration, firstFrame };
    }
  }
  await pruneArtCache(join(opts.projectDir, '.xuemint', 'scene'), 1200);
  return { files, cleanup };
}
