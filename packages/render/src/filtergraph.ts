import { createHash } from 'node:crypto';
import { isAbsolute, join } from 'node:path';
import {
  BEZIER_STEPS,
  bezierIntegral,
  bezierSamples,
  blendIdentityColor,
  buildGradeLut,
  ClipSchema,
  colorInputFilter,
  colorOutputFilter,
  colorWorkingBackFilter,
  type ColorGradeSpec,
  duckRatio,
  evaluateSpatialPath,
  GLITCH_CUT_STEPS,
  gradeCubeFor,
  groupSpan,
  hasGradeColour,
  LINK_DEPTH,
  LINK_PROPERTY_RANGES,
  linkTargetKey,
  isNeutralAdvancedGrade,
  isNeutralBars,
  isNeutralEffects,
  isNeutralCompressor,
  isNeutralEq,
  isNeutralEqBands,
  isNeutralGrade,
  isNeutralMultiband,
  isNeutralReverb,
  isNeutralMasks,
  isNeutralRoto,
  isNeutralSelective,
  maskEffectPx,
  matteSourceIds,
  parentChain,
  LUMA_B,
  LUMA_G,
  LUMA_R,
  MIN_TRANSITION_DURATION,
  motionEdgePad,
  motionExpressions,
  motionMaxAngle,
  motionPathKeys,
  parseHex,
  resolveGrade,
  resolveSampleRate,
  resolveSelective,
  retimeRovingKeys,
  resolveTextStyle,
  rotationCoverZoomExpr,
  shutterBlurPlan,
  simplifyTrackSamples,
  speedSourceSpan,
  trackFor,
  toCube,
  touchingBefore,
  transitionHoldsPrevious,
  vfxKey,
  xfadeNameFor,
  XuemintError,
  type Asset,
  type AudioEq,
  type AudioEqBand,
  type AudioSource,
  type Clip,
  type Compressor,
  type CubeLut,
  type ClipLinkSource,
  type ClipLinkTarget,
  type ExportCrop,
  type ExportResize,
  type FieldOrder,
  type GroupLinkSource,
  type GroupLinkTarget,
  type Keyframe,
  type LayerGroup,
  type Link,
  type LinkSource,
  type LinkTarget,
  type Motion,
  type Multiband,
  type Project,
  type PulldownCadence,
  type RotoMask,
  type RotoShape,
  type Reverb,
  type TextBlend,
  type TrackProperty,
  type TransitionKind,
} from '@xuemint/schema';
import { BLEND_MODE, emitMotionEdgePlate, emitVfxStack, type MotionEdgePlate } from './vfx.js';
import { activePluginRefs, emitPluginVfxStack, type VfxKernelFile, type VfxPluginRegistry } from './vfx-plugin.js';
import { exportOutputFilters } from './mfr.js';
import { captionsToAss } from './ass.js';
import { sameAspect } from './presets.js';
import { filmLength } from './timeline-duration.js';
import type { HtmlFile } from './html-art.js';
import type { ModelFile } from './model-art.js';
import type { ParticleFile } from './particle-art.js';
import type { WaveformFile } from './waveform-art.js';
import type { ShapeFile } from './shape-art.js';
import type { SceneFile } from './scene3d.js';
import type { InpaintFile } from './inpaint.js';
import type { WarpFile } from './warp.js';
import type { StabilizeFile } from './stabilize.js';
import type { SubjectFile } from './subject.js';
import { clipFullDuration, clipWindowInfo, windowProject, type WindowSpec } from './window.js';

export type CompiledRender = {
  inputs: string[];
  filterComplex: string;
  maps: string[];
  ass: string | null;
  /* Extra ASS documents for blended captions: one colour doc and one silhouette doc per blend mode. */
  assExtras: { path: string; text: string }[];
  duration: number;
  width: number;
  height: number;
  fps: number;
  /* The audio output label, or null when the film has no sound. */
  audioLabel: string | null;
  /* Generated `.cube` files the graph names; the renderer writes them before ffmpeg runs and removes them after. */
  cubes: { path: string; text: string }[];
  /* Film time the graph's t=0 corresponds to; 0 for a full-film graph, earlier than the requested window for a prerolled one. */
  windowStart: number;
};

/** Imported project LUT tables the graph may reference, keyed by lut id. */
export type ImportedCubes = ReadonlyMap<string, CubeLut>;

/**
 * The mastering stage: dynamics shaping, a gain in dB, then either a sample-peak limiter or a hard
 * clipper. `ceiling` is linear: with the limiter it is the peak limit (≤ 1, or omitted for no
 * limit); in `clip` mode the mix is hard-clipped at full scale and `ceiling` is the final trim,
 * which may exceed 1 for a deliberately clipped master whose decoded peaks sit above 0 dBFS.
 */
export type AudioMaster = {
  gainDb: number;
  ceiling: number | null;
  /** 'clip' hard-clips at full scale; omitted keeps the look-ahead limiter. */
  mode?: 'limiter' | 'clip';
  /** Dynamics shaping before the gain: ratio 1 is neutral, above 1 widens the range, below 1 narrows it. */
  range?: { pivotDb: number; ratio: number };
  /** Master-bus compressor on the raw mix before the gain and limiter (A18). */
  compressor?: Compressor;
};

/** One rendered composition mezzanine: a seekable media file standing in for a `compId` clip. */
export type CompFile = {
  file: string;
  duration: number;
  width: number;
  height: number;
  hasAudio: boolean;
};

export type CompileOptions = {
  projectDir: string;
  width?: number;
  height?: number;
  fps?: number;
  /* Mastering applied to the final mix after `[aout]`; omitted keeps the mix as it was. */
  master?: AudioMaster;
  /* Measurement graphs build only the audio chain and skip every visual filter and input. */
  audioOnly?: boolean;
  /* Stills map one video frame, so an audio chain would leave unconnected filter outputs. */
  includeAudio?: boolean;
  /* The parsed tables of the project's imported `.cube` LUTs, keyed by lut id. */
  cubes?: ImportedCubes;
  /* Output audio sample rate in Hz (SAMPLE_RATES); omitted renders at 48 kHz. */
  sampleRate?: number;
  /* Compile only [start, start+duration) as a graph whose clock starts at 0, seeking each clip's
     input and dropping clips outside the window. */
  window?: WindowSpec;
  /* Decode video inputs with the platform hardware decoder when available (`-hwaccel auto`). */
  hwaccel?: boolean;
  /* Rendered composition mezzanines keyed by comp id; `compId` clips read them like media. */
  compFiles?: Record<string, CompFile>;
  /* Per-instance composition mezzanines for template comp clips, keyed by clip id (A46); a clip with an entry reads `comp:<clipId>` instead of its comp's base file. */
  clipCompFiles?: Record<string, CompFile>;
  /* Rasterised shape layers keyed by clip id; `shape` clips read them like media. */
  shapeFiles?: Record<string, ShapeFile>;
  /* Rasterised 3D model layers keyed by clip id; `model` clips read them like media. */
  modelFiles?: Record<string, ModelFile>;
  /* Rasterised particle layers keyed by clip id; `particles` clips read them like media. */
  particleFiles?: Record<string, ParticleFile>;
  /* Rasterised waveform layers keyed by clip id; `waveform` clips read them like media. */
  waveformFiles?: Record<string, WaveformFile>;
  /* Captured HTML/WebGL layers keyed by clip id; `.html` asset clips read them like media. */
  htmlFiles?: Record<string, HtmlFile>;
  /* 3D-warped picture sequences keyed by clip id; projected clips read them like media. */
  sceneFiles?: Record<string, SceneFile>;
  /* Stabilised picture sequences keyed by clip id; stabilised clips read them like media. */
  stabilizeFiles?: Record<string, StabilizeFile>;
  /* Content-aware filled picture sequences keyed by clip id; inpainted clips read them like media. */
  inpaintFiles?: Record<string, InpaintFile>;
  /* Control-point warped picture sequences keyed by clip id; warped clips read them like media. */
  warpFiles?: Record<string, WarpFile>;
  /* Subject mask sequences keyed by clip id; isolated clips multiply their alpha by them. */
  subjectFiles?: Record<string, SubjectFile>;
  /* Directory libass reads fonts from (bundled fonts plus variable-font instances); defaults to
     the project's own `fonts` folder. */
  fontsDir?: string;
  /* True for an alpha render: the base plate is transparent (black@0 RGBA) and the output ends
     in RGBA so the encoder receives the layers' alpha (A42). */
  alpha?: boolean;
  /* Managed colour plan (A43): the working space, output space and float flag; null or omitted
     keeps the default sRGB/Rec.709 8-bit pipeline. */
  color?: ColorGradeSpec | null;
  /* The pixel format the graph ends in when `color` is set (exportPixFmt). */
  pixFmt?: string;
  /* Proxy media keyed by video asset id (A44): video clips read the proxy file while sound stays on the original asset. */
  proxyFiles?: Record<string, string>;
  /* Suffix for the caption documents under .xuemint/ (A44): parallel chunks write their own so they never race. */
  captionsTag?: string;
  /* Output Module ▸ Crop: the pixel rectangle of the rendered canvas the picture is cropped to before resize. */
  crop?: ExportCrop;
  /* Output Module ▸ Resize: the output picture size after the crop. */
  resize?: ExportResize;
  /* 3:2 pulldown cadence woven by FFmpeg's telecine filter when field rendering is on (upper/lower). */
  pulldown?: PulldownCadence;
  /* Field order for pulldown's first field: upper is top first, lower is bottom first. */
  fields?: FieldOrder;
  /* Available VFX plug-in contributions keyed by pluginId/effectId (A45); clips reference them through pluginEffects. */
  vfxPlugins?: VfxPluginRegistry;
  /* Kernel-processed picture sequences keyed by clip id (A45); clips with a kernel effect read them like media. */
  vfxKernelFiles?: Record<string, VfxKernelFile>;
};

/**
 * The only place a path becomes a filter argument: ffmpeg's filter parser treats `\` and `:`
 * as syntax, so a Windows path has to be written out again. Plain `-i` arguments never use it.
 */
export function ffPath(path: string): string {
  return path.replace(/\\/g, '/').replace(/:/g, '\\:');
}

/* ffmpeg blend mode for each CSS-style text blend mode; `normal` draws without a blend pass. */
const TEXT_BLEND_FF: Record<Exclude<TextBlend, 'normal'>, string> = {
  screen: 'screen',
  multiply: 'multiply',
  overlay: 'overlay',
  'soft-light': 'softlight',
  'hard-light': 'hardlight',
  difference: 'difference',
  exclusion: 'exclusion',
  lighten: 'lighten',
  darken: 'darken',
  'color-dodge': 'dodge',
};

/* ffmpeg is happy with an integer where an integer will do, and the graph reads better for it. */
function num(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(6)));
}

/**
 * The compand transfer curve for a loudness-range target: out = pivot + ratio * (in - pivot),
 * clamped to -100..+12 dB. Ratio 1 is a straight line (no change); above 1 widens the dynamics
 * (quiet parts quieter, loud parts louder) and below 1 narrows them.
 */
export function rangePoints(pivotDb: number, ratio: number): string {
  const levels = [...new Set([-90, -60, -40, -24, pivotDb, -8, 0])].sort((a, b) => a - b);
  return levels
    .map((level) => {
      const mapped = Math.min(12, Math.max(-100, pivotDb + ratio * (level - pivotDb)));
      return `${num(level)}/${num(Number(mapped.toFixed(2)))}`;
    })
    .join('|');
}

function onDisk(path: string): string {
  return path.replace(/\\/g, '/');
}

type Cut = { previous: Clip | null; next: Clip | null };
type ActiveTransition = { kind: TransitionKind; duration: number };
type VisualClip = { clip: Clip; trackId: string };

/** Every touching picture pair is a cut, whether or not either side carries a transition. */
function cutMap(project: Project): Map<string, Cut> {
  const cuts = new Map<string, Cut>();
  const cutOf = (clipId: string): Cut => {
    const known = cuts.get(clipId);
    if (known) return known;
    const created: Cut = { previous: null, next: null };
    cuts.set(clipId, created);
    return created;
  };
  for (const track of project.tracks) {
    /* Clips on one track may overlap, so a cut's left side is the latest-starting picture clip
       ending at its start, and its right side the longest-transition clip starting at its end. */
    const pictures = track.clips.filter(
      (clip) =>
        clip.text === null &&
        (clip.assetId !== null || clip.compId !== null || clip.shape !== null || clip.model !== null || clip.particles !== null || clip.waveform !== null),
    );
    for (const clip of pictures) {
      const previous = touchingBefore(pictures, clip);
      if (previous === null) continue;
      cutOf(clip.id).previous = previous;
      const before = cutOf(previous.id);
      const span = clip.transition?.duration ?? 0;
      if (before.next === null || span > (before.next.transition?.duration ?? 0)) before.next = clip;
    }
  }
  return cuts;
}

function incomingTransition(clip: Clip, cut: Cut | undefined): ActiveTransition | null {
  if (!clip.transition || !cut?.previous) return null;
  /* A windowed graph slices a clip's head, so its timeline duration shrinks while the transition
     at its cut keeps its film length. */
  const duration = Math.min(clip.transition.duration, clipFullDuration(clip), clipFullDuration(cut.previous));
  return duration >= MIN_TRANSITION_DURATION ? { kind: clip.transition.kind, duration } : null;
}

function outgoingTransition(clip: Clip, cut: Cut | undefined): ActiveTransition | null {
  const next = cut?.next;
  if (!next?.transition) return null;
  const duration = Math.min(next.transition.duration, clipFullDuration(clip), clipFullDuration(next));
  return duration >= MIN_TRANSITION_DURATION ? { kind: next.transition.kind, duration } : null;
}

type Keys = readonly Keyframe[];

/** A track with at least one key; empty or missing tracks fall back to the base field. Roving keys are re-timed first. */
function activeKeys(keys: readonly Keyframe[] | undefined): Keys | null {
  if (!keys || keys.length === 0) return null;
  return keys.some((key) => key.roving === true) ? retimeRovingKeys(keys) : keys;
}

/** ffmpeg's expression evaluator runs out of stack past ~96 nested `if()`s. */
const MAX_NESTED_CURVE_KEYS = 64;

/** Sums terms as a balanced tree so ffmpeg's evaluation stack stays shallow for long curves. */
function sumExpr(terms: readonly string[]): string {
  if (terms.length === 1) return terms[0]!;
  if (terms.length === 2) return `(${terms[0]!}+${terms[1]!})`;
  const mid = Math.ceil(terms.length / 2);
  return `(${sumExpr(terms.slice(0, mid))}+${sumExpr(terms.slice(mid))})`;
}

/** Hinge-form piecewise linear table shared with `bezierProgress` in @xuemint/schema. */
function bezierCurveExpr(bezier: readonly [number, number, number, number], u: string): string {
  const samples = bezierSamples([bezier[0], bezier[1], bezier[2], bezier[3]]);
  const slopes: number[] = [];
  for (let i = 0; i < BEZIER_STEPS; i += 1) slopes.push(BEZIER_STEPS * (samples[i + 1]! - samples[i]!));
  const terms: string[] = [`${num(slopes[0]!)}*${u}`];
  for (let i = 1; i < BEZIER_STEPS; i += 1) {
    const delta = slopes[i]! - slopes[i - 1]!;
    if (Math.abs(delta) < 1e-12) continue;
    terms.push(`${num(delta)}*max(0,${u}-${num(i / BEZIER_STEPS)})`);
  }
  return sumExpr(terms);
}

/**
 * A keyframe track as an ffmpeg expression in film time. `time` is the ffmpeg time variable
 * the host filter understands ('t' for most filters, 'T' for geq); the clip's own local time
 * is clamped to [0, duration] so held frames keep the end pose.
 */
function curveExpr(keys: Keys, start: number, duration: number, time: string): string {
  if (keys.length === 1) return num(keys[0]!.value);
  const local = `min(max(${time}-${num(start)},0),${num(duration)})`;
  const segment = (index: number): string => {
    const a = keys[index - 1]!;
    const b = keys[index]!;
    const span = b.at - a.at;
    if (span <= 0 || b.ease === 'hold' || a.value === b.value) return num(a.value);
    const delta = num(b.value - a.value);
    const u = `((${local}-${num(a.at)})/${num(span)})`;
    if (b.bezier) return `${num(a.value)}+${delta}*(${bezierCurveExpr(b.bezier, u)})`;
    switch (b.ease) {
      case 'ease-in':
        return `${num(a.value)}+${delta}*${u}*${u}`;
      case 'ease-out':
        return `${num(b.value)}-${delta}*(1-${u})*(1-${u})`;
      case 'ease-in-out':
        return `if(lt(${u},0.5),${num(a.value)}+${delta}*2*${u}*${u},${num(b.value)}-${delta}*2*(1-${u})*(1-${u}))`;
      case 'back':
        return `${num(a.value)}+${delta}*if(lt(${u},0.7),${u}/0.7*1.1,1.1-0.1*(${u}-0.7)/0.3)`;
      default:
        return `${num(a.value)}+${delta}*${u}`;
    }
  };
  if (keys.length > MAX_NESTED_CURVE_KEYS) {
    // Same piecewise function as the nested form, but each segment is gated by [at, next at)
    // and the terms are summed as a balanced tree, keeping the expression stack shallow.
    const first = keys[0]!;
    const last = keys[keys.length - 1]!;
    const terms: string[] = [`${num(first.value)}*lt(${local},${num(first.at)})`];
    for (let index = 1; index < keys.length; index += 1) {
      const a = keys[index - 1]!;
      const b = keys[index]!;
      terms.push(`(${segment(index)})*gte(${local},${num(a.at)})*lt(${local},${num(b.at)})`);
    }
    terms.push(`${num(last.value)}*gte(${local},${num(last.at)})`);
    return sumExpr(terms);
  }
  let expr = num(keys[keys.length - 1]!.value);
  for (let index = keys.length - 1; index >= 1; index -= 1) {
    expr = `if(lt(${local},${num(keys[index]!.at)}),${segment(index)},${expr})`;
  }
  return `if(lt(${local},${num(keys[0]!.at)}),${num(keys[0]!.value)},${expr})`;
}

/** Piecewise-linear ffmpeg expression for evenly spaced samples over [start, start + duration] in `time`. */
function sampledCurveExpr(samples: readonly number[], start: number, duration: number, time: string): string {
  const n = samples.length - 1;
  const local = `min(max(${time}-${num(start)},0),${num(duration)})`;
  const u = `(${local}/${num(duration)})`;
  const slopes: number[] = [];
  for (let i = 0; i < n; i += 1) slopes.push(n * (samples[i + 1]! - samples[i]!));
  const terms: string[] = [`${num(samples[0]!)}`, `${num(slopes[0]!)}*${u}`];
  for (let i = 1; i < n; i += 1) {
    const delta = slopes[i]! - slopes[i - 1]!;
    if (Math.abs(delta) < 1e-12) continue;
    terms.push(`${num(delta)}*max(0,${u}-${num(i / n)})`);
  }
  return sumExpr(terms);
}

/**
 * Spatial motion-path expressions for x and y when both keyframe tracks carry spatial Bezier
 * handles and share key times; null for plain per-axis curves. The arc-length path is sampled
 * into a piecewise-linear table the same way custom bezier eases are.
 */
function spatialPathExprs(
  xKeys: Keys | null,
  yKeys: Keys | null,
  start: number,
  duration: number,
  time: string,
): { x: string; y: string } | null {
  if (xKeys === null || yKeys === null || duration <= 0) return null;
  const path = motionPathKeys(xKeys, yKeys);
  if (path === null) return null;
  const samples = 32;
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i <= samples; i += 1) {
    const point = evaluateSpatialPath(path, (duration * i) / samples);
    xs.push(point.x);
    ys.push(point.y);
  }
  return { x: sampledCurveExpr(xs, start, duration, time), y: sampledCurveExpr(ys, start, duration, time) };
}

/**
 * Piecewise inverse of the speed ramp: turns a source offset in seconds (`offset`, an ffmpeg
 * expression using T after a PTS-STARTPTS reset) into local timeline seconds. Linear ramps
 * invert as one quadratic per key segment, holds as the linear case, and a bezier key inverts
 * the shared sample table piece by piece (each piece is linear in speed, so quadratic in time).
 */
function speedPtsExpr(keys: Keys, speed: number, offset: string): string {
  if (keys.length === 1) return `(${offset})/${num(keys[0]!.value)}`;
  const first = keys[0]!;
  const last = keys[keys.length - 1]!;
  const sAt = keys.map((key) => speedSourceSpan(speed, keys, 0, key.at));
  const sLast = sAt[sAt.length - 1]!;
  let expr = `${num(last.at)}+((${offset})-${num(sLast)})/${num(last.value)}`;
  for (let index = keys.length - 1; index >= 1; index -= 1) {
    const a = keys[index - 1]!;
    const b = keys[index]!;
    const sA = sAt[index - 1]!;
    const sB = sAt[index]!;
    const span = b.at - a.at;
    if (span <= 0 || b.ease === 'hold' || a.value === b.value) {
      const piece = `${num(a.at)}+((${offset})-${num(sA)})/${num(a.value)}`;
      expr = `if(lt(${offset},${num(sB)}),${piece},${expr})`;
      continue;
    }
    if (b.bezier) {
      const samples = bezierSamples(b.bezier);
      const steps = samples.length - 1;
      let inner = expr;
      for (let piece = steps - 1; piece >= 0; piece -= 1) {
        const u0 = piece / steps;
        const u1 = (piece + 1) / steps;
        const t0 = a.at + span * u0;
        const t1 = a.at + span * u1;
        const v0 = a.value + (b.value - a.value) * samples[piece]!;
        const v1 = a.value + (b.value - a.value) * samples[piece + 1]!;
        const o0 = sA + a.value * (t0 - a.at) + (b.value - a.value) * span * bezierIntegral(b.bezier, u0);
        const o1 = sA + a.value * (t1 - a.at) + (b.value - a.value) * span * bezierIntegral(b.bezier, u1);
        const d = `((${offset})-${num(o0)})`;
        let pieceExpr: string;
        if (v1 === v0 || t1 <= t0) {
          pieceExpr = `${num(t0)}+${d}/${num(v0)}`;
        } else {
          const m = (v1 - v0) / (t1 - t0);
          pieceExpr = `${num(t0)}+(-${num(v0)}+sqrt(max(0,${num(v0 * v0)}+${num(2 * m)}*${d})))/${num(m)}`;
        }
        inner = piece === steps - 1 ? pieceExpr : `if(lt(${offset},${num(o1)}),${pieceExpr},${inner})`;
      }
      expr = `if(lt(${offset},${num(sB)}),${inner},${expr})`;
      continue;
    }
    const m = (b.value - a.value) / span;
    const d = `((${offset})-${num(sA)})`;
    const piece = `${num(a.at)}+(-${num(a.value)}+sqrt(max(0,${num(a.value * a.value)}+${num(2 * m)}*${d})))/${num(m)}`;
    expr = `if(lt(${offset},${num(sB)}),${piece},${expr})`;
  }
  if (first.at > 0) {
    expr = `if(lt(${offset},${num(sAt[0]!)}),(${offset})/${num(first.value)},${expr})`;
  }
  return expr;
}

