import vm from 'node:vm';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import {
  XuemintError,
  applyRotoRgba,
  applyWarpRgba,
  isNeutralPluginEffects,
  kernelSourceProblem,
  speedSourceSpan,
  stabilizeAt,
  vfxKey,
  vfxParamDefaults,
  vfxParamsProblem,
  warpIsIdentity,
  type Clip,
  type PluginVfxRef,
  type Project,
  type VfxContribution,
  type VfxParamValue,
} from '@xuemint/schema';
import { encodePng } from './sticker-art.js';
import { runDecode, sourceFilter, warpStabilizeFrame } from './stabilize.js';
import { inpaintMasksOf } from './inpaint.js';

/**
 * Visual-effect / shader plug-in host (A45). A plugin manifest declares `vfx` contributions:
 * an FFmpeg filtergraph fragment template (`ffmpeg`) or a sandboxed JavaScript pixel kernel
 * (`kernel`). The renderer receives the available contributions as a registry keyed by
 * `pluginId/effectId` (the Studio, MCP and CLI load it from the plugin host), refuses a missing
 * plugin or invalid parameters with INVALID_ARGS, and applies the effect only where a clip
 * references it — projects without plugin effects take the original pipeline untouched.
 */
export type VfxPluginRegistry = Record<string, VfxContribution>;

/** One clip's kernel-rendered picture sequence, read by the graph as the `vfx:<clipId>` input. */
export type VfxKernelFile = {
  /** Numbered PNG sequence pattern (`frame-%06d.png`) at the project frame rate. */
  file: string;
  width: number;
  height: number;
  duration: number;
};

export type PreparedVfxKernels = {
  files: Record<string, VfxKernelFile>;
  cleanup(): Promise<void>;
};

export type PrepareVfxKernelsOptions = {
  projectDir: string;
  fps: number;
  ffmpeg: string;
  vfxPlugins: VfxPluginRegistry;
};

function num(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(6)));
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The active (strength > 0) plugin effect references of a clip. */
export function activePluginRefs(refs: readonly PluginVfxRef[] | undefined): PluginVfxRef[] {
  if (isNeutralPluginEffects(refs)) return [];
  return (refs ?? []).filter((ref) => ref.strength > 0);
}

/** Every clip in the film, root tracks and compositions alike. */
function allClips(project: Project): Clip[] {
  const tracks = [...project.tracks, ...project.compositions.flatMap((comp) => comp.tracks)];
  return tracks.flatMap((track) => track.clips);
}

/** Resolve one reference against the registry and validate its parameters; throws INVALID_ARGS. */
export function resolvePluginVfx(
  ref: PluginVfxRef,
  registry: VfxPluginRegistry,
): { contribution: VfxContribution; params: Record<string, VfxParamValue> } {
  const key = vfxKey(ref.plugin, ref.effect);
  const contribution = registry[key];
  if (contribution === undefined) {
    throw new XuemintError('INVALID_ARGS', `Plugin effect "${key}" is not installed or not enabled. Install the plugin and enable it, or remove the effect from the clip.`, {
      plugin: ref.plugin,
      effect: ref.effect,
    });
  }
  const problem = vfxParamsProblem(contribution, ref.params);
  if (problem !== null) {
    throw new XuemintError('INVALID_ARGS', `${key}: ${problem}`, { plugin: ref.plugin, effect: ref.effect, params: ref.params });
  }
  return { contribution, params: { ...vfxParamDefaults(contribution), ...ref.params } };
}

/** True when the clip is an asset-backed picture clip (video or image), the only kind a kernel can read. */
function kernelClipAsset(project: Project, clip: Clip): boolean {
  if (clip.text !== null || clip.shape !== null || clip.model !== null || clip.particles !== null || clip.waveform !== null) return false;
  if (clip.adjustment || clip.nullObject || clip.compId !== null || clip.assetId === null) return false;
  const asset = project.assets.find((candidate) => candidate.id === clip.assetId);
  return asset !== undefined && asset.kind !== 'audio' && asset.kind !== 'html';
}

/**
 * Validate every plugin effect reference in the film before rendering: a missing plugin, an
 * invalid parameter or a kernel effect on a clip kind it cannot read refuses with INVALID_ARGS.
 */
export function assertPluginVfx(project: Project, registry: VfxPluginRegistry): void {
  for (const clip of allClips(project)) {
    for (const ref of activePluginRefs(clip.pluginEffects)) {
      const { contribution } = resolvePluginVfx(ref, registry);
      if (contribution.kind === 'kernel' && !kernelClipAsset(project, clip)) {
        throw new XuemintError(
          'INVALID_ARGS',
          `Kernel effect "${vfxKey(ref.plugin, ref.effect)}" applies to video and image clips; clip ${clip.id} is not one. Use an ffmpeg effect for this clip.`,
          { clipId: clip.id, plugin: ref.plugin, effect: ref.effect },
        );
      }
    }
  }
}

