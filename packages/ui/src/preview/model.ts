import {
  MAX_COMP_DEPTH,
  blendToCss,
  cameraAt,
  cameraMoved,
  clipHasOwn3d,
  dofBlurPx,
  layerHomography,
  mat3Apply,
  mat3Invert,
  mat3Multiply,
  projectWorld,
  compDuration,
  applyTemplateValues,
  evaluateKeyframes,
  evaluateMotion,
  findComp,
  glitchCutOffset,
  groupOf,
  groupOpacityAt,
  groupSpan,
  groupTransformAt,
  isNeutralAdvancedGrade,
  isNeutralBars,
  isNeutralEffects,
  isNeutralRoto,
  isNeutralWarp,
  linkValueAt,
  matteSourceIds,
  modelFormatOf,
  MIN_TRANSITION_DURATION,
  motionEdgePad,
  motionUsesRotate,
  parentChain,
  resolveGrade,
  resolveParentTransform,
  resolveTextStyle,
  rotationCoverZoom,
  speedSourceSpan,
  stabilizeAt,
  strobeFlashAmount,
  subjectRotoMask,
  subjectRevealAmount,
  templateOfComp,
  touchingBefore,
  transitionHoldsPrevious,
  type Asset,
  type Clip,
  type ClipText,
  type Composition,
  type Grade,
  type GradeSource,
  type Keyframe,
  type LayerGroup,
  type LayerTransform,
  type Mat3,
  type MatteMode,
  type ModelFormat,
  type ModelLayer,
  type MotionEdge,
  type ParticleLayer,
  type Project,
  type ResolvedTextStyle,
  type Selective,
  type ShapeLayer,
  type Track,
  type WaveformLayer,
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

/** How a layer that came from inside a composition maps film time to its own source time. */
export type CompTiming = {
  innerClipId: string;
  entrance: number;
  timeAt: (at: number) => number;
  rateAt: (at: number) => number;
};

/** A track matte as the stage previews it: the mode and the matte layer at this moment. */
export type StageMatte = {
  mode: MatteMode;
  /* The matte layer at this moment, or null when it is hidden or not active (the target is hidden). */
  source: StageLayer | null;
};

/** A 2.5D projection as the stage previews it: box-to-canvas homography, blur and light glows. */
export type StageScene3d = {
  /* 3×3 homography from the layer element's local pixels to stage pixels. */
  matrix: Mat3;
  /* Depth-of-field blur radius in stage pixels. */
  blur: number;
  /* Point lights as screen-blended radial glows in box fractions. */
  lights: { x: number; y: number; radius: number; color: string; strength: number }[];
};

export type StageLayer = {
  clipId: string;
  assetId: string;
  kind: 'video' | 'image' | 'shape' | 'model' | 'particles' | 'waveform';
  /* The clip's vector shape layer (A31); null for media clips. */
  shape: ShapeLayer | null;
  /* The clip's 3D model layer (A34); null for media clips. */
  model: ModelLayer | null;
  /* The clip's particle layer (A35); null for media clips. */
  particles: ParticleLayer | null;
  /* The clip's audio-reactive waveform layer (BP8); null for other clips. */
  waveform: WaveformLayer | null;
  /* The model file format named by the asset path; null for non-model clips. */
  modelFormat: ModelFormat | null;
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
  /* A38 subject isolation outline as a polygon roto mask, drawn after the clip's own shape masks. */
  subjectMask: Clip['mask'][number] | null;
  /* A40 control-point warp (puppet pins, control mesh, liquify strokes) applied to the picture. */
  warp: Clip['warp'];
  local: number;
  /* Clip start on the film timeline in seconds, so waveform layers can sample film-time audio. */
  start: number;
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
  /* Set when this layer comes from inside a composition: the comp clip on the timeline it belongs to. */
  compClipId?: string;
  /* Set when this layer comes from inside a composition: its source timing through the comp. */
  comp?: CompTiming;
  /* Track matte on this layer: the matte layer's alpha or luma masks it on the pixel canvas. */
  matte: StageMatte | null;
  /* 2.5D projection when the camera projects this layer; null keeps the flat 2D placement. */
  scene3d: StageScene3d | null;
  /* A37 rolling-shutter shear in degrees (CSS skewX), 0 when the clip is not stabilised. */
  skew: number;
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

/** Captions drawn inside a composition, positioned over the comp clip's box on the stage. */
export type CompCaptionGroup = {
  compClipId: string;
  box: {
    left: number;
    top: number;
    width: number;
    height: number;
    rotation: number;
    opacity: number;
    clipPath?: string;
  };
  cues: CaptionCue[];
};

/** A null object drawn on the stage as a controller box centred on its world position. */
export type StageController = {
  clipId: string;
  left: number;
  top: number;
  width: number;
  height: number;
  rotation: number;
};

export type StageModel = {
  layers: StageLayer[];
  captions: CaptionCue[];
  adjustments: StageAdjustment[];
  compCaptions: CompCaptionGroup[];
  /* Matte layers the stage keeps mounted and synced (hidden from the picture) for the layers above. */
  matteLayers: StageLayer[];
  /* Null object controllers: invisible layers drawn as a crosshair box the person can drag. */
  controllers: StageController[];
};

export type StageVisualEntry = { clipId: string; assetId: string; kind: 'video' | 'image' | 'shape' | 'model' | 'particles' | 'waveform'; aboveText: boolean };

function assetOf(project: Project, id: string | null): Asset | undefined {
  return id === null ? undefined : project.assets.find((asset) => asset.id === id);
}

/** The comp a clip plays: its template's exposed values applied to this instance only. */
function compFor(project: Project, clip: Clip): Composition | undefined {
  if (clip.compId == null) return undefined;
  const comp = findComp(project, clip.compId);
  if (comp === undefined) return undefined;
  const template = templateOfComp(project, clip.compId);
  return template === undefined ? comp : applyTemplateValues(comp, template, clip.templateValues);
}

/**
 * Every picture element the stage keeps mounted for the film, including the clips inside
 * compositions (their ids are `<compClipId>/<innerClipId>` so they never collide with the film).
 */
export function stageVisuals(project: Project): StageVisualEntry[] {
  const list: StageVisualEntry[] = [];
  const visit = (tracks: Track[], prefix: string, depth: number, aboveText: boolean): void => {
    for (const track of tracks) {
      if (track.kind !== 'video' || track.hidden) continue;
      for (const clip of [...track.clips].sort((a, b) => a.start - b.start)) {
        if (clip.text !== null) continue;
        if (clip.compId != null) {
          if (depth >= MAX_COMP_DEPTH) continue;
          const comp = compFor(project, clip);
          if (comp !== undefined) visit(comp.tracks, `${prefix}${clip.id}/`, depth + 1, aboveText || clip.aboveText);
          continue;
        }
        if (clip.shape !== null) {
          list.push({ clipId: `${prefix}${clip.id}`, assetId: '', kind: 'shape', aboveText: aboveText || clip.aboveText });
          continue;
        }
        if (clip.model !== null) {
          list.push({ clipId: `${prefix}${clip.id}`, assetId: clip.assetId ?? '', kind: 'model', aboveText: aboveText || clip.aboveText });
          continue;
        }
        if (clip.particles !== null) {
          list.push({ clipId: `${prefix}${clip.id}`, assetId: '', kind: 'particles', aboveText: aboveText || clip.aboveText });
          continue;
        }
        if (clip.waveform !== null) {
          list.push({ clipId: `${prefix}${clip.id}`, assetId: '', kind: 'waveform', aboveText: aboveText || clip.aboveText });
          continue;
        }
        const asset = assetOf(project, clip.assetId);
        if (asset === undefined || (asset.kind !== 'video' && asset.kind !== 'image')) continue;
        list.push({ clipId: `${prefix}${clip.id}`, assetId: asset.id, kind: asset.kind, aboveText: aboveText || clip.aboveText });
      }
    }
  };
  visit(project.tracks, '', 0, false);
  return list;
}

export function stageAudio(project: Project): StageAudio[] {
  const clips: StageAudio[] = [];
  type Offset = { start: number; in: number; speed: number; volume: number };
  const visit = (tracks: Track[], offset: Offset | null, depth: number, prefix: string): void => {
    for (const track of tracks) {
      if (track.hidden || track.muted) continue;
      for (const clip of track.clips) {
        if (clip.compId != null) {
          if (depth >= MAX_COMP_DEPTH) continue;
          const comp = compFor(project, clip);
          if (comp === undefined) continue;
          const speed = (offset?.speed ?? 1) * clip.speed;
          const start = offset === null ? clip.start : offset.start + (clip.start - offset.in) / offset.speed;
          visit(
            comp.tracks,
            { start, in: clip.in, speed, volume: (offset?.volume ?? 1) * clip.volume },
            depth + 1,
            `${prefix}${clip.id}/`,
          );
          continue;
        }
        const asset = assetOf(project, clip.assetId);
        if (asset?.kind !== 'audio') continue;
        const speedKeys = clip.keyframes.speed;
        const volumeKeys = clip.keyframes.volume;
        const start = offset === null ? clip.start : offset.start + (clip.start - offset.in) / offset.speed;
        const duration = offset === null ? clip.duration : clip.duration / offset.speed;
        const speed = offset === null ? clip.speed : clip.speed * offset.speed;
        const volume = offset === null ? clip.volume : clip.volume * offset.volume;
        clips.push({
          clipId: `${prefix}${clip.id}`,
          assetId: asset.id,
          start,
          duration,
          in: clip.in,
          speed,
          volume,
          ...(offset === null && speedKeys !== undefined && speedKeys.length > 0 ? { speedKeys } : {}),
          ...(offset === null && volumeKeys !== undefined && volumeKeys.length > 0 ? { volumeKeys } : {}),
        });
      }
    }
  };
  visit(project.tracks, null, 0, '');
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

/** Gain for a sound clip at film time `at`, following a volume link or its volume keyframes. */
export function audioVolumeAt(sound: StageAudio, at: number, project?: Project): number {
  const local = Math.min(sound.duration, Math.max(0, at - sound.start));
  const linked = project === undefined ? null : linkValueAt(project, { kind: 'clip', clipId: sound.clipId, property: 'volume' }, at);
  return Math.max(0, linked ?? evaluateKeyframes(sound.volumeKeys, sound.volume, local));
}

/* The stage shows the same fade the film will, so review does not promise a harder cut. */
function opacityAt(project: Project, clip: Clip, at: number): number {
  const local = at - clip.start;
  const linked = linkValueAt(project, { kind: 'clip', clipId: clip.id, property: 'opacity' }, at);
  let opacity = linked ?? evaluateKeyframes(clip.keyframes.opacity, clip.opacity, local);
  if (clip.fadeIn > 0 && local < clip.fadeIn) opacity *= Math.max(0, local) / clip.fadeIn;
  const tail = clip.duration - local;
  if (clip.fadeOut > 0 && tail < clip.fadeOut) opacity *= Math.max(0, tail) / clip.fadeOut;
  return Math.min(1, Math.max(0, opacity));
}

function round(value: number): number {
  return Number(value.toFixed(4));
}

/** True when CSS alone cannot draw the clip: the advanced grade or the colour key needs pixels. */
export function needsCanvas(clip: Pick<Clip, 'selective' | 'grade'> & { mask?: Clip['mask']; matte?: Clip['matte']; subject?: Clip['subject']; warp?: Clip['warp'] }): boolean {
  return (
    clip.selective !== null ||
    !isNeutralAdvancedGrade(clip.grade) ||
    !isNeutralRoto(clip.mask) ||
    clip.matte != null ||
    clip.subject != null ||
    (clip.warp != null && !isNeutralWarp(clip.warp))
  );
}

/* CSS and ffmpeg receive the same grade numbers; only the spelling differs. */
function legacyFilter(clip: GradeSource): string | null {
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

function tintFor(clip: GradeSource): { color: string | null; opacity: number } {
  const grade = resolveGrade(clip);
  if (grade.temperature === 0) return { color: null, opacity: 0 };
  return {
    color: grade.temperature > 0 ? '#FF9A3C' : '#4AA3FF',
    opacity: Math.min(0.32, Math.abs(grade.temperature) * 0.25),
  };
}

/**
 * Crop fractions select a region of the source picture; the kept region is then fitted (contain)
 * into the clip box, exactly as the renderer does after its source-relative crop. Returns the
 * whole source rectangle scaled so the CSS crop inset leaves the kept region in the box.
 */
function visualFor(clip: Clip, width: number, height: number, sourceAspect = width / height): StageVisual {
  const { left, top, right, bottom } = clip.crop;
  if (left === 0 && top === 0 && right === 0 && bottom === 0) return { left: 0, top: 0, width, height };
  const keptWidth = 1 - left - right;
  const keptHeight = 1 - top - bottom;
  const fit = Math.min(width / (sourceAspect * keptWidth), height / keptHeight);
  const cropLeft = (width - sourceAspect * keptWidth * fit) / 2;
  const cropTop = (height - keptHeight * fit) / 2;
  return {
    left: cropLeft - left * sourceAspect * fit,
    top: cropTop - top * fit,
    width: sourceAspect * fit,
    height: fit,
  };
}

function transitionAt(
  clip: Clip,
  previous: Clip | null,
  at: number,
): { kind: TransitionKind; progress: number; duration: number; previous: Clip } | null {
  if (
    !clip.transition ||
    previous === null ||
    previous.text !== null ||
    (previous.assetId === null && previous.compId == null && previous.shape === null && previous.model === null)
  ) {
    return null;
  }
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

type LayerBox = {
  motion: { zoom: number; dx: number; dy: number; rotateDeg: number };
  local: number;
  scale: number;
  x: number;
  y: number;
  rotation: number;
  width: number;
  height: number;
  left: number;
  top: number;
  opacity: number;
  edgeFill: StageEdgeFill | null;
  baseFilter: string | null;
  vfx: VfxCssPreview | null;
  tint: { color: string | null; opacity: number };
  skew: number;
};

/** A clip's own transform at film time: a link, else keyframed fields on its clock plus camera motion. */
function ownTransform(project: Project, clip: Clip, at: number, frozen: boolean): LayerTransform {
  const motion = frozen ? { zoom: 1, dx: 0, dy: 0, rotateDeg: 0 } : motionAt(clip, at);
  const local = at - clip.start;
  const linkX = linkValueAt(project, { kind: 'clip', clipId: clip.id, property: 'x' }, at);
  const linkY = linkValueAt(project, { kind: 'clip', clipId: clip.id, property: 'y' }, at);
  const linkScale = linkValueAt(project, { kind: 'clip', clipId: clip.id, property: 'scale' }, at);
  const linkRotation = linkValueAt(project, { kind: 'clip', clipId: clip.id, property: 'rotation' }, at);
  return {
    x: linkX ?? evaluateKeyframes(clip.keyframes.x, clip.x, local) + motion.dx,
    y: linkY ?? evaluateKeyframes(clip.keyframes.y, clip.y, local) + motion.dy,
    scale: linkScale ?? evaluateKeyframes(clip.keyframes.scale, clip.scale, local) * motion.zoom,
    rotation: linkRotation ?? evaluateKeyframes(clip.keyframes.rotation, clip.rotation, local) + motion.rotateDeg,
  };
}

/** A layer group's transform at film time, with any linked x/y/scale/rotation replacing its own. */
function groupTransformWithLinks(project: Project, group: LayerGroup, span: { start: number; duration: number }, at: number): LayerTransform {
  const base = groupTransformAt(group, span, at);
  const x = linkValueAt(project, { kind: 'group', groupId: group.id, property: 'x' }, at);
  const y = linkValueAt(project, { kind: 'group', groupId: group.id, property: 'y' }, at);
  const scale = linkValueAt(project, { kind: 'group', groupId: group.id, property: 'scale' }, at);
  const rotation = linkValueAt(project, { kind: 'group', groupId: group.id, property: 'rotation' }, at);
  return { x: x ?? base.x, y: y ?? base.y, scale: scale ?? base.scale, rotation: rotation ?? base.rotation };
}

/**
 * A clip's world transform: its own transform composed with its parent chain (nearest first)
 * in the same container. Parents are evaluated at the same film time, whether or not they are
 * active or visible; opacity is not inherited.
 */
function worldTransform(project: Project, clip: Clip, at: number, frozen: boolean): LayerTransform {
  const own = ownTransform(project, clip, at, frozen);
  const ancestors = parentChain(project.tracks, clip);
  const aspect = project.width / project.height;
  const parents = ancestors.map((parent) => ownTransform(project, parent, at, false));
  /* A layer group is the outermost ancestor: its transform wraps the clip and its parent chain. */
  const group = groupOf(project, clip.groupId);
  if (group !== undefined) parents.push(groupTransformWithLinks(project, group, groupSpan(project.tracks, group.id), at));
  if (parents.length === 0) return own;
  return resolveParentTransform(own, parents, aspect);
}

/** The clip's box on the stage: placement, keyframes, camera motion, parent chain, fades and edge fill. */
function layerBox(
  project: Project,
  canvas: StageCanvas,
  fit: number,
  clip: Clip,
  at: number,
  frozen: boolean,
): LayerBox {
  const motion = frozen ? { zoom: 1, dx: 0, dy: 0, rotateDeg: 0 } : motionAt(clip, at);
  /* Keyframed fields ride on the clip's own clock; absent tracks fall back to the base field. */
  const local = at - clip.start;
  const ownScale =
    linkValueAt(project, { kind: 'clip', clipId: clip.id, property: 'scale' }, at) ??
    evaluateKeyframes(clip.keyframes.scale, clip.scale, local);
  const linkedRotation = linkValueAt(project, { kind: 'clip', clipId: clip.id, property: 'rotation' }, at);
  const ownRotation = linkedRotation ?? evaluateKeyframes(clip.keyframes.rotation, clip.rotation, local) + motion.rotateDeg;
  /* Rotation motions auto-cover the same way the renderer's motion zoom does, so the stage
     never shows background corners the export fills (or vice versa). */
  const autoCover =
    !frozen && linkedRotation === null && clip.motionStrength > 0 && motionUsesRotate(clip.motion)
      ? rotationCoverZoom(ownRotation, project.width, project.height, motion.zoom, ownScale, motion.dx, motion.dy)
      : 1;
  const world = worldTransform(project, clip, at, frozen);
  /* A37: a stabilised clip's correction composes with the layer transform: the correction's
     translation is rotated and scaled by the layer, its rotation and scale add, and its
     rolling-shutter shear becomes a local skew. */
  const stabilize = clip.stabilize === null || frozen ? null : stabilizeAt(clip.stabilize, local);
  const stabilized =
    stabilize === null
      ? { x: world.x, y: world.y, scale: world.scale, rotation: world.rotation, skew: 0 }
      : (() => {
          const rad = (world.rotation * Math.PI) / 180;
          const cos = Math.cos(rad);
          const sin = Math.sin(rad);
          return {
            x: world.x + world.scale * stabilize.scale * (cos * stabilize.x - sin * stabilize.y),
            y: world.y + world.scale * stabilize.scale * (sin * stabilize.x + cos * stabilize.y),
            scale: world.scale * stabilize.scale,
            rotation: world.rotation + stabilize.rotation,
            skew: (Math.atan(stabilize.shear) * 180) / Math.PI,
          };
        })();
  const scale = stabilized.scale * autoCover;
  const width = project.width * scale * fit;
  const height = project.height * scale * fit;
  /* A layer group wraps its members: the stage approximates the group's look, sliders,
     opacity and VFX per member (the renderer applies them once to the composite). */
  const group = groupOf(project, clip.groupId);
  const groupSpanInfo = group === undefined ? null : groupSpan(project.tracks, group.id);
  const groupOpacity =
    group === undefined || groupSpanInfo === null
      ? 1
      : (linkValueAt(project, { kind: 'group', groupId: group.id, property: 'opacity' }, at) ?? groupOpacityAt(group, groupSpanInfo, at));
  const clipTint = tintFor(clip);
  const groupTint = group === undefined ? { color: null, opacity: 0 } : tintFor(group);
  const tint = clipTint.color !== null ? clipTint : groupTint;
  const clipVfx = isNeutralEffects(clip.effects) ? null : vfxPreviewStyle(clip.effects);
  const groupVfx = group === undefined || isNeutralEffects(group.effects) ? null : vfxPreviewStyle(group.effects);
  const vfx = clipVfx ?? groupVfx;
  const baseFilter = joinFilters(
    legacyFilter(clip),
    clipVfx?.filter ?? null,
    group === undefined ? null : legacyFilter(group),
    groupVfx?.filter ?? null,
  );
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
    motion,
    local,
    scale,
    x: stabilized.x,
    y: stabilized.y,
    rotation: stabilized.rotation,
    width,
    height,
    /* The renderer centres the box on the world centre of the canvas; the stage does the same. */
    left: canvas.width * stabilized.x - width / 2,
    top: canvas.height * stabilized.y - height / 2,
    opacity: opacityAt(project, clip, at) * groupOpacity,
    edgeFill,
    baseFilter,
    vfx,
    tint,
    skew: stabilized.skew,
  };
}

function scaleMat(k: number): Mat3 {
  return [k, 0, 0, 0, k, 0, 0, 0, 1];
}

/**
 * The 2.5D projection of one layer at clip-local time `local`, matching the renderer's warp: the
 * layer's own placement (no parent, motion or links) projected through the camera, with depth of
 * field and lights. Returns the stage-pixel placement too, so the element sits where the warp puts it.
 */
function scene3dFor(
  project: Project,
  clip: Clip,
  local: number,
  fit: number,
  canvas: StageCanvas,
): { scene: StageScene3d; left: number; top: number; width: number; height: number; rotation: number } | null {
  if (!project.camera.enabled) return null;
  if (clip.compId != null && !clipHasOwn3d(clip)) return null;
  if (!clipHasOwn3d(clip) && project.lights.length === 0 && !cameraMoved(project.camera)) return null;
  const camera = cameraAt(project.camera, clip.start + local);
  const aspect = project.width / project.height;
  const h = layerHomography(clip, local, camera, aspect, project.width, project.height);
  if (h === null) return null;
  const world = h.world;
  const width = project.width * world.scale * fit;
  const height = project.height * world.scale * fit;
  const left = canvas.width * world.x - width / 2;
  const top = canvas.height * world.y - height / 2;
  const stageH = mat3Multiply(scaleMat(fit), mat3Multiply(h.matrix, scaleMat(1 / fit)));
  const matrix = mat3Multiply([1, 0, -left, 0, 1, -top, 0, 0, 1], stageH);
  const blur = dofBlurPx(h.depth, camera, project.height) * fit;
  const inv = mat3Invert(h.matrix);
  const lights = project.lights.map((light) => {
    const p = projectWorld({ x: (light.x - 0.5) * aspect, y: light.y - 0.5, z: light.z }, camera, aspect);
    const boxPt = inv === null ? { x: h.boxW / 2, y: h.boxH / 2 } : mat3Apply(inv, p.x * project.width, p.y * project.height);
    return {
      x: boxPt.x / h.boxW,
      y: boxPt.y / h.boxH,
      radius: Math.max(0.05, light.radius / (aspect * world.scale)),
      color: light.color,
      strength: light.intensity,
    };
  });
  return { scene: { matrix, blur, lights }, left, top, width, height, rotation: world.rotation };
}

function makeLayer(
  project: Project,
  canvas: StageCanvas,
  fit: number,
  clip: Clip,
  at: number,
  frozen: boolean,
): StageLayer | null {
  const shape = clip.shape;
  const model = clip.model;
  const particles = clip.particles;
  const waveform = clip.waveform;
  const asset = assetOf(project, clip.assetId);
  const mediaKind = asset !== undefined && (asset.kind === 'video' || asset.kind === 'image') ? asset.kind : null;
  if (shape === null && model === null && particles === null && waveform === null && mediaKind === null) return null;
  const sourceAspect =
    mediaKind !== null && asset !== undefined && asset.width !== null && asset.height !== null && asset.width > 0 && asset.height > 0
      ? asset.width / asset.height
      : project.width / project.height;
  const box = layerBox(project, canvas, fit, clip, at, frozen);
  const projected = scene3dFor(project, clip, box.local, fit, canvas);
  const group = groupOf(project, clip.groupId);
  const groupGrade = group !== undefined && !isNeutralAdvancedGrade(group.grade) ? group.grade : null;
  const groupNeedsCanvas =
    group !== undefined && (group.selective !== null || !isNeutralAdvancedGrade(group.grade) || group.invert !== 0);
  return {
    clipId: clip.id,
    assetId: shape !== null || particles !== null || waveform !== null ? '' : asset!.id,
    kind: shape !== null ? 'shape' : waveform !== null ? 'waveform' : particles !== null ? 'particles' : model !== null ? 'model' : mediaKind!,
    shape,
    model,
    particles,
    waveform,
    modelFormat: model !== null && asset !== undefined ? modelFormatOf(asset.path) : null,
    left: projected === null ? box.left : projected.left,
    top: projected === null ? box.top : projected.top,
    width: projected === null ? box.width : projected.width,
    height: projected === null ? box.height : projected.height,
    rotation: projected === null ? box.rotation : projected.rotation,
    opacity: box.opacity,
    blend: clip.blend,
    blendCss: blendToCss(clip.blend),
    volume: Math.max(
      0,
      linkValueAt(project, { kind: 'clip', clipId: clip.id, property: 'volume' }, at) ??
        evaluateKeyframes(clip.keyframes.volume, clip.volume, box.local),
    ),
    src: shape !== null || particles !== null || waveform !== null ? '' : `media/${asset!.id}`,
    filter: box.baseFilter,
    canvasFilter: null,
    adjustments: [],
    vfx: box.vfx,
    selective: clip.selective ?? group?.selective ?? null,
    invert: clip.invert !== 0 ? clip.invert : (group?.invert ?? 0),
    grade: !isNeutralAdvancedGrade(clip.grade) ? clip.grade : (groupGrade ?? clip.grade),
    mask: clip.mask,
    subjectMask: clip.subject !== null ? subjectRotoMask(clip.subject) : null,
    warp: clip.warp,
    local: box.local,
    start: clip.start,
    needsCanvas: needsCanvas(clip) || groupNeedsCanvas,
    tint: box.tint.color,
    tintOpacity: box.tint.opacity,
    visual: visualFor(clip, box.width, box.height, sourceAspect),
    crop: clip.crop,
    bars: clip.bars,
    masks: clip.masks,
    aboveText: clip.aboveText,
    flipH: clip.flipH,
    flipV: clip.flipV,
    transition: null,
    frozen,
    edgeFill: box.edgeFill,
    matte: null,
    scene3d: projected === null ? null : projected.scene,
    skew: box.skew,
  };
}

/**
 * The matte layer for a clip at film time `at`: the source clip must live in the same container
 * (the film's root tracks or the same composition), be visible and active; otherwise the matte
 * is transparent and the target is hidden.
 */
function matteFor(
  project: Project,
  canvas: StageCanvas,
  fit: number,
  tracks: Track[],
  clip: Clip,
  at: number,
): StageMatte | null {
  if (clip.matte == null) return null;
  const sourceClip = tracks.flatMap((track) => track.clips).find((candidate) => candidate.id === clip.matte!.clipId);
  if (sourceClip === undefined) return { mode: clip.matte.mode, source: null };
  const sourceTrack = tracks.find((track) => track.clips.some((candidate) => candidate.id === sourceClip.id));
  if (sourceTrack?.hidden || !active(sourceClip, at)) return { mode: clip.matte.mode, source: null };
  const source = makeLayer(project, canvas, fit, sourceClip, at, false);
  return { mode: clip.matte.mode, source };
}

/* Comp-local seconds a comp clip plays at film time `at`. */
function compLocalAt(clip: Clip, at: number): number {
  const local = Math.min(clip.duration, Math.max(0, at - clip.start));
  return clip.in + speedSourceSpan(clip.speed, clip.keyframes.speed, 0, local);
}

/* Source seconds an inner clip shows at a given comp-local time. */
function innerSourceAt(clip: Clip, compTime: number): number {
  const local = Math.min(clip.duration, Math.max(0, compTime - clip.start));
  return Math.max(0, clip.in + speedSourceSpan(clip.speed, clip.keyframes.speed, 0, local));
}

function innerRateAt(clip: Clip, compTime: number): number {
  const local = Math.min(clip.duration, Math.max(0, compTime - clip.start));
  return evaluateKeyframes(clip.keyframes.speed, clip.speed, local);
}

function findInnerClip(comp: { tracks: Track[] }, clipId: string): Clip | undefined {
  for (const track of comp.tracks) {
    const clip = track.clips.find((candidate) => candidate.id === clipId);
    if (clip !== undefined) return clip;
  }
  return undefined;
}

type ClipLayers = { layers: StageLayer[]; captions: CaptionCue[]; compCaptions: CompCaptionGroup[] };

/**
 * Expand a composition clip into the stage layers and captions of the comp at this moment,
 * mapped into the comp clip's box on the stage. Nested comps recurse up to MAX_COMP_DEPTH.
 */
function compLayers(
  project: Project,
  canvas: StageCanvas,
  fit: number,
  clip: Clip,
  at: number,
  frozen: boolean,
  depth: number,
): ClipLayers {
  const empty: ClipLayers = { layers: [], captions: [], compCaptions: [] };
  if (depth >= MAX_COMP_DEPTH || clip.compId == null) return empty;
  const comp = compFor(project, clip);
  if (comp === undefined) return empty;
  const box = layerBox(project, canvas, fit, clip, at, frozen);
  const compTime = frozen ? Math.max(0, clip.in + sourceSpan(clip) - 0.001) : compLocalAt(clip, at);
  if (compTime >= compDuration(comp) + 1e-9) return empty;
  const innerProject: Project = { ...project, tracks: comp.tracks, markers: [] };
  const inner = stageModel(innerProject, compTime, canvas, depth + 1);
  const outerVisual = visualFor(clip, box.width, box.height, project.width / project.height);
  const sx = outerVisual.width / canvas.width;
  const sy = outerVisual.height / canvas.height;
  const originLeft = box.left + outerVisual.left;
  const originTop = box.top + outerVisual.top;
  const group = groupOf(project, clip.groupId);
  const groupGrade = group !== undefined && !isNeutralAdvancedGrade(group.grade) ? group.grade : null;
  const groupNeedsCanvas =
    group !== undefined && (group.selective !== null || !isNeutralAdvancedGrade(group.grade) || group.invert !== 0);
  const outerNeedsCanvas = needsCanvas(clip);
  const outerGrade = !isNeutralAdvancedGrade(clip.grade) ? clip.grade : null;
  const outerMask = !isNeutralRoto(clip.mask) ? clip.mask : null;
  const outerSubjectMask = clip.subject !== null ? subjectRotoMask(clip.subject) : null;
  const outerWarp = clip.warp !== null && !isNeutralWarp(clip.warp) ? clip.warp : null;
  const outerMasks = clip.masks.length > 0 ? clip.masks : null;
  const outerBars = !isNeutralBars(clip.bars) ? clip.bars : null;
  const outerCrop =
    clip.crop.left !== 0 || clip.crop.top !== 0 || clip.crop.right !== 0 || clip.crop.bottom !== 0 ? clip.crop : null;
  const outerVolume = Math.max(0, evaluateKeyframes(clip.keyframes.volume, clip.volume, box.local));
  const outerMatte = matteFor(project, canvas, fit, project.tracks, clip, at);

  const layers: StageLayer[] = [];
  for (const innerLayer of inner.layers) {
    let timing: CompTiming;
    if (innerLayer.comp !== undefined) {
      const nested = innerLayer.comp;
      timing = {
        innerClipId: nested.innerClipId,
        entrance: nested.entrance,
        timeAt: (t) => nested.timeAt(compLocalAt(clip, t)),
        rateAt: (t) => nested.rateAt(compLocalAt(clip, t)),
      };
    } else {
      const innerClip = findInnerClip(comp, innerLayer.clipId);
      if (innerClip === undefined) continue;
      timing = {
        innerClipId: innerClip.id,
        entrance: innerClip.in,
        timeAt: (t) => innerSourceAt(innerClip, compLocalAt(clip, t)),
        rateAt: (t) => innerRateAt(innerClip, compLocalAt(clip, t)),
      };
    }
    const blend = clip.blend !== 'normal' ? clip.blend : innerLayer.blend;
    /* Map an inner layer's geometry into the comp clip's box; matte layers inside the comp use
       the same mapping (without the outer clip's opacity or look) so they stay aligned. */
    const mapGeometry = (source: StageLayer, opacity: number): StageLayer => ({
      ...source,
      clipId: `${clip.id}/${source.clipId}`,
      compClipId: clip.id,
      comp: timing,
      left: originLeft + source.left * sx,
      top: originTop + source.top * sy,
      width: source.width * sx,
      height: source.height * sy,
      rotation: source.rotation + box.rotation,
      opacity,
      visual: {
        left: source.visual.left * sx,
        top: source.visual.top * sy,
        width: source.visual.width * sx,
        height: source.visual.height * sy,
      },
      frozen: frozen || source.frozen,
      scene3d:
        source.scene3d === null
          ? null
          : {
              matrix: mat3Multiply([1, 0, originLeft, 0, 1, originTop, 0, 0, 1], mat3Multiply([sx, 0, 0, 0, sy, 0, 0, 0, 1], source.scene3d.matrix)),
              blur: source.scene3d.blur * ((sx + sy) / 2),
              lights: source.scene3d.lights,
            },
    });
    const innerMatte: StageMatte | null =
      innerLayer.matte === null
        ? null
        : {
            mode: innerLayer.matte.mode,
            source:
              innerLayer.matte.source === null
                ? null
                : mapGeometry(innerLayer.matte.source, innerLayer.matte.source.opacity),
          };
    layers.push({
      ...mapGeometry(innerLayer, innerLayer.opacity * box.opacity),
      blend,
      blendCss: blendToCss(blend),
      volume: innerLayer.volume * outerVolume,
      filter: joinFilters(innerLayer.filter, box.baseFilter),
      canvasFilter: innerLayer.canvasFilter === null ? null : joinFilters(innerLayer.canvasFilter, box.baseFilter),
      vfx: box.vfx ?? innerLayer.vfx,
      selective: clip.selective ?? group?.selective ?? innerLayer.selective,
      invert: clip.invert !== 0 ? clip.invert : group !== undefined && group.invert !== 0 ? group.invert : innerLayer.invert,
      grade: outerGrade ?? groupGrade ?? innerLayer.grade,
      mask: outerMask ?? innerLayer.mask,
      subjectMask: outerSubjectMask ?? innerLayer.subjectMask,
      warp: outerWarp ?? innerLayer.warp,
      needsCanvas: innerLayer.needsCanvas || outerNeedsCanvas || outerMatte !== null || groupNeedsCanvas,
      tint: box.tint.color ?? innerLayer.tint,
      tintOpacity: box.tint.color !== null ? box.tint.opacity : innerLayer.tintOpacity,
      crop: outerCrop ?? innerLayer.crop,
      bars: outerBars ?? innerLayer.bars,
      masks: outerMasks ?? innerLayer.masks,
      aboveText: clip.aboveText || innerLayer.aboveText,
      flipH: innerLayer.flipH !== clip.flipH,
      flipV: innerLayer.flipV !== clip.flipV,
      edgeFill: box.edgeFill ?? innerLayer.edgeFill,
      matte: outerMatte ?? innerMatte,
    });
  }

  const compCaptions: CompCaptionGroup[] = [];
  if (inner.captions.length > 0) {
    compCaptions.push({
      compClipId: clip.id,
      box: {
        left: originLeft,
        top: originTop,
        width: outerVisual.width,
        height: outerVisual.height,
        rotation: box.rotation,
        opacity: box.opacity,
      },
      cues: inner.captions,
    });
  }
  for (const group of inner.compCaptions) {
    compCaptions.push({
      compClipId: clip.id,
      box: {
        left: originLeft + group.box.left * sx,
        top: originTop + group.box.top * sy,
        width: group.box.width * sx,
        height: group.box.height * sy,
        rotation: group.box.rotation + box.rotation,
        opacity: group.box.opacity * box.opacity,
        ...(group.box.clipPath === undefined ? {} : { clipPath: group.box.clipPath }),
      },
      cues: group.cues,
    });
  }
  return { layers, captions: [], compCaptions };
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

/* Apply the incoming clip's transition to one layer, matching the renderer's cut behaviour. */
function applyTransition(
  layer: StageLayer,
  incoming: { kind: TransitionKind; progress: number },
  canvas: StageCanvas,
): void {
  const p = incoming.progress;
  const k = incoming.kind;
  const q = 1 - p;
  const spanW = canvas.width - layer.left + 24;
  const spanH = canvas.height - layer.top + 24;
  const tr: StageTransition = { kind: k, progress: p, slide: 0 };
  /* Subject reveal draws the incoming clip at full strength; the outgoing cutout rides on top. */
  if (k === 'subject-reveal') {
    layer.transition = tr;
    return;
  }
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

/**
 * Pure geometry for one frame. `fit` is the largest scale that puts the whole canvas inside the
 * stage, and `x`/`y` are the clip centre as a fraction of the canvas, exactly like the renderer.
 */
export function stageModel(project: Project, at: number, canvas: StageCanvas, depth = 0): StageModel {
  const fit = Math.min(canvas.width / project.width, canvas.height / project.height);
  const under: StageEntry[] = [];
  const over: StageEntry[] = [];
  const captions: CaptionCue[] = [];
  const compCaptions: CompCaptionGroup[] = [];
  const controllers: StageController[] = [];
  const builtLayers = new Set<string>();
  const matteSources = matteSourceIds(project.tracks);

  for (const track of project.tracks) {
    if (track.hidden) continue;
    const ordered = [...track.clips].sort((a, b) => a.start - b.start);
    /* Clips may overlap on one track, so a transition's left side is found by the cut point.
       A matte layer is consumed as a matte, never drawn as a picture or a cut neighbour. */
    const pictures = ordered.filter(
      (candidate) =>
        candidate.text === null &&
        !candidate.adjustment &&
        !matteSources.has(candidate.id) &&
        (candidate.assetId !== null || candidate.compId != null || candidate.shape !== null || candidate.model !== null || candidate.particles !== null || candidate.waveform !== null),
    );
    for (const clip of ordered) {
      if (!active(clip, at)) continue;
      if (matteSources.has(clip.id)) continue;
      if (clip.nullObject) {
        /* A null object draws no picture: the stage shows a controller box at its world centre. */
        if (track.kind === 'video') {
          const box = layerBox(project, canvas, fit, clip, at, false);
          const size = Math.min(canvas.width, canvas.height) * 0.12 * box.scale;
          controllers.push({
            clipId: clip.id,
            left: canvas.width * box.x - size / 2,
            top: canvas.height * box.y - size / 2,
            width: size,
            height: size,
            rotation: box.rotation,
          });
        }
        continue;
      }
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
      const subjectReveal = incoming !== null && incoming.kind === 'subject-reveal' && incoming.progress < 1;
      const revealAmount = subjectReveal ? subjectRevealAmount(incoming.progress) : 1;
      if (clip.compId != null) {
        if (
          incoming !== null &&
          incoming.kind !== 'subject-reveal' &&
          transitionHoldsPrevious(incoming.kind) &&
          incoming.progress < 1 &&
          !builtLayers.has(incoming.previous.id)
        ) {
          const held = compLayers(
            project,
            canvas,
            fit,
            incoming.previous,
            incoming.previous.start + incoming.previous.duration - 0.001,
            true,
            depth,
          );
          for (const layer of held.layers) {
            builtLayers.add(layer.clipId);
            (incoming.previous.aboveText ? over : under).push({ kind: 'layer', layer });
          }
        }
        const expanded = compLayers(project, canvas, fit, clip, at, false, depth);
        for (const layer of expanded.layers) {
          builtLayers.add(layer.clipId);
          if (incoming !== null) applyTransition(layer, incoming, canvas);
          pass.push({ kind: 'layer', layer });
        }
        for (const group of expanded.compCaptions) compCaptions.push(group);
        if (subjectReveal && !builtLayers.has(incoming.previous.id)) {
          const held = compLayers(
            project,
            canvas,
            fit,
            incoming.previous,
            incoming.previous.start + incoming.previous.duration - 0.001,
            true,
            depth,
          );
          for (const layer of held.layers) {
            builtLayers.add(layer.clipId);
            layer.opacity *= revealAmount;
            (incoming.previous.aboveText ? over : under).push({ kind: 'layer', layer });
          }
        }
        continue;
      }
      if (
        incoming !== null &&
        incoming.kind !== 'subject-reveal' &&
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
          held.matte = matteFor(project, canvas, fit, project.tracks, incoming.previous, incoming.previous.start + incoming.previous.duration - 0.001);
          builtLayers.add(held.clipId);
          (incoming.previous.aboveText ? over : under).push({ kind: 'layer', layer: held });
        }
      }
      const layer = makeLayer(project, canvas, fit, clip, at, false);
      if (layer === null) continue;
      layer.matte = matteFor(project, canvas, fit, project.tracks, clip, at);
      builtLayers.add(layer.clipId);
      if (incoming !== null) applyTransition(layer, incoming, canvas);
      pass.push({ kind: 'layer', layer });
      if (subjectReveal && !builtLayers.has(incoming.previous.id)) {
        const held = makeLayer(
          project,
          canvas,
          fit,
          incoming.previous,
          incoming.previous.start + incoming.previous.duration - 0.001,
          true,
        );
        if (held !== null) {
          held.matte = matteFor(project, canvas, fit, project.tracks, incoming.previous, incoming.previous.start + incoming.previous.duration - 0.001);
          held.opacity *= revealAmount;
          builtLayers.add(held.clipId);
          (incoming.previous.aboveText ? over : under).push({ kind: 'layer', layer: held });
        }
      }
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
  const matteLayers: StageLayer[] = [];
  const seenMatte = new Set<string>();
  for (const layer of [...underLayers, ...overLayers]) {
    const source = layer.matte?.source ?? null;
    if (source !== null && !seenMatte.has(source.clipId)) {
      seenMatte.add(source.clipId);
      matteLayers.push(source);
    }
  }
  return {
    layers: [...underLayers, ...overLayers],
    captions: filteredCaptions,
    adjustments: [...underAdjustments, ...overAdjustments],
    compCaptions,
    matteLayers,
    controllers,
  };
}