/** Audio chunks with roughly constant speed; each is trimmed, retimed and concatenated. */
function speedAudioChunks(keys: Keys, speed: number, duration: number): { sFrom: number; sTo: number; rate: number }[] {
  const STEP = 0.25;
  const cuts = [0, ...keys.map((key) => key.at).filter((at) => at > 0 && at < duration), duration].sort((a, b) => a - b);
  const edges = cuts.filter((at, index) => index === 0 || at - cuts[index - 1]! > 1e-9);
  const chunks: { sFrom: number; sTo: number; rate: number }[] = [];
  for (let index = 0; index < edges.length - 1; index += 1) {
    const from = edges[index]!;
    const to = edges[index + 1]!;
    const pieces = Math.max(1, Math.ceil((to - from) / STEP));
    for (let piece = 0; piece < pieces; piece += 1) {
      const t0 = from + ((to - from) * piece) / pieces;
      const t1 = from + ((to - from) * (piece + 1)) / pieces;
      const sFrom = speedSourceSpan(speed, keys, 0, t0);
      const sTo = speedSourceSpan(speed, keys, 0, t1);
      const rate = (sTo - sFrom) / (t1 - t0);
      if (rate > 1e-6) chunks.push({ sFrom, sTo, rate });
    }
  }
  return chunks;
}

/** The colour plan a grade chain needs: the sRGB → working transform, the working → sRGB transform and the float flag. */
type GradeColor = { input: string | null; back: string | null; float: boolean };

/**
 * The same grade the monitor draws, expressed as ffmpeg's colour operators.
 * `eq` is absent from the LGPL build we ship, so brightness and contrast are one
 * per-channel lut and saturation is `hue`, which every build carries. With managed colour the
 * chain first converts the sRGB source into the working space and, when float is on, switches
 * to 32-bit float (`gbrapf32le`) so the grade and the LUT keep their precision.
 */
function gradeChain(clip: Clip, color?: GradeColor | null): string | null {
  const grade = resolveGrade(clip);
  const parts: string[] = [];
  if (color?.float === true) parts.push('format=gbrapf32le');
  if (color?.input !== null && color?.input !== undefined) {
    parts.push(color.input);
    /* Pin the RGB family after the transform: a downstream overlay would otherwise negotiate a YUV format. */
    parts.push(color.float ? 'format=gbrapf32le' : 'format=rgba');
  }
  if (!isNeutralGrade(grade)) {
    if (grade.brightness !== 0 || grade.contrast !== 0) {
      const contrast = num(1 + grade.contrast);
      const lift = num(grade.brightness * 255);
      /* lutrgb evaluates its expression in the 16-bit domain (0..65535) for float formats. */
      const channel =
        color?.float === true
          ? `clip((val-32896)*${contrast}+32896+${lift}*257,0,65535)`
          : `clip((val-128)*${contrast}+128+${lift},0,255)`;
      parts.push(`lutrgb=r='${channel}':g='${channel}':b='${channel}'`);
    }
    if (grade.saturation !== 0) parts.push(`hue=s=${num(1 + grade.saturation)}`);
    if (grade.temperature !== 0) {
      parts.push(`colorbalance=rm=${num(grade.temperature * 0.15)}:bm=${num(-grade.temperature * 0.15)}`);
    }
  }
  return parts.length > 0 ? parts.join(',') : null;
}

/** A synthetic clip carrying a group's effect fields so the clip grade/effect chain runs on the composite. */
function groupClip(group: LayerGroup, span: { start: number; duration: number }): Clip {
  return ClipSchema.parse({
    id: `grp_${group.id}`,
    start: span.start,
    duration: Math.max(span.duration, 0.01),
    grade: group.grade,
    effects: group.effects,
    look: group.look,
    lookStrength: group.lookStrength,
    brightness: group.brightness,
    contrast: group.contrast,
    saturation: group.saturation,
    temperature: group.temperature,
    invert: group.invert,
    selective: group.selective,
  });
}

/** The group's opacity as an ffmpeg filter (keyframed on the group span, else a constant alpha). */
function groupOpacityFilter(group: LayerGroup, span: { start: number; duration: number }, time: string = 'T'): string | null {
  const keys = activeKeys(group.keyframes.opacity);
  if (keys !== null) {
    return `format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*(${curveExpr(keys, span.start, span.duration, time)})'`;
  }
  return group.opacity !== 1 ? `colorchannelmixer=aa=${num(group.opacity)}` : null;
}

/* Smoothstep `s*s*(3-2*s)` on an expression that is already clipped to 0..1. */
function smoothExpr(value: string): string {
  return `((${value})*(${value})*(3-2*(${value})))`;
}

/* ------------------------------------------------------------------ shape masks (A20) */

/** Balanced `min(a, min(b, ...))` tree so long polygons keep ffmpeg's evaluation stack shallow. */
function minExpr(terms: readonly string[]): string {
  if (terms.length === 1) return terms[0]!;
  if (terms.length === 2) return `min(${terms[0]!},${terms[1]!})`;
  const mid = Math.ceil(terms.length / 2);
  return `min(${minExpr(terms.slice(0, mid))},${minExpr(terms.slice(mid))})`;
}

/**
 * One coordinate of one shape point as an ffmpeg `geq` expression in box pixels, following the
 * shape's keyframes on the clip's local timeline (the same interpolation as `rotoShapeAt`).
 */
function rotoCoordExpr(
  mask: RotoMask,
  point: number,
  axis: 'x' | 'y',
  clip: Clip,
  boxW: number,
  boxH: number,
): string {
  const size = axis === 'x' ? boxW : boxH;
  if (mask.keyframes.length === 0) return num(mask.points[point]![axis] * size);
  const keys: Keyframe[] = mask.keyframes.map((key) => ({
    at: key.at,
    value: key.points[point]![axis],
    ease: key.ease,
  }));
  return `((${curveExpr(keys, clip.start, clip.duration, 'T')})*${num(size)})`;
}

/** Feather fraction as a `geq` expression, carrying the last feather set forward across keys. */
function rotoFeatherExpr(mask: RotoMask, clip: Clip): string | null {
  if (mask.keyframes.length === 0) return null;
  let carried = mask.feather;
  const keys: Keyframe[] = [];
  for (const key of mask.keyframes) {
    carried = key.feather ?? carried;
    keys.push({ at: key.at, value: carried, ease: key.ease });
  }
  return curveExpr(keys, clip.start, clip.duration, 'T');
}

/**
 * Signed distance in box pixels as a `geq` expression, mirroring `rotoSignedDistance`: rect is the
 * larger axis-aligned gap, ellipse scales the unit-circle distance by the smaller radius, polygon
 * is the nearest edge segment with the even-odd crossing rule for the inside sign.
 *
 * A polygon with keyframed points would otherwise repeat every point's time curve in every edge
 * term (dozens of copies per edge, hundreds of kilobytes of expression). Storing each point once
 * in a geq register and reading it with ld() keeps the expression small and the per-pixel cost
 * low; ffmpeg's parser allows at most 99 sequence items, so very long polygons keep the inline
 * form.
 */
function rotoDistanceExpr(
  shape: RotoShape,
  xs: readonly string[],
  ys: readonly string[],
  px: string,
  py: string,
): { pre: string; expr: string } {
  if (shape === 'rect') {
    const x0 = `min(${xs[0]!},${xs[1]!})`;
    const x1 = `max(${xs[0]!},${xs[1]!})`;
    const y0 = `min(${ys[0]!},${ys[1]!})`;
    const y1 = `max(${ys[0]!},${ys[1]!})`;
    return {
      pre: '',
      expr: `max(max((${x0})-(${px}),(${px})-(${x1})),max((${y0})-(${py}),(${py})-(${y1})))`,
    };
  }
  if (shape === 'ellipse') {
    const cx = `((${xs[0]!})+(${xs[1]!}))*0.5`;
    const cy = `((${ys[0]!})+(${ys[1]!}))*0.5`;
    const rx = `max(abs((${xs[1]!})-(${xs[0]!}))*0.5,0.001)`;
    const ry = `max(abs((${ys[1]!})-(${ys[0]!}))*0.5,0.001)`;
    return {
      pre: '',
      expr: `(hypot(((${px})-(${cx}))/(${rx}),(((${py})-(${cy}))/(${ry})))-1)*min(${rx},${ry})`,
    };
  }
  const n = xs.length;
  if (n <= 16) {
    /* ffmpeg's geq has ten registers (0..9). Keep the running crossing sum in 0, the nearest
       edge distance in 1, the current edge's endpoints in 2..5, the first point in 6..7 and the
       clipped coverage in 8, so each point's time curve is written once instead of once per use. */
    const ax = 'ld(2)';
    const ay = 'ld(3)';
    const bx = 'ld(4)';
    const by = 'ld(5)';
    const edgeCross = `(((gt(${ay},${py})*lte(${by},${py}))+(lte(${ay},${py})*gt(${by},${py})))*lt(${px},(${ax}+((${py})-(${ay}))*((${bx})-(${ax}))/((${by})-(${ay})+0.000000001))))`;
    const vx = `((${bx})-(${ax}))`;
    const vy = `((${by})-(${ay}))`;
    const len2 = `(${vx}*(${vx})+${vy}*(${vy}))`;
    const t = `if(gt(${len2},0),clip((((${px})-(${ax}))*(${vx})+((${py})-(${ay}))*(${vy}))/(${len2}),0,1),0)`;
    const edgeDist = `hypot(((${px})-(${ax})-(${t})*(${vx})),((${py})-(${ay})-(${t})*(${vy})))`;
    const stmts: string[] = [
      `st(6,${xs[0]!})`,
      `st(7,${ys[0]!})`,
      'st(2,ld(6))',
      'st(3,ld(7))',
      `st(4,${xs[1 % n]!})`,
      `st(5,${ys[1 % n]!})`,
      `st(0,${edgeCross})`,
      `st(1,${edgeDist})`,
    ];
    for (let i = 1; i < n; i += 1) {
      const j = (i + 1) % n;
      stmts.push('st(2,ld(4))', 'st(3,ld(5))');
      if (j === 0) stmts.push('st(4,ld(6))', 'st(5,ld(7))');
      else stmts.push(`st(4,${xs[j]!})`, `st(5,${ys[j]!})`);
      stmts.push(`st(0,ld(0)+${edgeCross})`, `st(1,min(ld(1),${edgeDist}))`);
    }
    return { pre: stmts.join(';'), expr: 'if(gte(mod(ld(0),2),0.5),-(ld(1)),ld(1))' };
  }

  const crossings: string[] = [];
  const distances: string[] = [];
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    const ax = `(${xs[i]!})`;
    const ay = `(${ys[i]!})`;
    const bx = `(${xs[j]!})`;
    const by = `(${ys[j]!})`;
    const straddle = `((gt(${ay},${py})*lte(${by},${py}))+(lte(${ay},${py})*gt(${by},${py})))`;
    const xint = `(${ax}+((${py})-(${ay}))*((${bx})-(${ax}))/((${by})-(${ay})+0.000000001))`;
    crossings.push(`(${straddle}*lt(${px},${xint}))`);
    const vx = `((${bx})-(${ax}))`;
    const vy = `((${by})-(${ay}))`;
    const len2 = `(${vx}*(${vx})+${vy}*(${vy}))`;
    const t = `if(gt(${len2},0),clip((((${px})-(${ax}))*(${vx})+((${py})-(${ay}))*(${vy}))/(${len2}),0,1),0)`;
    const dx = `((${px})-(${ax})-(${t})*(${vx}))`;
    const dy = `((${py})-(${ay})-(${t})*(${vy}))`;
    distances.push(`hypot(${dx},${dy})`);
  }
  const inside = `gte(mod(${sumExpr(crossings)},2),0.5)`;
  const best = minExpr(distances);
  return { pre: '', expr: `if(${inside},-(${best}),${best})` };
}

type RotoGegSetup = { setup: string; cov: string };

/**
 * Feathered coverage of a shape as `geq` expressions over the frame (`X`/`Y` pixels mapped onto the
 * clip box's `boxW` x `boxH` pixels). `setup` stores the clipped coverage in register 0 and
 * `cov` is its smoothstep; the point registers a polygon uses are written before it.
 */
function rotoCoverageExpr(mask: RotoMask, clip: Clip, boxW: number, boxH: number): RotoGegSetup {
  const px = `(X*${num(boxW)}/W)`;
  const py = `(Y*${num(boxH)}/H)`;
  const xs: string[] = [];
  const ys: string[] = [];
  for (let point = 0; point < mask.points.length; point += 1) {
    xs.push(rotoCoordExpr(mask, point, 'x', clip, boxW, boxH));
    ys.push(rotoCoordExpr(mask, point, 'y', clip, boxW, boxH));
  }
  const { pre, expr } = rotoDistanceExpr(mask.shape, xs, ys, px, py);
  const minSide = Math.min(boxW, boxH);
  const featherKeys = rotoFeatherExpr(mask, clip);
  const fp =
    featherKeys === null
      ? num(Math.max(mask.feather * minSide, 1e-4))
      : `max((${featherKeys})*${num(minSide)},0.0001)`;
  const s = `clip(0.5-(${expr})/(${fp}),0,1)`;
  const signed = mask.invert ? `(1-${s})` : s;
  return { setup: `${pre === '' ? '' : `${pre};`}st(8,${signed})`, cov: '(ld(8)*ld(8)*(3-2*ld(8)))' };
}


/**
 * The selective colour key as one `geq`: each channel blends the original with the
 * hue/saturation matrix output by the pixel's key weight. The arithmetic mirrors
 * `selectiveWeight` in `@xuemint/schema` (chroma distance in Rec.709 Cb/Cr, smoothstep mask,
 * optional ellipse/rect region), so the stage canvas and the export agree.
 */
function selectiveChain(clip: Clip): string | null {
  if (isNeutralSelective(clip.selective)) return null;
  const resolved = resolveSelective(clip.selective!);
  const red = 'r(X,Y)';
  const green = 'g(X,Y)';
  const blue = 'b(X,Y)';
  const lum = `((${num(LUMA_R)}*${red}+${num(LUMA_G)}*${green}+${num(LUMA_B)}*${blue})/255)`;
  const distance = `hypot((${blue}/255-${lum})-(${num(resolved.targetCb)}),(${red}/255-${lum})-(${num(resolved.targetCr)}))`;
  const colour = `clip((${distance}-${num(resolved.tolerance)})/${num(resolved.softness)},0,1)`;
  let weight = `(1-${smoothExpr(colour)})`;
  if (resolved.amount !== 1) weight = `${num(resolved.amount)}*${weight}`;
  const box = resolved.region;
  if (box !== null) {
    let edge: string;
    if (box.shape === 'rect') {
      const feather = Math.max((box.feather * Math.min(box.width, box.height)) / 2, 1e-4);
      edge = `clip(max(abs(X/W-${num(box.x)})-${num(box.width / 2)},abs(Y/H-${num(box.y)})-${num(box.height / 2)})/${num(feather)},0,1)`;
    } else {
      const feather = Math.max(box.feather, 1e-4);
      edge = `clip((hypot((X/W-${num(box.x)})/${num(box.width / 2)},(Y/H-${num(box.y)})/${num(box.height / 2)})-1)/${num(feather)},0,1)`;
    }
    weight = `(${weight}*(1-${smoothExpr(edge)}))`;
  }
  const matrix = resolved.matrix;
  const shift = (source: string, row: readonly [number, number, number]): string => {
    const moved = `clip(${num(row[0])}*${red}+${num(row[1])}*${green}+${num(row[2])}*${blue},0,255)`;
    return `clip(${source}+(${weight})*(${moved}-(${source})),0,255)`;
  };
  return `format=rgba,geq=r='${shift(red, matrix[0])}':g='${shift(green, matrix[1])}':b='${shift(blue, matrix[2])}':a='alpha(X,Y)'`;
}

/** Invert as a per-channel lut: 0 leaves the picture, 1 is its full negative. */
function invertChain(clip: Clip): string | null {
  if (!(clip.invert > 0)) return null;
  const mix = Math.min(1, Math.max(0, clip.invert));
  const channel = `clip(val*(1-2*${num(mix)})+255*${num(mix)},0,255)`;
  return `lutrgb=r='${channel}':g='${channel}':b='${channel}'`;
}

function cropChain(clip: Clip): string | null {
  const { left, top, right, bottom } = clip.crop;
  if (left === 0 && top === 0 && right === 0 && bottom === 0) return null;
  return `crop=w=iw*${num(1 - left - right)}:h=ih*${num(1 - top - bottom)}:x=iw*${num(left)}:y=ih*${num(top)}`;
}

/**
 * Frame bars as `drawbox` fills over the clip's own frame: one box per non-zero edge, each a
 * fraction of the frame the bars sit on (the clip's box, matching the stage overlays). Drawn
 * after grade/key/invert and before opacity/fades, so bars are framing and fade with the clip.
 */
function barsChain(clip: Clip): string | null {
  if (isNeutralBars(clip.bars)) return null;
  const { top, right, bottom, left, color } = clip.bars;
  const paint = `0x${color.slice(1)}@1`;
  const boxes: string[] = [];
  if (top > 0) boxes.push(`drawbox=x=0:y=0:w=iw:h=ih*${num(top)}:t=fill:color=${paint}`);
  if (bottom > 0) {
    boxes.push(`drawbox=x=0:y=ih*${num(1 - bottom)}:w=iw:h=ih*${num(bottom)}:t=fill:color=${paint}`);
  }
  if (left > 0) boxes.push(`drawbox=x=0:y=0:w=iw*${num(left)}:h=ih:t=fill:color=${paint}`);
  if (right > 0) {
    boxes.push(`drawbox=x=iw*${num(1 - right)}:y=0:w=iw*${num(right)}:h=ih:t=fill:color=${paint}`);
  }
  return boxes.join(',');
}

/**
 * ffmpeg's atempo only accepts 0.5–2 per filter, so anything outside that is a chain of factors
 * that multiply back to the requested speed. Speed 1 needs no filter at all.
 */
export function atempoChain(speed: number): string {
  const parts: string[] = [];
  let remaining = speed;
  while (remaining > 2) {
    parts.push('atempo=2');
    remaining /= 2;
  }
  while (remaining < 0.5) {
    parts.push('atempo=0.5');
    remaining /= 0.5;
  }
  if (Math.abs(remaining - 1) > 1e-9) parts.push(`atempo=${num(remaining)}`);
  return parts.join(',');
}

/** Sample rate the pitch chain works at; asetrate expects the source's own rate here. */
const PITCH_RATE = 48000;

/**
 * Three-band tone control as ffmpeg filters; a flat EQ returns '' so untouched sounds keep
 * their exact graph. low is a low shelf, mid a peaking band (Q 1) and high a high shelf.
 */
export function audioEqChain(eq: AudioEq): string {
  if (isNeutralEq(eq)) return '';
  const parts: string[] = [];
  if (eq.low !== 0) parts.push(`bass=g=${num(eq.low)}:f=${num(eq.lowHz)}`);
  if (eq.mid !== 0) parts.push(`equalizer=f=${num(eq.midHz)}:t=q:w=1:g=${num(eq.mid)}`);
  if (eq.high !== 0) parts.push(`treble=g=${num(eq.high)}:f=${num(eq.highHz)}`);
  return parts.join(',');
}

/**
 * Parametric EQ bands as ffmpeg filters: a highpass/lowpass cut at `hz`, a low/high shelf
 * (bass/treble with `t=q`) or a peaking equalizer at `hz` with `gain` and `q`. Neutral bands
 * and an empty list return '' so untouched sounds keep their exact graph.
 */
export function audioEqBandsChain(bands: readonly AudioEqBand[] | null | undefined): string {
  if (isNeutralEqBands(bands)) return '';
  const parts: string[] = [];
  for (const band of bands ?? []) {
    if (band.kind === 'highpass') parts.push(`highpass=f=${num(band.hz)}:poles=2`);
    else if (band.kind === 'lowpass') parts.push(`lowpass=f=${num(band.hz)}:poles=2`);
    else if (band.gain === 0) continue;
    else if (band.kind === 'lowshelf') parts.push(`bass=g=${num(band.gain)}:f=${num(band.hz)}:t=q:w=${num(band.q)}`);
    else if (band.kind === 'highshelf') parts.push(`treble=g=${num(band.gain)}:f=${num(band.hz)}:t=q:w=${num(band.q)}`);
    else parts.push(`equalizer=f=${num(band.hz)}:t=q:w=${num(band.q)}:g=${num(band.gain)}`);
  }
  return parts.join(',');
}

/**
 * Reverb send as ffmpeg aecho taps: four decaying echoes spread across the decay time after
 * the predelay, each scaled by the send level. A send of 0 returns '' so dry clips keep their
 * exact graph.
 */
export function reverbChain(reverb: Reverb | null | undefined): string {
  if (isNeutralReverb(reverb)) return '';
  const send = reverb!.send;
  const decayMs = reverb!.decay * 1000;
  const predelay = reverb!.predelay;
  const taps = 4;
  const delays: number[] = [];
  const decays: number[] = [];
  for (let i = 0; i < taps; i += 1) {
    const t = (i + 1) / taps;
    delays.push(Math.max(1, Math.round(predelay + decayMs * t)));
    decays.push(Number(Math.max(0, Math.min(0.95, send * (1 - t * 0.7))).toFixed(4)));
  }
  return `aecho=in_gain=1:out_gain=1:delays=${delays.join('|')}:decays=${decays.join('|')}`;
}

/**
 * Compressor as ffmpeg acompressor: threshold and makeup are dB in the schema and linear here,
 * ratio 1 returns '' so untouched sounds keep their exact graph.
 */
export function compressorChain(
  compressor: { threshold: number; ratio: number; attack?: number; release?: number; makeup: number } | null | undefined,
): string {
  if (!compressor || compressor.ratio <= 1) return '';
  const threshold = Math.max(0.000976563, Math.min(1, 10 ** (compressor.threshold / 20)));
  const makeup = Math.max(1, Math.min(64, 10 ** (compressor.makeup / 20)));
  const attack = compressor.attack ?? 20;
  const release = compressor.release ?? 250;
  return `acompressor=threshold=${num(threshold)}:ratio=${num(compressor.ratio)}:attack=${num(attack)}:release=${num(release)}:makeup=${num(makeup)}:knee=2.82843:detection=rms:link=average`;
}