/** True when any clip carries an active kernel effect that needs pre-rendered frames. */
export function hasKernelVfx(project: Project, registry: VfxPluginRegistry): boolean {
  for (const clip of allClips(project)) {
    for (const ref of activePluginRefs(clip.pluginEffects)) {
      const contribution = registry[vfxKey(ref.plugin, ref.effect)];
      if (contribution?.kind === 'kernel') return true;
    }
  }
  return false;
}

function paramText(name: string, value: VfxParamValue): string {
  if (typeof value === 'number') return num(value);
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (!/^[A-Za-z0-9_.-]+$/.test(value)) {
    throw new XuemintError('INVALID_ARGS', `Parameter "${name}" has characters a filtergraph cannot carry.`, { name, value });
  }
  return value;
}

/**
 * Fill an FFmpeg graph template: `{in}` is the input label (with brackets), `{out}` the output
 * label, `{tag}` a unique label prefix, `{clipStart}` the clip's start time and `{param}` a
 * validated parameter value. Strings are kept to plain tokens so they cannot break the graph.
 */
export function substituteVfxGraph(
  graph: string,
  values: { in: string; out: string; tag: string; clipStart: number; params: Record<string, VfxParamValue> },
): string {
  return graph.replace(/\{([^{}]*)\}/g, (_match, name: string) => {
    if (name === 'in') return values.in;
    if (name === 'out') return values.out;
    if (name === 'tag') return values.tag;
    if (name === 'clipStart') return num(values.clipStart);
    const value = values.params[name];
    if (value === undefined) {
      throw new XuemintError('INVALID_ARGS', `The graph template uses "{${name}}", which has no value.`, { name });
    }
    return paramText(name, value);
  });
}

/**
 * Emit a clip's ffmpeg-kind plugin effects after its built-in VFX stack. Kernel-kind effects are
 * baked into the clip's picture frames by `prepareVfxKernels`, so they are skipped here.
 */
export function emitPluginVfxStack(
  refs: readonly PluginVfxRef[],
  registry: VfxPluginRegistry,
  source: string,
  tag: string,
  clipStart: number,
  segments: string[],
): string {
  const active = activePluginRefs(refs);
  if (active.length === 0) return source;
  let current = source;
  let index = 0;
  for (const ref of active) {
    const { contribution, params } = resolvePluginVfx(ref, registry);
    if (contribution.kind !== 'ffmpeg' || contribution.graph === undefined) continue;
    const out = `[vfxp_${tag}_${index}]`;
    const graph = substituteVfxGraph(contribution.graph, { in: current, out, tag: `vfxp_${tag}_${index}_`, clipStart, params });
    for (const segment of graph.split(';')) {
      const trimmed = segment.trim();
      if (trimmed !== '') segments.push(trimmed);
    }
    current = out;
    index += 1;
  }
  return current;
}

const KERNEL_TIMEOUT_MS = 5000;

/** The sandbox globals a kernel may use: Math, Number, isFinite, isNaN and clamp. */
function kernelSandbox(): Record<string, unknown> {
  return {
    Math,
    Number,
    isFinite,
    isNaN,
    clamp: (value: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, value)),
  };
}

export type CompiledKernel = {
  /** Run the kernel over one RGBA frame in place; throws RENDER_FAILED when the kernel throws or stalls. */
  run(frame: Uint8ClampedArray, width: number, height: number, t: number, params: Record<string, VfxParamValue>): void;
};

/**
 * Compile a JavaScript pixel kernel into a `node:vm` context that exposes only Math, Number,
 * isFinite, isNaN and clamp. The kernel body runs once per pixel inside the context with a
 * per-frame timeout, so it cannot reach the host, the filesystem or the network.
 */
export function compileKernel(source: string): CompiledKernel {
  const problem = kernelSourceProblem(source);
  if (problem !== null) throw new XuemintError('INVALID_ARGS', problem, {});
  const sandbox = kernelSandbox();
  const context = vm.createContext(sandbox);
  try {
    vm.runInContext(
      `globalThis.__xuemintKernel = function(x, y, w, h, t, r, g, b, a, p) { "use strict"; ${source} };
       globalThis.__xuemintRun = function(frame, w, h, t, p) {
         for (let y = 0; y < h; y += 1) {
           for (let x = 0; x < w; x += 1) {
             const i = (y * w + x) * 4;
             const out = __xuemintKernel(x, y, w, h, t, frame[i], frame[i + 1], frame[i + 2], frame[i + 3], p);
             if (out && out.length >= 4) {
               frame[i] = out[0];
               frame[i + 1] = out[1];
               frame[i + 2] = out[2];
               frame[i + 3] = out[3];
             }
           }
         }
       };`,
      context,
      { timeout: 1000 },
    );
  } catch (error) {
    throw new XuemintError('INVALID_ARGS', `The kernel source is not valid JavaScript: ${messageOf(error)}`, {});
  }
  const runFrame = vm.runInContext('__xuemintRun', context, { timeout: 1000 }) as (
    frame: Uint8ClampedArray,
    w: number,
    h: number,
    t: number,
    p: Record<string, VfxParamValue>,
  ) => void;
  return {
    run(frame, width, height, t, params) {
      try {
        runFrame(frame, width, height, t, Object.freeze({ ...params }));
      } catch (error) {
        throw new XuemintError('RENDER_FAILED', `The kernel effect failed: ${messageOf(error)}`, {});
      }
    },
  };
}

