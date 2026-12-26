import {
  blendToCss,
  evaluateKeyframes,
  evaluateMotion,
  glitchCutOffset,
  isNeutralAdvancedGrade,
  isNeutralEffects,
  isNeutralRoto,
  MIN_TRANSITION_DURATION,
  motionEdgePad,
  motionUsesRotate,
  resolveGrade,
  resolveTextStyle,
  rotationCoverZoom,
  speedSourceSpan,
  strobeFlashAmount,
  touchingBefore,
  transitionHoldsPrevious,
  type Asset,
  type Clip,
  type ClipText,
  type Grade,
  type Keyframe,
  type MotionEdge,
  type Project,
  type ResolvedTextStyle,
  type Selective,
  type Track,
  type TransitionKind,
} from '@xuemint/schema';
import { vfxPreviewStyle, type VfxCssPreview } from '../library/previews.js';

export type StageCanvas = { width: number; height: number };

export type StageTransition = {
  kind: TransitionKind;
  progress: number;
  slide: number;
  slideY?: number;
  clipPath?: string;
  scaleX?: number;
  scaleY?: number;
};

/** The picture's box inside its layer after crop and fit, in layer pixels. */
export type StageVisual = { left: number; top: number; width: number; height: number };

/**
 * A49 edge fill as the stage previews it: the clip's picture is padded on every side with its
 * own reflected, tiled or stretched edges so a camera move exposes the fill instead of black.
 * `padX`/`padY` are fractions of the picture box's own width/height (the same ratio the renderer
 * builds its plate with).
 */
export type StageEdgeFill = {
  mode: Exclude<MotionEdge, 'none'>;
  padX: number;
  padY: number;
};

/**
 * An active adjustment layer as the stage previews it: CSS-expressible grade/VFX filters
 * plus the pixel ops for the advanced grade, selective colour key and invert.
 */
export type StageAdjustment = {
  clipId: string;
  /* Legacy grade (brightness/contrast/saturation) and VFX CSS filter, without invert. */
  filter: string | null;
  /* Full CSS filter for a CSS-only target (filter plus invert); used on layers and captions. */
  cssFilter: string | null;
  vfx: VfxCssPreview | null;
  tint: string | null;
  tintOpacity: number;
  grade: Grade;
  selective: Selective | null;
  invert: number;
  needsCanvas: boolean;
  aboveText: boolean;
};

export type StageLayer = {
  clipId: string;
  assetId: string;
  kind: 'video' | 'image';
  left: number;
  top: number;
  width: number;
  height: number;
  rotation: number;
  opacity: number;
  blend: Clip['blend'];
  blendCss: string;
  volume: number;
  src: string;
  filter: string | null;
  /* On the pixel canvas: the CSS filter applied while drawing the source (own filter + adjustment chains). */
  canvasFilter: string | null;
  /* Adjustment layers above this one that grade it, in the order they apply. */
  adjustments: StageAdjustment[];
  vfx: VfxCssPreview | null;
  /* The selective colour key and invert, applied on a canvas when `selective` is set. */
  selective: Selective | null;
  invert: number;
  /* The advanced grade (LUT colour maths plus vignette/grain/glow/sharpen/blur). */
  grade: Grade;
  /* Shape masks (rotoscoping) in clip-box fractions; `local` is the clip-local clock in seconds. */
  mask: Clip['mask'];
  local: number;
  /* True when CSS alone cannot draw the clip: grade, colour key or shape masks need the pixel canvas. */
  needsCanvas: boolean;
  tint: string | null;
  tintOpacity: number;
  visual: StageVisual;
  crop: Clip['crop'];
  bars: Clip['bars'];
  masks: Clip['masks'];
  aboveText: boolean;
  flipH: boolean;
  flipV: boolean;
  transition: StageTransition | null;
  frozen: boolean;
  /* A49 motion edge fill plate around the picture box, when the clip asks for one. */
  edgeFill: StageEdgeFill | null;
};

export type StageAudio = {
  clipId: string;
  assetId: string;
  start: number;
  duration: number;
  in: number;
  speed: number;
  volume: number;
  /* Present only when the clip has a speed ramp (speed keyframes). */
  speedKeys?: readonly Keyframe[];
  /* Present only when the clip rides its volume along volume keyframes. */
  volumeKeys?: readonly Keyframe[];
};

