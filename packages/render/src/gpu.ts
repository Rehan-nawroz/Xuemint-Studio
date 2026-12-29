import { execFile } from 'node:child_process';
import { mkdir, rename, rm } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import {
  XuemintError,
  exportFormatSpec,
  exportPixFmt,
  resolveExportFormat,
  isNeutralAdvancedGrade,
  scene3dActive,
  type Blend,
  type Clip,
  type ExportFormat,
  type Project,
} from '@xuemint/schema';
import { selectEncoder } from './encoder.js';
import { hlsOutputArgs } from './mfr.js';
import { filmLength } from './timeline-duration.js';

/**
 * GPU compositing layer (BM6): when the project is a flat stack of video and image layers with
 * plain transforms, opacity and blend modes, the picture is composited on the GPU through
 * FFmpeg's Vulkan filters (`hwupload`, `overlay_vulkan`, `blend_vulkan`) and encoded with the
 * platform hardware encoder. Anything the GPU layer does not cover (text, shapes, effects,
 * grading, masks, transitions, 3D, audio) falls back to the CPU filter graph.
 */
export type GpuCapabilities = {
  hwaccels: string[];
  filters: string[];
  encoders: string[];
  vulkan: boolean;
  libplacebo: boolean;
  overlayVulkan: boolean;
  blendVulkan: boolean;
  scaleVulkan: boolean;
  /** True when the Vulkan compositing chain (hwupload + overlay_vulkan + blend_vulkan) is available. */
  compositing: boolean;
};

function run(bin: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'utf8', maxBuffer: 8 << 20 }, (error, stdout) => {
      if (error) reject(new XuemintError('FFMPEG_MISSING', `Could not start ffmpeg at "${bin}".`, { bin, cause: String(error) }));
      else resolve(stdout);
    });
  });
}

const capabilityCache = new Map<string, Promise<GpuCapabilities>>();

/** Probe what GPU acceleration this ffmpeg build offers (hwaccels, Vulkan filters, encoders). */
export function probeGpu(ffmpeg: string): Promise<GpuCapabilities> {
  const cached = capabilityCache.get(ffmpeg);
  if (cached !== undefined) return cached;
  const probe = (async (): Promise<GpuCapabilities> => {
    const [hwaccelsOut, filtersOut, encodersOut] = await Promise.all([
      run(ffmpeg, ['-hide_banner', '-hwaccels']),
      run(ffmpeg, ['-hide_banner', '-filters']),
      run(ffmpeg, ['-hide_banner', '-encoders']),
    ]);
    const hwaccels = hwaccelsOut
      .split(/\r?\n/)
      .slice(1)
      .map((line) => line.trim())
      .filter((line) => line !== '');
    const filters: string[] = [];
    for (const line of filtersOut.split(/\r?\n/)) {
      const match = /^\s*[T.][.S][.A-Z]*\s+([a-z0-9_]+)\s+/.exec(line);
      if (match !== null) filters.push(match[1]!);
    }
    const encoders: string[] = [];
    for (const line of encodersOut.split(/\r?\n/)) {
      const match = /^\s*[VAS][.A-Z]{5}\s+([a-z0-9_]+)\s+/.exec(line);
      if (match !== null) encoders.push(match[1]!);
    }
    const vulkan = hwaccels.includes('vulkan');
    const overlayVulkan = filters.includes('overlay_vulkan');
    const blendVulkan = filters.includes('blend_vulkan');
    return {
      hwaccels,
      filters,
      encoders,
      vulkan,
      libplacebo: filters.includes('libplacebo'),
      overlayVulkan,
      blendVulkan,
      scaleVulkan: filters.includes('scale_vulkan'),
      compositing: vulkan && overlayVulkan && blendVulkan,
    };
  })();
  capabilityCache.set(ffmpeg, probe);
  probe.catch(() => capabilityCache.delete(ffmpeg));
  return probe;
}

/** Our blend modes mapped to blend_vulkan's component modes. */
export const GPU_BLEND_MODES: Record<Blend, string> = {
  normal: 'normal',
  screen: 'screen',
  add: 'addition',
  lighten: 'lighten',
  multiply: 'multiply',
  darken: 'darken',
  difference: 'difference',
  overlay: 'overlay',
  hardlight: 'hardlight',
  softlight: 'softlight',
  exclusion: 'exclusion',
  dodge: 'dodge',
  vividlight: 'vividlight',
  linearlight: 'linearlight',
  negation: 'negation',
  phoenix: 'phoenix',
  pinlight: 'pinlight',
  subtract: 'subtract',
  divide: 'divide',
  grainmerge: 'grainmerge',
  grainextract: 'grainextract',
};

function clipHasKeyframes(clip: Clip): boolean {
  return Object.values(clip.keyframes).some((list) => Array.isArray(list) && list.length > 0);
}