/**
 * Pre-render every clip carrying an active kernel effect: decode the clip's source to
 * canvas-sized RGBA frames (fit, crop and flips applied, `in`/`speed`/`fps` honoured), apply its
 * A37 stabilisation, A39 inpaint masks and A40 warp when it has them, then run each kernel effect
 * in order at the clip-local time. The frames are written as a PNG sequence under
 * `<project>/.xuemint/vfx/<clipId>/` and read by the filter graph as the `vfx:<clipId>` input,
 * so placement, keyframes, motion, parenting, grade, built-in effects, ffmpeg plugin effects,
 * masks, matte, blend, opacity, fades and transitions still apply to the kernel-processed picture.
 */
export async function prepareVfxKernels(project: Project, opts: PrepareVfxKernelsOptions): Promise<PreparedVfxKernels> {
  const files: Record<string, VfxKernelFile> = {};
  const created: string[] = [];
  const cleanup = async (): Promise<void> => {
    for (const dir of created) await rm(dir, { recursive: true, force: true });
  };
  const width = project.width;
  const height = project.height;
  const fps = opts.fps;
  const assets = new Map(project.assets.map((asset) => [asset.id, asset]));
  const tracks = [...project.tracks, ...project.compositions.flatMap((comp) => comp.tracks)];
  for (const track of tracks) {
    if (track.hidden) continue;
    for (const clip of track.clips) {
      const active = activePluginRefs(clip.pluginEffects);
      if (active.length === 0) continue;
      const kernels = active
        .map((ref) => ({ ref, ...resolvePluginVfx(ref, opts.vfxPlugins) }))
        .filter((entry) => entry.contribution.kind === 'kernel');
      if (kernels.length === 0) continue;
      if (!kernelClipAsset(project, clip)) continue;
      const asset = assets.get(clip.assetId!);
      if (asset === undefined) continue;
      const frames = Math.max(1, Math.ceil(clip.duration * fps - 1e-9));
      const span = speedSourceSpan(clip.speed, clip.keyframes.speed, 0, clip.duration);
      const path = isAbsolute(asset.path) ? asset.path : join(opts.projectDir, asset.path);
      const filter = sourceFilter(clip, width, height);
      const args = ['-hide_banner', '-loglevel', 'error', '-nostats'];
      if (asset.kind === 'image') {
        args.push('-loop', '1', '-framerate', num(fps), '-t', num(clip.duration), '-i', path);
        args.push('-vf', filter, '-frames:v', String(frames), '-f', 'rawvideo', '-pix_fmt', 'rgba', '-');
      } else {
        if (clip.in > 0) args.push('-ss', num(clip.in));
        args.push('-t', num(span + 0.5), '-i', path);
        const vf = [
          'setpts=PTS-STARTPTS',
          clip.speed === 1 ? null : `setpts=(PTS-STARTPTS)/${num(clip.speed)}`,
          `fps=${num(fps)}`,
          filter,
        ].filter((part): part is string => part !== null);
        args.push('-vf', vf.join(','), '-frames:v', String(frames), '-f', 'rawvideo', '-pix_fmt', 'rgba', '-');
      }
      const raw = await runDecode(opts.ffmpeg, args);
      const frameBytes = width * height * 4;
      const decoded = Math.floor(raw.length / frameBytes);
      if (decoded === 0) continue;
      const dir = join(opts.projectDir, '.xuemint', 'vfx', clip.id);
      await rm(dir, { recursive: true, force: true });
      await mkdir(dir, { recursive: true });
      created.push(dir);
      const compiled = kernels.map((entry) => ({ compiled: compileKernel(entry.contribution.source ?? ''), params: entry.params }));
      const stabilize = clip.stabilize;
      const masks = inpaintMasksOf(clip);
      const warp = clip.warp;
      for (let frame = 0; frame < frames; frame += 1) {
        const index = Math.min(decoded - 1, frame);
        const src = raw.subarray(index * frameBytes, (index + 1) * frameBytes);
        const pixels =
          stabilize === null ? src : warpStabilizeFrame(src, width, height, stabilizeAt(stabilize, frame / fps));
        const data = new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, pixels.byteLength);
        const at = frame / fps;
        for (const mask of masks) applyRotoRgba(data, width, height, [mask], at);
        if (warp !== null && !warpIsIdentity(warp, at)) applyWarpRgba(data, width, height, warp, at);
        for (const kernel of compiled) kernel.compiled.run(data, width, height, at, kernel.params);
        const file = join(dir, `frame-${String(frame + 1).padStart(6, '0')}.png`);
        await writeFile(file, encodePng(width, height, pixels));
      }
      files[clip.id] = { file: join(dir, 'frame-%06d.png'), width, height, duration: clip.duration };
    }
  }
  return { files, cleanup };
}