export type CaptionCue = {
  clipId: string;
  trackId: string;
  text: string;
  runs: ClipText['runs'];
  align: ClipText['align'];
  style: ResolvedTextStyle;
  start: number;
  duration: number;
  elapsed: number;
  fadeIn: number;
  fadeOut: number;
  scale: number;
  rotation: number;
  opacity: number;
  /* Adjustment layers above the captions (an `aboveText` adjustment layer grades text too). */
  filter: string | null;
};

export type StageModel = { layers: StageLayer[]; captions: CaptionCue[]; adjustments: StageAdjustment[] };

function assetOf(project: Project, id: string | null): Asset | undefined {
  return id === null ? undefined : project.assets.find((asset) => asset.id === id);
}

export function stageAudio(project: Project): StageAudio[] {
  const clips: StageAudio[] = [];
  for (const track of project.tracks) {
    if (track.hidden || track.muted) continue;
    for (const clip of track.clips) {
      const asset = assetOf(project, clip.assetId);
      if (asset?.kind !== 'audio') continue;
      const speedKeys = clip.keyframes.speed;
      const volumeKeys = clip.keyframes.volume;
      clips.push({
        clipId: clip.id,
        assetId: asset.id,
        start: clip.start,
        duration: clip.duration,
        in: clip.in,
        speed: clip.speed,
        volume: clip.volume,
        ...(speedKeys !== undefined && speedKeys.length > 0 ? { speedKeys } : {}),
        ...(volumeKeys !== undefined && volumeKeys.length > 0 ? { volumeKeys } : {}),
      });
    }
  }
  return clips;
}

/** A clip's own text block overrides the track's style field by field, as it does in the renderer. */
export function effectiveCaptionStyle(track: Track, clip: Clip): ResolvedTextStyle {
  return resolveTextStyle(track, clip);
}

function active(clip: Clip, at: number): boolean {
  return at >= clip.start && at < clip.start + clip.duration;
}

/** Seconds into the clip, clamped to its own span so held frames keep the end pose. */
export function localTime(clip: Clip, at: number): number {
  return Math.min(clip.duration, Math.max(0, at - clip.start));
}

/** Source seconds consumed from the clip's trim-in through `local` timeline seconds. */
export function sourceOffset(clip: Clip, local: number): number {
  return speedSourceSpan(clip.speed, clip.keyframes.speed, 0, Math.min(clip.duration, Math.max(0, local)));
}

/** The source time a picture/audio element should show at film time `at`. */
export function sourceTimeAt(clip: Clip, at: number): number {
  return Math.max(0, clip.in + sourceOffset(clip, at - clip.start));
}

/** Total source span the clip plays, as the renderer trims it. */
export function sourceSpan(clip: Clip): number {
  return speedSourceSpan(clip.speed, clip.keyframes.speed, 0, clip.duration);
}

/** Instantaneous speed at film time `at`, for preview playback rate. */
export function speedAt(clip: Clip, at: number): number {
  return evaluateKeyframes(clip.keyframes.speed, clip.speed, localTime(clip, at));
}

/** Element playback rate, clamped to what browsers support. */
export function playbackRateAt(speed: number): number {
  return Math.min(16, Math.max(0.0625, speed));
}

/** Target source time for a sound clip at film time `at`. */
export function audioTimeAt(sound: StageAudio, at: number): number {
  const local = Math.min(sound.duration, Math.max(0, at - sound.start));
  return Math.max(0, sound.in + speedSourceSpan(sound.speed, sound.speedKeys, 0, local));
}

/** Playback rate for a sound clip at film time `at`. */
export function audioRateAt(sound: StageAudio, at: number): number {
  const local = Math.min(sound.duration, Math.max(0, at - sound.start));
  return playbackRateAt(evaluateKeyframes(sound.speedKeys, sound.speed, local));
}

/** Gain for a sound clip at film time `at`, following volume keyframes when present. */
export function audioVolumeAt(sound: StageAudio, at: number): number {
  const local = Math.min(sound.duration, Math.max(0, at - sound.start));
  return Math.max(0, evaluateKeyframes(sound.volumeKeys, sound.volume, local));
}

/* The stage shows the same fade the film will, so review does not promise a harder cut. */
function opacityAt(clip: Clip, at: number): number {
  const local = at - clip.start;
  let opacity = evaluateKeyframes(clip.keyframes.opacity, clip.opacity, local);
  if (clip.fadeIn > 0 && local < clip.fadeIn) opacity *= Math.max(0, local) / clip.fadeIn;
  const tail = clip.duration - local;
  if (clip.fadeOut > 0 && tail < clip.fadeOut) opacity *= Math.max(0, tail) / clip.fadeOut;
  return Math.min(1, Math.max(0, opacity));
}