/** Why this project cannot use the GPU compositing layer, or null when it can. */
export function gpuCompositingProblem(project: Project): string | null {
  if (scene3dActive(project)) return 'The 3D camera is on; the GPU compositing layer composites flat 2D layers only.';
  if (project.compositions.length > 0) return 'Composition clips need the CPU graph.';
  for (const track of project.tracks) {
    if (track.hidden) continue;
    if (track.kind === 'audio' && track.clips.length > 0) return 'Audio clips need the CPU mix; the GPU compositing layer renders picture only.';
    if (track.kind === 'caption' && track.clips.length > 0) return 'Caption tracks need the CPU text renderer.';
  }
  let layers = 0;
  for (const track of project.tracks) {
    if (track.hidden || track.kind !== 'video') continue;
    for (const clip of track.clips) {
      if (clip.text !== null || clip.shape !== null || clip.adjustment || clip.nullObject) {
        return 'Text, shape, adjustment and null layers need the CPU graph.';
      }
      if (clip.assetId === null) return 'Only asset clips are composited on the GPU.';
      const asset = project.assets.find((candidate) => candidate.id === clip.assetId);
      if (asset === undefined) return 'A clip references a missing asset.';
      if (asset.kind !== 'video' && asset.kind !== 'image') return 'Only video and image layers are composited on the GPU.';
      if (clip.speed !== 1) return 'Speed changes need the CPU graph.';
      if (clipHasKeyframes(clip)) return 'Keyframes need the CPU graph.';
      if (clip.effects.length > 0 || clip.pluginEffects.length > 0) return 'Effects need the CPU graph.';
      if (clip.masks.length > 0 || (clip.mask !== null && clip.mask.length > 0)) return 'Masks need the CPU graph.';
      if (clip.matte !== null) return 'Mattes need the CPU graph.';
      if (clip.transition !== null) return 'Transitions need the CPU graph.';
      if (clip.fadeIn > 0 || clip.fadeOut > 0) return 'Fades need the CPU graph.';
      if (clip.rotation !== 0) return 'Rotation needs the CPU graph.';
      if (clip.crop.left > 0 || clip.crop.top > 0 || clip.crop.right > 0 || clip.crop.bottom > 0) return 'Cropping needs the CPU graph.';
      if (clip.look !== 'none' || clip.brightness !== 0 || clip.contrast !== 0 || clip.saturation !== 0 || clip.temperature !== 0 || clip.invert !== 0 || clip.selective !== null || !isNeutralAdvancedGrade(clip.grade)) {
        return 'Colour grading needs the CPU graph.';
      }
      if (clip.motion !== 'none' || clip.stabilize !== null || clip.subject !== null || clip.warp !== null) return 'Motion, stabilisation, subject and warp need the CPU graph.';
      if (clip.parentId !== null || clip.groupId !== null) return 'Parented or grouped layers need the CPU graph.';
      const scaledW = Math.round(project.width * clip.scale);
      const scaledH = Math.round(project.height * clip.scale);
      const x = Math.round(clip.x * project.width - scaledW / 2);
      const y = Math.round(clip.y * project.height - scaledH / 2);
      if (x < 0 || y < 0 || x + scaledW > project.width || y + scaledH > project.height) {
        return 'Layers that extend past the canvas need the CPU graph.';
      }
      if (clip.blend !== 'normal' && (x !== 0 || y !== 0 || scaledW !== project.width || scaledH !== project.height)) {
        return 'Non-normal blend modes need a full-canvas layer on the GPU path.';
      }
      layers += 1;
    }
  }
  if (layers === 0) return 'There are no video or image layers to composite.';
  return null;
}

export type GpuGraph = {
  /** ffmpeg input arguments (before -filter_complex). */
  inputs: string[];
  /** The Vulkan compositing filter graph. */
  filter: string;
  layers: number;
};

function num(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(6)));
}

