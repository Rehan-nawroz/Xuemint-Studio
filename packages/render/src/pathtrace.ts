import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import {
  XuemintError,
  cameraAt,
  cameraRay,
  clipNeeds3d,
  layerHomography,
  layerQuad,
  mat3Apply,
  rasterizeModelLayer,
  rasterizeParticleLayer,
  rayQuadHit,
  shadowVisibility,
  speedSourceSpan,
  type CameraState,
  type Clip,
  type LayerQuad,
  type Light,
  type ModelGeometry,
  type Project,
  type Vec3,
} from '@xuemint/schema';
import { readModelGeometry } from './model-art.js';
import { encodePng } from './sticker-art.js';

/**
 * CPU path tracer for the 3D scene (BM5): camera rays are traced through every projected layer
 * plane, sampling the layer's picture, lighting it with the scene's point lights (shadow rays
 * when a light casts shadows) and following cosine-weighted diffuse bounces for indirect light.
 */
export type PathTraceLayer = {
  quad: LayerQuad;
  /** Canvas-sized RGBA texture (straight alpha) of the layer's source frame. */
  texture: Buffer;
  /** Homography from layer box pixels to canvas pixels at the traced time. */
  matrix: [number, number, number, number, number, number, number, number, number];
  boxW: number;
  boxH: number;
  opacity: number;
};

export type PathTraceOptions = {
  width: number;
  height: number;
  samples?: number;
  maxBounces?: number;
  background?: [number, number, number];
  seed?: number;
};

type Rgb = [number, number, number];

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hexRgb(hex: string): Rgb {
  return [parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255];
}

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function normalize(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function basis(n: Vec3): [Vec3, Vec3] {
  const helper = Math.abs(n.z) < 0.9 ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 };
  const t = normalize({ x: n.y * helper.z - n.z * helper.y, y: n.z * helper.x - n.x * helper.z, z: n.x * helper.y - n.y * helper.x });
  const b = { x: n.y * t.z - n.z * t.y, y: n.z * t.x - n.x * t.z, z: n.x * t.y - n.y * t.x };
  return [t, b];
}

function sampleTexture(layer: PathTraceLayer, s: number, v: number, width: number, height: number): { r: number; g: number; b: number; a: number } {
  const canvas = mat3Apply(layer.matrix, s * layer.boxW, v * layer.boxH);
  const x = Math.min(width - 1, Math.max(0, canvas.x - 0.5));
  const y = Math.min(height - 1, Math.max(0, canvas.y - 0.5));
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const fx = x - x0;
  const fy = y - y0;
  const src = layer.texture;
  const at = (px: number, py: number): [number, number, number, number] => {
    const i = (py * width + px) * 4;
    const a = (src[i + 3] ?? 0) / 255;
    return [((src[i] ?? 0) / 255) * a, ((src[i + 1] ?? 0) / 255) * a, ((src[i + 2] ?? 0) / 255) * a, a];
  };
  const p00 = at(x0, y0);
  const p10 = at(x1, y0);
  const p01 = at(x0, y1);
  const p11 = at(x1, y1);
  const w00 = (1 - fx) * (1 - fy);
  const w10 = fx * (1 - fy);
  const w01 = (1 - fx) * fy;
  const w11 = fx * fy;
  const a = p00[3] * w00 + p10[3] * w10 + p01[3] * w01 + p11[3] * w11;
  if (a <= 1e-4) return { r: 0, g: 0, b: 0, a: 0 };
  return {
    r: (p00[0] * w00 + p10[0] * w10 + p01[0] * w01 + p11[0] * w11) / a,
    g: (p00[1] * w00 + p10[1] * w10 + p01[1] * w01 + p11[1] * w11) / a,
    b: (p00[2] * w00 + p10[2] * w10 + p01[2] * w01 + p11[2] * w11) / a,
    a,
  };
}