function round(value: number): number {
  return Number(value.toFixed(4));
}

/** True when CSS alone cannot draw the clip: the advanced grade or the colour key needs pixels. */
export function needsCanvas(clip: Pick<Clip, 'selective' | 'grade'> & { mask?: Clip['mask'] }): boolean {
  return clip.selective !== null || !isNeutralAdvancedGrade(clip.grade) || !isNeutralRoto(clip.mask);
}

/* CSS and ffmpeg receive the same grade numbers; only the spelling differs. */
function legacyFilter(clip: Clip): string | null {
  const grade = resolveGrade(clip);
  const parts: string[] = [];
  if (grade.brightness !== 0) parts.push(`brightness(${round(1 + grade.brightness)})`);
  if (grade.contrast !== 0) parts.push(`contrast(${round(1 + grade.contrast)})`);
  if (grade.saturation !== 0) parts.push(`saturate(${round(1 + grade.saturation)})`);
  return parts.length === 0 ? null : parts.join(' ');
}

function invertCss(value: number): string | null {
  return value > 0 ? `invert(${round(value)})` : null;
}

function joinFilters(...parts: (string | null | undefined)[]): string | null {
  const kept = parts.filter((part): part is string => part !== null && part !== undefined && part.length > 0);
  return kept.length === 0 ? null : kept.join(' ');
}

function makeAdjustment(clip: Clip): StageAdjustment {
  const tint = tintFor(clip);
  const vfx = isNeutralEffects(clip.effects) ? null : vfxPreviewStyle(clip.effects);
  const filter = joinFilters(legacyFilter(clip), vfx?.filter ?? null);
  return {
    clipId: clip.id,
    filter,
    cssFilter: joinFilters(filter, invertCss(clip.invert)),
    vfx,
    tint: tint.color,
    tintOpacity: tint.opacity,
    grade: clip.grade,
    selective: clip.selective,
    invert: clip.invert,
    needsCanvas: needsCanvas(clip),
    aboveText: clip.aboveText,
  };
}

function tintFor(clip: Clip): { color: string | null; opacity: number } {
  const grade = resolveGrade(clip);
  if (grade.temperature === 0) return { color: null, opacity: 0 };
  return {
    color: grade.temperature > 0 ? '#FF9A3C' : '#4AA3FF',
    opacity: Math.min(0.32, Math.abs(grade.temperature) * 0.25),
  };
}

/**
 * Crop keeps the layer's box and fits the kept picture into it, exactly as the renderer does:
 * the largest uniform scale whose kept area still fits, centred on the kept area.
 */
function visualFor(clip: Clip, width: number, height: number): StageVisual {
  const { left, top, right, bottom } = clip.crop;
  if (left === 0 && top === 0 && right === 0 && bottom === 0) return { left: 0, top: 0, width, height };
  const keptWidth = 1 - left - right;
  const keptHeight = 1 - top - bottom;
  const scale = Math.min(1 / keptWidth, 1 / keptHeight);
  const centreX = ((left + (1 - right)) / 2) * width;
  const centreY = ((top + (1 - bottom)) / 2) * height;
  return {
    left: width / 2 - scale * centreX,
    top: height / 2 - scale * centreY,
    width: width * scale,
    height: height * scale,
  };
}

function transitionAt(
  clip: Clip,
  previous: Clip | null,
  at: number,
): { kind: TransitionKind; progress: number; duration: number; previous: Clip } | null {
  if (!clip.transition || previous === null || previous.text !== null || previous.assetId === null) return null;
  if (Math.abs(previous.start + previous.duration - clip.start) > 0.001) return null;
  const duration = Math.min(clip.transition.duration, clip.duration, previous.duration);
  if (duration < MIN_TRANSITION_DURATION) return null;
  const progress = Math.min(1, Math.max(0, (at - clip.start) / duration));
  return { kind: clip.transition.kind, progress, duration, previous };
}

/**
 * How far the picture has travelled at this moment: the same camera the renderer pretends to
 * have, so the stage and the export stay frame-for-frame. `zoom` multiplies the clip's own
 * scale, `dx`/`dy` shift its centre as a fraction of the canvas, and `rotateDeg` adds to rotation.
 */
export function motionAt(clip: Clip, at: number): { zoom: number; dx: number; dy: number; rotateDeg: number } {
  const span = Math.max(clip.duration * clip.speed, 0.01);
  const progress = Math.min(1, Math.max(0, (at - clip.start) / span));
  return evaluateMotion(clip.motion, clip.motionStrength, progress, at);
}