/**
 * Multiband dynamic EQ: acrossover splits the sound at lowHz and highHz into three bands, each
 * band runs its own compressor (a ratio of 1 passes the band through anull) and amix sums the
 * bands back with normalize=0 so the levels are kept.
 */
export function multibandSegments(index: number, source: string, multiband: Multiband): { segments: string[]; label: string } {
  const bands = [multiband.low, multiband.mid, multiband.high];
  const segments: string[] = [];
  segments.push(`${source},acrossover=split=${num(multiband.lowHz)} ${num(multiband.highHz)}:order=4th[mb${index}_0][mb${index}_1][mb${index}_2]`);
  bands.forEach((band, slot) => {
    const comp = compressorChain(band);
    segments.push(`[mb${index}_${slot}]${comp === '' ? 'anull' : comp}[mbc${index}_${slot}]`);
  });
  segments.push(`[mbc${index}_0][mbc${index}_1][mbc${index}_2]amix=inputs=3:normalize=0[amb${index}]`);
  return { segments, label: `[amb${index}]` };
}

/**
 * Pitch shift in semitones that leaves the clip's length alone: asetrate plays the samples
 * faster (higher pitch, shorter), then atempo stretches the result back to the original
 * duration. The rate is rounded to whole Hz and the compensating tempo uses that real ratio,
 * so the clip stays in sync even for awkward semitones.
 */
export function pitchChain(pitch: number): string {
  if (pitch === 0) return '';
  const rate = Math.round(PITCH_RATE * 2 ** (pitch / 12));
  const ratio = rate / PITCH_RATE;
  return `aresample=${PITCH_RATE},asetrate=${rate},aresample=${PITCH_RATE},atempo=${num(1 / ratio)}`;
}

/** The audio format ducking needs on both compressor inputs so mismatched sources can meet. */
const DUCK_FORMAT = 'aformat=sample_rates=48000:channel_layouts=stereo';

/**
 * Turn a project into the one ffmpeg invocation that renders it. Pure on purpose: no file is
 * read and nothing is spawned, so the graph can be asserted in tests and shown to an agent.
 *
 * The shapes below were verified against real ffmpeg before they were written down:
 * `color` first as the canvas, one `overlay` per visual clip windowed with `between`, and
 * `apad`/`atrim` after the audio mix because a lone audio clip would otherwise end the film.
 */
