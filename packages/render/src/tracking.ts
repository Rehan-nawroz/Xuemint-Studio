import { spawn } from 'node:child_process';
import { isAbsolute, join } from 'node:path';
import { XuemintError, type Project, type TrackKind, type TrackRegion, type TrackSample } from '@xuemint/schema';
import { resolveFfmpeg } from './ffmpeg.js';
import { solveLinear } from './motion-solve.js';

/**
 * Motion tracking (A36): a small pure-JS tracker that decodes a clip's media to tiny grey frames
 * and follows a region from frame to frame by block matching. Point tracks search translation
 * only; planar, face and camera tracks also search a small similarity range (scale and rotation)
 * with bilinear template sampling. Face tracks start from a skin-tone blob detected on a colour
 * frame; camera tracks report the whole frame's motion relative to the first sample. Samples are
 * returned on the asset's source clock, ready for motionTrack.add.
 */

export const TRACK_WIDTH = 160;
export const TRACK_HEIGHT = 90;
export const TRACK_FPS = 10;

export type GrayFrames = {
  width: number;
  height: number;
  fps: number;
  /** Source time of the first frame in seconds. */
  start: number;
  frames: Uint8Array[];
};

export type DecodeGrayOptions = {
  width?: number;
  height?: number;
  fps?: number;
  /** Source time of the first frame in seconds. */
  start?: number;
  /** Seconds to decode. */
  duration?: number;
  isImage?: boolean;
};

export type RgbFrame = { width: number; height: number; data: Uint8Array };

const num = (value: number): string => (Number.isInteger(value) ? String(value) : String(Number(value.toFixed(6))));
const round = (value: number, digits: number): number => Number(value.toFixed(digits));
const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

function runFfmpeg(ffmpeg: string, args: string[], label: string): Promise<Buffer> {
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
      else reject(new XuemintError('ASSET_UNREADABLE', `ffmpeg could not decode ${label}.`, { exitCode: code, stderr }));
    });
  });
}