/** Build the Vulkan compositing inputs and filter graph for a GPU-composable project. */
export function gpuComposeGraph(project: Project, opts: { projectDir: string; fps?: number; duration?: number }): GpuGraph {
  const width = project.width;
  const height = project.height;
  const fps = opts.fps ?? project.fps;
  const film = filmLength(project);
  const duration = opts.duration ?? film.duration;
  const assets = new Map(project.assets.map((asset) => [asset.id, asset]));
  const inputs: string[] = [];
  const chains: string[] = [];
  let index = 0;
  let layers = 0;
  let current = 'bg0';
  chains.push(`color=c=${project.background.replace('#', '0x')}:s=${width}x${height}:r=${num(fps)}:d=${num(duration)},format=rgba,hwupload[${current}]`);
  for (const track of project.tracks) {
    if (track.hidden || track.kind !== 'video') continue;
    for (const clip of track.clips) {
      const asset = assets.get(clip.assetId!)!;
      const path = isAbsolute(asset.path) ? asset.path : join(opts.projectDir, asset.path);
      if (asset.kind === 'image') {
        inputs.push('-loop', '1', '-framerate', num(fps), '-t', num(clip.duration), '-i', path);
      } else {
        if (clip.in > 0) inputs.push('-ss', num(clip.in));
        inputs.push('-t', num(clip.duration), '-i', path);
      }
      const scaledW = Math.round(width * clip.scale);
      const scaledH = Math.round(height * clip.scale);
      const x = Math.round(clip.x * width - scaledW / 2);
      const y = Math.round(clip.y * height - scaledH / 2);
      const steps: string[] = ['setpts=PTS-STARTPTS', `fps=${num(fps)}`];
      if (clip.flipH) steps.push('hflip');
      if (clip.flipV) steps.push('vflip');
      if (scaledW !== width || scaledH !== height) steps.push(`scale=${scaledW}:${scaledH}:flags=bicubic`);
      steps.push('format=rgba');
      if (clip.blend === 'normal' && clip.opacity < 1) steps.push(`colorchannelmixer=aa=${num(clip.opacity)}`);
      if (scaledW !== width || scaledH !== height || x !== 0 || y !== 0) steps.push(`pad=${width}:${height}:${x}:${y}:color=black@0`);
      if (clip.start > 0) steps.push(`tpad=start_duration=${num(clip.start)}:start_mode=add:color=black@0`);
      const tail = duration - (clip.start + clip.duration);
      if (tail > 1e-6) steps.push(`tpad=stop_duration=${num(tail)}:stop_mode=add:color=black@0`);
      steps.push(`trim=duration=${num(duration)}`, 'setpts=PTS-STARTPTS', 'hwupload');
      const fg = `fg${index}`;
      chains.push(`[${index}:v]${steps.join(',')}[${fg}]`);
      const next = `bg${index + 1}`;
      if (clip.blend === 'normal') {
        chains.push(`[${current}][${fg}]overlay_vulkan=x=0:y=0[${next}]`);
      } else {
        chains.push(`[${fg}][${current}]blend_vulkan=all_mode=${GPU_BLEND_MODES[clip.blend]}:all_opacity=${num(clip.opacity)}[${next}]`);
      }
      current = next;
      index += 1;
      layers += 1;
    }
  }
  chains.push(`[${current}]hwdownload,format=rgba[vout]`);
  return { inputs, filter: chains.join(';'), layers };
}

export type GpuRenderOptions = {
  projectDir: string;
  outPath: string;
  format?: ExportFormat;
  alpha?: boolean;
  ffmpegPath?: string;
  caps?: GpuCapabilities;
  onProgress?: (progress: { frame: number; outTime: number }) => void;
};

export type GpuRenderResult = { outPath: string; duration: number; frames: number; layers: number; encoder: string };

/** Render a GPU-composable project through the Vulkan compositing layer and hardware encoder. */
export async function renderGpu(project: Project, opts: GpuRenderOptions): Promise<GpuRenderResult> {
  const problem = gpuCompositingProblem(project);
  if (problem !== null) throw new XuemintError('INVALID_ARGS', problem, {});
  const ffmpeg = opts.ffmpegPath ?? 'ffmpeg';
  const caps = opts.caps ?? (await probeGpu(ffmpeg));
  if (!caps.compositing) {
    throw new XuemintError('GPU_UNAVAILABLE', 'This ffmpeg build has no Vulkan compositing filters (hwupload, overlay_vulkan, blend_vulkan).', {
      hwaccels: caps.hwaccels,
    });
  }
  const format = resolveExportFormat(opts.format);
  const spec = exportFormatSpec(format);
  const film = filmLength(project);
  const graph = gpuComposeGraph(project, { projectDir: opts.projectDir, fps: project.fps, duration: film.duration });
  const codec = selectEncoder({ platform: process.platform, available: caps.encoders, format, alpha: opts.alpha === true });
  const partPath = `${opts.outPath}.part`;
  await mkdir(dirname(opts.outPath), { recursive: true });
  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-nostats',
    '-y',
    '-init_hw_device',
    'vulkan=vk',
    ...graph.inputs,
    '-filter_complex',
    graph.filter,
    '-map',
    '[vout]',
    '-t',
    num(film.duration),
    '-r',
    num(project.fps),
    '-c:v',
    codec.encoder,
    '-pix_fmt',
    exportPixFmt(format, opts.alpha === true, false),
    ...codec.args,
    ...(spec.muxer === 'mp4' || spec.muxer === 'mov' ? ['-movflags', '+faststart'] : []),
    ...(spec.muxer === 'hls' ? hlsOutputArgs(partPath) : []),
    '-f',
    spec.muxer,
    partPath,
  ];
  await new Promise<void>((resolve, reject) => {
    execFile(ffmpeg, args, { encoding: 'utf8', maxBuffer: 8 << 20 }, (error, _stdout, stderr) => {
      if (error) {
        void rm(partPath, { force: true });
        reject(new XuemintError('RENDER_FAILED', `The GPU compositing render failed: ${String(stderr).slice(-2000)}`, { args }));
      } else resolve();
    });
  });
  await rename(partPath, opts.outPath);
  return { outPath: opts.outPath, duration: film.duration, frames: film.frames, layers: graph.layers, encoder: codec.encoder };
}
