import {
  evaluateKeyframes,
  isNeutralAdvancedGrade,
  isNeutralGrade,
  resolveGrade,
  resolveTextStyle,
  speedSourceSpan,
  touchingBefore,
  type Asset,
  type Clip,
  type ClipText,
  type Grade,
  type Keyframe,
  type Project,
  type ResolvedTextStyle,
  type Selective,
  type Track,
  type TransitionKind,
} from '@xuemint/schema';

export type StageCanvas = { width: number; height: number };

export type StageTransition = { kind: TransitionKind; progress: number; slide: number };

/** The picture's box inside its layer after crop and fit, in layer pixels. */
export type StageVisual = { left: number; top: number; width: number; height: number };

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
  volume: number;
  src: string;
  filter: string | null;
  /* The selective colour key and invert, applied on a canvas when `selective` is set. */
  selective: Selective | null;
  invert: number;
  /* The advanced grade (LUT colour maths plus vignette/grain/glow/sharpen/blur). */
  grade: Grade;
  /* True when CSS alone cannot draw the clip: the grade or colour key needs the pixel canvas. */
  needsCanvas: boolean;
  tint: string | null;
  tintOpacity: number;
  visual: StageVisual;
  crop: Clip['crop'];
  bars: Clip['bars'];
  aboveText: boolean;
  flipH: boolean;
  flipV: boolean;
  transition: StageTransition | null;
  frozen: boolean;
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
};

export type StageModel = { layers: StageLayer[]; captions: CaptionCue[] };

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
export function needsCanvas(clip: Pick<Clip, 'selective' | 'grade'>): boolean {
  return clip.selective !== null || !isNeutralAdvancedGrade(clip.grade);
}

/* CSS and ffmpeg receive the same grade numbers; only the spelling differs. */
function filterFor(clip: Clip): string | null {
  const grade = resolveGrade(clip);
  const parts: string[] = [];
  if (grade.brightness !== 0) parts.push(`brightness(${round(1 + grade.brightness)})`);
  if (grade.contrast !== 0) parts.push(`contrast(${round(1 + grade.contrast)})`);
  if (grade.saturation !== 0) parts.push(`saturate(${round(1 + grade.saturation)})`);
  /* On the canvas path the pixels are edited in order: legacy grade, advanced grade, key, invert. */
  if (!needsCanvas(clip) && clip.invert > 0) parts.push(`invert(${round(clip.invert)})`);
  return parts.length === 0 ? null : parts.join(' ');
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
  if (duration < 0.1) return null;
  const progress = Math.min(1, Math.max(0, (at - clip.start) / duration));
  return { kind: clip.transition.kind, progress, duration, previous };
}

/**
 * How far the picture has travelled at this moment: the same camera the renderer pretends to
 * have, so the stage and the export stay frame-for-frame. `zoom` multiplies the clip's own
 * scale and `dx`/`dy` shift its centre as a fraction of the canvas.
 */