/** Decode a video or image to small grey frames (default 160×90 at 10 fps) for block matching. */
export async function decodeGrayFrames(ffmpeg: string, file: string, options: DecodeGrayOptions = {}): Promise<GrayFrames> {
  const width = Math.max(16, Math.round(options.width ?? TRACK_WIDTH));
  const height = Math.max(16, Math.round(options.height ?? TRACK_HEIGHT));
  const fps = Math.max(1, Math.min(60, options.fps ?? TRACK_FPS));
  const start = Math.max(0, options.start ?? 0);
  const args = ['-hide_banner', '-loglevel', 'error', '-nostats'];
  if (options.isImage === true) {
    args.push('-i', file, '-vf', `scale=${width}:${height}`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-');
  } else {
    if (start > 0) args.push('-ss', num(start));
    if (options.duration !== undefined) args.push('-t', num(Math.max(0.01, options.duration)));
    args.push('-i', file, '-vf', `fps=${num(fps)},scale=${width}:${height}`, '-f', 'rawvideo', '-pix_fmt', 'gray', '-');
  }
  const raw = await runFfmpeg(ffmpeg, args, `frames from ${file}`);
  const frameBytes = width * height;
  const frames: Uint8Array[] = [];
  for (let offset = 0; offset + frameBytes <= raw.length; offset += frameBytes) {
    frames.push(new Uint8Array(raw.subarray(offset, offset + frameBytes)));
  }
  if (frames.length === 0) {
    throw new XuemintError('ASSET_UNREADABLE', `ffmpeg decoded no frames from ${file}.`, { file });
  }
  return { width, height, fps, start, frames };
}

/** Decode one RGB24 frame (default 160×90) at source time `at`, for skin-tone face detection. */
export async function decodeRgbFrame(
  ffmpeg: string,
  file: string,
  options: { width?: number; height?: number; at?: number; isImage?: boolean } = {},
): Promise<RgbFrame> {
  const width = Math.max(16, Math.round(options.width ?? TRACK_WIDTH));
  const height = Math.max(16, Math.round(options.height ?? TRACK_HEIGHT));
  const at = Math.max(0, options.at ?? 0);
  const args = ['-hide_banner', '-loglevel', 'error', '-nostats'];
  if (options.isImage !== true && at > 0) args.push('-ss', num(at));
  args.push('-i', file, '-vf', `scale=${width}:${height}`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-');
  const raw = await runFfmpeg(ffmpeg, args, `a frame from ${file}`);
  if (raw.length < width * height * 3) {
    throw new XuemintError('ASSET_UNREADABLE', `ffmpeg decoded no frame from ${file}.`, { file });
  }
  return { width, height, data: new Uint8Array(raw.subarray(0, width * height * 3)) };
}

/** True when an RGB pixel looks like skin in YCbCr space (Cb 77..127, Cr 133..173, warm). */
export function isSkinPixel(r: number, g: number, b: number): boolean {
  if (r < 60 || g < 30 || b < 15) return false;
  if (r <= g || r <= b) return false;
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173;
}

/**
 * Find the largest skin-tone blob in an RGB frame and return its bounding box as a canvas
 * region (expanded a little, clamped to the canvas), or null when no blob is big enough.
 */
export function detectFaceRegion(rgb: RgbFrame): TrackRegion | null {
  const { width: W, height: H, data } = rgb;
  const mask = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i += 1) {
    if (isSkinPixel(data[i * 3]!, data[i * 3 + 1]!, data[i * 3 + 2]!)) mask[i] = 1;
  }
  const seen = new Uint8Array(W * H);
  const stack = new Int32Array(W * H);
  let best = { area: 0, minX: 0, minY: 0, maxX: 0, maxY: 0 };
  const minArea = Math.max(12, Math.round(W * H * 0.002));
  for (let start = 0; start < W * H; start += 1) {
    if (mask[start] !== 1 || seen[start] === 1) continue;
    let top = 0;
    stack[top++] = start;
    seen[start] = 1;
    let area = 0;
    let minX = W;
    let minY = H;
    let maxX = 0;
    let maxY = 0;
    while (top > 0) {
      const index = stack[--top]!;
      const x = index % W;
      const y = (index - x) / W;
      area += 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (x > 0 && mask[index - 1] === 1 && seen[index - 1] === 0) {
        seen[index - 1] = 1;
        stack[top++] = index - 1;
      }
      if (x < W - 1 && mask[index + 1] === 1 && seen[index + 1] === 0) {
        seen[index + 1] = 1;
        stack[top++] = index + 1;
      }
      if (y > 0 && mask[index - W] === 1 && seen[index - W] === 0) {
        seen[index - W] = 1;
        stack[top++] = index - W;
      }
      if (y < H - 1 && mask[index + W] === 1 && seen[index + W] === 0) {
        seen[index + W] = 1;
        stack[top++] = index + W;
      }
    }
    if (area > best.area) best = { area, minX, minY, maxX, maxY };
  }
  if (best.area < minArea) return null;
  const bw = best.maxX - best.minX + 1;
  const bh = best.maxY - best.minY + 1;
  const padX = bw * 0.1;
  const padY = bh * 0.1;
  let x0 = Math.max(0, best.minX - padX);
  let y0 = Math.max(0, best.minY - padY);
  let x1 = Math.min(W, best.maxX + 1 + padX);
  let y1 = Math.min(H, best.maxY + 1 + padY);
  const minW = W * 0.05;
  const minH = H * 0.05;
  if (x1 - x0 < minW) {
    const mid = (x0 + x1) / 2;
    x0 = Math.max(0, mid - minW / 2);
    x1 = Math.min(W, x0 + minW);
  }
  if (y1 - y0 < minH) {
    const mid = (y0 + y1) / 2;
    y0 = Math.max(0, mid - minH / 2);
    y1 = Math.min(H, y0 + minH);
  }
  return {
    x: round(x0 / W, 4),
    y: round(y0 / H, 4),
    width: round((x1 - x0) / W, 4),
    height: round((y1 - y0) / H, 4),
  };
}

type TemplateSample = { u: number; v: number; value: number };

function bilinear(frame: Uint8Array, W: number, H: number, px: number, py: number): number {
  const x = clamp(px, 0, W - 1);
  const y = clamp(py, 0, H - 1);
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(W - 1, x0 + 1);
  const y1 = Math.min(H - 1, y0 + 1);
  const fx = x - x0;
  const fy = y - y0;
  const top = frame[y0 * W + x0]! * (1 - fx) + frame[y0 * W + x1]! * fx;
  const bottom = frame[y1 * W + x0]! * (1 - fx) + frame[y1 * W + x1]! * fx;
  return top * (1 - fy) + bottom * fy;
}

function matchSad(
  frame: Uint8Array,
  W: number,
  H: number,
  samples: readonly TemplateSample[],
  cx: number,
  cy: number,
  scale: number,
  rotationDeg: number,
): number {
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  let sum = 0;
  for (const sample of samples) {
    const u = sample.u * scale;
    const v = sample.v * scale;
    const px = cx + u * cos - v * sin;
    const py = cy + u * sin + v * cos;
    sum += Math.abs(bilinear(frame, W, H, px, py) - sample.value);
  }
  return sum / samples.length;
}

/** Parabolic vertex offset (in the same units as the half-step h) from three samples at -h, 0, +h. */
function parabolic(minus: number, centre: number, plus: number, h: number): number {
  if (!(minus > centre && plus > centre)) return 0;
  const denominator = minus - 2 * centre + plus;
  if (denominator <= 1e-9) return 0;
  return clamp(((minus - plus) * h) / (2 * denominator), -h, h);
}

/**
 * Forward-additive Lucas-Kanade alignment of the template samples with gain and bias (ported from
 * EffectCraft's `crates/track/src/lib.rs` lk_refine): minimises sum (I(c + A u) - g T(u) - b)^2 over
 * the centre and, for similarity kinds, the similarity A = [[a0, -a1], [a1, a0]].
 */
function lkRefine(
  frame: Uint8Array,
  W: number,
  H: number,
  samples: readonly TemplateSample[],
  cx0: number,
  cy0: number,
  scale0: number,
  rotation0: number,
  shape: boolean,
): { cx: number; cy: number; scale: number; rotation: number } | null {
  if (samples.length < 4) return null;
  const rad0 = (rotation0 * Math.PI) / 180;
  const startA0 = scale0 * Math.cos(rad0);
  const startA1 = scale0 * Math.sin(rad0);
  let cx = cx0;
  let cy = cy0;
  let a0 = startA0;
  let a1 = startA1;
  let g = 1;
  let b = 0;
  {
    let si = 0;
    let si2 = 0;
    let st = 0;
    let st2 = 0;
    const n = samples.length;
    for (const sample of samples) {
      const px = cx + a0 * sample.u - a1 * sample.v;
      const py = cy + a1 * sample.u + a0 * sample.v;
      const value = bilinear(frame, W, H, px, py);
      si += value;
      si2 += value * value;
      st += sample.value;
      st2 += sample.value * sample.value;
    }
    const mi = si / n;
    const mt = st / n;
    const vi = Math.max(0, si2 / n - mi * mi);
    const vt = Math.max(0, st2 / n - mt * mt);
    if (vt > 1e-12 && vi > 1e-12) g = Math.sqrt(vi / vt);
    b = mi - g * mt;
  }
  const dim = shape ? 6 : 4;
  const gradAt = (px: number, py: number): [number, number] => {
    const ix = (bilinear(frame, W, H, px + 1, py) - bilinear(frame, W, H, px - 1, py)) / 2;
    const iy = (bilinear(frame, W, H, px, py + 1) - bilinear(frame, W, H, px, py - 1)) / 2;
    return [ix, iy];
  };
  for (let iter = 0; iter < 30; iter += 1) {
    const h = Array.from({ length: dim }, () => new Array<number>(dim).fill(0));
    const rhs = new Array<number>(dim).fill(0);
    for (const sample of samples) {
      const px = cx + a0 * sample.u - a1 * sample.v;
      const py = cy + a1 * sample.u + a0 * sample.v;
      const value = bilinear(frame, W, H, px, py);
      const [ix, iy] = gradAt(px, py);
      const residual = value - g * sample.value - b;
      const j = shape
        ? [ix, iy, ix * sample.u + iy * sample.v, -ix * sample.v + iy * sample.u, -sample.value, -1]
        : [ix, iy, -sample.value, -1];
      for (let r = 0; r < dim; r += 1) {
        rhs[r] = rhs[r]! - j[r]! * residual;
        for (let c = r; c < dim; c += 1) h[r]![c] = h[r]![c]! + j[r]! * j[c]!;
      }
    }
    for (let r = 0; r < dim; r += 1) {
      for (let c = 0; c < r; c += 1) h[r]![c] = h[c]![r]!;
      h[r]![r] = h[r]![r]! * (1 + 1e-6) + 1e-9;
    }
    const d = solveLinear(h, rhs);
    if (d === null) return null;
    const step = Math.hypot(d[0]!, d[1]!);
    const k = step > 1 ? 1 / step : 1;
    cx += d[0]! * k;
    cy += d[1]! * k;
    if (shape) {
      a0 += d[2]! * k;
      a1 += d[3]! * k;
    }
    g += d[4]! * k;
    b += d[5]! * k;
    if (!(Number.isFinite(cx) && Number.isFinite(cy) && Number.isFinite(a0) && Number.isFinite(a1))) return null;
    if (step < 1e-4 && (!shape || Math.abs(d[2]!) + Math.abs(d[3]!) < 1e-6)) break;
  }
  const moved = Math.hypot(cx - cx0, cy - cy0);
  const s0 = Math.hypot(startA0, startA1);
  const s1 = Math.hypot(a0, a1);
  if (moved > 2.5 || s1 / Math.max(1e-9, s0) < 0.75 || s1 / Math.max(1e-9, s0) > 1.33 || g <= 0) return null;
  return { cx, cy, scale: shape ? s1 : scale0, rotation: shape ? (Math.atan2(a1, a0) * 180) / Math.PI : rotation0 };
}

export type TrackRegionOptions = {
  kind: TrackKind;
  /** Search radius in pixels at the working resolution (default 12 for point, 10 for similarity kinds). */
  searchRadius?: number;
};

function clampRect(rect: { x: number; y: number; width: number; height: number }, W: number, H: number) {
  const width = Math.min(W, Math.max(4, Math.round(rect.width)));
  const height = Math.min(H, Math.max(4, Math.round(rect.height)));
  const x = Math.min(W - width, Math.max(0, Math.round(rect.x)));
  const y = Math.min(H - height, Math.max(0, Math.round(rect.y)));
  return { x, y, width, height };
}

/**
 * Follow a region through grey frames by block matching. Point tracks search translation only;
 * planar, face and camera tracks also search a small similarity range (scale ×0.94..1.06 in 3%
 * steps, rotation ±4° in 2° steps) with bilinear template sampling. Translation is refined to
 * sub-pixel accuracy with a parabola through the SAD minimum. Returns one sample per frame on
 * the source clock: x/y are the tracked centre in canvas fractions (camera: shift from the
 * first sample), scale and rotation are relative to the first frame, confidence is 1 - SAD/64.
 */
export function trackRegion(frames: GrayFrames, region: TrackRegion, options: TrackRegionOptions): TrackSample[] {
  const { width: W, height: H, fps, start } = frames;
  const count = frames.frames.length;
  if (count === 0) return [];
  const first = frames.frames[0]!;
  const rect = clampRect({ x: region.x * W, y: region.y * H, width: region.width * W, height: region.height * H }, W, H);
  const cx0 = rect.x + rect.width / 2;
  const cy0 = rect.y + rect.height / 2;
  const cols = Math.max(4, Math.min(24, Math.round(rect.width / 2)));
  const rows = Math.max(4, Math.min(24, Math.round(rect.height / 2)));
  const samples: TemplateSample[] = [];
  for (let j = 0; j < rows; j += 1) {
    for (let i = 0; i < cols; i += 1) {
      const u = ((i + 0.5) / cols - 0.5) * rect.width;
      const v = ((j + 0.5) / rows - 0.5) * rect.height;
      samples.push({ u, v, value: bilinear(first, W, H, cx0 + u, cy0 + v) });
    }
  }
  const similarity = options.kind !== 'point';
  const radius = Math.max(1, Math.round(options.searchRadius ?? (similarity ? 10 : 12)));
  const out: TrackSample[] = [];
  let cx = cx0;
  let cy = cy0;
  let scale = 1;
  let rotation = 0;
  out.push({ at: round(start, 5), x: round(cx / W, 5), y: round(cy / H, 5), scale: 1, rotation: 0, confidence: 1 });
  for (let f = 1; f < count; f += 1) {
    const frame = frames.frames[f]!;
    /* Stage 1: exhaustive translation search at the previous scale and rotation (ties keep the
       nearest candidate, so flat regions do not drift). */
    let best = { sad: Infinity, cx, cy, scale, rotation, dist: Infinity };
    for (let dy = -radius; dy <= radius; dy += 1) {
      for (let dx = -radius; dx <= radius; dx += 1) {
        const sad = matchSad(frame, W, H, samples, cx + dx, cy + dy, scale, rotation);
        const dist = dx * dx + dy * dy;
        if (sad < best.sad - 1e-6 || (Math.abs(sad - best.sad) <= 1e-6 && dist < best.dist)) {
          best = { sad, cx: cx + dx, cy: cy + dy, scale, rotation, dist };
        }
      }
    }
    /* Stage 2: similarity search (scale ×0.94..1.06, rotation ±4°) around the translation best. */
    if (similarity) {
      const scales = [0.94, 0.97, 1, 1.03, 1.06].map((factor) => scale * factor);
      const rotations = [-4, -2, 0, 2, 4].map((delta) => rotation + delta);
      const baseX = best.cx;
      const baseY = best.cy;
      let refined = { sad: Infinity, cx: baseX, cy: baseY, scale, rotation, dist: Infinity };
      for (const candidateScale of scales) {
        for (const candidateRotation of rotations) {
          /* Ties prefer the candidate nearest the previous scale and rotation, so a flat frame
             keeps its scale and rotation instead of drifting to the first search corner. */
          const scaleDev = (candidateScale - scale) / 0.03;
          const rotationDev = (candidateRotation - rotation) / 2;
          for (let dy = -2; dy <= 2; dy += 1) {
            for (let dx = -2; dx <= 2; dx += 1) {
              const sad = matchSad(frame, W, H, samples, baseX + dx, baseY + dy, candidateScale, candidateRotation);
              const dist = dx * dx + dy * dy + scaleDev * scaleDev + rotationDev * rotationDev;
              if (sad < refined.sad - 1e-6 || (Math.abs(sad - refined.sad) <= 1e-6 && dist < refined.dist)) {
                refined = { sad, cx: baseX + dx, cy: baseY + dy, scale: candidateScale, rotation: candidateRotation, dist };
              }
            }
          }
        }
      }
      best = refined;
    }
    const sadAt = (px: number, py: number): number => matchSad(frame, W, H, samples, px, py, best.scale, best.rotation);
    const subX = parabolic(sadAt(best.cx - 0.5, best.cy), best.sad, sadAt(best.cx + 0.5, best.cy), 0.5);
    const subY = parabolic(sadAt(best.cx, best.cy - 0.5), best.sad, sadAt(best.cx, best.cy + 0.5), 0.5);
    cx = best.cx + subX;
    cy = best.cy + subY;
    scale = best.scale;
    rotation = best.rotation;
    const refinedLk = lkRefine(frame, W, H, samples, cx, cy, scale, rotation, similarity);
    if (refinedLk !== null) {
      cx = refinedLk.cx;
      cy = refinedLk.cy;
      scale = refinedLk.scale;
      rotation = refinedLk.rotation;
    }
    out.push({
      at: round(start + f / fps, 5),
      x: round(cx / W, 5),
      y: round(cy / H, 5),
      scale: round(scale, 5),
      rotation: round(rotation, 4),
      confidence: round(clamp(1 - best.sad / 64, 0, 1), 4),
    });
  }
  if (options.kind === 'camera') {
    const x0 = out[0]!.x;
    const y0 = out[0]!.y;
    for (const sample of out) {
      sample.x = round(sample.x - x0, 5);
      sample.y = round(sample.y - y0, 5);
    }
  }
  return out;
}

/** The default region for a kind when none is given: whole frame for camera, centre box otherwise. */
export function defaultTrackRegion(kind: TrackKind): TrackRegion {
  if (kind === 'camera') return { x: 0, y: 0, width: 1, height: 1 };
  return { x: 0.4, y: 0.4, width: 0.2, height: 0.2 };
}

export type TrackClipOptions = {
  clipId: string;
  kind: TrackKind;
  region?: TrackRegion;
  /** Source-clock window start in seconds (defaults to the clip's in point). */
  start?: number;
  /** Source-clock window end in seconds (defaults to the clip's out point). */
  end?: number;
  fps?: number;
  width?: number;
  height?: number;
  searchRadius?: number;
  ffmpeg?: string;
};

export type TrackClipResult = {
  assetId: string;
  kind: TrackKind;
  start: number;
  duration: number;
  region: TrackRegion;
  samples: TrackSample[];
};

function clipAsset(project: Project, clipId: string): { assetId: string; inPoint: number; duration: number; speed: number } {
  const tracks = [...project.tracks, ...project.compositions.flatMap((comp) => comp.tracks)];
  for (const track of tracks) {
    const clip = track.clips.find((candidate) => candidate.id === clipId);
    if (clip === undefined) continue;
    if (clip.assetId === null) {
      throw new XuemintError('INVALID_ARGS', `Clip ${clipId} has no media asset to track.`, { clipId });
    }
    return { assetId: clip.assetId, inPoint: clip.in, duration: clip.duration, speed: clip.speed > 0 ? clip.speed : 1 };
  }
  throw new XuemintError('CLIP_NOT_FOUND', `No clip ${clipId} in this project.`, { clipId });
}

/**
 * Track a clip's media: resolves the clip's asset and source window (in .. in + duration × speed),
 * decodes small grey frames with ffmpeg and runs the block matcher. Face tracks without a region
 * detect the largest skin-tone blob on a colour frame first; camera tracks default to the whole
 * frame. Returns samples on the asset's source clock.
 */
export async function trackClip(project: Project, projectDir: string, options: TrackClipOptions): Promise<TrackClipResult> {
  const { assetId, inPoint, duration, speed } = clipAsset(project, options.clipId);
  const asset = project.assets.find((candidate) => candidate.id === assetId);
  if (asset === undefined) {
    throw new XuemintError('ASSET_NOT_FOUND', `No asset ${assetId} in this project.`, { assetId });
  }
  if (asset.kind !== 'video' && asset.kind !== 'image') {
    throw new XuemintError('INVALID_ARGS', `Asset ${asset.id} is not picture media; motion tracking reads video or image assets.`, {
      assetId: asset.id,
    });
  }
  const sourceStart = inPoint;
  const sourceEnd = inPoint + duration * speed;
  const start = clamp(options.start ?? sourceStart, sourceStart, sourceEnd);
  const end = clamp(options.end ?? sourceEnd, sourceStart, sourceEnd);
  if (end - start <= 1e-6) {
    throw new XuemintError('INVALID_ARGS', `Track window ${start}..${end}s is empty; give a start before the end inside the clip.`, {
      clipId: options.clipId,
      start,
      end,
    });
  }
  const ffmpeg = options.ffmpeg ?? (await resolveFfmpeg()).ffmpeg;
  const file = isAbsolute(asset.path) ? asset.path : join(projectDir, asset.path);
  const width = options.width ?? TRACK_WIDTH;
  const height = options.height ?? TRACK_HEIGHT;
  const fps = options.fps ?? TRACK_FPS;
  const isImage = asset.kind === 'image';
  let region = options.region;
  if (region === undefined && options.kind === 'face') {
    const rgb = await decodeRgbFrame(ffmpeg, file, { width, height, at: start, isImage });
    const detected = detectFaceRegion(rgb);
    if (detected === null) {
      throw new XuemintError('INVALID_ARGS', 'No face-like skin region was found in the first frame; pass region to track it.', {
        clipId: options.clipId,
        at: start,
      });
    }
    region = detected;
  }
  region ??= defaultTrackRegion(options.kind);
  if (isImage) {
    const centreX = region.x + region.width / 2;
    const centreY = region.y + region.height / 2;
    const camera = options.kind === 'camera';
    return {
      assetId: asset.id,
      kind: options.kind,
      start,
      duration: Math.max(0.01, end - start),
      region,
      samples: [
        {
          at: round(start, 5),
          x: camera ? 0 : round(centreX, 5),
          y: camera ? 0 : round(centreY, 5),
          scale: 1,
          rotation: 0,
          confidence: 1,
        },
      ],
    };
  }
  const frames = await decodeGrayFrames(ffmpeg, file, { width, height, fps, start, duration: end - start });
  const samples = trackRegion(frames, region, { kind: options.kind, searchRadius: options.searchRadius });
  return { assetId: asset.id, kind: options.kind, start, duration: end - start, region, samples };
}