export function compile(project: Project, opts: CompileOptions): CompiledRender {
  const fps = opts.fps ?? project.fps;
  /* Parenting resolves against the full container before windowing slices or drops clips. */
  const sourceClips = new Map<string, Clip>();
  for (const track of project.tracks) for (const clip of track.clips) sourceClips.set(clip.id, clip);
  /* Layer groups resolve against the full film before windowing, like parents. */
  const sourceGroups = new Map<string, LayerGroup>(project.groups.map((group) => [group.id, group]));
  const sourceGroupSpans = new Map<string, { start: number; end: number; duration: number }>(
    project.groups.map((group) => [group.id, groupSpan(project.tracks, group.id)]),
  );
  const groupOrder = new Map<string, number>(project.groups.map((group, index) => [group.id, index]));
  let duration: number;
  let graphStart = 0;
  if (opts.window !== undefined) {
    const plan = windowProject(project, opts.window.start, opts.window.duration, fps);
    project = plan.project;
    graphStart = plan.graphStart;
    duration = plan.graphDuration;
  } else {
    duration = filmLength(project, fps).duration;
  }
  const outWidth = opts.width ?? project.width;
  const outHeight = opts.height ?? project.height;
  /* A matching aspect draws natively at the preset size; anything else renders at project size
     and takes one final scale/pad, so overlays keep their project geometry. */
  const native = sameAspect(project.width, project.height, outWidth, outHeight);
  const width = native ? outWidth : project.width;
  const height = native ? outHeight : project.height;
  /* Managed colour: per-clip chains convert sRGB → working space; adjustment layers and group
     composites already sit in the working space, so they only take the float flag. */
  const color = opts.color ?? null;
  const gradeInput = color === null ? null : colorInputFilter(color.working.id);
  const gradeBack = color === null ? null : colorWorkingBackFilter(color.working.id);
  const clipColor: GradeColor | null = color === null ? null : { input: gradeInput, back: gradeBack, float: color.float };
  const compositeColor: GradeColor | null = clipColor;
  const assets = new Map<string, Asset>(project.assets.map((asset) => [asset.id, asset]));
  /* Rendered compositions join the asset table under their comp id, so every media path works. */
  for (const [compId, comp] of Object.entries(opts.compFiles ?? {})) {
    assets.set(compId, {
      id: compId,
      kind: 'video',
      path: comp.file,
      duration: comp.duration,
      width: comp.width,
      height: comp.height,
      hasAudio: comp.hasAudio,
    });
  }

  const clipCompFiles = opts.clipCompFiles ?? {};
  /* Template instances join the asset table under `comp:<clipId>`: the comp rendered with this
     instance's exposed values, so two instances of one template can differ. */
  for (const [clipId, comp] of Object.entries(clipCompFiles)) {
    assets.set(`comp:${clipId}`, {
      id: `comp:${clipId}`,
      kind: 'video',
      path: comp.file,
      duration: comp.duration,
      width: comp.width,
      height: comp.height,
      hasAudio: comp.hasAudio,
    });
  }
  const compSource = (clip: Clip): string =>
    clip.compId !== null && clipCompFiles[clip.id] !== undefined ? `comp:${clip.id}` : clip.compId ?? clip.assetId!;

  const shapeFiles = opts.shapeFiles ?? {};
  /* Shape layers join the asset table under `shape:<clipId>`: a static layer is a looped PNG, an
     animated one a numbered frame sequence at the project frame rate. */
  for (const [clipId, shape] of Object.entries(shapeFiles)) {
    assets.set(`shape:${clipId}`, {
      id: `shape:${clipId}`,
      kind: shape.animated ? 'video' : 'image',
      path: shape.file,
      duration: shape.duration,
      width: shape.width,
      height: shape.height,
      hasAudio: false,
    });
  }

  const modelFiles = opts.modelFiles ?? {};
  /* Model layers join the asset table under `model:<clipId>`: a static layer is a looped PNG, an
     animated one a numbered frame sequence at the project frame rate. */
  for (const [clipId, model] of Object.entries(modelFiles)) {
    assets.set(`model:${clipId}`, {
      id: `model:${clipId}`,
      kind: model.animated ? 'video' : 'image',
      path: model.file,
      duration: model.duration,
      width: model.width,
      height: model.height,
      hasAudio: false,
    });
  }

  const particleFiles = opts.particleFiles ?? {};
  /* Particle layers join the asset table under `particles:<clipId>`: a static layer is a looped
     PNG, an animated one a numbered frame sequence at the project frame rate. */
  for (const [clipId, particles] of Object.entries(particleFiles)) {
    assets.set(`particles:${clipId}`, {
      id: `particles:${clipId}`,
      kind: particles.animated ? 'video' : 'image',
      path: particles.file,
      duration: particles.duration,
      width: particles.width,
      height: particles.height,
      hasAudio: false,
    });
  }

  const waveformFiles = opts.waveformFiles ?? {};
  /* Waveform layers join the asset table under `waveform:<clipId>`: an animated frame sequence at the project frame rate. */
  for (const [clipId, waveform] of Object.entries(waveformFiles)) {
    assets.set(`waveform:${clipId}`, {
      id: `waveform:${clipId}`,
      kind: 'video',
      path: waveform.file,
      duration: waveform.duration,
      width: waveform.width,
      height: waveform.height,
      hasAudio: false,
    });
  }

  const htmlFiles = opts.htmlFiles ?? {};
  /* Captured HTML layers join the asset table under `html:<clipId>`: a numbered PNG sequence at
     the project frame rate, captured from the page in headless Chrome. */
  for (const [clipId, html] of Object.entries(htmlFiles)) {
    assets.set(`html:${clipId}`, {
      id: `html:${clipId}`,
      kind: 'video',
      path: html.file,
      duration: html.duration,
      width: html.width,
      height: html.height,
      hasAudio: false,
    });
  }

  const sceneFiles = opts.sceneFiles ?? {};
  /* 3D-warped clips join the asset table under `scene:<clipId>`: a canvas-sized PNG sequence at
     the project frame rate, already projected through the camera. */
  for (const [clipId, scene] of Object.entries(sceneFiles)) {
    assets.set(`scene:${clipId}`, {
      id: `scene:${clipId}`,
      kind: 'video',
      path: scene.file,
      duration: scene.duration,
      width: scene.width,
      height: scene.height,
      hasAudio: false,
    });
  }

  const stabilizeFiles = opts.stabilizeFiles ?? {};
  /* Stabilised clips join the asset table under `stabilize:<clipId>`: a canvas-sized PNG sequence
     at the project frame rate, already warped through the clip's correction path. */
  for (const [clipId, stabilize] of Object.entries(stabilizeFiles)) {
    assets.set(`stabilize:${clipId}`, {
      id: `stabilize:${clipId}`,
      kind: 'video',
      path: stabilize.file,
      duration: stabilize.duration,
      width: stabilize.width,
      height: stabilize.height,
      hasAudio: false,
    });
  }

  const inpaintFiles = opts.inpaintFiles ?? {};
  /* Content-aware filled clips join the asset table under `inpaint:<clipId>`: a canvas-sized PNG
     sequence at the project frame rate with the inpaint masks already filled. */
  for (const [clipId, inpaint] of Object.entries(inpaintFiles)) {
    assets.set(`inpaint:${clipId}`, {
      id: `inpaint:${clipId}`,
      kind: 'video',
      path: inpaint.file,
      duration: inpaint.duration,
      width: inpaint.width,
      height: inpaint.height,
      hasAudio: false,
    });
  }

  const warpFiles = opts.warpFiles ?? {};
  /* Warped clips join the asset table under `warp:<clipId>`: a canvas-sized PNG sequence at the
     project frame rate, already deformed through the clip's pins, mesh and liquify strokes. */
  for (const [clipId, warp] of Object.entries(warpFiles)) {
    assets.set(`warp:${clipId}`, {
      id: `warp:${clipId}`,
      kind: 'video',
      path: warp.file,
      duration: warp.duration,
      width: warp.width,
      height: warp.height,
      hasAudio: false,
    });
  }

  const subjectFiles = opts.subjectFiles ?? {};
  /* Isolated clips carry a mask PNG sequence under `subject:<clipId>` (white = subject) that the
     visual chain multiplies into the clip's alpha. */
  for (const [clipId, subject] of Object.entries(subjectFiles)) {
    assets.set(`subject:${clipId}`, {
      id: `subject:${clipId}`,
      kind: 'video',
      path: subject.file,
      duration: subject.duration,
      width: subject.width,
      height: subject.height,
      hasAudio: false,
    });
  }

  const vfxPlugins = opts.vfxPlugins ?? {};
  const vfxKernelFiles = opts.vfxKernelFiles ?? {};
  /* Kernel-processed clips join the asset table under `vfx:<clipId>`: a canvas-sized PNG sequence
     at the project frame rate, already run through the clip's kernel effects. */
  for (const [clipId, vfx] of Object.entries(vfxKernelFiles)) {
    assets.set(`vfx:${clipId}`, {
      id: `vfx:${clipId}`,
      kind: 'video',
      path: vfx.file,
      duration: vfx.duration,
      width: vfx.width,
      height: vfx.height,
      hasAudio: false,
    });
  }

  const audioOnly = opts.audioOnly === true;
  const proxyFiles = opts.proxyFiles ?? {};
  const proxyInputs = new Set<number>();
  const inputs: string[] = [];
  if (!audioOnly) {
    inputs.push(
      '-f',
      'lavfi',
      '-i',
      opts.alpha === true
        ? `color=c=black@0:s=${width}x${height}:r=${num(fps)}:d=${num(duration)},format=rgba`
        : `color=c=0x${project.background.slice(1)}:s=${width}x${height}:r=${num(fps)}:d=${num(duration)}`,
    );
  }
  const inputIndex = new Map<string, number>();
  let nextInput = audioOnly ? 0 : 1;

  function ensureInput(assetId: string): number {
    const known = inputIndex.get(assetId);
    if (known !== undefined) return known;
    const asset = assets.get(assetId);
    if (!asset) {
      throw new XuemintError('ASSET_NOT_FOUND', `A clip points at asset ${assetId}, which this project does not have.`, {
        assetId,
      });
    }
    const path = onDisk(isAbsolute(asset.path) ? asset.path : join(opts.projectDir, asset.path));
    inputIndex.set(assetId, nextInput);
    nextInput += 1;
    /* Still frames run on the project clock: the overlay evaluates motion expressions at
       project timestamps, so a 25 fps image2 default would leave content and position a frame
       apart on fast translating rotation motions. */
    if (assetId.startsWith('scene:')) {
      inputs.push('-framerate', num(fps), '-start_number', '1', '-i', path);
    } else if (assetId.startsWith('stabilize:')) {
      inputs.push('-framerate', num(fps), '-start_number', '1', '-i', path);
    } else if (assetId.startsWith('inpaint:')) {
      inputs.push('-framerate', num(fps), '-start_number', '1', '-i', path);
    } else if (assetId.startsWith('warp:')) {
      inputs.push('-framerate', num(fps), '-start_number', '1', '-i', path);
    } else if (assetId.startsWith('vfx:')) {
      inputs.push('-framerate', num(fps), '-start_number', '1', '-i', path);
    } else if (assetId.startsWith('subject:')) {
      inputs.push('-framerate', num(fps), '-start_number', '1', '-i', path);
    } else if (assetId.startsWith('shape:')) {
      const shape = shapeFiles[assetId.slice('shape:'.length)];
      if (shape?.animated === true) inputs.push('-framerate', num(fps), '-start_number', '1', '-i', path);
      else inputs.push('-loop', '1', '-framerate', num(fps), '-i', path);
    } else if (assetId.startsWith('model:')) {
      const model = modelFiles[assetId.slice('model:'.length)];
      if (model?.animated === true) inputs.push('-framerate', num(fps), '-start_number', '1', '-i', path);
      else inputs.push('-loop', '1', '-framerate', num(fps), '-i', path);
    } else if (assetId.startsWith('particles:')) {
      const particles = particleFiles[assetId.slice('particles:'.length)];
      if (particles?.animated === true) inputs.push('-framerate', num(fps), '-start_number', '1', '-i', path);
      else inputs.push('-loop', '1', '-framerate', num(fps), '-i', path);
    } else if (assetId.startsWith('waveform:')) {
      inputs.push('-framerate', num(fps), '-start_number', '1', '-i', path);
    } else if (assetId.startsWith('html:')) {
      inputs.push('-framerate', num(fps), '-start_number', '1', '-i', path);
    } else if (asset.kind === 'image') inputs.push('-loop', '1', '-framerate', num(fps), '-i', path);
    else inputs.push(...(opts.hwaccel === true && asset.kind === 'video' ? ['-hwaccel', 'auto'] : []), '-i', path);
    return inputIndex.get(assetId)!;
  }

  /**
   * A visual clip gets its own input, seeked to its in-point and capped at its source span. Clips
   * that share one asset used to split a single input and `trim` each branch: the overlay chain
   * asks every branch for its first frame, so ffmpeg pulled the shared input forward until the
   * latest clip's first frame, every branch graded its whole window in the meantime and the frames
   * queued up — gigabytes of buffers and minutes before frame 0 on a graded multi-clip edit.
   * With a seek per input each branch starts at its own window, so the film streams frame by frame.
   * Images keep the shared looped input (cheap, and looping a still cannot fall behind).
   */
  const visualInputs = new Map<string, { index: number; seeked: boolean }>();

  function clipInput(clip: Clip, span: number, seekFrom: number = clip.in): { index: number; seeked: boolean } {
    const sourceId =
      vfxKernelFiles[clip.id] !== undefined
        ? `vfx:${clip.id}`
        : warpFiles[clip.id] !== undefined
        ? `warp:${clip.id}`
        : inpaintFiles[clip.id] !== undefined
        ? `inpaint:${clip.id}`
        : stabilizeFiles[clip.id] !== undefined
        ? `stabilize:${clip.id}`
        : sceneFiles[clip.id] !== undefined
        ? `scene:${clip.id}`
        : clip.waveform !== null
          ? `waveform:${clip.id}`
          : clip.particles !== null
            ? `particles:${clip.id}`
            : clip.model !== null
            ? `model:${clip.id}`
              : clip.shape !== null
                ? `shape:${clip.id}`
                : htmlFiles[clip.id] !== undefined
                  ? `html:${clip.id}`
                  : compSource(clip);
    const asset = assets.get(sourceId);
    if (
      !asset ||
      asset.kind === 'image' ||
      clip.shape !== null ||
      clip.model !== null ||
      clip.particles !== null ||
      clip.waveform !== null ||
      htmlFiles[clip.id] !== undefined ||
      sceneFiles[clip.id] !== undefined ||
      stabilizeFiles[clip.id] !== undefined ||
      inpaintFiles[clip.id] !== undefined ||
      warpFiles[clip.id] !== undefined ||
      vfxKernelFiles[clip.id] !== undefined
    ) {
      return { index: ensureInput(sourceId), seeked: false };
    }
    const proxy = proxyFiles[sourceId];
    const path = onDisk(proxy !== undefined ? proxy : isAbsolute(asset.path) ? asset.path : join(opts.projectDir, asset.path));
    const index = nextInput;
    nextInput += 1;
    if (proxy !== undefined) proxyInputs.add(index);
    /* Seek a hair early: an exact frame time rounded up by num() otherwise drops the frame. */
    const seekEps = 0.001;
    const inputSeek = Math.max(0, seekFrom - seekEps);
    if (inputSeek > 0) inputs.push('-ss', num(inputSeek));
    if (opts.hwaccel === true && asset.kind === 'video') inputs.push('-hwaccel', 'auto');
    /* Half a second of slack: the branch's own `trim` cuts to the exact span. */
    inputs.push('-t', num(span + 0.5 + seekEps), '-i', path);
    const chosen = { index, seeked: true };
    visualInputs.set(clip.id, chosen);
    return chosen;
  }

  const cuts = cutMap(project);
  const matteSources = matteSourceIds(project.tracks);
  const matteIndex = new Map<string, number>();
  const subjectCutouts = new Map<string, { label: string; x: string; y: string }>();
  const visual: VisualClip[] = [];
  const audio: { clip: Clip; trackId: string }[] = [];
  let hasCaptions = false;
  const captionBlends = new Set<TextBlend>();
  for (const track of project.tracks) {
    /* A hidden track draws nothing and makes no sound; its clips never reach the graph. */
    if (track.hidden) continue;
    for (const clip of [...track.clips].sort((a, b) => a.start - b.start)) {
      if (clip.text) {
        hasCaptions = true;
        captionBlends.add(resolveTextStyle(track, clip).textBlend);
        continue;
      }
      if (clip.adjustment) {
        /* An adjustment layer has no picture of its own: it filters the composite drawn so far. */
        visual.push({ clip, trackId: track.id });
        continue;
      }
      if (!clip.assetId && !clip.compId && clip.shape === null && clip.model === null && clip.particles === null && clip.waveform === null) continue;
      const sourceId =
        clip.waveform !== null
          ? `waveform:${clip.id}`
          : clip.particles !== null
            ? `particles:${clip.id}`
            : clip.model !== null
              ? `model:${clip.id}`
              : clip.shape !== null
                ? `shape:${clip.id}`
                : htmlFiles[clip.id] !== undefined
                  ? `html:${clip.id}`
                  : compSource(clip);
      const asset: Asset | undefined = assets.get(sourceId);
      if (asset?.kind === 'audio' || (!asset && track.kind === 'audio')) {
        if (!track.muted) audio.push({ clip, trackId: track.id });
        continue;
      }
      visual.push({ clip, trackId: track.id });
      /* A video file can carry sound; the probe recorded whether it does, and the track can mute it.
         A silent base volume still makes sound when a volume keyframe lifts it. */
      if (
        asset?.hasAudio === true &&
        !track.muted &&
        (clip.volume > 0 || (clip.keyframes.volume?.length ?? 0) > 0)
      ) {
        audio.push({ clip, trackId: track.id });
      }
    }
  }

  const segments: string[] = [];
  let base = '[0:v]';
  const importedCubes: ImportedCubes = opts.cubes ?? new Map<string, CubeLut>();
  const advancedCubes: { path: string; text: string }[] = [];
  const cubePaths = new Map<string, string>();

  /**
   * The colour half of the advanced grade as one `lut3d`: the shared `buildGradeLut` table covers
   * exposure, tonal ranges, levels, curves, wheels, HSL bands, split tone and an imported `.cube`.
   * Every distinct table becomes one `.cube` file under `<project>/.xuemint/luts/`; the renderer
   * writes them before ffmpeg runs and removes them afterwards.
   */
  function gradeColourFilter(clip: Clip): string | null {
    const grade = clip.grade;
    if (isNeutralAdvancedGrade(grade)) return null;
    const imported = gradeCubeFor(grade, importedCubes);
    if (!hasGradeColour(grade) && imported === null) return null;
    const table = buildGradeLut(grade, imported);
    const text = toCube(table);
    const hash = createHash('sha256').update(text).digest('hex').slice(0, 16);
    let path = cubePaths.get(hash);
    if (path === undefined) {
      path = join(opts.projectDir, '.xuemint', 'luts', `${hash}.cube`);
      cubePaths.set(hash, path);
      advancedCubes.push({ path, text });
    }
    return `${color?.float === true ? 'format=gbrapf32le' : 'format=rgba'},lut3d=file='${ffPath(onDisk(path))}':interp=tetrahedral`;
  }

  /** The non-glow spatial effects in the order the stage canvas draws them. */
  function gradeEffectFilters(clip: Clip): string[] {
    const effects = clip.grade.effects;
    const parts: string[] = [];
    /* In float mode the effects stay in gbrapf32le; otherwise they return to RGBA. */
    const back = color?.float === true ? 'format=gbrapf32le' : 'format=rgba';
    if (effects.blur > 0) parts.push(`gblur=sigma=${num(Math.max(0.1, effects.blur * 6))}`);
    if (effects.sharpen > 0) {
      parts.push(`unsharp=5:5:${num(effects.sharpen * 1.2)}:5:5:0`);
      /* unsharp negotiates YUV, so restore full-range RGBA before the next effect. */
      parts.push(back);
    }
    if (effects.vignette > 0) {
      parts.push(`vignette=angle=${num(effects.vignette * (Math.PI / 3))}`);
      /* vignette negotiates YUV too; return to RGBA so grain and the encoder keep the graded levels. */
      parts.push(back);
    }
    if (effects.grain > 0) {
      const strength = Math.round(effects.grain * 60);
      if (strength > 0) parts.push(`noise=alls=${strength}:allf=t+u`);
    }
    return parts;
  }

  /**
   * Draw the clip's rectangular masks over a picture already in RGBA. Each region is either a solid
   * `drawbox` (paint), a blurred copy cropped from the region and overlaid back (blur), or a
   * pixelized copy of the region overlaid back (pixelate). The split/crop/overlay keeps every pixel
   * outside the regions untouched. Returns the label carrying the masked picture.
   */
  function emitMaskSegments(input: string, tag: string, clip: Clip): string {
    const masks = clip.masks;
    let label = `[mk${tag}0]`;
    segments.push(`${input}format=rgba${label}`);
    masks.forEach((mask, i) => {
      const next = `[mk${tag}${i + 1}]`;
      const x = num(mask.x);
      const y = num(mask.y);
      const w = num(mask.width);
      const h = num(mask.height);
      if (mask.mode === 'paint') {
        segments.push(
          `${label}drawbox=x=iw*${x}:y=ih*${y}:w=iw*${w}:h=ih*${h}:t=fill:color=0x${mask.color.slice(1)}@1,format=rgba${next}`,
        );
      } else {
        const a = `[ma${tag}${i}]`;
        const b = `[mb${tag}${i}]`;
        const c = `[mc${tag}${i}]`;
        segments.push(`${label}split${a}${b}`);
        const px = maskEffectPx(mask.strength, width);
        if (mask.mode === 'blur') {
          const sigma = Math.max(0.2, px / 2);
          segments.push(
            `${b}crop=w=iw*${w}:h=ih*${h}:x=iw*${x}:y=ih*${y},format=gbrp,gblur=sigma=${num(sigma)}:steps=2,format=rgba${c}`,
          );
        } else {
          const block = Math.max(2, Math.round(px));
          segments.push(
            `${b}crop=w=iw*${w}:h=ih*${h}:x=iw*${x}:y=ih*${y},format=gbrp,pixelize=w=${block}:h=${block},format=rgba${c}`,
          );
        }
        segments.push(`${a}${c}overlay=x='main_w*${x}':y='main_h*${y}':format=rgb,format=rgba${next}`);
      }
      label = next;
    });
    return label;
  }

  /**
   * Draw the clip's roto shape masks over a picture already in RGBA, stacking them bottom to top.
   * The coverage mask is evaluated with `geq` at a capped resolution (a keyframed polygon is the
   * expensive part of a roto) and scaled back to the picture's size, then applied: hide/show
   * multiply the picture's alpha, paint blends a solid colour through the mask, and blur blends a
   * blurred copy over the sharp one under the mask and restores the original alpha. Coordinates
   * follow the clip box (`boxW` x `boxH` pixels).
   */
  function emitRotoSegments(input: string, tag: string, clip: Clip, boxW: number, boxH: number): string {
    let label = `[rt${tag}0]`;
    let emitted = 0;
    segments.push(`${input}format=rgba${label}`);
    const maskW = Math.max(2, Math.min(boxW, 320));
    const maskH = Math.max(2, Math.round((maskW * boxH) / boxW));
    const lowRes = maskW < boxW;
    clip.mask.forEach((mask, i) => {
      if (mask.opacity <= 0 || mask.mode === 'inpaint') return;
      emitted += 1;
      const next = `[rt${tag}${emitted}]`;
      const { setup, cov } = rotoCoverageExpr(mask, clip, boxW, boxH);
      const op = num(mask.opacity);
      const k = `${cov}*${op}`;
      const maskGeq = (value: string): string => `${setup};255*(${value})`;
      if (mask.mode === 'blur') {
        const sigma = Math.max(0.2, maskEffectPx(mask.blurRadius, boxW) / 2);
        const sharp = `[rts${tag}${i}]`;
        const bl = `[rtb${tag}${i}]`;
        const aa = `[rta${tag}${i}]`;
        const ma = `[rtm${tag}${i}]`;
        const blur = `[rtl${tag}${i}]`;
        const alpha = `[rtx${tag}${i}]`;
        const mk = `[rtk${tag}${i}]`;
        const merged = `[rtg${tag}${i}]`;
        segments.push(`${label}format=gbrap,split=4${sharp}${bl}${aa}${ma}`);
        segments.push(`${bl}gblur=sigma=${num(sigma)}:steps=2:planes=7${blur}`);
        segments.push(`${aa}alphaextract${alpha}`);
        segments.push(`${ma}scale=${maskW}:${maskH}:flags=bilinear,format=gray,geq=lum='${maskGeq(k)}'${mk}`);
        let maskLabel = mk;
        let sharpLabel = sharp;
        if (lowRes) {
          const up = `[rtu${tag}${i}]`;
          const upg = `[rtug${tag}${i}]`;
          const sref = `[rtr${tag}${i}]`;
          segments.push(`${mk}${sharp}scale2ref=w=rw:h=rh:flags=bicubic${up}${sref}`);
          segments.push(`${up}format=gray${upg}`);
          maskLabel = upg;
          sharpLabel = sref;
        }
        segments.push(`${sharpLabel}${blur}${maskLabel}maskedmerge,format=gbrap${merged}`);
        segments.push(`${merged}${alpha}alphamerge,format=rgba${next}`);
      } else if (mask.mode === 'paint') {
        const [r, g, b] = parseHex(mask.color);
        const base = `[rtp${tag}${i}]`;
        const maskIn = `[rtm${tag}${i}]`;
        const mk = `[rtk${tag}${i}]`;
        segments.push(`${label}format=rgba,split${base}${maskIn}`);
        segments.push(`${maskIn}scale=${maskW}:${maskH}:flags=bilinear,format=gray,geq=lum='${maskGeq(k)}'${mk}`);
        let maskLabel = mk;
        let baseLabel = base;
        if (lowRes) {
          const up = `[rtu${tag}${i}]`;
          const upg = `[rtug${tag}${i}]`;
          const bref = `[rtr${tag}${i}]`;
          segments.push(`${mk}${base}scale2ref=w=rw:h=rh:flags=bicubic${up}${bref}`);
          segments.push(`${up}format=gray${upg}`);
          maskLabel = upg;
          baseLabel = bref;
        }
        const b1 = `[rta${tag}${i}]`;
        const b2 = `[rtb${tag}${i}]`;
        const b1p = `[rtap${tag}${i}]`;
        const solid = `[rtc${tag}${i}]`;
        const solidp = `[rtcp${tag}${i}]`;
        segments.push(`${baseLabel}format=rgba,split${b1}${b2}`);
        segments.push(`${b2}lutrgb=r=${r}:g=${g}:b=${b}${solid}`);
        segments.push(`${b1}format=gbrap${b1p}`);
        segments.push(`${solid}format=gbrap${solidp}`);
        segments.push(`${b1p}${solidp}${maskLabel}maskedmerge,format=rgba${next}`);
      } else {
        const pic = `[rtp${tag}${i}]`;
        const maskIn = `[rtm${tag}${i}]`;
        const mk = `[rtk${tag}${i}]`;
        const factor = mask.mode === 'hide' ? `1-${k}` : `1-${op}*(1-${cov})`;
        segments.push(`${label}format=rgba,split${pic}${maskIn}`);
        segments.push(`${maskIn}scale=${maskW}:${maskH}:flags=bilinear,format=gray,geq=lum='${maskGeq(factor)}'${mk}`);
        let maskLabel = mk;
        let picLabel = pic;
        if (lowRes) {
          const up = `[rtu${tag}${i}]`;
          const upg = `[rtug${tag}${i}]`;
          const pref = `[rtr${tag}${i}]`;
          segments.push(`${mk}${pic}scale2ref=w=rw:h=rh:flags=bicubic${up}${pref}`);
          segments.push(`${up}format=gray${upg}`);
          maskLabel = upg;
          picLabel = pref;
        }
        const pa = `[rta${tag}${i}]`;
        const pb = `[rtb${tag}${i}]`;
        const paa = `[rtaa${tag}${i}]`;
        const pa2 = `[rta2${tag}${i}]`;
        segments.push(`${picLabel}format=rgba,split${pa}${pb}`);
        segments.push(`${pa}alphaextract${paa}`);
        segments.push(`${paa}${maskLabel}blend=all_expr='A*B/255'${pa2}`);
        segments.push(`${pb}${pa2}alphamerge${next}`);
      }
      label = next;
    });
    return label;
  }


  /**
   * Cut a clip's picture with its A38 subject mask: the mask PNG sequence (`subject:<clipId>`,
   * white = subject) is retimed onto the clip's film clock with the same setpts as the picture,
   * scaled to the clip box, negated for `mode: 'hide'`, and multiplied into the picture's alpha
   * (so roto masks and the picture's own alpha stay intact).
   */
  function emitSubjectSegment(input: string, tag: string, clip: Clip, boxW: number, boxH: number, subject: SubjectFile): string {
    const index = ensureInput(`subject:${clip.id}`);
    const speedKeys = activeKeys(clip.keyframes.speed);
    const head = clipWindowInfo(clip)?.head ?? 0;
    const sourceHead = head > 0 ? speedSourceSpan(clip.speed, clip.keyframes.speed, 0, head) : 0;
    const span = speedSourceSpan(clip.speed, clip.keyframes.speed, 0, clip.duration);
    const retime = speedKeys
      ? `setpts=PTS-STARTPTS,setpts='round((${speedPtsExpr(speedKeys, clip.speed, 'T')}+${num(clip.start)})/TB)'`
      : clip.speed === 1
        ? `setpts=PTS-STARTPTS+round(${num(clip.start)}/TB)`
        : `setpts=round((PTS-STARTPTS)/${num(clip.speed)}+${num(clip.start)}/TB)`;
    const mask = `[sb${tag}]`;
    const alpha = `[sa${tag}]`;
    const prod = `[sp${tag}]`;
    const out = `[so${tag}]`;
    segments.push(`[${index}:v]trim=start=${num(sourceHead)}:duration=${num(span)},${retime},format=gray,scale=${boxW}:${boxH}:flags=bilinear${subject.mode === 'hide' ? ',negate' : ''}${mask}`);
    segments.push(`${input}format=rgba,split[spa${tag}][spb${tag}]`);
    segments.push(`[spb${tag}]alphaextract${alpha}`);
    segments.push(`${alpha}${mask}blend=all_expr='A*B/255'${prod}`);
    segments.push(`[spa${tag}]${prod}alphamerge${out}`);
    return out;
  }

  /**
   * Emit one picture clip's filter graph from `source` to `outLabel`. Without glow it is a single
   * chain; glow splits the graded picture, blurs one copy and screens it back over the other.
   * `preMasks` run before the clip's masks (selective key, invert), `postMasks` after them
   * (bars, flashes, opacity, fades, transitions). `boxW`/`boxH` are the pixel size of the clip box
   * the masks and roto shapes are measured against.
   */
  function emitVisual(
    source: string,
    tag: string,
    prefix: (string | null)[],
    clip: Clip,
    preMasks: (string | null)[],
    postMasks: (string | null)[],
    outLabel: string,
    scaleFilter: string | null = null,
    boxW: number = width,
    boxH: number = height,
    rotateFilter: string | null = null,
  ): void {
    const clean = (parts: (string | null)[]): string[] => parts.filter((part): part is string => part !== null && part !== '');
    const float = color?.float === true;
    /* Managed colour grades return to sRGB (and float grades to RGBA) before the masks, the overlay and the rest of the composite. */
    const back = color === null ? [] : [...(gradeBack === null ? [] : [gradeBack]), 'format=rgba'];
    const colour = gradeColourFilter(clip);
    const effects = gradeEffectFilters(clip);
    const pluginRefs = activePluginRefs(clip.pluginEffects);
    const ffmpegRefs = pluginRefs.filter((ref) => vfxPlugins[vfxKey(ref.plugin, ref.effect)]?.kind === 'ffmpeg');
    const hasVfx = !isNeutralEffects(clip.effects) || ffmpegRefs.length > 0;
    const hasMasks = !isNeutralMasks(clip.masks);
    const hasRoto = !isNeutralRoto(clip.mask) && clip.mask.some((mask) => mask.mode !== 'inpaint' && mask.opacity > 0);
    const subjectFile = subjectFiles[clip.id];
    const hasSubject = subjectFile !== undefined;
    const masked = hasMasks || hasRoto || hasSubject;
    const glow = clip.grade.effects.glow;
    /* The per-frame zoom runs LAST, directly before the overlay. Any filter placed after the
       dynamic `scale` either freezes the growing frame at frame 0 (`format`, `lutrgb`,
       `colorchannelmixer`, `geq` use the link size fixed at configure time) or crashes/corrupts on
       the size change (`unsharp`, `vignette`), and if the zoom itself sits before the mono look's
       `hue` ffmpeg auto-inserts a fixed-size converter that shrinks every later zoomed frame and
       uncovers rotation corners. `overlay` is the one consumer that handles a frame growing per
       frame, so the zoom is the final step of the clip chain. The leading `format=rgba` pins the
       zoom's input format so the overlay gets RGBA. */
    const zoom = scaleFilter === null ? [] : ['format=rgba', scaleFilter];
    /* Rotation runs after the masks and roto (so shapes stay in the clip box) and before the zoom. */
    const turn = rotateFilter === null ? [] : [rotateFilter];
    /* Finish a staged picture: run the pre-mask filters, the masks, then the post-mask filters, rotation and zoom. */
    const finish = (input: string): void => {
      if (!masked) {
        const tail = clean([...preMasks, ...postMasks, ...turn, ...zoom]);
        segments.push(`${input}${tail.length > 0 ? tail.join(',') : 'null'}${outLabel}`);
        return;
      }
      const pre = clean([...preMasks]);
      const prop = `[mp${tag}]`;
      segments.push(`${input}${pre.length > 0 ? `${pre.join(',')},` : ''}format=rgba${prop}`);
      let picture = prop;
      if (hasMasks) picture = emitMaskSegments(prop, tag, clip);
      if (hasRoto) picture = emitRotoSegments(picture, tag, clip, boxW, boxH);
      if (hasSubject) picture = emitSubjectSegment(picture, tag, clip, boxW, boxH, subjectFile);
      const tail = clean([...postMasks, ...turn, ...zoom]);
      segments.push(`${picture}${tail.length > 0 ? tail.join(',') : 'null'}${outLabel}`);
    };
    if (glow <= 0 && !hasVfx) {
      if (!masked) {
        segments.push(
          `${source}${clean([...prefix, colour, ...effects, ...back, ...preMasks, ...postMasks, ...turn, ...zoom]).join(',')}${outLabel}`,
        );
        return;
      }
      const head = clean([...prefix, colour, ...effects]);
      const mid = `[mh${tag}]`;
      segments.push(`${source}${[...head, ...(back.length > 0 ? back : ['format=rgba'])].join(',')}${mid}`);
      finish(mid);
      return;
    }
    let stage = source;
    if (glow > 0) {
      const mid = `[p${tag}]`;
      const head = clean([...prefix, colour]);
      segments.push(`${source}${[...head, 'null'].join(',')}${mid}`);
      /* Glow works in planar RGB, which has no alpha: the layer's alpha is extracted first and
         merged back after the screen blend, so a glow on a transparent layer (a group composite,
         a masked clip) keeps its transparency instead of turning the whole canvas opaque. */
      segments.push(`${mid}${back.length > 0 ? `${back.join(',')},` : ''}format=rgba,split[p${tag}s][p${tag}k]`);
      segments.push(`[p${tag}s]format=gbrp,split[p${tag}a][p${tag}b]`);
      segments.push(`[p${tag}b]gblur=sigma=${num(Math.max(0.1, clip.grade.effects.glowRadius / 2))}[p${tag}l]`);
      segments.push(`[p${tag}a][p${tag}l]blend=all_mode=screen:all_opacity=${num(glow)}[p${tag}r]`);
      segments.push(`[p${tag}k]alphaextract[p${tag}x]`);
      segments.push(`[p${tag}r]format=rgba[p${tag}r2]`);
      segments.push(`[p${tag}r2][p${tag}x]alphamerge[p${tag}m]`);
      const postGlow = clean(['format=rgba', ...effects]);
      if (hasVfx) {
        stage = `[p${tag}g]`;
        segments.push(`[p${tag}m]${postGlow.join(',')}${stage}`);
      } else if (!masked) {
        segments.push(`[p${tag}m]${clean([...postGlow, ...preMasks, ...postMasks, ...turn, ...zoom]).join(',')}${outLabel}`);
        return;
      } else {
        const label = `[pg${tag}]`;
        segments.push(`[p${tag}m]${postGlow.join(',')}${label}`);
        finish(label);
        return;
      }
    } else {
      const preVfx = clean([...prefix, colour, ...effects, ...(back.length > 0 ? back : ['format=rgba'])]);
      stage = `[p${tag}v]`;
      segments.push(`${source}${preVfx.join(',')}${stage}`);
    }
    const slice = clipWindowInfo(clip);
    const vfxOut = emitVfxStack(clip.effects, stage, tag, clip.start - (slice?.head ?? 0), segments, fps);
    const pluginOut = emitPluginVfxStack(ffmpegRefs, vfxPlugins, vfxOut, tag, clip.start - (slice?.head ?? 0), segments);
    finish(pluginOut);
  }
  /* ---------------------------------------------------------------- property links (A26) */

  const linkByTarget = new Map<string, Link>();
  for (const link of project.links) if (link.enabled) linkByTarget.set(linkTargetKey(link.target), link);

  const CLIP_LINK_TARGET_SET = new Set<string>(['x', 'y', 'scale', 'rotation', 'opacity', 'volume']);
  const GROUP_LINK_TARGET_SET = new Set<string>(['x', 'y', 'scale', 'rotation', 'opacity']);

  /* Motion expressions are built in film time (timeOffset 0) and substituted into the host clock. */
  function substTime(expr: string, time: string): string {
    return time === 't' ? expr : expr.replace(/\bt\b/g, `(${time})`);
  }

  function linkMotion(motion: Motion, strength: number, start: number, span: number, film: string) {
    const pose = motionExpressions(motion, strength, start, Math.max(span, 0.01), 0);
    return {
      zoom: pose.zoom === null ? null : substTime(pose.zoom, film),
      dx: substTime(pose.dx, film),
      dy: substTime(pose.dy, film),
      rotateDeg: pose.rotateDeg === null ? null : substTime(pose.rotateDeg, film),
    };
  }

  function hashExpr(seed: number, n: string): string {
    const s = `sin((${n})*12.9898+${String(seed * 78.233)})*43758.5453`;
    return `(${s}-floor(${s}))`;
  }

  function wiggleExpr(source: { frequency: number; amplitude: number; seed: number; octaves: number }, film: string): string {
    const terms: string[] = [];
    let amp = 1;
    let norm = 0;
    let freq = source.frequency;
    for (let octave = 0; octave < source.octaves; octave += 1) {
      const x = `(${film}*${String(freq)})`;
      const n = `floor(${x})`;
      const f = `(${x}-${n})`;
      const a = hashExpr(source.seed + octave * 101, n);
      const b = hashExpr(source.seed + octave * 101, `(${n}+1)`);
      terms.push(`${String(amp)}*(2*(${a}+(${b}-${a})*${f})-1)`);
      norm += amp;
      amp *= 0.5;
      freq *= 2;
    }
    const sum = terms.length === 1 ? terms[0]! : `(${terms.join('+')})`;
    return `(${String(source.amplitude)}*${sum}/${String(norm)})`;
  }

  function loopExpr(source: { period: number; from: number; to: number; ease: 'linear' | 'ease-in-out' }, film: string): string {
    const x = `(${film}/${String(source.period)})`;
    const p = `(${x}-floor(${x}))`;
    const e = source.ease === 'ease-in-out' ? `(${p}*${p}*(3-2*${p}))` : p;
    return `(${String(source.from)}+${String(source.to - source.from)}*${e})`;
  }

  function oscillateExpr(
    source: { frequency: number; amplitude: number; phase: number; waveform: 'sine' | 'triangle' | 'square' },
    film: string,
  ): string {
    const u = `(${String(source.frequency)}*${film}+${String(source.phase)})`;
    if (source.waveform === 'square') return `(${String(source.amplitude)}*if(gte(sin(2*PI*${u}),0),1,-1))`;
    if (source.waveform === 'triangle') {
      const w = `(${u}+0.25)`;
      return `(${String(source.amplitude)}*(1-4*abs((${w}-floor(${w}))-0.5)))`;
    }
    return `(${String(source.amplitude)}*sin(2*PI*${u}))`;
  }

  function rampExpr(
    source: { from: number; to: number; start: number; end: number; ease: 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out' | 'hold' },
    film: string,
  ): string {
    if (source.end <= source.start || source.ease === 'hold') {
      return `if(lt(${film},${String(source.end)}),${String(source.from)},${String(source.to)})`;
    }
    const p = `min(max((${film}-${String(source.start)})/${String(source.end - source.start)},0),1)`;
    const delta = String(source.to - source.from);
    switch (source.ease) {
      case 'ease-in':
        return `(${String(source.from)}+${delta}*${p}*${p})`;
      case 'ease-out':
        return `(${String(source.to)}-${delta}*(1-${p})*(1-${p}))`;
      case 'ease-in-out':
        return `(${String(source.from)}+${delta}*${p}*${p}*(3-2*${p}))`;
      default:
        return `(${String(source.from)}+${delta}*${p})`;
    }
  }

  function randomExpr(source: { seed: number; min: number; max: number; hold: number }, film: string): string {
    const n = source.hold > 0 ? `floor(${film}/${String(source.hold)})` : '0';
    return `(${String(source.min)}+${String(source.max - source.min)}*${hashExpr(source.seed, n)})`;
  }

  /** A counter (A30): an eased ramp quantised to `step` toward the travel direction, exact `to` at the end. */
  function counterExpr(
    source: { from: number; to: number; start: number; end: number; step: number; ease: 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out' | 'hold' },
    film: string,
  ): string {
    if (source.to === source.from) return num(source.from);
    const ramp = rampExpr(source, film);
    const direction = source.to > source.from ? 1 : -1;
    const atEnd = direction > 0 ? `gte(${ramp},${num(source.to)})` : `lte(${ramp},${num(source.to)})`;
    const atStart = direction > 0 ? `lte(${ramp},${num(source.from)})` : `gte(${ramp},${num(source.from)})`;
    const stepped = `(${num(source.from)}+${num(direction)}*floor(abs(${ramp}-${num(source.from)})/${num(source.step)}+0.000000001)*${num(source.step)})`;
    return `if(${atEnd},${num(source.to)},if(${atStart},${num(source.from)},${stepped}))`;
  }

  /** A data-driven value (A30): step through a named series every `hold` seconds, looping or holding the last value. */
  function dataExpr(source: { key: string; hold: number; loop: boolean }, film: string): string {
    const series = project.data.find((entry) => entry.key === source.key);
    const values = series?.values ?? [];
    if (values.length === 0) return '0';
    if (values.length === 1) return num(values[0]!);
    const raw = `floor(${film}/${num(source.hold)})`;
    const index = source.loop ? `mod(max(${raw},0),${values.length})` : `min(max(${raw},0),${values.length - 1})`;
    let expr = num(values[values.length - 1]!);
    for (let i = values.length - 2; i >= 0; i -= 1) {
      expr = `if(lt(${index},${i + 1}),${num(values[i]!)},${expr})`;
    }
    return expr;
  }

  function maxExpr(terms: readonly string[]): string {
    if (terms.length === 1) return terms[0]!;
    if (terms.length === 2) return `max(${terms[0]!},${terms[1]!})`;
    const mid = Math.ceil(terms.length / 2);
    return `max(${maxExpr(terms.slice(0, mid))},${maxExpr(terms.slice(mid))})`;
  }

  /** Audio-driven source (A28): beat/onset impulses or the interpolated energy envelope, mirroring audioSourceValue. */
  function audioExpr(source: AudioSource, film: string): string {
    const clip = sourceClips.get(source.clipId);
    if (clip === undefined || clip.assetId === null) return '0';
    const analysis = project.audio.find((entry) => entry.assetId === clip.assetId);
    if (analysis === undefined) return '0';
    const speed = clip.speed > 0 ? clip.speed : 1;
    if (source.feature === 'energy') {
      const energy = analysis.energy;
      if (energy === null || energy.values.length === 0) return '0';
      const values = energy.values;
      if (values.length === 1) return num(values[0]!);
      const sourceTime = `(${num(clip.in)}+(${film}-${num(source.delay)}-${num(clip.start)})*${num(speed)})`;
      const u = `((${sourceTime}-${num(energy.start)})/${num(energy.hop)})`;
      /* Only the envelope samples the graph's film span can reach are inlined: a full-song
         envelope would otherwise put tens of thousands of terms into one per-pixel expression. */
      const reachStart = clip.in + (graphStart - source.delay - clip.start) * speed;
      const reachEnd = clip.in + (graphStart + duration - source.delay - clip.start) * speed;
      const lastValue = values.length - 1;
      const firstIndex = Math.min(lastValue, Math.max(0, Math.floor((reachStart - energy.start) / energy.hop)));
      const lastIndex = Math.min(lastValue, Math.max(firstIndex, Math.ceil((reachEnd - energy.start) / energy.hop)));
      const slice = values.slice(firstIndex, lastIndex + 1);
      const clamped = `min(max(${u}-${num(firstIndex)},0),${num(slice.length - 1)})`;
      const slopes: number[] = [];
      for (let index = 0; index < slice.length - 1; index += 1) slopes.push(slice[index + 1]! - slice[index]!);
      const terms: string[] = [num(slice[0]!)];
      if (slopes.length > 0) {
        terms.push(`${num(slopes[0]!)}*${clamped}`);
        for (let index = 1; index < slopes.length; index += 1) {
          const delta = slopes[index]! - slopes[index - 1]!;
          if (Math.abs(delta) < 1e-12) continue;
          terms.push(`${num(delta)}*max(0,${clamped}-${num(index)})`);
        }
      }
      return `if(lt(${u},0),0,${sumExpr(terms)})`;
    }
    const events = source.feature === 'beat' ? analysis.beats : analysis.onsets;
    const sourceStart = clip.in;
    const sourceEnd = clip.in + clip.duration * speed;
    const impulses: string[] = [];
    for (const event of events) {
      if (event < sourceStart - 1e-6 || event > sourceEnd + 1e-6) continue;
      const filmAt = clip.start + (event - clip.in) / speed + source.delay;
      const d = `(${film}-${num(filmAt)})`;
      if (source.attack > 0) {
        impulses.push(
          `if(lt(${d},0),0,if(lt(${d},${num(source.attack)}),${d}/${num(source.attack)},max(0,1-(${d}-${num(source.attack)})/${num(source.decay)})))`,
        );
      } else {
        impulses.push(`if(lt(${d},0),0,max(0,1-${d}/${num(source.decay)}))`);
      }
    }
    return impulses.length === 0 ? '0' : maxExpr(impulses);
  }

  /** A motion-track source (A36): piecewise-linear over simplified samples, mirroring trackValueAt. */
  function trackExpr(source: { trackId: string; property: TrackProperty; delay: number }, film: string): string {
    const track = trackFor(project, source.trackId);
    if (track === undefined) return '0';
    const samples = simplifyTrackSamples(track.samples);
    const first = samples[0]!;
    if (samples.length === 1) return num(first[source.property]);
    const last = samples[samples.length - 1]!;
    const shifted = source.delay === 0 ? film : `(${film}-${num(source.delay)})`;
    const u = `min(max(${shifted},${num(first.at)}),${num(last.at)})`;
    const terms: string[] = [num(first[source.property])];
    for (let index = 0; index < samples.length - 1; index += 1) {
      const a = samples[index]!;
      const b = samples[index + 1]!;
      const dt = b.at - a.at;
      if (dt <= 0) continue;
      const slope = (b[source.property] - a[source.property]) / dt;
      if (Math.abs(slope) < 1e-12) continue;
      terms.push(`${num(slope)}*min(max(${u}-${num(a.at)},0),${num(dt)})`);
    }
    return sumExpr(terms);
  }

  function clipLinkPropExpr(clip: Clip, property: ClipLinkSource, film: string, depth: number): string {
    const linked = CLIP_LINK_TARGET_SET.has(property)
      ? linkTargetExpr({ kind: 'clip', clipId: clip.id, property: property as ClipLinkTarget }, film, depth)
      : null;
    if (linked !== null) return linked;
    const keys = clip.keyframes;
    const motion = linkMotion(clip.motion, clip.motionStrength, clip.start, clip.duration * clip.speed, film);
    const curve = (track: readonly Keyframe[] | undefined, fallback: number): string => {
      const active = activeKeys(track);
      return active ? `(${curveExpr(active, clip.start, clip.duration, film)})` : num(fallback);
    };
    switch (property) {
      case 'x': {
        const base = curve(keys.x, clip.x);
        return motion.dx !== '0' ? `(${base}+(${motion.dx}))` : base;
      }
      case 'y': {
        const base = curve(keys.y, clip.y);
        return motion.dy !== '0' ? `(${base}+(${motion.dy}))` : base;
      }
      case 'scale': {
        const base = curve(keys.scale, clip.scale);
        return motion.zoom !== null ? `(${base}*(1+(${motion.zoom})))` : base;
      }
      case 'rotation': {
        const base = curve(keys.rotation, clip.rotation);
        return motion.rotateDeg !== null ? `(${base}+(${motion.rotateDeg}))` : base;
      }
      case 'opacity':
        return curve(keys.opacity, clip.opacity);
      case 'volume':
        return curve(keys.volume, clip.volume);
      case 'brightness':
        return num(clip.brightness);
      case 'contrast':
        return num(clip.contrast);
      case 'saturation':
        return num(clip.saturation);
      case 'temperature':
        return num(clip.temperature);
      case 'invert':
        return num(clip.invert);
      case 'lookStrength':
        return num(clip.lookStrength);
      case 'motionStrength':
        return num(clip.motionStrength);
    }
  }

  function groupLinkPropExpr(group: LayerGroup, property: GroupLinkSource, film: string, depth: number): string {
    const linked = GROUP_LINK_TARGET_SET.has(property)
      ? linkTargetExpr({ kind: 'group', groupId: group.id, property: property as GroupLinkTarget }, film, depth)
      : null;
    if (linked !== null) return linked;
    const span = sourceGroupSpans.get(group.id) ?? { start: 0, end: 0, duration: 0 };
    const keys = group.keyframes;
    const motion = linkMotion(group.motion, group.motionStrength, span.start, span.duration, film);
    const curve = (track: readonly Keyframe[] | undefined, fallback: number): string => {
      const active = activeKeys(track);
      return active ? `(${curveExpr(active, span.start, span.duration, film)})` : num(fallback);
    };
    switch (property) {
      case 'x': {
        const base = curve(keys.x, group.x);
        return motion.dx !== '0' ? `(${base}+(${motion.dx}))` : base;
      }
      case 'y': {
        const base = curve(keys.y, group.y);
        return motion.dy !== '0' ? `(${base}+(${motion.dy}))` : base;
      }
      case 'scale': {
        const base = curve(keys.scale, group.scale);
        return motion.zoom !== null ? `(${base}*(1+(${motion.zoom})))` : base;
      }
      case 'rotation': {
        const base = curve(keys.rotation, group.rotation);
        return motion.rotateDeg !== null ? `(${base}+(${motion.rotateDeg}))` : base;
      }
      case 'opacity':
        return curve(keys.opacity, group.opacity);
      case 'brightness':
        return num(group.brightness);
      case 'contrast':
        return num(group.contrast);
      case 'saturation':
        return num(group.saturation);
      case 'temperature':
        return num(group.temperature);
      case 'invert':
        return num(group.invert);
      case 'lookStrength':
        return num(group.lookStrength);
      case 'motionStrength':
        return num(group.motionStrength);
    }
  }

  function linkSourceExpr(source: LinkSource, film: string, depth: number): string {
    switch (source.kind) {
      case 'clip': {
        const clip = sourceClips.get(source.clipId);
        if (clip === undefined) return '0';
        const at = source.delay === 0 ? film : `(${film}-${String(source.delay)})`;
        return clipLinkPropExpr(clip, source.property, at, depth);
      }
      case 'group': {
        const group = sourceGroups.get(source.groupId);
        if (group === undefined) return '0';
        const at = source.delay === 0 ? film : `(${film}-${String(source.delay)})`;
        return groupLinkPropExpr(group, source.property, at, depth);
      }
      case 'wiggle':
        return wiggleExpr(source, film);
      case 'loop':
        return loopExpr(source, film);
      case 'oscillate':
        return oscillateExpr(source, film);
      case 'ramp':
        return rampExpr(source, film);
      case 'random':
        return randomExpr(source, film);
      case 'counter':
        return counterExpr(source, film);
      case 'data':
        return dataExpr(source, film);
      case 'audio':
        return audioExpr(source, film);
      case 'track':
        return trackExpr(source, film);
    }
  }

  function linkTargetExpr(target: LinkTarget, film: string, depth: number): string | null {
    if (depth > LINK_DEPTH) return null;
    const link = linkByTarget.get(linkTargetKey(target));
    if (link === undefined) return null;
    const raw = linkSourceExpr(link.source, film, depth + 1);
    const scaled = `(${raw}*${String(link.map.scale)}+${String(link.map.offset)})`;
    if (!link.map.clamp) return scaled;
    const range = LINK_PROPERTY_RANGES[target.property] ?? { min: -Infinity, max: Infinity };
    const min = link.map.min ?? range.min;
    const max = link.map.max ?? range.max;
    return `min(max(${scaled},${String(min)}),${String(max)})`;
  }

/** A clip's own transform at film time as ffmpeg expressions in graph time `t` (used for parents). */
  function ancestorTransform(clip: Clip): { x: string; y: string; scale: string; rotation: string; maxRotDeg: number; linkedRot: boolean } {
    const T = graphStart === 0 ? 't' : `(t+${num(graphStart)})`;
    const keys = clip.keyframes;
    const xKeys = activeKeys(keys.x);
    const yKeys = activeKeys(keys.y);
    const scaleKeys = activeKeys(keys.scale);
    const rotationKeys = activeKeys(keys.rotation);
    const linkX = linkTargetExpr({ kind: 'clip', clipId: clip.id, property: 'x' }, T, 0);
    const linkY = linkTargetExpr({ kind: 'clip', clipId: clip.id, property: 'y' }, T, 0);
    const linkScale = linkTargetExpr({ kind: 'clip', clipId: clip.id, property: 'scale' }, T, 0);
    const linkRotation = linkTargetExpr({ kind: 'clip', clipId: clip.id, property: 'rotation' }, T, 0);
    const motion = motionExpressions(
      clip.motion,
      clip.motionStrength,
      clip.start,
      Math.max(clip.duration * clip.speed, 0.01),
      graphStart,
    );
    const spatial = linkX === null && linkY === null ? spatialPathExprs(xKeys, yKeys, clip.start, clip.duration, T) : null;
    const xBase = linkX ?? (spatial !== null ? `(${spatial.x})` : xKeys ? `(${curveExpr(xKeys, clip.start, clip.duration, T)})` : num(clip.x));
    const yBase = linkY ?? (spatial !== null ? `(${spatial.y})` : yKeys ? `(${curveExpr(yKeys, clip.start, clip.duration, T)})` : num(clip.y));
    const x = linkX !== null ? linkX : motion.dx !== '0' ? `(${xBase}+(${motion.dx}))` : xBase;
    const y = linkY !== null ? linkY : motion.dy !== '0' ? `(${yBase}+(${motion.dy}))` : yBase;
    const scaleBase = linkScale ?? (scaleKeys ? `(${curveExpr(scaleKeys, clip.start, clip.duration, T)})` : num(clip.scale));
    const scale = linkScale !== null ? linkScale : motion.zoom !== null ? `(${scaleBase}*(1+(${motion.zoom})))` : scaleBase;
    const rotBase = linkRotation ?? (rotationKeys ? `(${curveExpr(rotationKeys, clip.start, clip.duration, T)})` : num(clip.rotation));
    const rotation = linkRotation !== null ? linkRotation : motion.rotateDeg !== null ? `(${rotBase}+(${motion.rotateDeg}))` : rotBase;
    const maxRotDeg =
      linkRotation !== null
        ? 360
        : (rotationKeys ? Math.max(...rotationKeys.map((key) => Math.abs(key.value))) : Math.abs(clip.rotation)) +
          motionMaxAngle(clip.motion, clip.motionStrength);
    return { x, y, scale, rotation, maxRotDeg, linkedRot: linkRotation !== null };
  }

  /** A layer group's transform at film time as ffmpeg expressions (its keyframes ride on the group span). */
  function groupAncestorTransform(
    group: LayerGroup,
    span: { start: number; duration: number },
  ): { x: string; y: string; scale: string; rotation: string; maxRotDeg: number; linkedRot: boolean } {
    const T = graphStart === 0 ? 't' : `(t+${num(graphStart)})`;
    const keys = group.keyframes;
    const xKeys = activeKeys(keys.x);
    const yKeys = activeKeys(keys.y);
    const scaleKeys = activeKeys(keys.scale);
    const rotationKeys = activeKeys(keys.rotation);
    const linkX = linkTargetExpr({ kind: 'group', groupId: group.id, property: 'x' }, T, 0);
    const linkY = linkTargetExpr({ kind: 'group', groupId: group.id, property: 'y' }, T, 0);
    const linkScale = linkTargetExpr({ kind: 'group', groupId: group.id, property: 'scale' }, T, 0);
    const linkRotation = linkTargetExpr({ kind: 'group', groupId: group.id, property: 'rotation' }, T, 0);
    const motion = motionExpressions(
      group.motion,
      group.motionStrength,
      span.start,
      Math.max(span.duration, 0.01),
      graphStart,
    );
    const xBase = linkX ?? (xKeys ? `(${curveExpr(xKeys, span.start, span.duration, T)})` : num(group.x));
    const yBase = linkY ?? (yKeys ? `(${curveExpr(yKeys, span.start, span.duration, T)})` : num(group.y));
    const x = linkX !== null ? linkX : motion.dx !== '0' ? `(${xBase}+(${motion.dx}))` : xBase;
    const y = linkY !== null ? linkY : motion.dy !== '0' ? `(${yBase}+(${motion.dy}))` : yBase;
    const scaleBase = linkScale ?? (scaleKeys ? `(${curveExpr(scaleKeys, span.start, span.duration, T)})` : num(group.scale));
    const scale = linkScale !== null ? linkScale : motion.zoom !== null ? `(${scaleBase}*(1+(${motion.zoom})))` : scaleBase;
    const rotBase = linkRotation ?? (rotationKeys ? `(${curveExpr(rotationKeys, span.start, span.duration, T)})` : num(group.rotation));
    const rotation = linkRotation !== null ? linkRotation : motion.rotateDeg !== null ? `(${rotBase}+(${motion.rotateDeg}))` : rotBase;
    const maxRotDeg =
      linkRotation !== null
        ? 360
        : (rotationKeys ? Math.max(...rotationKeys.map((key) => Math.abs(key.value))) : Math.abs(group.rotation)) +
          motionMaxAngle(group.motion, group.motionStrength);
    return { x, y, scale, rotation, maxRotDeg, linkedRot: linkRotation !== null };
  }

  type ParentCompose = {
    hasParents: boolean;
    parentRot: string | null;
    parentScale: string | null;
    maxRotDeg: number;
    linkedRot: boolean;
    rotation: (own: string) => string;
    scale: (own: string) => string;
    center: (ownX: string, ownY: string) => { x: string; y: string };
  };

  /**
   * The parent chain of a clip as composed ffmpeg expressions: the world centre is the closed
   * form of the chain's similarity transforms in pixel space (each parent's centre is its pivot),
   * rotation sums and scale multiplies down the chain. Parents are read from the full container
   * before windowing, so a parent outside the rendered window still drives its children.
   */
  function parentCompose(clip: Clip): ParentCompose {
    const ancestors = parentChain(sourceClips, clip);
    /* A layer group is the outermost ancestor of every member: world = G o parentChain o own. */
    const group = clip.groupId !== null ? sourceGroups.get(clip.groupId) : undefined;
    const groupSpanInfo = group !== undefined ? sourceGroupSpans.get(group.id) : undefined;
    const groupTransform = group !== undefined && groupSpanInfo !== undefined ? groupAncestorTransform(group, groupSpanInfo) : null;
    if (ancestors.length === 0 && groupTransform === null) {
      return {
        hasParents: false,
        parentRot: null,
        parentScale: null,
        maxRotDeg: 0,
        linkedRot: false,
        rotation: (own) => own,
        scale: (own) => own,
        center: (ownX, ownY) => ({ x: ownX, y: ownY }),
      };
    }
    const parents = [
      ...ancestors.map((parent) => ancestorTransform(parent)),
      ...(groupTransform !== null ? [groupTransform] : []),
    ];
    const rotations = parents.map((parent) => parent.rotation);
    const scales = parents.map((parent) => parent.scale);
    const rotSum = sumExpr(rotations);
    const parentRot = rotSum === '0' ? null : rotSum;
    const scaleProduct = scales.reduce((a, b) => `(${a}*${b})`);
    const parentScale = scaleProduct === '1' ? null : scaleProduct;
    const maxRotDeg = parents.reduce((sum, parent) => sum + parent.maxRotDeg, 0);
    const linkedRot = parents.some((parent) => parent.linkedRot);
    const W = num(width);
    const H = num(height);
    const px = parents.map((parent) => `(${W}*(${parent.x}))`);
    const py = parents.map((parent) => `(${H}*(${parent.y}))`);
    const cosr = parents.map((parent) => `cos(((${parent.rotation})*PI/180))`);
    const sinr = parents.map((parent) => `sin(((${parent.rotation})*PI/180))`);
    /* The parent's anchor is the canvas centre: T(q) = p + A (q - anchor), so b = p - A anchor. */
    const anchorX = num(width / 2);
    const anchorY = num(height / 2);
    const bx = parents.map(
      (_, k) => `(${px[k]}-(${parents[k]!.scale})*(${cosr[k]}*${anchorX}-${sinr[k]}*${anchorY}))`,
    );
    const by = parents.map(
      (_, k) => `(${py[k]}-(${parents[k]!.scale})*(${sinr[k]}*${anchorX}+${cosr[k]}*${anchorY}))`,
    );
    const sAll = scaleProduct;
    const rAll = rotSum;
    const cosAll = `cos(((${rAll})*PI/180))`;
    const sinAll = `sin(((${rAll})*PI/180))`;
    const tx: string[] = [];
    const ty: string[] = [];
    for (let k = 0; k < parents.length; k += 1) {
      const above = parents.slice(k + 1);
      const sGt = above.length === 0 ? '1' : above.map((parent) => parent.scale).reduce((a, b) => `(${a}*${b})`);
      const rGt = above.length === 0 ? '0' : sumExpr(above.map((parent) => parent.rotation));
      const cosGt = `cos(((${rGt})*PI/180))`;
      const sinGt = `sin(((${rGt})*PI/180))`;
      tx.push(`(${sGt})*(${cosGt}*${bx[k]}-${sinGt}*${by[k]})`);
      ty.push(`(${sGt})*(${sinGt}*${bx[k]}+${cosGt}*${by[k]})`);
    }
    const txSum = sumExpr(tx);
    const tySum = sumExpr(ty);
    return {
      hasParents: true,
      parentRot,
      parentScale,
      maxRotDeg,
      linkedRot,
      rotation: (own) => sumExpr([own, ...rotations]),
      scale: (own) => `(${own}*${scaleProduct})`,
      center: (ownX, ownY) => {
        const cx = `(${W}*(${ownX}))`;
        const cy = `(${H}*(${ownY}))`;
        const worldPx = `((${sAll})*(${cosAll}*${cx}-${sinAll}*${cy})+${txSum})`;
        const worldPy = `((${sAll})*(${sinAll}*${cx}+${cosAll}*${cy})+${tySum})`;
        return { x: `(${worldPx}/${W})`, y: `(${worldPy}/${H})` };
      },
    };
  }

  /**
   * Build one matte layer as a full-canvas transparent RGBA stream on the film clock: the clip's
   * picture (trim/speed, fit, crop, rotation, grade, effects, masks, roto, selective, invert,
   * bars, opacity, fades, keyframes and motion) overlaid at its x/y on a transparent canvas.
   * Matte layers are hidden from the normal picture pass; their sound still mixes.
   */
  function emitMatteSource(clip: Clip, mi: number): void {
    const frameEps = 0.25 / fps;
    const boxW = Math.max(2, Math.trunc((width * clip.scale) / 2) * 2);
    const boxH = Math.max(2, Math.trunc((height * clip.scale) / 2) * 2);
    const radians = (clip.rotation * Math.PI) / 180;
    const keys = clip.keyframes;
    const scaleKeys = activeKeys(keys.scale);
    const xKeys = activeKeys(keys.x);
    const yKeys = activeKeys(keys.y);
    const rotationKeys = activeKeys(keys.rotation);
    const opacityKeys = activeKeys(keys.opacity);
    const speedKeys = activeKeys(keys.speed);
    const span = speedKeys ? speedSourceSpan(clip.speed, speedKeys, 0, clip.duration) : clip.duration * clip.speed;
    const matteFps = (clip.assetId !== null ? assets.get(clip.assetId)?.fps : null) ?? fps;
    const matteMinSpeed = Math.max(0.01, Math.min(clip.speed, ...(speedKeys ?? []).map((key) => key.value)));
    const matteTailPad = 1 / (matteFps * matteMinSpeed) + 2 / fps;
    const { index: input, seeked } = clipInput(clip, span);
    const firstTrim = seeked
      ? `trim=start=0:duration=${num(span)}`
      : `trim=start=${num(clip.in)}:duration=${num(span)}`;
    const slice = clipWindowInfo(clip);
    const head = slice?.head ?? 0;
    const fullDuration = slice?.originalDuration ?? clip.duration;
    const motion = motionExpressions(
      clip.motion,
      clip.motionStrength,
      clip.start - head + graphStart,
      Math.max(fullDuration * clip.speed, 0.01),
      graphStart,
    );
    const zoom = motion.zoom;
    const fit = [
      `scale=${boxW}:${boxH}:force_original_aspect_ratio=decrease`,
      `pad=${boxW}:${boxH}:(ow-iw)/2:(oh-ih)/2:color=black@0`,
      'setsar=1',
    ];
    const crop = cropChain(clip);
    const pc = parentCompose(clip);
    const filmT = graphStart === 0 ? 't' : `(t+${num(graphStart)})`;
    const filmG = graphStart === 0 ? 'T' : `(T+${num(graphStart)})`;
    const linkX = linkTargetExpr({ kind: 'clip', clipId: clip.id, property: 'x' }, filmT, 0);
    const linkY = linkTargetExpr({ kind: 'clip', clipId: clip.id, property: 'y' }, filmT, 0);
    const linkScale = linkTargetExpr({ kind: 'clip', clipId: clip.id, property: 'scale' }, filmT, 0);
    const linkRotation = linkTargetExpr({ kind: 'clip', clipId: clip.id, property: 'rotation' }, filmT, 0);
    const linkOpacity = linkTargetExpr({ kind: 'clip', clipId: clip.id, property: 'opacity' }, filmG, 0);
    const zoomEff = linkScale !== null ? null : zoom;
    const motionDx = linkX !== null ? '0' : motion.dx;
    const motionDy = linkY !== null ? '0' : motion.dy;
    const motionRot = linkRotation !== null ? null : motion.rotateDeg;
    const motionRad = (motionMaxAngle(clip.motion, clip.motionStrength) * Math.PI) / 180;
    const keyMaxRad = rotationKeys
      ? (Math.max(...rotationKeys.map((key) => Math.abs(key.value))) * Math.PI) / 180
      : 0;
    const ownMaxRad = (rotationKeys ? keyMaxRad : Math.abs(radians)) + motionRad;
    const maxRad = ownMaxRad + (pc.maxRotDeg * Math.PI) / 180;
    let rotateAngleExpr: string | null = null;
    if (linkRotation !== null) {
      rotateAngleExpr = linkRotation;
    } else if (rotationKeys && motionRot !== null) {
      rotateAngleExpr = `(${curveExpr(rotationKeys, clip.start, clip.duration, 't')})+(${motionRot})`;
    } else if (rotationKeys) {
      rotateAngleExpr = curveExpr(rotationKeys, clip.start, clip.duration, 't');
    } else if (motionRot !== null) {
      rotateAngleExpr = clip.rotation !== 0 ? `${num(clip.rotation)}+(${motionRot})` : motionRot;
    }
    const hasDynRotate = linkRotation !== null || rotationKeys !== null || motionRot !== null || pc.parentRot !== null;
    const rotateExpr = pc.parentRot !== null ? pc.rotation(rotateAngleExpr ?? num(clip.rotation)) : rotateAngleExpr;
    const linkedRotate = linkRotation !== null || pc.linkedRot;
    const rotateFilter = hasDynRotate
      ? linkedRotate
        ? `rotate=angle='(${rotateExpr})*PI/180':ow='rotw(atan2(in_h,in_w))':oh='roth(atan2(in_w,in_h))':c=black@0`
        : `rotate=angle='(${rotateExpr})*PI/180':ow='rotw(${num(maxRad)})':oh='roth(${num(maxRad)})':c=black@0`
      : clip.rotation !== 0
        ? `rotate=${num(radians)}:ow=rotw(${num(radians)}):oh=roth(${num(radians)}):c=black@0`
        : null;
    const scaleCurve =
      linkScale !== null ? `(${linkScale})` : scaleKeys ? `(${curveExpr(scaleKeys, clip.start, clip.duration, 't')})` : null;
    const coverZoom = zoomEff !== null ? `(1+${zoomEff})` : '1';
    const coverScale = scaleCurve ?? num(clip.scale);
    const autoCover =
      linkRotation === null && clip.motionStrength > 0 && motionRot !== null && rotateAngleExpr !== null
        ? rotationCoverZoomExpr(rotateAngleExpr, width, height, coverZoom, coverScale, motionDx, motionDy)
        : null;
    let scaleFilter: string | null = null;
    if (scaleCurve !== null) {
      const multiplier = `${scaleCurve}/${num(clip.scale)}`;
      const base = zoomEff !== null ? `${multiplier}*(1+${zoomEff})` : multiplier;
      const full = autoCover !== null ? `(${base})*${autoCover}` : base;
      const withParent = pc.parentScale !== null ? `(${full})*${pc.parentScale}` : full;
      scaleFilter = `scale=eval=frame:w='floor(iw*${withParent})':h='floor(ih*${withParent})'`;
    } else if (zoomEff !== null || autoCover !== null || pc.parentScale !== null) {
      const base = zoomEff !== null ? `(1+${zoomEff})` : '1';
      const full = autoCover !== null ? `(${base})*${autoCover}` : base;
      const withParent = pc.parentScale !== null ? `((${full})*${pc.parentScale})` : full;
      scaleFilter = `scale=eval=frame:w='floor(iw*${withParent})':h='floor(ih*${withParent})'`;
    }
    const opacityFilter =
      linkOpacity !== null
        ? `format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*(${linkOpacity})'`
        : opacityKeys
          ? `format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*(${curveExpr(opacityKeys, clip.start, clip.duration, 'T')})'`
          : clip.opacity !== 1
            ? `colorchannelmixer=aa=${num(clip.opacity)}`
            : null;
    const chainPrefix = [
      firstTrim,
      'format=rgba',
      clip.flipH ? 'hflip' : null,
      clip.flipV ? 'vflip' : null,
      crop,
      ...fit,
      ...(speedKeys
        ? ['setpts=PTS-STARTPTS', `setpts='round((${speedPtsExpr(speedKeys, clip.speed, 'T')}+${num(clip.start)})/TB)'`]
        : [
            clip.speed === 1
              ? `setpts=PTS-STARTPTS+round(${num(clip.start)}/TB)`
              : `setpts=round((PTS-STARTPTS)/${num(clip.speed)}+${num(clip.start)}/TB)`,
          ]),
      !speedKeys && clip.speed < 1 ? `fps=${num(fps)}` : null,
      `tpad=stop_mode=clone:stop_duration=${num(matteTailPad)}`,
      gradeChain(clip, clipColor),
    ];
    const chainPreMasks = [selectiveChain(clip), invertChain(clip)];
    const chainSuffix = [
      barsChain(clip),
      opacityFilter,
      clip.fadeIn > 0 ? `fade=t=in:st=${num(clip.start)}:d=${num(clip.fadeIn)}:alpha=1` : null,
      clip.fadeOut > 0
        ? `fade=t=out:st=${num(clip.start + clip.duration - clip.fadeOut)}:d=${num(clip.fadeOut)}:alpha=1`
        : null,
    ];
    emitVisual(`[${input}:v]`, `mt${mi}`, chainPrefix, clip, chainPreMasks, chainSuffix, `[ovm${mi}]`, scaleFilter, boxW, boxH, rotateFilter);
    const spatial = linkX === null && linkY === null ? spatialPathExprs(xKeys, yKeys, clip.start, clip.duration, 't') : null;
    const ownXExpr = linkX !== null ? `(${linkX})` : spatial !== null ? `(${spatial.x})` : xKeys ? `(${curveExpr(xKeys, clip.start, clip.duration, 't')})` : num(clip.x);
    const ownYExpr = linkY !== null ? `(${linkY})` : spatial !== null ? `(${spatial.y})` : yKeys ? `(${curveExpr(yKeys, clip.start, clip.duration, 't')})` : num(clip.y);
    const ownXWithMotion = motionDx !== '0' ? `(${ownXExpr}+(${motionDx}))` : ownXExpr;
    const ownYWithMotion = motionDy !== '0' ? `(${ownYExpr}+(${motionDy}))` : ownYExpr;
    let xExpr: string;
    let yExpr: string;
    if (pc.hasParents) {
      const world = pc.center(ownXWithMotion, ownYWithMotion);
      xExpr = `main_w*(${world.x})-overlay_w/2`;
      yExpr = `main_h*(${world.y})-overlay_h/2`;
    } else {
      xExpr =
        linkX !== null
          ? `main_w*(${linkX})-overlay_w/2`
          : spatial !== null
            ? `main_w*(${spatial.x})-overlay_w/2`
            : xKeys
              ? `main_w*(${curveExpr(xKeys, clip.start, clip.duration, 't')})-overlay_w/2`
              : `main_w*${num(clip.x)}-overlay_w/2`;
      yExpr =
        linkY !== null
          ? `main_h*(${linkY})-overlay_h/2`
          : spatial !== null
            ? `main_h*(${spatial.y})-overlay_h/2`
            : yKeys
              ? `main_h*(${curveExpr(yKeys, clip.start, clip.duration, 't')})-overlay_h/2`
              : `main_h*${num(clip.y)}-overlay_h/2`;
      if (motionDx !== '0') xExpr += `+main_w*(${motionDx})`;
      if (motionDy !== '0') yExpr += `+main_h*(${motionDy})`;
    }
    segments.push(`color=c=black@0:s=${width}x${height}:r=${num(fps)}:d=${num(duration)},format=rgba[mtb${mi}]`);
    segments.push(
      `[mtb${mi}][ovm${mi}]overlay=x='${xExpr}':y='${yExpr}':enable='between(t,${num(clip.start - frameEps)},${num(clip.start + clip.duration - 0.0001)})':eof_action=pass,format=rgba[mt${mi}]`,
    );
  }


  /* Picture layers draw in track order. A layer marked aboveText is composited after the subtitle
     pass, so fire or a light leak can ride over titles and captions while the rest stay under them. */
  function drawVisuals(list: VisualClip[], startIndex: number): void {
  /* Group members composite into a transparent group canvas first; the group's effect runs once
     over that composite when its last member in draw order has been laid down. */
  const groupMembersInPass = new Map<string, number[]>();
  list.forEach((item, position) => {
    const gid = item.clip.groupId;
    if (gid !== null && sourceGroups.has(gid) && !matteSources.has(item.clip.id)) {
      const positions = groupMembersInPass.get(gid) ?? [];
      positions.push(position);
      groupMembersInPass.set(gid, positions);
    }
  });
  const groupCanvas = new Map<string, string>();
  list.forEach((item, position) => {
    const index = startIndex + position;
    const { clip } = item;
    /* A matte layer is consumed as a matte, never drawn as a picture of its own. */
    if (matteSources.has(clip.id)) return;
    const group = clip.groupId !== null ? sourceGroups.get(clip.groupId) : undefined;
    const groupPositions = group !== undefined ? groupMembersInPass.get(group.id) : undefined;
    const inGroup = group !== undefined && groupPositions !== undefined;
    const groupGi = group !== undefined ? (groupOrder.get(group.id) ?? 0) : 0;
    if (inGroup && groupPositions[0] === position) {
      const label = `grp${startIndex}_${groupGi}`;
      segments.push(`color=c=black@0:s=${width}x${height}:r=${num(fps)}:d=${num(duration)},format=rgba[${label}]`);
      groupCanvas.set(group.id, `[${label}]`);
    }
    const target = inGroup ? groupCanvas.get(group.id)! : base;
    const cut = cuts.get(clip.id);
    const incoming = incomingTransition(clip, cut);
    const outgoing = outgoingTransition(clip, cut);
    /* Frame timestamps after setpts can land a hair under a fractional cut; widen enable windows a
       quarter frame so the first and last frames of a clip are never skipped. */
    const frameEps = 0.25 / fps;
    if (clip.adjustment) {
      /* An adjustment layer edits the composite drawn beneath it: split the base so far, run the
         layer's look / advanced grade / spatial effects / VFX stack / selective key / invert over
         that copy, and overlay the adjusted copy back for the layer's window. Every track below it
         is graded together as one picture, and layers above it (and captions after it) are
         untouched. `aboveText` moves the layer to the over pass, so it grades captions too. */
      segments.push(`${base}format=rgba,split[adbase${index}][adfeed${index}]`);
      emitVisual(
        `[adfeed${index}]`,
        `ad${index}`,
        ['format=rgba', gradeChain(clip, compositeColor)],
        clip,
        [selectiveChain(clip), invertChain(clip)],
        [],
        `[adout${index}]`,
        null,
        width,
        height,
      );
      segments.push(
        `[adbase${index}][adout${index}]overlay=x=0:y=0:enable='between(t,${num(clip.start - frameEps)},${num(clip.start + clip.duration - 0.0001)})':eof_action=pass[b${index}]`,
      );
      base = `[b${index}]`;
      return;
    }
    /* A 3D-warped clip arrives as canvas-sized frames already placed at identity: its placement
       fields are neutralised so the graph overlays the warped picture at (0, 0), while grade,
       effects, masks, roto, matte, blend, opacity, fades and transitions still apply. */
    /* A windowed art sequence (shape, particle, model, scene) starts at the clip frame its cache
       was built from, so its input clock is shifted back by that many frames. */
    const artFirstFrame =
      clip.shape !== null
        ? (shapeFiles[clip.id]?.firstFrame ?? 0)
        : clip.model !== null
          ? (modelFiles[clip.id]?.firstFrame ?? 0)
          : clip.particles !== null
            ? (particleFiles[clip.id]?.firstFrame ?? 0)
            : clip.waveform !== null
              ? (waveformFiles[clip.id]?.firstFrame ?? 0)
              : (htmlFiles[clip.id]?.firstFrame ?? 0);
    const artIn = (value: number): number => {
      const offset = value - artFirstFrame / fps;
      return offset < 1e-6 ? 0 : offset;
    };
    const sceneFirstFrame = sceneFiles[clip.id]?.firstFrame ?? 0;
    const sceneIn = (clipWindowInfo(clip)?.head ?? 0) - sceneFirstFrame / fps;
    const source: Clip =
      sceneFiles[clip.id] !== undefined
        ? {
            ...clip,
            x: 0.5,
            y: 0.5,
            scale: 1,
            rotation: 0,
            speed: 1,
            in: sceneIn < 1e-6 ? 0 : sceneIn,
            motion: 'none',
            parentId: null,
            crop: { left: 0, top: 0, right: 0, bottom: 0 },
            flipH: false,
            flipV: false,
            motionEdge: 'none',
            keyframes: { ...clip.keyframes, x: undefined, y: undefined, scale: undefined, rotation: undefined, speed: undefined },
          }
        : stabilizeFiles[clip.id] !== undefined || inpaintFiles[clip.id] !== undefined || warpFiles[clip.id] !== undefined || vfxKernelFiles[clip.id] !== undefined
          ? {
              ...clip,
              speed: 1,
              in: clipWindowInfo(clip)?.head ?? 0,
              crop: { left: 0, top: 0, right: 0, bottom: 0 },
              flipH: false,
              flipV: false,
              keyframes: { ...clip.keyframes, speed: undefined },
            }
          : artFirstFrame > 0
            ? { ...clip, in: artIn(clip.in) }
            : clip;
    /* Transitions other than fades/flashes/strobes/glitch-cuts hold the outgoing last frame. */
    const freeze = outgoing !== null && transitionHoldsPrevious(outgoing.kind) ? outgoing.duration : 0;
    /* Even and at least two pixels: libx264 needs a even canvas, and a zero-sized box has no meaning. */
    const boxW = Math.max(2, Math.trunc((width * source.scale) / 2) * 2);
    const boxH = Math.max(2, Math.trunc((height * source.scale) / 2) * 2);
    const radians = (source.rotation * Math.PI) / 180;
    const keys = source.keyframes;
    const scaleKeys = activeKeys(keys.scale);
    const xKeys = activeKeys(keys.x);
    const yKeys = activeKeys(keys.y);
    const rotationKeys = activeKeys(keys.rotation);
    const opacityKeys = activeKeys(keys.opacity);
    const speedKeys = activeKeys(keys.speed);
    const span = speedKeys
      ? speedSourceSpan(source.speed, speedKeys, 0, source.duration)
      : source.duration * source.speed;
    const sourceFps = (source.assetId !== null ? assets.get(source.assetId)?.fps : null) ?? fps;
    const minSpeed = Math.max(0.01, Math.min(source.speed, ...(speedKeys ?? []).map((key) => key.value)));
    const tailPad = 1 / (sourceFps * minSpeed) + 2 / fps;
    /* A48 shutter-angle motion blur: the chain is pre-rolled and tailed so the shifted
       sub-frame window still covers the clip's first and last frames. The pre-roll is capped by
       the source's in-point and by the graph clock (it never starts before graph time 0). */
    const blur = shutterBlurPlan(source.shutterAngle, source.shutterSamples, source.shutterPhase, fps);
    const preSrcMax = blur === null ? 0 : speedKeys ? speedSourceSpan(source.speed, speedKeys, -blur.preSec, 0) : source.speed * blur.preSec;
    const tailSrc = blur === null ? 0 : speedKeys ? speedSourceSpan(source.speed, speedKeys, source.duration, source.duration + blur.tailSec) : source.speed * blur.tailSec;
    const preSrcAvail = blur === null ? 0 : Math.min(preSrcMax, source.in);
    const preSecAvail = blur === null || preSrcMax <= 0 ? 0 : blur.preSec * (preSrcAvail / preSrcMax);
    const preSecActual = Math.min(preSecAvail, Math.max(0, source.start));
    const preSrcActual = blur === null || blur.preSec <= 0 ? 0 : preSrcMax * (preSecActual / blur.preSec);
    const trimStart = blur === null ? source.in : source.in - preSrcActual;
    const trimDur = span + preSrcActual + tailSrc;
    const { index: input, seeked } = clipInput(source, trimDur, trimStart);
    const firstTrim = seeked
      ? `trim=start=0:duration=${num(trimDur)}`
      : `trim=start=${num(trimStart)}:duration=${num(trimDur)}`;
    /* A windowed source may have had its head sliced: probe the motion on the full film clock so a
       zoom or shake mid-source keeps the same phase the full render had. */
    const slice = clipWindowInfo(source);
    const head = slice?.head ?? 0;
    const fullDuration = slice?.originalDuration ?? source.duration;
    const motion = motionExpressions(
      source.motion,
      source.motionStrength,
      source.start - head + graphStart,
      Math.max(fullDuration * source.speed, 0.01),
      graphStart,
    );
    const zoom = motion.zoom;
    /* Crop the source first (fractions of the source picture itself), then fit the kept picture
       into the clip box. The stage draws the same source-relative crop and fit, so crop fractions
       and scale mean the same thing in the preview and the export. */
    const fit = [
      `scale=${boxW}:${boxH}:force_original_aspect_ratio=decrease`,
      `pad=${boxW}:${boxH}:(ow-iw)/2:(oh-ih)/2:color=black@0`,
      'setsar=1',
    ];
    const crop = cropChain(source);
    /* A blend layer is mixed with the whole canvas by ffmpeg's `blend`, which needs both
       inputs at canvas size and on the same clock. The layer is padded before/after its window
       with the mode's neutral colour (black for screen/add/lighten/difference, white for
       multiply/darken), so blending it across the film leaves every other frame untouched.
       Speed, grade and crop apply; positioning, fades and transitions do not. */
    if (source.blend !== 'normal') {
      const identity = blendIdentityColor(source.blend);
      const fullW = Math.max(2, Math.trunc(width / 2) * 2);
      const fullH = Math.max(2, Math.trunc(height / 2) * 2);
      /* A blend layer covers the whole canvas like a light leak or fire footage, so it is scaled to
         fill and centre-cropped rather than letterboxed onto black. */
      const blendFit = [
        `scale=${fullW}:${fullH}:force_original_aspect_ratio=increase`,
        `crop=${fullW}:${fullH}`,
        'setsar=1',
      ];
      const tail = Math.max(0, duration - (source.start + source.duration));
      const blendKey = selectiveChain(source);
      const blendPrefix = [
        'format=rgba',
        source.flipH ? 'hflip' : null,
        source.flipV ? 'vflip' : null,
        crop,
        ...blendFit,
        source.rotation !== 0 && !rotationKeys
          ? `rotate=${num(radians)}:ow=rotw(${num(radians)}):oh=roth(${num(radians)}):c=${identity}`
          : null,
        firstTrim,
        ...(speedKeys
          ? ['setpts=PTS-STARTPTS', `setpts='(${speedPtsExpr(speedKeys, source.speed, 'T')})/TB'`]
          : [source.speed === 1 ? 'setpts=PTS-STARTPTS' : `setpts=(PTS-STARTPTS)/${num(source.speed)}`]),
        `fps=${num(fps)}`,
        `tpad=stop_mode=clone:stop_duration=${num(source.duration)}`,
        `trim=start=0:duration=${num(source.duration)}`,
        source.start > 0 ? `tpad=start_duration=${num(source.start)}:start_mode=add:color=${identity}` : null,
        tail > 0 ? `tpad=stop_duration=${num(tail)}:stop_mode=add:color=${identity}` : null,
        rotationKeys
          ? `rotate=angle='(${curveExpr(rotationKeys, source.start, source.duration, 't')})*PI/180':ow='rotw(${num(
              (Math.max(...rotationKeys.map((key) => Math.abs(key.value))) * Math.PI) / 180,
            )})':oh='roth(${num(
              (Math.max(...rotationKeys.map((key) => Math.abs(key.value))) * Math.PI) / 180,
            )})':c=${identity}`
          : null,
        rotationKeys
          ? `scale=${fullW}:${fullH}:force_original_aspect_ratio=increase,crop=${fullW}:${fullH}`
          : null,
        /* Scale keyframes zoom the canvas-filling layer around its centre (1 = fill); the zoomed
           picture is cropped back to the canvas and padded with the blend's neutral colour. */
        scaleKeys
          ? `scale=w='max(2,trunc(iw*(${curveExpr(scaleKeys, source.start, source.duration, 't')})/2)*2)':h='max(2,trunc(ih*(${curveExpr(scaleKeys, source.start, source.duration, 't')})/2)*2)':eval=frame`
          : null,
        scaleKeys ? `crop=w='min(iw,${fullW})':h='min(ih,${fullH})':x='(iw-ow)/2':y='(ih-oh)/2'` : null,
        scaleKeys ? `pad=${fullW}:${fullH}:(ow-iw)/2:(oh-ih)/2:color=${identity}` : null,
        'format=gbrp',
        gradeChain(source, clipColor),
      ];
      /* `blend` needs both sides in the same planar RGB format; masks sit after the key/invert in
         RGBA and the picture returns to planar RGB for the bars and the blend. */
      const blendPre = [blendKey, 'format=gbrp', invertChain(source)];
      const blendPost = ['format=gbrp', barsChain(source)];
      emitVisual(`[${input}:v]`, `m${index}`, blendPrefix, source, blendPre, blendPost, `[ov${index}]`, null, fullW, fullH);
      segments.push(`${base}format=gbrp[bg${index}]`);
      segments.push(
        `[bg${index}][ov${index}]blend=all_mode=${BLEND_MODE[source.blend]}:all_opacity=${num(source.opacity)}[bl${index}]`,
      );
      segments.push(`[bl${index}]format=yuv420p[b${index}]`);
      base = `[b${index}]`;
      return;
    }
    const pc = parentCompose(source);
    const filmT = graphStart === 0 ? 't' : `(t+${num(graphStart)})`;
    const filmG = graphStart === 0 ? 'T' : `(T+${num(graphStart)})`;
    const linkX = linkTargetExpr({ kind: 'clip', clipId: source.id, property: 'x' }, filmT, 0);
    const linkY = linkTargetExpr({ kind: 'clip', clipId: source.id, property: 'y' }, filmT, 0);
    const linkScale = linkTargetExpr({ kind: 'clip', clipId: source.id, property: 'scale' }, filmT, 0);
    const linkRotation = linkTargetExpr({ kind: 'clip', clipId: source.id, property: 'rotation' }, filmT, 0);
    const linkOpacity = linkTargetExpr({ kind: 'clip', clipId: source.id, property: 'opacity' }, filmG, 0);
    const zoomEff = linkScale !== null ? null : zoom;
    const motionDx = linkX !== null ? '0' : motion.dx;
    const motionDy = linkY !== null ? '0' : motion.dy;
    const motionRot = linkRotation !== null ? null : motion.rotateDeg;
    const motionRad = (motionMaxAngle(source.motion, source.motionStrength) * Math.PI) / 180;
    const keyMaxRad = rotationKeys
      ? (Math.max(...rotationKeys.map((key) => Math.abs(key.value))) * Math.PI) / 180
      : 0;
    const ownMaxRad = (rotationKeys ? keyMaxRad : Math.abs(radians)) + motionRad;
    const maxRad = ownMaxRad + (pc.maxRotDeg * Math.PI) / 180;
    let rotateAngleExpr: string | null = null;
    if (linkRotation !== null) {
      rotateAngleExpr = linkRotation;
    } else if (rotationKeys && motionRot !== null) {
      rotateAngleExpr = `(${curveExpr(rotationKeys, source.start, source.duration, 't')})+(${motionRot})`;
    } else if (rotationKeys) {
      rotateAngleExpr = curveExpr(rotationKeys, source.start, source.duration, 't');
    } else if (motionRot !== null) {
      rotateAngleExpr =
        source.rotation !== 0 ? `${num(source.rotation)}+(${motionRot})` : motionRot;
    }
    const hasDynRotate = linkRotation !== null || rotationKeys !== null || motionRot !== null || pc.parentRot !== null;
    const rotateExpr = pc.parentRot !== null ? pc.rotation(rotateAngleExpr ?? num(source.rotation)) : rotateAngleExpr;
    const linkedRotate = linkRotation !== null || pc.linkedRot;
    const rotateFilter = hasDynRotate
      ? linkedRotate
        ? `rotate=angle='(${rotateExpr})*PI/180':ow='rotw(atan2(in_h,in_w))':oh='roth(atan2(in_w,in_h))':c=black@0`
        : `rotate=angle='(${rotateExpr})*PI/180':ow='rotw(${num(maxRad)})':oh='roth(${num(maxRad)})':c=black@0`
      : source.rotation !== 0
        ? `rotate=${num(radians)}:ow=rotw(${num(radians)}):oh=roth(${num(radians)}):c=black@0`
        : null;
    /* Rotation motions auto-cover: a rotating frame pulls away from its corners, so the
       motion zoom gets an extra factor from the live total angle and the canvas aspect. A
       source scaled at or above the canvas only grows when rotation + zoom would leave a corner
       uncovered; a smaller source keeps its footprint instead of jumping to full canvas. */
    const scaleCurve =
      linkScale !== null ? `(${linkScale})` : scaleKeys ? `(${curveExpr(scaleKeys, source.start, source.duration, 't')})` : null;
    const coverZoom = zoomEff !== null ? `(1+${zoomEff})` : '1';
    const coverScale = scaleCurve ?? num(source.scale);
    const autoCover =
      linkRotation === null && source.motionStrength > 0 && motionRot !== null && rotateAngleExpr !== null
        ? rotationCoverZoomExpr(
            rotateAngleExpr,
            width,
            height,
            coverZoom,
            coverScale,
            motionDx,
            motionDy,
          )
        : null;
    let scaleFilter: string | null = null;
    if (scaleCurve !== null) {
      /* boxW already folds in the source's base scale, so the curve is expressed relative to it. */
      const multiplier = `${scaleCurve}/${num(source.scale)}`;
      const base = zoomEff !== null ? `${multiplier}*(1+${zoomEff})` : multiplier;
      const full = autoCover !== null ? `(${base})*${autoCover}` : base;
      const withParent = pc.parentScale !== null ? `(${full})*${pc.parentScale}` : full;
      scaleFilter = `scale=eval=frame:w='floor(iw*${withParent})':h='floor(ih*${withParent})'`;
    } else if (zoomEff !== null || autoCover !== null || pc.parentScale !== null) {
      const base = zoomEff !== null ? `(1+${zoomEff})` : '1';
      const full = autoCover !== null ? `(${base})*${autoCover}` : base;
      const withParent = pc.parentScale !== null ? `((${full})*${pc.parentScale})` : full;
      scaleFilter = `scale=eval=frame:w='floor(iw*${withParent})':h='floor(ih*${withParent})'`;
    }
    /* colorchannelmixer takes constants only; a keyframed opacity goes through geq's alpha. */
    const opacityFilter =
      linkOpacity !== null
        ? `format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*(${linkOpacity})'`
        : opacityKeys
          ? `format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*(${curveExpr(opacityKeys, source.start, source.duration, 'T')})'`
          : source.opacity !== 1
            ? `colorchannelmixer=aa=${num(source.opacity)}`
            : null;
    const chainPrefix = [
      /* Trim to the source's source span first (a seeked input starts at 0, a still loops from 0). */
      firstTrim,
      'format=rgba',
      source.flipH ? 'hflip' : null,
      source.flipV ? 'vflip' : null,
      crop,
      ...fit,
      freeze > 0 ? `tpad=stop_mode=clone:stop_duration=${num(freeze)}` : null,
      ...(speedKeys
        ? [
            'setpts=PTS-STARTPTS',
            `setpts='round((${speedPtsExpr(speedKeys, source.speed, preSrcActual > 0 ? `(T-${num(preSrcActual)})` : 'T')}+${num(source.start)})/TB)'`,
          ]
        : [
            source.speed === 1
              ? `setpts=PTS-STARTPTS+round(${num(source.start - preSecActual)}/TB)`
              : `setpts=round((PTS-STARTPTS)/${num(source.speed)}+${num(source.start - preSecActual)}/TB)`,
          ]),
      blur === null && !speedKeys && source.speed < 1 ? `fps=${num(fps)}` : null,
      blur === null
        ? `tpad=stop_mode=clone:stop_duration=${num(freeze + tailPad)}`
        : `fps=${num(fps * blur.upsample)}`,
      blur === null
        ? null
        : `tpad=stop_mode=clone:stop_duration=${num(Math.max(blur.tailSec + 0.1, freeze + tailPad))}`,
      gradeChain(source, clipColor),
    ];
    /* Dip to white / black: the stage paints the incoming source with a tint that ramps to full at
       the midpoint and back (2p then 2(1-p)). ffmpeg's xfade fadewhite/fadeblack dips from the
       previous source asymmetrically, so these two are drawn as a tint copy of the incoming source
       whose alpha ramps 0 -> 1 -> 0 and is overlaid on the source, matching the stage frame for
       frame. */
    const dipWhite = incoming !== null && incoming.kind === 'fade-white';
    const dipBlack = incoming !== null && incoming.kind === 'fade-black';
    const xfName = incoming !== null && !dipWhite && !dipBlack ? xfadeNameFor(incoming.kind) : null;
    /* A flash paints the incoming source white (or black) at its first frame and fades the picture in
       over the transition. ffmpeg's fade with `alpha=1` only ramps alpha (and pure black also ramps
       alpha on RGBA), so the white flash is an RGB fade on RGBA and the black flash fades on rgb24
       before alpha is applied again. The legacy `fade` stays an alpha fade to the background. */
    const plainFadeIn =
      incoming !== null && xfName === null && incoming.kind === 'fade'
        ? `fade=t=in:st=${num(source.start)}:d=${num(incoming.duration)}:alpha=1`
        : null;
    const blackFlash =
      incoming !== null && xfName === null && incoming.kind === 'flash-black'
        ? `format=rgb24,fade=t=in:st=${num(source.start)}:d=${num(incoming.duration)}:color=black,format=rgba`
        : null;
    const whiteFlash =
      incoming !== null && xfName === null && (incoming.kind === 'flash' || incoming.kind === 'strobe')
        ? `fade=t=in:st=${num(source.start)}:d=${num(incoming.duration)}:color=white`
        : null;
    const strobeFilter =
      incoming !== null && incoming.kind === 'strobe'
        ? `format=yuv420p,hue=b='if(between(t,${num(source.start - frameEps)},${num(source.start + incoming.duration + frameEps)}),4.5*(0.5+0.5*cos((t-${num(source.start)})/${num(incoming.duration)}*PI*5))*(1-(t-${num(source.start)})/${num(incoming.duration)}),0)',format=rgba`
        : null;
    const glitchFilter =
      incoming !== null && incoming.kind === 'glitch-cut'
        ? `format=gbrp,rgbashift=rh=8:bh=-8:edge=smear:enable='between(t,${num(source.start - frameEps)},${num(source.start + incoming.duration + frameEps)})',format=rgba`
        : null;
    /* A49 edge fill: a full-canvas layer that a camera move slides or shrinks pulls away from
       the frame edge and would expose the background there. The plate grows the finished picture
       with its own reflected/tiled/stretched edges before the per-frame zoom and the overlay
       position (which stays centred on the picture) put it under the move. */
    const edgeMode = source.motionEdge ?? 'none';
    const edgePad =
      edgeMode === 'none' ? { x: 0, y: 0 } : motionEdgePad(source.motion, source.motionStrength, source.scale, source.x, source.y);
    const edgePlate: MotionEdgePlate | null =
      edgeMode !== 'none' && (edgePad.x > 0 || edgePad.y > 0)
        ? {
            edge: edgeMode,
            width: boxW,
            height: boxH,
            padX: Math.ceil(edgePad.x * width),
            padY: Math.ceil(edgePad.y * height),
          }
        : null;
    const chainPreMasks = [selectiveChain(source), invertChain(source)];
    const chainSuffix = [
      barsChain(source),
      blackFlash,
      opacityFilter,
      source.fadeIn > 0 ? `fade=t=in:st=${num(source.start)}:d=${num(source.fadeIn)}:alpha=1` : null,
      source.fadeOut > 0
        ? `fade=t=out:st=${num(source.start + source.duration - source.fadeOut)}:d=${num(source.fadeOut)}:alpha=1`
        : null,
      plainFadeIn,
      whiteFlash,
      strobeFilter,
      glitchFilter,
    ];
    emitVisual(
      `[${input}:v]`,
      `n${index}`,
      chainPrefix,
      source,
      chainPreMasks,
      chainSuffix,
      edgePlate !== null ? `[ovr${index}]` : `[ov${index}]`,
      edgePlate !== null ? null : scaleFilter,
      boxW,
      boxH,
      edgePlate !== null ? null : rotateFilter,
    );
    /* The plate is built at a fixed size (it is what grows the picture), so rotation and the
       per-frame zoom are applied after it, exactly as they are applied last inside the source chain otherwise. */
    if (edgePlate !== null) {
      segments.push(`[ovr${index}]format=rgba[pl${index}a]`);
      let grown = emitMotionEdgePlate(edgePlate, `[pl${index}a]`, `pl${index}`, segments);
      if (rotateFilter !== null) {
        segments.push(`${grown}${rotateFilter}[pl${index}r]`);
        grown = `[pl${index}r]`;
      }
      if (scaleFilter !== null) {
        segments.push(`${grown}format=rgba,${scaleFilter}[pl${index}z]`);
        segments.push(`[pl${index}z]null[ov${index}]`);
      } else {
        segments.push(`${grown}null[ov${index}]`);
      }
    }
    const end = Math.min(source.start + source.duration + freeze, duration);
    const spatial = linkX === null && linkY === null ? spatialPathExprs(xKeys, yKeys, source.start, source.duration, 't') : null;
    const ownXExpr = linkX !== null ? `(${linkX})` : spatial !== null ? `(${spatial.x})` : xKeys ? `(${curveExpr(xKeys, source.start, source.duration, 't')})` : num(source.x);
    const ownYExpr = linkY !== null ? `(${linkY})` : spatial !== null ? `(${spatial.y})` : yKeys ? `(${curveExpr(yKeys, source.start, source.duration, 't')})` : num(source.y);
    const ownXWithMotion = motionDx !== '0' ? `(${ownXExpr}+(${motionDx}))` : ownXExpr;
    const ownYWithMotion = motionDy !== '0' ? `(${ownYExpr}+(${motionDy}))` : ownYExpr;
    let xExpr: string;
    let yExpr: string;
    if (pc.hasParents) {
      const world = pc.center(ownXWithMotion, ownYWithMotion);
      xExpr = `main_w*(${world.x})-overlay_w/2`;
      yExpr = `main_h*(${world.y})-overlay_h/2`;
    } else {
      xExpr =
        linkX !== null
          ? `main_w*(${linkX})-overlay_w/2`
          : spatial !== null
            ? `main_w*(${spatial.x})-overlay_w/2`
            : xKeys
              ? `main_w*(${curveExpr(xKeys, source.start, source.duration, 't')})-overlay_w/2`
              : `main_w*${num(source.x)}-overlay_w/2`;
      yExpr =
        linkY !== null
          ? `main_h*(${linkY})-overlay_h/2`
          : spatial !== null
            ? `main_h*(${spatial.y})-overlay_h/2`
            : yKeys
              ? `main_h*(${curveExpr(yKeys, source.start, source.duration, 't')})-overlay_h/2`
              : `main_h*${num(source.y)}-overlay_h/2`;
      if (motionDx !== '0') xExpr += `+main_w*(${motionDx})`;
      if (motionDy !== '0') yExpr += `+main_h*(${motionDy})`;
    }
    if (incoming?.kind === 'slide') {
      xExpr += `+(1-(t-${num(source.start)})/${num(incoming.duration)})*main_w`;
    } else if (incoming?.kind === 'glitch-cut') {
      const steps = GLITCH_CUT_STEPS;
      const d = incoming.duration;
      let jExpr = '0';
      for (let si = steps.length - 1; si >= 0; si -= 1) {
        jExpr = `if(lt(t-${num(source.start)},${num(((si + 1) / steps.length) * d)}),${num(steps[si]!)},${jExpr})`;
      }
      xExpr += `+if(lt(t-${num(source.start)},${num(d)}),main_w*(${jExpr}),0)`;
    }
    /* A48: place the clip's picture on a transparent canvas at sub-frame positions, average the
       shutter window with tmix and return to the output rate as a full-canvas layer. */
    let ovLabel = `[ov${index}]`;
    let placedX = xExpr;
    let placedY = yExpr;
    if (blur !== null) {
      const sub = fps * blur.upsample;
      const canvasStart = source.start - preSecActual;
      const canvasEnd = end + blur.tailSec;
      const canvasDur = Math.max(0.01, canvasEnd - canvasStart);
      /* Align the tmix output grid with the film's frame grid: the shift is rounded to a whole
         sub-frame so the selected frames land exactly on k / fps. */
      const offset = Math.round((blur.shiftSec - canvasStart) * sub);
      const shiftSec = canvasStart + offset / sub;
      const firstJ = ((offset % blur.upsample) + blur.upsample) % blur.upsample;
      const firstPts = (firstJ - offset) / sub;
      segments.push(
        `color=c=black@0:s=${width}x${height}:r=${num(sub)}:d=${num(canvasDur)},format=rgba,setpts=PTS+${num(canvasStart)}/TB[mbc${index}]`,
      );
      segments.push(`[mbc${index}][ov${index}]overlay=x='${xExpr}':y='${yExpr}':eof_action=pass,format=rgba[mbp${index}]`);
      segments.push(
        `[mbp${index}]setpts=PTS-${num(shiftSec)}/TB,tmix=frames=${blur.frames}:weights='${blur.weights.join(' ')}',select='eq(mod(n-${offset},${blur.upsample}),0)',setpts=PTS-STARTPTS+${num(firstPts)}/TB,format=rgba[mb${index}]`,
      );
      ovLabel = `[mb${index}]`;
      placedX = '0';
      placedY = '0';
    }
    /* Track matte: the target is laid out on a transparent full canvas at its own x/y, then its
       alpha is multiplied by the matte layer's alpha or luma (inverted variants included) in
       canvas space, and the masked full-canvas picture is what the overlay/transition draws. */
    let layerLabel = ovLabel;
    let layerX = placedX;
    let layerY = placedY;
    const matte = source.matte;
    const matteIdx = matte !== null ? matteIndex.get(matte.clipId) : undefined;
    if (matte !== null && matteIdx !== undefined) {
      const mt = `[mt${matteIdx}]`;
      segments.push(`color=c=black@0:s=${width}x${height}:r=${num(fps)}:d=${num(duration)},format=rgba[tb${index}]`);
      segments.push(
        `[tb${index}]${ovLabel}overlay=x='${placedX}':y='${placedY}':enable='between(t,${num(source.start - frameEps)},${num(end - 0.0001)})':eof_action=pass,format=rgba[tf${index}]`,
      );
      const mk = `[mk${index}]`;
      if (matte.mode === 'alpha') {
        segments.push(`${mt}format=rgba,alphaextract${mk}`);
      } else if (matte.mode === 'alpha-inverted') {
        segments.push(`${mt}format=rgba,alphaextract,negate${mk}`);
      } else {
        segments.push(`${mt}format=rgba,split[ml${index}a][ml${index}b]`);
        segments.push(`[ml${index}a]alphaextract[ml${index}a2]`);
        segments.push(`[ml${index}b]format=gray[ml${index}g]`);
        segments.push(
          `[ml${index}g][ml${index}a2]blend=all_expr='A*B/255'${matte.mode === 'luma-inverted' ? `,negate${mk}` : mk}`,
        );
      }
      segments.push(`[tf${index}]format=rgba,split[ta${index}][tb2${index}]`);
      segments.push(`[ta${index}]alphaextract[taa${index}]`);
      segments.push(`[taa${index}]${mk}blend=all_expr='A*B/255'[ta2${index}]`);
      segments.push(`[tb2${index}][ta2${index}]alphamerge[tm${index}]`);
      layerLabel = `[tm${index}]`;
      layerX = '0';
      layerY = '0';
    }
    /* Subject reveal: the outgoing source's cutout (its own alpha: roto show masks / matte) holds
       at full strength for the first 60% of the window, then fades out over the incoming source. */
    const subjectReveal = outgoing !== null && outgoing.kind === 'subject-reveal' ? outgoing : null;
    if (subjectReveal !== null) {
      const d = subjectReveal.duration;
      const fadeStart = source.start + source.duration + d * 0.6;
      segments.push(`${layerLabel}split[srk${index}][src${index}]`);
      segments.push(`[src${index}]fade=t=out:st=${num(fadeStart)}:d=${num(d * 0.4)}:alpha=1[sr${index}]`);
      subjectCutouts.set(source.id, { label: `[sr${index}]`, x: layerX, y: layerY });
      layerLabel = `[srk${index}]`;
    }
    if (incoming !== null && xfName !== null) {
      const d = incoming.duration;
      const cutEnd = Math.min(source.start + d, end);
      /* Frame timestamps can land a hair under a fractional cut (setpts arithmetic); trim a
         sliver early so both sides of the transition start on the same frame. */
      const xfTrimEps = Math.min(0.001, 0.25 / fps);
      const xfTrimStart = Math.max(0, source.start - xfTrimEps);
      const xW = Math.max(2, Math.trunc(width / 2) * 2);
      const xH = Math.max(2, Math.trunc(height / 2) * 2);
      segments.push(`${target}split[xbga${index}][xbgb${index}]`);
      segments.push(
        `[xbgb${index}]trim=start=${num(xfTrimStart)}:duration=${num(d + xfTrimEps)},setpts=PTS-STARTPTS,fps=${num(fps)},tpad=stop_mode=clone:stop_duration=0.1,scale=${xW}:${xH}:force_original_aspect_ratio=decrease,pad=${xW}:${xH}:(ow-iw)/2:(oh-ih)/2:color=0x${project.background.slice(1)},setsar=1,format=yuv420p[xprev${index}]`,
      );
      segments.push(`${layerLabel}split[xova${index}][xovb${index}]`);
      segments.push(
        `[xova${index}]trim=start=${num(xfTrimStart)}:duration=${num(d + xfTrimEps)},setpts=PTS-STARTPTS,fps=${num(fps)},tpad=stop_mode=clone:stop_duration=0.1,scale=${xW}:${xH}:force_original_aspect_ratio=decrease,pad=${xW}:${xH}:(ow-iw)/2:(oh-ih)/2:color=0x${project.background.slice(1)},setsar=1,format=yuv420p[xnext${index}]`,
      );
      segments.push(
        `[xprev${index}][xnext${index}]xfade=transition=${xfName}:duration=${num(d)}:offset=0,setpts=PTS-STARTPTS+round(${num(source.start)}/TB),format=rgba[xwin${index}]`,
      );
      segments.push(
        `[xbga${index}][xwin${index}]overlay=x=0:y=0:enable='gte(t,${num(source.start - frameEps)})*lt(t,${num(cutEnd + frameEps)})':eof_action=pass[xmid${index}]`,
      );
      segments.push(
        `[xmid${index}][xovb${index}]overlay=x='${layerX}':y='${layerY}':enable='gte(t,${num(cutEnd - frameEps)})*lte(t,${num(end - 0.0001)})':eof_action=pass[b${index}]`,
      );
    } else {
      let ovRef = layerLabel;
      if ((dipWhite || dipBlack) && incoming !== null) {
        const d = incoming.duration;
        const hi = dipWhite ? 255 : 0;
        segments.push(`${layerLabel}split[dipa${index}][dipb${index}]`);
        segments.push(
          `[dipb${index}]lutrgb=r=${hi}:g=${hi}:b=${hi},fade=t=in:st=${num(source.start)}:d=${num(d / 2)}:alpha=1,fade=t=out:st=${num(source.start + d / 2)}:d=${num(d / 2)}:alpha=1[dipw${index}]`,
        );
        segments.push(
          `[dipa${index}][dipw${index}]overlay=x=0:y=0:enable='between(t,${num(source.start - frameEps)},${num(source.start + d + frameEps)})':eof_action=pass[dip${index}]`,
        );
        ovRef = `[dip${index}]`;
      }
      segments.push(
        `${target}${ovRef}overlay=x='${layerX}':y='${layerY}':enable='between(t,${num(source.start - frameEps)},${num(end - 0.0001)})':eof_action=pass[b${index}]`,
      );
    }
    let result = `[b${index}]`;
    if (incoming?.kind === 'subject-reveal' && cut?.previous) {
      const cutout = subjectCutouts.get(cut.previous.id);
      if (cutout) {
        const d = incoming.duration;
        segments.push(
          `${result}${cutout.label}overlay=x='${cutout.x}':y='${cutout.y}':enable='between(t,${num(source.start - frameEps)},${num(source.start + d + frameEps)})':eof_action=pass[bsr${index}]`,
        );
        result = `[bsr${index}]`;
      }
    }
    if (!inGroup) {
      base = result;
      return;
    }
    groupCanvas.set(group.id, result);
    if (groupPositions[groupPositions.length - 1] !== position) return;
    /* Last member of the group in draw order: run the group-level effect once over the composite
       and lay the finished group picture onto the film at the topmost member's z-position. */
    const gSpan = sourceGroupSpans.get(group.id)!;
    const gclip = groupClip(group, gSpan);
    const gtag = `ge${startIndex}_${groupGi}`;
    const gFilm = graphStart === 0 ? 'T' : `(T+${num(graphStart)})`;
    const gOpacityLink = linkTargetExpr({ kind: 'group', groupId: group.id, property: 'opacity' }, gFilm, 0);
    const gOpacity =
      gOpacityLink !== null
        ? `format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*(${gOpacityLink})'`
        : groupOpacityFilter(group, gSpan, gFilm);
    /* The group canvas is transparent wherever no member clip draws. Grade effects such as glow
       and vignette work in opaque colour spaces, so the canvas alpha is extracted before the
       grade chain and merged back after it: a graded group stays transparent outside its members
       instead of blacking out the film. The overlay is also limited to the group's span. */
    const gPre = `[gpre${gtag}]`;
    const gAlpha = `[ga${gtag}]`;
    segments.push(`${result}format=rgba,split${gPre}${gAlpha}`);
    segments.push(`${gAlpha}alphaextract[gax${gtag}]`);
    emitVisual(
      gPre,
      gtag,
      ['format=rgba', gradeChain(gclip, compositeColor)],
      gclip,
      [selectiveChain(gclip), invertChain(gclip)],
      [],
      `[go${gtag}]`,
      null,
      width,
      height,
    );
    segments.push(`[go${gtag}]format=rgba[goa${gtag}]`);
    segments.push(`[goa${gtag}][gax${gtag}]alphamerge[gom${gtag}]`);
    /* Group opacity multiplies the restored canvas alpha, so it runs after the alpha merge. */
    const gMerged = gOpacity === null ? `[gom${gtag}]` : `[gop${gtag}]`;
    if (gOpacity !== null) segments.push(`[gom${gtag}]${gOpacity}[gop${gtag}]`);
    segments.push(
      `${base}${gMerged}overlay=x=0:y=0:enable='between(t,${num(gSpan.start - graphStart - frameEps)},${num(gSpan.end - graphStart - 0.0001)})':eof_action=pass[gout${index}]`,
    );
    base = `[gout${index}]`;
  });
  }

  /* One colour document and one silhouette (alpha mask) document per non-normal text blend mode.
     The colour document is drawn on black, blended over the picture, then masked back by the
     silhouette so only the glyphs themselves change. */
  const captionsTag = opts.captionsTag ?? '';
  const blendDocs = [...captionBlends]
    .filter((mode): mode is Exclude<TextBlend, 'normal'> => mode !== 'normal')
    .map((mode) => {
      const colourPath = join(opts.projectDir, '.xuemint', `captions-${mode}${captionsTag}.ass`);
      const maskPath = join(opts.projectDir, '.xuemint', `captions-${mode}-mask${captionsTag}.ass`);
      return {
        mode,
        colourPath,
        maskPath,
        colourText: captionsToAss(project, { width, height, blend: mode, projectDir: opts.projectDir }),
        maskText: captionsToAss(project, { width, height, blend: mode, silhouette: true, projectDir: opts.projectDir }),
      };
    });

  let videoLabel = '[vout]';
  if (!audioOnly) {
    const under = visual.filter((item) => !item.clip.aboveText);
    const over = visual.filter((item) => item.clip.aboveText);
    const matteClips = visual.filter((item) => matteSources.has(item.clip.id));
    matteClips.forEach((item, mi) => {
      matteIndex.set(item.clip.id, mi);
      emitMatteSource(item.clip, mi);
    });
    drawVisuals(under, 0);

    /* Captions are a separate document: libass shapes Arabic and treats a bare % as text. */
    const assPath = join(opts.projectDir, '.xuemint', `captions${captionsTag}.ass`);
    if (hasCaptions) {
      /* libass reads bundled fonts from the fonts directory, so text can name a family not installed here. */
      const fontsDir = opts.fontsDir ?? (project.fonts.length > 0 ? join(opts.projectDir, 'fonts') : null);
      const fontDir = fontsDir === null ? '' : `:fontsdir='${ffPath(onDisk(fontsDir))}'`;
      if (captionBlends.has('normal') || blendDocs.length === 0) {
        segments.push(`${base}subtitles='${ffPath(onDisk(assPath))}'${fontDir}[vsub]`);
        base = '[vsub]';
      }
      /* libass renders captions in limited-range YUV; the (val-16)*255/219 lut expands the
         colour and silhouette documents back to full range before blending. */
      const expand = "lutrgb=r='(val-16)*255/219':g='(val-16)*255/219':b='(val-16)*255/219'";
      blendDocs.forEach((doc, index) => {
        segments.push(`${base}format=gbrp,split[blb${index}][blm${index}]`);
        segments.push(
          `color=c=black:s=${width}x${height}:r=${num(fps)}:d=${num(duration)},format=rgba,subtitles='${ffPath(onDisk(doc.colourPath))}'${fontDir},format=gbrp,${expand}[blt${index}]`,
        );
        segments.push(
          `color=c=black:s=${width}x${height}:r=${num(fps)}:d=${num(duration)},format=rgba,subtitles='${ffPath(onDisk(doc.maskPath))}'${fontDir},format=gbrp,${expand}[blk${index}]`,
        );
        segments.push(
          `[blm${index}][blt${index}]blend=all_mode=${TEXT_BLEND_FF[doc.mode]}:shortest=1[blx${index}]`,
        );
        segments.push(`[blb${index}][blx${index}][blk${index}]maskedmerge,format=rgba[vbl${index}]`);
        base = `[vbl${index}]`;
      });
    }
    drawVisuals(over, under.length);
    const video = base;
    if (color === null) {
      if (native) {
        segments.push(opts.alpha === true ? `${video}format=rgba[vout]` : `${video}null[vout]`);
      } else if (opts.alpha === true) {
        segments.push(
          `${video}scale=${outWidth}:${outHeight}:force_original_aspect_ratio=decrease,pad=${outWidth}:${outHeight}:(ow-iw)/2:(oh-ih)/2:color=black@0,format=rgba[vout]`,
        );
      } else {
        segments.push(
          `${video}scale=${outWidth}:${outHeight}:force_original_aspect_ratio=decrease,pad=${outWidth}:${outHeight}:(ow-iw)/2:(oh-ih)/2:color=0x${project.background.slice(1)}[vout]`,
        );
      }
    } else {
      /* Managed colour: the canvas is scaled/padded first, then the working → output transform
         runs (in 32-bit float when float is on) and the graph ends in the output pixel format. */
      const canvas = native
        ? 'null'
        : `scale=${outWidth}:${outHeight}:force_original_aspect_ratio=decrease,pad=${outWidth}:${outHeight}:(ow-iw)/2:(oh-ih)/2:color=${opts.alpha === true ? 'black@0' : `0x${project.background.slice(1)}`}`;
      const pixFmt = opts.pixFmt ?? (opts.alpha === true ? 'rgba' : 'rgb24');
      /* The composite is RGBA (the base plate is RGBA when colour is managed); a blend clip may
         have left it YUV, so pin the RGB family before the transform, in float when float is on. */
      const toRgb = color.float ? 'format=gbrapf32le' : 'format=rgba';
      segments.push(`${video}${canvas},${toRgb},${colorOutputFilter(color)},format=${pixFmt}[vout]`);
    }
    /* Output Module stage: 3:2 pulldown weaving, then the output crop and resize. */
    const stage = exportOutputFilters({
      ...(opts.crop === undefined ? {} : { crop: opts.crop }),
      ...(opts.resize === undefined ? {} : { resize: opts.resize }),
      ...(opts.pulldown === undefined ? {} : { pulldown: opts.pulldown }),
      ...(opts.fields === undefined ? {} : { fields: opts.fields }),
    });
    if (stage.length > 0) {
      segments.push(`[vout]${stage.join(',')}[vstage]`);
      videoLabel = '[vstage]';
    }
  }

  const withAudio = audioOnly || opts.includeAudio !== false;
  if (withAudio) {
    audio.forEach((item, index) => {
    const clip = item.clip;
    /* A video clip's sound rides the clip's own seeked input, so picture and sound share one
       decoder and one timeline. Audio-only assets and stills use the shared asset input. */
    const own = visualInputs.get(clip.id);
    /* A proxy input carries picture only: sound always comes from the original asset. */
    const proxyOwn = own !== undefined && proxyInputs.has(own.index);
    const input = own !== undefined && !proxyOwn ? own.index : ensureInput(compSource(clip));
    const sourceOffset = own !== undefined && !proxyOwn && own.seeked ? 0 : clip.in;
    const cut = cuts.get(clip.id);
    const incoming = incomingTransition(clip, cut);
    const outgoing = outgoingTransition(clip, cut);
    const audioFadeIn = clip.audioFadeIn > 0 ? clip.audioFadeIn : clip.fadeIn;
    const audioFadeOut = clip.audioFadeOut > 0 ? clip.audioFadeOut : clip.fadeOut;
    const fadeIn = Math.max(audioFadeIn, incoming?.duration ?? 0);
    const fadeOut = Math.max(audioFadeOut, outgoing?.duration ?? 0);
    const delay = Math.round(clip.start * 1000);
    const speedKeys = activeKeys(clip.keyframes.speed);
    const span = speedKeys
      ? speedSourceSpan(clip.speed, speedKeys, 0, clip.duration)
      : clip.duration * clip.speed;
    /* Volume keyframes ride the sound over the clip's own clock (local before adelay). */
    const volumeKeys = activeKeys(clip.keyframes.volume);
    const volumeLink = linkTargetExpr(
      { kind: 'clip', clipId: clip.id, property: 'volume' },
      `(t+${num(clip.start + graphStart)})`,
      0,
    );
    const volumePart =
      volumeLink !== null
        ? `volume=volume='${volumeLink}':eval=frame`
        : volumeKeys
          ? `volume=volume='${curveExpr(volumeKeys, 0, clip.duration, 't')}':eval=frame`
          : `volume=${num(clip.volume)}`;
    const eqPart = audioEqChain(clip.eq);
    const eqBandsPart = audioEqBandsChain(clip.eqBands);
    const pitchPart = pitchChain(clip.pitch);
    const preChain = [
      volumePart,
      eqPart === '' ? null : eqPart,
      eqBandsPart === '' ? null : eqBandsPart,
      pitchPart === '' ? null : pitchPart,
    ]
      .filter((part): part is string => part !== null)
      .join(',');
    const reverbPart = reverbChain(clip.reverb);
    const compressorPart = compressorChain(clip.compressor);
    const postChain = [
      reverbPart === '' ? null : reverbPart,
      compressorPart === '' ? null : compressorPart,
      fadeOut > 0 ? `afade=t=out:st=${num(Math.max(clip.duration - fadeOut, 0))}:d=${num(fadeOut)}` : null,
      fadeIn > 0 ? `afade=t=in:st=0:d=${num(fadeIn)}` : null,
      `adelay=${delay}|${delay}`,
    ]
      .filter((part): part is string => part !== null)
      .join(',');
    /* Volume, EQ and pitch run before the multiband split; reverb, compressor, fades and the
       delay run after the bands are summed back. */
    const finishAudio = (source: string): void => {
      if (isNeutralMultiband(clip.multiband)) {
        segments.push(`${source}${preChain},${postChain}[a${index}]`);
        return;
      }
      const mb = multibandSegments(index, `${source}${preChain}`, clip.multiband!);
      segments.push(...mb.segments);
      segments.push(`${mb.label}${postChain}[a${index}]`);
    };
    if (speedKeys) {
      /* A ramp has no single tempo: cut the span into pieces, retime each by its average speed
         and join them end to end. The pieces still come from the original audio input. */
      const chunks = speedAudioChunks(speedKeys, clip.speed, clip.duration);
      if (chunks.length > 1) {
        const outputs = chunks.map((_, ci) => `[sa${index}_${ci}]`).join('');
        segments.push(`[${input}:a]asplit=${chunks.length}${outputs}`);
      }
      chunks.forEach((chunk, ci) => {
        const tempo = atempoChain(chunk.rate);
        const sub = [
          `atrim=start=${num(sourceOffset + chunk.sFrom)}:end=${num(sourceOffset + chunk.sTo)}`,
          'asetpts=PTS-STARTPTS',
          tempo === '' ? null : tempo,
        ]
          .filter((part): part is string => part !== null)
          .join(',');
        const source = chunks.length > 1 ? `[sa${index}_${ci}]` : `[${input}:a]`;
        segments.push(`${source}${sub}[ac${index}_${ci}]`);
      });
      if (chunks.length > 1) {
        const labels = chunks.map((_, ci) => `[ac${index}_${ci}]`).join('');
        segments.push(`${labels}concat=n=${chunks.length}:v=0:a=1[acat${index}]`);
        finishAudio(`[acat${index}]`);
      } else {
        finishAudio(`[ac${index}_0]`);
      }
      return;
    }
    const tempo = atempoChain(clip.speed);
    const head = [
      `atrim=start=${num(sourceOffset)}:end=${num(sourceOffset + span)}`,
      'asetpts=PTS-STARTPTS',
      tempo === '' ? null : tempo,
    ]
      .filter((part): part is string => part !== null)
      .join(',');
    finishAudio(`[${input}:a]${head},`);
    });

    /* Ducking: clips that name another track as their trigger. The trigger track's audible
       clips are mixed into a key signal; a sidechain compressor drops the target sound while
       that key plays. A trigger track with no audible clips leaves its targets untouched. */
    const trackHasAudio = new Set(audio.map((item) => item.trackId));
    const duckTargets = audio
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => {
        const duck = item.clip.duck;
        if (duck === null || duck.amount <= 0) return false;
        const trigger = duck.by;
        return (
          trigger !== item.trackId &&
          trackHasAudio.has(trigger) &&
          project.tracks.some((track) => track.id === trigger && !track.hidden && !track.muted)
        );
      })
      .map(({ item, index }) => ({ index, trigger: item.clip.duck!.by }));

    const mainLabels = audio.map((_, index) => `[a${index}]`);
    if (duckTargets.length > 0) {
      /* A clip that feeds a key is split before its own ducking, so a track can be both key and target. */
      const keySources = new Set<number>();
      for (const target of duckTargets) {
        audio.forEach((item, index) => {
          if (item.trackId === target.trigger) keySources.add(index);
        });
      }
      for (const index of keySources) {
        segments.push(`[a${index}]asplit=2[am${index}][ks${index}]`);
        mainLabels[index] = `[am${index}]`;
      }
      const byTrigger = new Map<string, number[]>();
      for (const target of duckTargets) {
        const list = byTrigger.get(target.trigger) ?? [];
        list.push(target.index);
        byTrigger.set(target.trigger, list);
      }
      const targetKey = new Map<number, string>();
      let serial = 0;
      for (const [trigger, targets] of byTrigger) {
        const sources = audio.flatMap((item, index) => (item.trackId === trigger ? [index] : []));
        const bus = `kbus${serial++}`;
        const mixed =
          sources.length === 1
            ? `[ks${sources[0]}]`
            : `${sources.map((index) => `[ks${index}]`).join('')}amix=inputs=${sources.length}:normalize=0:duration=longest,`;
        /* Pad the key stream from time zero. A sidechain that begins with the first spoken
           clip is not held by sidechaincompress while the music is already running, and the
           duck then disappears on some encoders. Filling the leading gap with silence keeps
           the key on the same clock as the mix. */
        segments.push(
          `${mixed}${DUCK_FORMAT},aresample=48000:async=1:first_pts=0,apad=whole_dur=${num(duration)},atrim=end=${num(duration)}[${bus}]`,
        );
        if (targets.length === 1) {
          targetKey.set(targets[0]!, `[${bus}]`);
        } else {
          const copies = targets.map((_, slot) => `[${bus}_${slot}]`);
          segments.push(`[${bus}]asplit=${targets.length}${copies.join('')}`);
          targets.forEach((index, slot) => targetKey.set(index, copies[slot]!));
        }
      }
      for (const index of [...targetKey.keys()].sort((a, b) => a - b)) {
        const duck = audio[index]!.clip.duck!;
        const linear = 10 ** (duck.threshold / 20);
        const ratio = duckRatio(duck.amount, duck.threshold);
        segments.push(`${mainLabels[index]}${DUCK_FORMAT}[dm${index}]`);
        segments.push(
          `[dm${index}]${targetKey.get(index)}sidechaincompress=threshold=${num(linear)}:ratio=${num(ratio)}:attack=${num(duck.attack)}:release=${num(duck.release)}:detection=rms[ad${index}]`,
        );
        mainLabels[index] = `[ad${index}]`;
      }
    }

    if (audio.length === 1) {
      segments.push(`${mainLabels[0]}apad=whole_dur=${num(duration)},atrim=end=${num(duration)}[aout]`);
    } else if (audio.length > 1) {
      segments.push(`${mainLabels.join('')}amix=inputs=${audio.length}:normalize=0:duration=longest[amix]`);
      segments.push(`[amix]apad=whole_dur=${num(duration)},atrim=end=${num(duration)}[aout]`);
    }
  }
  let audioLabel: string | null = withAudio && audio.length > 0 ? '[aout]' : null;
  /* The chosen output sample rate: the mastering limiter returns to it and a mix that never
     passed the limiter is resampled once at the end when the rate is not the 48 kHz default. */
  const outRate = resolveSampleRate(opts.sampleRate);
  let rateSettled = false;
  const master = opts.master;
  if (audioLabel !== null && master !== undefined) {
    const parts: string[] = [];
    if (master.compressor !== undefined && !isNeutralCompressor(master.compressor)) {
      parts.push(compressorChain(master.compressor));
    }
    if (master.range !== undefined && master.range.ratio !== 1) {
      /* Shape the dynamics on the raw mix before the gain: a fast 5 ms attack and 120 ms release
         follow the music's level without pumping, and the curve is a fixed level transfer. */
      parts.push(`compand=attacks=0.005:decays=0.12:points=${rangePoints(master.range.pivotDb, master.range.ratio)}`);
    }
    if (master.gainDb !== 0) parts.push(`volume=${num(master.gainDb)}dB`);
    if (master.ceiling !== null && master.mode === 'clip') {
      /* A deliberately clipped master: hard-clip at full scale, then trim to the requested >0 dBTP
         ceiling. The clipped waveform's AAC overshoot lands the decoded true peak above 0 dBFS. */
      parts.push('asoftclip=type=hard:threshold=1');
      if (master.ceiling !== 1) parts.push(`volume=${num(Number((20 * Math.log10(master.ceiling)).toFixed(6)))}dB`);
    } else if (master.ceiling !== null) {
      /* Limit in a 4x oversampled domain so the ceiling holds inter-sample peaks, then return
         to the output sample rate. alimiter's 0.1 ms attack and 1 ms release make a fast,
         clip-like envelope that reaches loud targets instead of pumping the mix down. */
      parts.push(
        'aresample=192000',
        `alimiter=limit=${num(master.ceiling)}:attack=0.1:release=1:level=0:latency=1`,
        `aresample=${outRate}`,
      );
      rateSettled = true;
    }
    if (parts.length > 0) {
      segments.push(`${audioLabel}${parts.join(',')}[amaster]`);
      audioLabel = '[amaster]';
    }
  }
  if (audioLabel !== null && !rateSettled && outRate !== 48000) {
    segments.push(`${audioLabel}aresample=${outRate}[arate]`);
    audioLabel = '[arate]';
  }
  const maps =
    audioLabel === null
      ? audioOnly
        ? []
        : ['-map', videoLabel]
      : audioOnly
        ? ['-map', audioLabel]
        : ['-map', videoLabel, '-map', audioLabel];
  return {
    inputs,
    filterComplex: segments.join(';'),
    maps,
    ass:
      !audioOnly && hasCaptions && (captionBlends.has('normal') || blendDocs.length === 0)
        ? captionsToAss(project, { width, height, blend: 'normal', projectDir: opts.projectDir })
        : null,
    assExtras: audioOnly
      ? []
      : blendDocs.flatMap((doc) => [
          { path: doc.colourPath, text: doc.colourText },
          { path: doc.maskPath, text: doc.maskText },
        ]),
    duration,
    width: outWidth,
    height: outHeight,
    fps,
    audioLabel,
    cubes: advancedCubes,
    windowStart: graphStart,
  };
}