function makeLayer(
  project: Project,
  canvas: StageCanvas,
  fit: number,
  clip: Clip,
  at: number,
  frozen: boolean,
): StageLayer | null {
  const asset = assetOf(project, clip.assetId);
  if (asset === undefined || (asset.kind !== 'video' && asset.kind !== 'image')) return null;
  const motion = frozen ? { zoom: 1, dx: 0, dy: 0, rotateDeg: 0 } : motionAt(clip, at);
  /* Keyframed fields ride on the clip's own clock; absent tracks fall back to the base field. */
  const local = at - clip.start;
  const scale = evaluateKeyframes(clip.keyframes.scale, clip.scale, local);
  const x = evaluateKeyframes(clip.keyframes.x, clip.x, local);
  const y = evaluateKeyframes(clip.keyframes.y, clip.y, local);
  const rotation = evaluateKeyframes(clip.keyframes.rotation, clip.rotation, local) + motion.rotateDeg;
  /* Rotation motions auto-cover the same way the renderer's motion zoom does, so the stage
     never shows background corners the export fills (or vice versa). */
  const autoCover =
    !frozen && clip.motionStrength > 0 && motionUsesRotate(clip.motion)
      ? rotationCoverZoom(rotation, project.width, project.height, motion.zoom, scale, motion.dx, motion.dy)
      : 1;
  const width = project.width * scale * motion.zoom * autoCover * fit;
  const height = project.height * scale * motion.zoom * autoCover * fit;
  const tint = tintFor(clip);
  const vfx = isNeutralEffects(clip.effects) ? null : vfxPreviewStyle(clip.effects);
  const baseFilter = joinFilters(legacyFilter(clip), vfx?.filter ?? null);
  /* A49: the same measured pad the renderer uses, kept as a fraction of the picture box so the
     preview plate grows by exactly the amount the camera move can uncover. */
  const edgeMode = clip.motionEdge ?? 'none';
  const edgePad =
    edgeMode === 'none'
      ? { x: 0, y: 0 }
      : motionEdgePad(clip.motion, clip.motionStrength, clip.scale, clip.x, clip.y);
  const edgeFill: StageEdgeFill | null =
    edgeMode !== 'none' && (edgePad.x > 0 || edgePad.y > 0)
      ? { mode: edgeMode, padX: edgePad.x / clip.scale, padY: edgePad.y / clip.scale }
      : null;
  return {
    clipId: clip.id,
    assetId: asset.id,
    kind: asset.kind,
    /* The renderer centres the box on x/y of the canvas; the stage does the same. */
    left: canvas.width * x - width / 2 + motion.dx * canvas.width,
    top: canvas.height * y - height / 2 + motion.dy * canvas.height,
    width,
    height,
    rotation,
    opacity: opacityAt(clip, at),
    blend: clip.blend,
    blendCss: blendToCss(clip.blend),
    volume: Math.max(0, evaluateKeyframes(clip.keyframes.volume, clip.volume, local)),
    src: `media/${asset.id}`,
    filter: baseFilter,
    canvasFilter: null,
    adjustments: [],
    vfx,
    selective: clip.selective,
    invert: clip.invert,
    grade: clip.grade,
    mask: clip.mask,
    local,
    needsCanvas: needsCanvas(clip),
    tint: tint.color,
    tintOpacity: tint.opacity,
    visual: visualFor(clip, width, height),
    crop: clip.crop,
    bars: clip.bars,
    masks: clip.masks,
    aboveText: clip.aboveText,
    flipH: clip.flipH,
    flipV: clip.flipV,
    transition: null,
    frozen,
    edgeFill,
  };
}

type StageEntry =
  | { kind: 'layer'; layer: StageLayer }
  | { kind: 'adjustment'; adjustment: StageAdjustment };

/* Fold the adjustment layers above a picture into its own filter chain (CSS only) or canvas pixel
   chain. Mirrors the renderer: adjustments apply in pass order, and an adjustment that needs pixel
   maths pushes every layer it grades onto the canvas with it. */
function chainLayer(layer: StageLayer, chain: StageAdjustment[]): StageLayer {
  if (layer.needsCanvas || chain.some((adjustment) => adjustment.needsCanvas)) {
    return {
      ...layer,
      needsCanvas: true,
      filter: layer.filter,
      canvasFilter: joinFilters(layer.filter, ...chain.map((adjustment) => adjustment.filter)),
      adjustments: chain,
    };
  }
  return {
    ...layer,
    needsCanvas: false,
    filter: joinFilters(
      layer.filter,
      invertCss(layer.invert),
      ...chain.map((adjustment) => adjustment.cssFilter),
    ),
    canvasFilter: null,
    adjustments: chain,
  };
}