function traceRay(
  origin: Vec3,
  dir: Vec3,
  layers: readonly PathTraceLayer[],
  lights: readonly Light[],
  aspect: number,
  width: number,
  height: number,
  maxBounces: number,
  background: Rgb,
  rng: () => number,
): Rgb {
  const radiance: Rgb = [0, 0, 0];
  let throughput: Rgb = [1, 1, 1];
  let o = origin;
  let d = dir;
  for (let bounce = 0; bounce <= maxBounces; bounce += 1) {
    let best: { layer: PathTraceLayer; t: number; s: number; v: number; point: Vec3 } | null = null;
    for (const layer of layers) {
      const hit = rayQuadHit(o, d, layer.quad);
      if (hit === null) continue;
      if (best === null || hit.t < best.t) best = { layer, t: hit.t, s: hit.s, v: hit.v, point: hit.point };
    }
    if (best === null) {
      radiance[0] += throughput[0] * background[0];
      radiance[1] += throughput[1] * background[1];
      radiance[2] += throughput[2] * background[2];
      break;
    }
    const tex = sampleTexture(best.layer, best.s, best.v, width, height);
    if (tex.a < 0.5) {
      o = { x: best.point.x + d.x * 1e-3, y: best.point.y + d.y * 1e-3, z: best.point.z + d.z * 1e-3 };
      continue;
    }
    const opacity = best.layer.opacity;
    const albedo: Rgb = [tex.r * opacity, tex.g * opacity, tex.b * opacity];
    const facing = dot(best.layer.quad.normal, d) > 0;
    const n: Vec3 = facing
      ? { x: -best.layer.quad.normal.x, y: -best.layer.quad.normal.y, z: -best.layer.quad.normal.z }
      : best.layer.quad.normal;
    const direct: Rgb = [0, 0, 0];
    for (const light of lights) {
      const lp = { x: (light.x - 0.5) * aspect, y: light.y - 0.5, z: light.z };
      const toL = { x: lp.x - best.point.x, y: lp.y - best.point.y, z: lp.z - best.point.z };
      const dist = Math.hypot(toL.x, toL.y, toL.z);
      if (dist < 1e-6) continue;
      const l = { x: toL.x / dist, y: toL.y / dist, z: toL.z / dist };
      const ndl = dot(n, l);
      if (ndl <= 0) continue;
      const falloff = 1 / (1 + (dist / light.radius) ** 2);
      let vis = 1;
      if (light.shadows) {
        const occluders: LayerQuad[] = [];
        for (const other of layers) if (other !== best.layer) occluders.push(other.quad);
        vis = shadowVisibility(best.point, light, occluders, aspect, 4);
      }
      const amount = ndl * light.intensity * falloff * vis;
      const lc = hexRgb(light.color);
      direct[0] += amount * lc[0];
      direct[1] += amount * lc[1];
      direct[2] += amount * lc[2];
    }
    const ambient = 0.18;
    radiance[0] += throughput[0] * albedo[0] * (direct[0] + ambient);
    radiance[1] += throughput[1] * albedo[1] * (direct[1] + ambient);
    radiance[2] += throughput[2] * albedo[2] * (direct[2] + ambient);
    if (bounce === maxBounces) break;
    const [t, b] = basis(n);
    const u1 = rng();
    const u2 = rng();
    const r = Math.sqrt(u1);
    const phi = 2 * Math.PI * u2;
    const lx = r * Math.cos(phi);
    const ly = r * Math.sin(phi);
    const lz = Math.sqrt(Math.max(0, 1 - u1));
    const nd = normalize({
      x: t.x * lx + b.x * ly + n.x * lz,
      y: t.y * lx + b.y * ly + n.y * lz,
      z: t.z * lx + b.z * ly + n.z * lz,
    });
    throughput = [throughput[0] * albedo[0], throughput[1] * albedo[1], throughput[2] * albedo[2]];
    o = { x: best.point.x + n.x * 1e-3, y: best.point.y + n.y * 1e-3, z: best.point.z + n.z * 1e-3 };
    d = nd;
    if (bounce >= 1) {
      const p = Math.max(throughput[0], throughput[1], throughput[2]);
      if (p < 0.05 || rng() > p) break;
      throughput = [throughput[0] / p, throughput[1] / p, throughput[2] / p];
    }
  }
  return radiance;
}