export function motionAt(clip: Clip, at: number): { zoom: number; dx: number; dy: number } {
  const span = Math.max(clip.duration * clip.speed, 0.01);
  const progress = Math.min(1, Math.max(0, (at - clip.start) / span));
  const strength = clip.motionStrength;
  switch (clip.motion) {
    case 'zoom-in':
      return { zoom: 1 + 0.1 * strength * progress, dx: 0, dy: 0 };
    case 'zoom-out':
      return { zoom: 1 + 0.1 * strength * (1 - progress), dx: 0, dy: 0 };
    case 'pan-left':
      return { zoom: 1, dx: -0.06 * strength * progress, dy: 0 };
    case 'pan-right':
      return { zoom: 1, dx: 0.06 * strength * progress, dy: 0 };
    case 'pan-up':
      return { zoom: 1, dx: 0, dy: -0.06 * strength * progress };
    case 'pan-down':
      return { zoom: 1, dx: 0, dy: 0.06 * strength * progress };
    case 'shake':
      return {
        zoom: 1,
        dx: 0.008 * strength * (Math.sin(at * 7.3) + 0.6 * Math.sin(at * 13.7)),
        dy: 0.008 * strength * (Math.cos(at * 8.1) + 0.6 * Math.sin(at * 11.3)),
      };
    default:
      return { zoom: 1, dx: 0, dy: 0 };
  }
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
  const motion = frozen ? { zoom: 1, dx: 0, dy: 0 } : motionAt(clip, at);
  /* Keyframed fields ride on the clip's own clock; absent tracks fall back to the base field. */
  const local = at - clip.start;
  const scale = evaluateKeyframes(clip.keyframes.scale, clip.scale, local);
  const x = evaluateKeyframes(clip.keyframes.x, clip.x, local);
  const y = evaluateKeyframes(clip.keyframes.y, clip.y, local);
  const rotation = evaluateKeyframes(clip.keyframes.rotation, clip.rotation, local);
  const width = project.width * scale * motion.zoom * fit;
  const height = project.height * scale * motion.zoom * fit;
  const tint = tintFor(clip);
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
    volume: Math.max(0, evaluateKeyframes(clip.keyframes.volume, clip.volume, local)),
    src: `media/${asset.id}`,
    filter: filterFor(clip),
    selective: clip.selective,
    invert: clip.invert,
    grade: clip.grade,
    needsCanvas: needsCanvas(clip),
    tint: tint.color,
    tintOpacity: tint.opacity,
    visual: visualFor(clip, width, height),
    crop: clip.crop,
    bars: clip.bars,
    aboveText: clip.aboveText,
    flipH: clip.flipH,
    flipV: clip.flipV,
    transition: null,
    frozen,
  };
}

/**
 * Pure geometry for one frame. `fit` is the largest scale that puts the whole canvas inside the
 * stage, and `x`/`y` are the clip centre as a fraction of the canvas, exactly like the renderer.
 */
export function stageModel(project: Project, at: number, canvas: StageCanvas): StageModel {
  const fit = Math.min(canvas.width / project.width, canvas.height / project.height);
  const layers: StageLayer[] = [];
  const captions: CaptionCue[] = [];

  for (const track of project.tracks) {
    if (track.hidden) continue;
    const ordered = [...track.clips].sort((a, b) => a.start - b.start);
    /* Clips may overlap on one track, so a transition's left side is found by the cut point. */
    const pictures = ordered.filter((candidate) => candidate.text === null && candidate.assetId !== null);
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
        });
        continue;
      }
      if (track.kind !== 'video') continue;
      const incoming = transitionAt(clip, touchingBefore(pictures, clip), at);
      if (
        incoming !== null &&
        incoming.kind !== 'fade' &&
        incoming.kind !== 'flash' &&
        incoming.progress < 1 &&
        !layers.some((layer) => layer.clipId === incoming.previous.id)
      ) {
        const held = makeLayer(
          project,
          canvas,
          fit,
          incoming.previous,
          incoming.previous.start + incoming.previous.duration - 0.001,
          true,
        );
        if (held !== null) layers.push(held);
      }
      const layer = makeLayer(project, canvas, fit, clip, at, false);
      if (layer === null) continue;
      if (incoming !== null) {
        layer.transition = {
          kind: incoming.kind,
          progress: incoming.progress,
          slide: incoming.kind === 'slide' ? (canvas.width - layer.left + 24) * (1 - incoming.progress) : 0,
        };
        if (incoming.kind === 'flash') {
          /* A flash covers the cut in white and clears to the picture, as the renderer fades it. */
          layer.tint = '#FFFFFF';
          layer.tintOpacity = 1 - incoming.progress;
        } else if (incoming.kind !== 'slide') {
          layer.opacity *= incoming.progress;
        }
        layer.volume *= incoming.progress;
      }
      layers.push(layer);
    }
  }
  return { layers, captions };
}