/**
 * Pure geometry for one frame. `fit` is the largest scale that puts the whole canvas inside the
 * stage, and `x`/`y` are the clip centre as a fraction of the canvas, exactly like the renderer.
 */
export function stageModel(project: Project, at: number, canvas: StageCanvas): StageModel {
  const fit = Math.min(canvas.width / project.width, canvas.height / project.height);
  const under: StageEntry[] = [];
  const over: StageEntry[] = [];
  const captions: CaptionCue[] = [];
  const builtLayers = new Set<string>();

  for (const track of project.tracks) {
    if (track.hidden) continue;
    const ordered = [...track.clips].sort((a, b) => a.start - b.start);
    /* Clips may overlap on one track, so a transition's left side is found by the cut point. */
    const pictures = ordered.filter(
      (candidate) => candidate.text === null && !candidate.adjustment && candidate.assetId !== null,
    );
    for (const clip of ordered) {
      if (!active(clip, at)) continue;
      if (clip.text !== null) {
        captions.push({
          clipId: clip.id,
          trackId: track.id,
          text: clip.text.value,
          runs: clip.text.runs,
          align: clip.text.align,
          style: effectiveCaptionStyle(track, clip),
          start: clip.start,
          duration: clip.duration,
          elapsed: at - clip.start,
          fadeIn: clip.fadeIn,
          fadeOut: clip.fadeOut,
          scale: clip.scale,
          rotation: clip.rotation,
          opacity: clip.opacity,
          filter: null,
        });
        continue;
      }
      if (track.kind !== 'video') continue;
      const pass = clip.aboveText ? over : under;
      if (clip.adjustment) {
        pass.push({ kind: 'adjustment', adjustment: makeAdjustment(clip) });
        continue;
      }
      const incoming = transitionAt(clip, touchingBefore(pictures, clip), at);
      if (
        incoming !== null &&
        transitionHoldsPrevious(incoming.kind) &&
        incoming.progress < 1 &&
        !builtLayers.has(incoming.previous.id)
      ) {
        const held = makeLayer(
          project,
          canvas,
          fit,
          incoming.previous,
          incoming.previous.start + incoming.previous.duration - 0.001,
          true,
        );
        if (held !== null) {
          builtLayers.add(held.clipId);
          (incoming.previous.aboveText ? over : under).push({ kind: 'layer', layer: held });
        }
      }
      const layer = makeLayer(project, canvas, fit, clip, at, false);
      if (layer === null) continue;
      builtLayers.add(layer.clipId);
      if (incoming !== null) {
        const p = incoming.progress;
        const k = incoming.kind;
        const q = 1 - p;
        const spanW = canvas.width - layer.left + 24;
        const spanH = canvas.height - layer.top + 24;
        const tr: StageTransition = { kind: k, progress: p, slide: 0 };
        if (k === 'slide' || k === 'slide-left' || k === 'smooth-left' || k === 'cover-left') {
          tr.slide = spanW * q;
        } else if (k === 'slide-right' || k === 'smooth-right' || k === 'cover-right') {
          tr.slide = -spanW * q;
        } else if (k === 'slide-up' || k === 'smooth-up') {
          tr.slideY = spanH * q;
        } else if (k === 'slide-down' || k === 'smooth-down') {
          tr.slideY = -spanH * q;
        } else if (k === 'reveal-left') {
          tr.clipPath = `inset(0 0 0 ${q * 100}%)`;
        } else if (k === 'reveal-right') {
          tr.clipPath = `inset(0 ${q * 100}% 0 0)`;
        } else if (k === 'wipe-left' || k === 'slice-hl') {
          tr.clipPath = `inset(0 0 0 ${q * 100}%)`;
        } else if (k === 'wipe-right' || k === 'slice-hr' || k === 'wind-hr') {
          tr.clipPath = `inset(0 ${q * 100}% 0 0)`;
        } else if (k === 'wipe-up' || k === 'slice-vu') {
          tr.clipPath = `inset(${q * 100}% 0 0 0)`;
        } else if (k === 'wipe-down' || k === 'slice-vd') {
          tr.clipPath = `inset(0 0 ${q * 100}% 0)`;
        } else if (k === 'wipe-tl' || k === 'diag-tl') {
          tr.clipPath = `inset(0 ${q * 100}% ${q * 100}% 0)`;
        } else if (k === 'wipe-tr' || k === 'diag-tr') {
          tr.clipPath = `inset(0 0 ${q * 100}% ${q * 100}%)`;
        } else if (k === 'wipe-bl') {
          tr.clipPath = `inset(${q * 100}% ${q * 100}% 0 0)`;
        } else if (k === 'wipe-br') {
          tr.clipPath = `inset(${q * 100}% 0 0 ${q * 100}%)`;
        } else if (k === 'circle-open' || k === 'radial') {
          tr.clipPath = `circle(${Math.max(0.5, p * 75)}% at 50% 50%)`;
        } else if (k === 'circle-close') {
          tr.clipPath = `circle(${Math.max(0.5, (0.35 + p * 0.65) * 75)}% at 50% 50%)`;
        } else if (k === 'rect-crop') {
          const inset = (q * 50).toFixed(2);
          tr.clipPath = `inset(${inset}% ${inset}% ${inset}% ${inset}%)`;
        } else if (k === 'horz-open') {
          tr.clipPath = `inset(0 ${(q * 50).toFixed(2)}% 0 ${(q * 50).toFixed(2)}%)`;
        } else if (k === 'vert-open') {
          tr.clipPath = `inset(${(q * 50).toFixed(2)}% 0 ${(q * 50).toFixed(2)}% 0)`;
        } else if (k === 'zoom-in') {
          tr.scaleX = 0.72 + 0.28 * p;
          tr.scaleY = 0.72 + 0.28 * p;
          layer.opacity *= Math.min(1, p * 1.4);
        } else if (k === 'squeeze-h') {
          tr.scaleX = Math.max(0.08, p);
        } else if (k === 'squeeze-v') {
          tr.scaleY = Math.max(0.08, p);
        } else if (k === 'flash') {
          layer.tint = '#FFFFFF';
          layer.tintOpacity = q;
        } else if (k === 'flash-black') {
          layer.tint = '#000000';
          layer.tintOpacity = q;
        } else if (k === 'strobe') {
          layer.tint = '#FFFFFF';
          layer.tintOpacity = strobeFlashAmount(p);
        } else if (k === 'glitch-cut') {
          tr.slide = glitchCutOffset(p) * canvas.width;
          layer.tint = 'linear-gradient(90deg, rgba(255,30,90,0.5), transparent 50%, rgba(0,220,255,0.5))';
          layer.tintOpacity = q * 0.7;
        } else if (k === 'fade-white') {
          layer.tint = '#FFFFFF';
          layer.tintOpacity = p < 0.5 ? p * 2 : (1 - p) * 2;
        } else if (k === 'fade-black') {
          layer.tint = '#000000';
          layer.tintOpacity = p < 0.5 ? p * 2 : (1 - p) * 2;
        } else {
          layer.opacity *= p;
        }
        layer.transition = tr;
        layer.volume *= p;
      }
      pass.push({ kind: 'layer', layer });
    }
  }

  /* Each pass runs in list order: an adjustment layer grades everything drawn before it in the
     same pass. Under-text adjustments grade only the under layers below them; over-text
     adjustments also grade the complete under pass and every caption. */
  const overAdjustments = over.flatMap((entry) => (entry.kind === 'adjustment' ? [entry.adjustment] : []));
  const underAdjustments = under.flatMap((entry) => (entry.kind === 'adjustment' ? [entry.adjustment] : []));
  const resolvePass = (entries: StageEntry[], trailing: StageAdjustment[]): StageLayer[] => {
    const layers: StageLayer[] = [];
    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index]!;
      if (entry.kind !== 'layer') continue;
      const chain: StageAdjustment[] = [];
      for (let later = index + 1; later < entries.length; later += 1) {
        const next = entries[later]!;
        if (next.kind === 'adjustment') chain.push(next.adjustment);
      }
      chain.push(...trailing);
      layers.push(chainLayer(entry.layer, chain));
    }
    return layers;
  };
  const underLayers = resolvePass(under, overAdjustments);
  const overLayers = resolvePass(over, []);
  const captionFilter = joinFilters(...overAdjustments.map((adjustment) => adjustment.cssFilter));
  const filteredCaptions =
    captionFilter === null ? captions : captions.map((cue) => ({ ...cue, filter: captionFilter }));
  return {
    layers: [...underLayers, ...overLayers],
    captions: filteredCaptions,
    adjustments: [...underAdjustments, ...overAdjustments],
  };
}