/** Trace one canvas-sized RGBA frame of the 3D scene with `samples` paths per pixel. */
export function pathTraceFrame(
  layers: readonly PathTraceLayer[],
  camera: CameraState,
  lights: readonly Light[],
  options: PathTraceOptions,
): Buffer {
  const width = options.width;
  const height = options.height;
  const aspect = width / height;
  const samples = Math.max(1, Math.round(options.samples ?? camera.pathSamples ?? 8));
  const maxBounces = Math.max(0, Math.round(options.maxBounces ?? 2));
  const background = options.background ?? [0, 0, 0];
  const out = Buffer.alloc(width * height * 4);
  const rng = mulberry32(options.seed ?? 1);
  for (let py = 0; py < height; py += 1) {
    for (let px = 0; px < width; px += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let s = 0; s < samples; s += 1) {
        const jx = rng();
        const jy = rng();
        const ray = cameraRay(camera, aspect, px + jx - 0.5, py + jy - 0.5, width, height);
        const radiance = traceRay(ray.origin, ray.dir, layers, lights, aspect, width, height, maxBounces, background, rng);
        r += radiance[0];
        g += radiance[1];
        b += radiance[2];
      }
      const o = (py * width + px) * 4;
      const tone = (value: number): number => {
        const v = value / samples;
        const mapped = v / (1 + v);
        return Math.max(0, Math.min(255, Math.round(Math.pow(mapped, 1 / 2.2) * 255)));
      };
      out[o] = tone(r);
      out[o + 1] = tone(g);
      out[o + 2] = tone(b);
      out[o + 3] = 255;
    }
  }
  return out;
}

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
          new XuemintError('RENDER_FAILED', `ffmpeg exited with code ${code} while decoding a path-traced layer.`, {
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

export type PathTraceStillOptions = {
  projectDir: string;
  outPath: string;
  at: number;
  ffmpeg: string;
  samples?: number;
  maxBounces?: number;
  width?: number;
  height?: number;
};

/**
 * Render one path-traced still of the 3D scene at film time `at`: every projected layer's source
 * frame is decoded at canvas size and traced together, so intersecting layers, soft shadows and
 * indirect light all resolve in one image.
 */
export async function pathTraceStill(project: Project, opts: PathTraceStillOptions): Promise<{ outPath: string; layers: number; samples: number }> {
  const width = opts.width ?? project.width;
  const height = opts.height ?? project.height;
  const aspect = width / height;
  const at = Math.max(0, opts.at);
  const camera = cameraAt(project.camera, at);
  const assets = new Map(project.assets.map((asset) => [asset.id, asset]));
  const modelGeometries = new Map<string, ModelGeometry>();
  const layers: PathTraceLayer[] = [];
  const tracks = [...project.tracks, ...project.compositions.flatMap((comp) => comp.tracks)];
  for (const track of tracks) {
    if (track.hidden) continue;
    for (const clip of track.clips) {
      if (clip.text !== null || clip.shape !== null || clip.waveform !== null || clip.adjustment || clip.nullObject) continue;
      if (clip.assetId === null && clip.compId === null && clip.particles === null) continue;
      if (!clipNeeds3d(clip, project)) continue;
      const local = at - clip.start;
      if (local < -1e-6 || local > clip.duration + 1e-6) continue;
      const localAt = Math.min(clip.duration, Math.max(0, local));
      const homography = layerHomography(clip, localAt, camera, aspect, width, height);
      const quad = layerQuad(clip, localAt, aspect, width, height);
      if (homography === null || quad === null) continue;
      let texture: Buffer;
      if (clip.particles !== null) {
        const raster = rasterizeParticleLayer(clip.particles, localAt, width, height);
        texture = Buffer.from(raster.data.buffer, raster.data.byteOffset, raster.data.byteLength);
      } else if (clip.model !== null) {
        const asset = clip.assetId === null ? undefined : assets.get(clip.assetId);
        if (asset === undefined) continue;
        let geometry = modelGeometries.get(asset.id);
        if (geometry === undefined) {
          geometry = await readModelGeometry(opts.projectDir, asset);
          modelGeometries.set(asset.id, geometry);
        }
        const raster = rasterizeModelLayer(clip.model, geometry, localAt, width, height);
        texture = Buffer.from(raster.data.buffer, raster.data.byteOffset, raster.data.byteLength);
      } else if (clip.compId !== null) {
        continue;
      } else {
        const asset = clip.assetId === null ? undefined : assets.get(clip.assetId);
        if (asset === undefined || asset.kind === 'audio' || asset.kind === 'html') continue;
        const path = isAbsolute(asset.path) ? asset.path : join(opts.projectDir, asset.path);
        const seek = clip.in + speedSourceSpan(clip.speed, clip.keyframes.speed, 0, localAt);
        const filter = sourceFilter(clip, width, height);
        const args = ['-hide_banner', '-loglevel', 'error', '-nostats'];
        if (asset.kind === 'image') {
          args.push('-loop', '1', '-framerate', num(project.fps), '-t', num(1 / project.fps + 0.1), '-i', path);
        } else {
          if (seek > 0) args.push('-ss', num(seek));
          args.push('-t', num(0.5), '-i', path);
        }
        args.push('-vf', filter, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-');
        const raw = await runDecode(opts.ffmpeg, args);
        if (raw.length < width * height * 4) continue;
        texture = raw.subarray(0, width * height * 4);
      }
      layers.push({ quad, texture, matrix: homography.matrix, boxW: homography.boxW, boxH: homography.boxH, opacity: 1 });
    }
  }
  const samples = Math.max(1, Math.round(opts.samples ?? camera.pathSamples ?? 8));
  const rgba = pathTraceFrame(layers, camera, project.lights, {
    width,
    height,
    samples,
    ...(opts.maxBounces === undefined ? {} : { maxBounces: opts.maxBounces }),
  });
  await mkdir(dirname(opts.outPath), { recursive: true });
  await writeFile(opts.outPath, encodePng(width, height, rgba));
  return { outPath: opts.outPath, layers: layers.length, samples };
}
