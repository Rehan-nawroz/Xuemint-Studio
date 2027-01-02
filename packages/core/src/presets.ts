import {
  defaultShapeItem,
  durationOf,
  newId,
  XuemintError,
  type CaptionStyle,
  type GradePatch,
  type Keyframe,
  type Look,
  type ParticlePreset,
  type Project,
  type ShapeKind,
  type Track,
  type WaveformLayer,
} from '@xuemint/schema';
import {
  EFFECT_CATEGORY_ORDER,
  EFFECT_PRESETS,
  type EffectCategory,
  type EffectPreset,
} from './motion-catalogue.js';
import {
  TRANSITION_CATEGORY_ORDER,
  TRANSITION_PRESETS,
  VFX_CATEGORY_ORDER,
  VFX_PRESETS,
  type TransitionPreset,
  type VfxPreset,
} from './vfx-catalogue.js';
import {
  CAPTION_PRESETS,
  TEXT_PRESETS,
  type CaptionCategory,
  type CaptionPreset,
  type TextPreset,
  type TextPresetCategory,
  type TextStyleFields,
} from './text-catalogue.js';
import { ALL_TEXT_PRESETS, TEXT_FX_PRESETS } from './text-fx-catalogue.js';

export {
  ALL_TEXT_PRESETS,
  CAPTION_PRESETS,
  EFFECT_CATEGORY_ORDER,
  EFFECT_PRESETS,
  TEXT_FX_PRESETS,
  TEXT_PRESETS,
  TRANSITION_CATEGORY_ORDER,
  TRANSITION_PRESETS,
  VFX_CATEGORY_ORDER,
  VFX_PRESETS,
};
export type {
  CaptionCategory,
  CaptionPreset,
  EffectCategory,
  EffectPreset,
  TextPreset,
  TextPresetCategory,
  TextStyleFields,
  TransitionPreset,
  VfxPreset,
};

/**
 * The creative catalog, shared by the panel and the agent: one vocabulary of named presets
 * (text looks, stickers, picture effects, grades, caption looks, whole-film templates) whose
 * entries expand into ordinary document operations. Keeping the data here means the tools and
 * the interface can never drift apart.
 */

/** An editing operation as the store and the tools pass them: a dotted id and its arguments. */
export type PresetOp = { op: string; args: Record<string, unknown> };

export type StickerCategory = 'shapes' | 'badges' | 'symbols' | 'faces';
export type FilterCategory = 'film' | 'mood' | 'mono' | 'vivid';
export type TemplateCategory = 'social' | 'promo' | 'music';

export type StickerPreset = { id: string; name: string; category: StickerCategory };

export type FilterTone = { brightness?: number; contrast?: number; saturation?: number; temperature?: number };

export type FilterPreset = {
  id: string;
  name: string;
  category: FilterCategory;
  look: Look;
  lookStrength: number;
  tone: FilterTone;
  /** Advanced grade layered over the look and sliders (split tone, curves, grain, …). */
  grade?: GradePatch;
};

export type TemplatePreset = {
  id: string;
  name: string;
  category: TemplateCategory;
  note: string;
  filter: string;
  effect: string;
  text: string;
  caption: string;
  transition: 'dissolve' | 'fade' | 'slide' | 'flash';
};

/** A speed-ramp preset: speed keys as fractions of the clip's duration (0 = start, 1 = end). */
export type SpeedRampPreset = {
  id: string;
  name: string;
  note: string;
  keys: Array<{ at: number; value: number; bezier?: [number, number, number, number] }>;
};

export const SPEED_RAMP_PRESETS: SpeedRampPreset[] = [
  {
    id: 'ramp-fast-in',
    name: 'Fast in',
    note: 'Starts at 4× and eases down to normal speed by the midpoint.',
    keys: [
      { at: 0, value: 4 },
      { at: 0.5, value: 1, bezier: [0.42, 0, 0.58, 1] },
      { at: 1, value: 1 },
    ],
  },
  {
    id: 'ramp-slow-mo',
    name: 'Slow motion',
    note: 'Normal speed, a 0.25× slow-motion valley in the middle, then back to normal.',
    keys: [
      { at: 0, value: 1 },
      { at: 0.35, value: 0.25, bezier: [0.42, 0, 0.58, 1] },
      { at: 0.65, value: 0.25 },
      { at: 1, value: 1, bezier: [0.42, 0, 0.58, 1] },
    ],
  },
  {
    id: 'ramp-freeze',
    name: 'Freeze frame',
    note: 'Normal speed, a near-freeze at 0.01× (the slowest speed allowed) across the middle, then back to normal.',
    keys: [
      { at: 0, value: 1 },
      { at: 0.4, value: 0.01, bezier: [0.42, 0, 0.58, 1] },
      { at: 0.6, value: 0.01 },
      { at: 1, value: 1, bezier: [0.42, 0, 0.58, 1] },
    ],
  },
  {
    id: 'ramp-whip',
    name: 'Whip',
    note: 'Normal speed, an 8× whip through the middle, then back to normal.',
    keys: [
      { at: 0, value: 1 },
      { at: 0.4, value: 8, bezier: [0.42, 0, 0.58, 1] },
      { at: 0.6, value: 8 },
      { at: 1, value: 1, bezier: [0.42, 0, 0.58, 1] },
    ],
  },
];

export const STICKER_PRESETS: StickerPreset[] = [
  { id: 'sticker-star', name: 'Star', category: 'shapes' },
  { id: 'sticker-heart', name: 'Heart', category: 'shapes' },
  { id: 'sticker-bolt', name: 'Bolt', category: 'shapes' },
  { id: 'sticker-spark', name: 'Spark', category: 'shapes' },
  { id: 'sticker-flame', name: 'Flame', category: 'shapes' },
  { id: 'sticker-check', name: 'Check', category: 'badges' },
  { id: 'sticker-cross', name: 'Cross', category: 'badges' },
  { id: 'sticker-crown', name: 'Crown', category: 'badges' },
  { id: 'sticker-arrow', name: 'Arrow', category: 'symbols' },
  { id: 'sticker-bubble', name: 'Bubble', category: 'symbols' },
  { id: 'sticker-note', name: 'Note', category: 'symbols' },
  { id: 'sticker-smile', name: 'Smile', category: 'faces' },
];

export const FILTER_PRESETS: FilterPreset[] = [
  { id: 'filter-golden', name: 'Golden Hour', category: 'film', look: 'warm', lookStrength: 0.8, tone: { brightness: 0.04, saturation: 0.06 } },
  { id: 'filter-cinema', name: 'Cinema', category: 'film', look: 'cinematic', lookStrength: 0.85, tone: {} },
  { id: 'filter-sepia', name: 'Sepia Fade', category: 'film', look: 'vintage', lookStrength: 0.9, tone: { brightness: 0.03 } },
  { id: 'filter-night', name: 'Night Cool', category: 'mood', look: 'cool', lookStrength: 0.85, tone: { brightness: -0.05 } },
  { id: 'filter-dream', name: 'Dream', category: 'mood', look: 'vintage', lookStrength: 0.4, tone: { brightness: 0.05, contrast: -0.1 } },
  { id: 'filter-sunset', name: 'Sunset', category: 'mood', look: 'warm', lookStrength: 1, tone: { temperature: 0.1, saturation: 0.1 } },
  { id: 'filter-noir', name: 'Noir', category: 'mono', look: 'mono', lookStrength: 1, tone: { contrast: 0.12 } },
  { id: 'filter-bleach', name: 'Bleach', category: 'mono', look: 'mono', lookStrength: 0.6, tone: { brightness: 0.06, contrast: -0.05 } },
  { id: 'filter-pop', name: 'Pop', category: 'vivid', look: 'vivid', lookStrength: 0.9, tone: { saturation: 0.1 } },
  {
    id: 'filter-teal-orange',
    name: 'Teal & Orange',
    category: 'film',
    look: 'none',
    lookStrength: 1,
    tone: {},
    grade: {
      split: { shadows: '#0f4f5c', highlights: '#ffb469', amount: 0.45 },
      vibrance: 0.15,
      exposure: 0.05,
    },
  },
  {
    id: 'filter-noir-curve',
    name: 'Noir Curve',
    category: 'mono',
    look: 'mono',
    lookStrength: 1,
    tone: { contrast: 0.08 },
    grade: {
      curves: {
        master: [
          { x: 0, y: 0 },
          { x: 0.25, y: 0.17 },
          { x: 0.75, y: 0.84 },
          { x: 1, y: 1 },
        ],
      },
      effects: { grain: 0.2 },
    },
  },
  {
    id: 'filter-film-grain',
    name: 'Film Grain',
    category: 'film',
    look: 'warm',
    lookStrength: 0.35,
    tone: {},
    grade: {
      wheels: { lift: { b: 0.04 }, gain: { r: 0.03 } },
      effects: { grain: 0.35, vignette: 0.35 },
    },
  },
  {
    id: 'filter-glow',
    name: 'Soft Glow',
    category: 'mood',
    look: 'vintage',
    lookStrength: 0.3,
    tone: { brightness: 0.03 },
    grade: {
      effects: { glow: 0.45, glowRadius: 24 },
      split: { shadows: '#33284d', highlights: '#fff0d6', amount: 0.2 },
    },
  },
];

export const TEMPLATE_PRESETS: TemplatePreset[] = [
  {
    id: 'template-punch-cut',
    name: 'Punch Cut',
    category: 'social',
    note: 'Fast, loud, straight to the point.',
    filter: 'filter-pop',
    effect: 'fx-pulse',
    text: 'text-punch',
    caption: 'caption-bold',
    transition: 'flash',
  },
  {
    id: 'template-warm-story',
    name: 'Warm Story',
    category: 'social',
    note: 'Soft light, gentle drift, friendly captions.',
    filter: 'filter-golden',
    effect: 'fx-drift-right',
    text: 'text-boxed-header',
    caption: 'caption-warm',
    transition: 'dissolve',
  },
  {
    id: 'template-clean-promo',
    name: 'Clean Promo',
    category: 'promo',
    note: 'Monochrome product cut with a quiet title.',
    filter: 'filter-noir',
    effect: 'fx-push-in',
    text: 'text-clean-slate',
    caption: 'caption-clean',
    transition: 'fade',
  },
  {
    id: 'template-night-drive',
    name: 'Night Drive',
    category: 'promo',
    note: 'Cool grade, slow zoom, editorial title.',
    filter: 'filter-night',
    effect: 'fx-slow-zoom',
    text: 'text-editorial',
    caption: 'caption-clean',
    transition: 'dissolve',
  },
  {
    id: 'template-hype-reel',
    name: 'Hype Reel',
    category: 'music',
    note: 'High energy, handheld moves, punch cuts.',
    filter: 'filter-sunset',
    effect: 'fx-handheld',
    text: 'text-call-out',
    caption: 'caption-warm',
    transition: 'slide',
  },
  {
    id: 'template-minimal',
    name: 'Minimal',
    category: 'music',
    note: 'No grade, no noise. Just the edit.',
    filter: 'filter-dream',
    effect: 'fx-float',
    text: 'text-credits',
    caption: 'caption-clean',
    transition: 'fade',
  },
];

/** The category rails the panel shows, Favorites first; sections without categories use just those. */
export const CATEGORY_ORDER: Record<string, string[]> = {
  text: [
    'titles', 'kinetic', 'cinematic', 'neon', 'retro', 'social', 'minimal', 'subtitles', 'lower', 'outro',
    'glow', 'outline', 'shadow', 'extrude', 'chroma', 'texture', 'mask', 'blend', 'motion',
  ],
  stickers: ['shapes', 'badges', 'symbols', 'faces'],
  effects: [...EFFECT_CATEGORY_ORDER],
  vfx: [...VFX_CATEGORY_ORDER],
  transitions: [...TRANSITION_CATEGORY_ORDER],
  filters: ['film', 'mood', 'mono', 'vivid'],
  captions: ['basic', 'boxed', 'bold', 'social'],
  templates: ['social', 'promo', 'music'],
};

export function findText(id: string): TextPreset | undefined {
  return ALL_TEXT_PRESETS.find((preset) => preset.id === id);
}
export function findSticker(id: string): StickerPreset | undefined {
  return STICKER_PRESETS.find((preset) => preset.id === id);
}
export function findEffect(id: string): EffectPreset | undefined {
  return EFFECT_PRESETS.find((preset) => preset.id === id);
}
export function findVfx(id: string): VfxPreset | undefined {
  return VFX_PRESETS.find((preset) => preset.id === id);
}
export function findTransition(id: string): TransitionPreset | undefined {
  return TRANSITION_PRESETS.find((preset) => preset.id === id);
}
export function findFilter(id: string): FilterPreset | undefined {
  return FILTER_PRESETS.find((preset) => preset.id === id);
}
export function findCaption(id: string): CaptionPreset | undefined {
  return CAPTION_PRESETS.find((preset) => preset.id === id);
}
export function findTemplate(id: string): TemplatePreset | undefined {
  return TEMPLATE_PRESETS.find((preset) => preset.id === id);
}
export function findRamp(id: string): SpeedRampPreset | undefined {
  return SPEED_RAMP_PRESETS.find((preset) => preset.id === id);
}

/* ---- placement helpers ---- */

function freeStart(project: Project, trackId: string, at: number, duration: number): number {
  const track = project.tracks.find((candidate) => candidate.id === trackId);
  let start = Math.max(0, at);
  if (track === undefined) return start;
  for (const clip of [...track.clips].sort((a, b) => a.start - b.start)) {
    if (start + duration <= clip.start + 1e-6) break;
    if (start < clip.start + clip.duration - 1e-6) start = clip.start + clip.duration;
  }
  return Math.round(start * 1000) / 1000;
}

export type TitlePlacement = { ops: PresetOp[]; trackId: string; clipId: string; start: number };

/**
 * Put an editable title on the caption track whose first free slot at/after the playhead is
 * earliest, creating a track when needed. When every caption track is full past the film end, a
 * new caption track takes the title at the playhead instead of pushing it past the end.
 */
export function titlePlacementOps(project: Project, playhead: number, duration = 3): TitlePlacement {
  const captionTracks = project.tracks.filter((track) => track.kind === 'caption' && !track.locked);
  const filmEnd = durationOf(project);
  let existing: Track | undefined;
  let start = Math.max(0, playhead);
  let best = Number.POSITIVE_INFINITY;
  for (const track of captionTracks) {
    const slot = freeStart(project, track.id, playhead, duration);
    if (slot < best) {
      best = slot;
      existing = track;
      start = slot;
    }
  }
  if (existing === undefined || (best >= filmEnd - 1e-6 && playhead < filmEnd - 1e-6)) {
    existing = undefined;
    start = Math.round(Math.max(0, playhead) * 1000) / 1000;
  }
  const trackId = existing?.id ?? newId('trk');
  const clipId = newId('clp');
  const ops: PresetOp[] = [];
  if (existing === undefined) ops.push({ op: 'track.add', args: { id: trackId, kind: 'caption' } });
  const fontSize = Math.round(Math.min(160, Math.max(56, project.height * 0.09)));
  ops.push({
    op: 'clip.add',
    args: {
      id: clipId,
      trackId,
      assetId: null,
      start,
      duration,
      text: {
        value: 'Your title',
        fontFamily: 'Arial Black',
        fontSize,
        bold: true,
        color: '#FFFFFF',
        letterSpacing: 1,
        outlineColor: '#000000',
        outlineWidth: 4,
        shadow: 2,
        shadowColor: '#000000',
        animation: 'rise',
      },
    },
  });
  return { ops, trackId, clipId, start };
}

export type ShapePlacement = { ops: PresetOp[]; trackId: string; clipId: string; start: number };

/** Put a three-second vector shape layer on the first free video track, creating one when needed. */
export function shapePlacementOps(
  project: Project,
  playhead: number,
  duration = 3,
  kind: ShapeKind = 'rect',
  trackId?: string,
): ShapePlacement {
  let existing: Track | undefined;
  if (trackId === undefined) {
    existing = project.tracks.find((track) => track.kind === 'video' && !track.locked);
  } else {
    existing = project.tracks.find((track) => track.id === trackId);
    if (existing === undefined) {
      throw new XuemintError('TRACK_NOT_FOUND', `No track ${trackId} in this project.`, { trackId });
    }
    if (existing.kind !== 'video') {
      throw new XuemintError('INVALID_ARGS', `Shape layers need a video track; ${trackId} is ${existing.kind}.`, { trackId });
    }
  }
  const targetId = existing?.id ?? newId('trk');
  const clipId = newId('clp');
  const ops: PresetOp[] = [];
  if (existing === undefined) ops.push({ op: 'track.add', args: { id: targetId, kind: 'video' } });
  const start = freeStart(project, targetId, playhead, duration);
  ops.push({
    op: 'clip.add',
    args: { id: clipId, trackId: targetId, assetId: null, start, duration, shape: { shapes: [defaultShapeItem(kind)] } },
  });
  return { ops, trackId: targetId, clipId, start };
}

export type ParticlePlacement = { ops: PresetOp[]; trackId: string; clipId: string; start: number };

/** Put a particle layer on the first free video track, creating one when needed. */
export function particlePlacementOps(
  project: Project,
  playhead: number,
  preset: ParticlePreset = 'dust',
  duration = 4,
  trackId?: string,
  sprite?: string | null,
): ParticlePlacement {
  let existing: Track | undefined;
  if (trackId === undefined) {
    existing = project.tracks.find((track) => track.kind === 'video' && !track.locked);
  } else {
    existing = project.tracks.find((track) => track.id === trackId);
    if (existing === undefined) {
      throw new XuemintError('TRACK_NOT_FOUND', `No track ${trackId} in this project.`, { trackId });
    }
    if (existing.kind !== 'video') {
      throw new XuemintError('INVALID_ARGS', `Particle layers need a video track; ${trackId} is ${existing.kind}.`, { trackId });
    }
  }
  const targetId = existing?.id ?? newId('trk');
  const clipId = newId('clp');
  const ops: PresetOp[] = [];
  if (existing === undefined) ops.push({ op: 'track.add', args: { id: targetId, kind: 'video' } });
  const start = freeStart(project, targetId, playhead, duration);
  ops.push({
    op: 'clip.add',
    args: {
      id: clipId,
      trackId: targetId,
      assetId: null,
      start,
      duration,
      particles: sprite === undefined || sprite === null ? { preset } : { preset, sprite },
    },
  });
  return { ops, trackId: targetId, clipId, start };
}

export type WaveformPlacement = { ops: PresetOp[]; trackId: string; clipId: string; start: number };

/** Put an audio-reactive waveform layer on the first free video track, creating one when needed. */
export function waveformPlacementOps(
  project: Project,
  playhead: number,
  layer: Partial<WaveformLayer> & { sourceClipId: string },
  duration = 4,
  trackId?: string,
): WaveformPlacement {
  let existing: Track | undefined;
  if (trackId === undefined) {
    existing = project.tracks.find((track) => track.kind === 'video' && !track.locked);
  } else {
    existing = project.tracks.find((track) => track.id === trackId);
    if (existing === undefined) {
      throw new XuemintError('TRACK_NOT_FOUND', `No track ${trackId} in this project.`, { trackId });
    }
    if (existing.kind !== 'video') {
      throw new XuemintError('INVALID_ARGS', `Waveform layers need a video track; ${trackId} is ${existing.kind}.`, { trackId });
    }
  }
  const targetId = existing?.id ?? newId('trk');
  const clipId = newId('clp');
  const ops: PresetOp[] = [];
  if (existing === undefined) ops.push({ op: 'track.add', args: { id: targetId, kind: 'video' } });
  const start = freeStart(project, targetId, playhead, duration);
  ops.push({
    op: 'clip.add',
    args: { id: clipId, trackId: targetId, assetId: null, start, duration, waveform: layer },
  });
  return { ops, trackId: targetId, clipId, start };
}

export type AdjustmentPlacement = { ops: PresetOp[]; trackId: string; clipId: string; start: number };

/**
 * Put an empty adjustment layer on top of the video stack: reuse the topmost track when it holds
 * nothing but adjustment layers, otherwise add a new video track above every existing one, so the
 * adjustment always grades the layers beneath it.
 */
export function adjustmentPlacementOps(
  project: Project,
  playhead: number,
  duration = 2,
  name?: string,
): AdjustmentPlacement {
  const last = project.tracks[project.tracks.length - 1];
  const reusable =
    last !== undefined &&
    last.kind === 'video' &&
    !last.locked &&
    last.clips.every((clip) => clip.adjustment);
  const trackId = reusable ? last.id : newId('trk');
  const clipId = newId('clp');
  const ops: PresetOp[] = [];
  if (!reusable) {
    ops.push({
      op: 'track.add',
      args: name === undefined ? { id: trackId, kind: 'video' } : { id: trackId, kind: 'video', name },
    });
  }
  const start = freeStart(project, trackId, playhead, duration);
  ops.push({
    op: 'clip.add',
    args: {
      id: clipId,
      trackId,
      assetId: null,
      start,
      duration,
      adjustment: true,
    },
  });
  return { ops, trackId, clipId, start };
}

/* ---- operation builders: every preset becomes ordinary edits ---- */

/** Picture clips are the grade/effect targets; text-only layers never take a picture effect. */
function pictureClips(project: Project): Array<{ trackId: string; clipId: string }> {
  const out: Array<{ trackId: string; clipId: string }> = [];
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      if (clip.assetId !== null) out.push({ trackId: track.id, clipId: clip.id });
    }
  }
  return out;
}

/**
 * The clips a picture effect or grade lands on: one clip when the caller named one, otherwise
 * every picture clip — the same "apply to what you are looking at" rule for every preset.
 */
function targets(project: Project, clipId?: string): Array<{ trackId: string; clipId: string }> {
  if (clipId !== undefined) {
    for (const track of project.tracks) {
      if (track.clips.some((clip) => clip.id === clipId)) return [{ trackId: track.id, clipId }];
    }
    return [];
  }
  return pictureClips(project);
}

function styleArgs(style: TextStyleFields, fontSize: number): Record<string, unknown> {
  return {
    fontFamily: style.fontFamily,
    fontSize,
    color: style.color,
    bold: style.bold ?? false,
    italic: style.italic ?? false,
    uppercase: style.uppercase ?? false,
    letterSpacing: style.letterSpacing ?? 0,
    outlineColor: style.outlineColor,
    outlineWidth: style.outlineWidth,
    shadow: style.shadow,
    shadowColor: style.shadowColor,
    box: style.box ?? false,
    boxColor: style.boxColor ?? '#000000',
    boxOpacity: style.boxOpacity ?? 1,
    boxPadding: style.boxPadding ?? 18,
    align: style.align ?? 'center',
    x: style.x ?? 0.5,
    y: style.y ?? 0.5,
    animation: style.animation,
    underline: style.underline ?? false,
    fill: style.fill ?? 'solid',
    fillColor2: style.fillColor2 ?? '#000000',
    fillAngle: style.fillAngle ?? 180,
    reveal: style.reveal ?? 'none',
    revealInterval: style.revealInterval ?? 0.16,
    highlightColor: style.highlightColor ?? '#FFD166',
    curve: style.curve ?? 0,
    glow: style.glow ?? 0,
    glowColor: style.glowColor ?? '#FFFFFF',
    glowStrength: style.glowStrength ?? 0.85,
    outline2Width: style.outline2Width ?? 0,
    outline2Color: style.outline2Color ?? '#FFFFFF',
    frame: style.frame ?? 'none',
    frameColor: style.frameColor ?? '#FFFFFF',
    frameWidth: style.frameWidth ?? 3,
    framePadding: style.framePadding ?? 12,
    extrude: style.extrude ?? 0,
    extrudeAngle: style.extrudeAngle ?? 45,
    extrudeColor: style.extrudeColor ?? '#111111',
    rgbSplit: style.rgbSplit ?? 0,
    rgbAngle: style.rgbAngle ?? 0,
    texture: style.texture ?? 'none',
    textureStrength: style.textureStrength ?? 0.5,
    motionBlur: style.motionBlur ?? 0,
    motionBlurAngle: style.motionBlurAngle ?? 0,
    textBlend: style.textBlend ?? 'normal',
    shadowLayers: style.shadowLayers ?? 0,
    shadowBlur: style.shadowBlur ?? 0,
    easing: style.easing ?? 'linear',
    exitAnimation: style.exitAnimation ?? 'none',
    exitDuration: style.exitDuration ?? 0.35,
  };
}

/** A styled title at the playhead: place it first, then dress it with one style pass. */
export function textPresetOps(
  project: Project,
  preset: TextPreset,
  playhead: number,
  value?: string,
): PresetOp[] {
  const words = value ?? preset.value ?? 'Your title';
  const runs = preset.value === words && preset.runs !== undefined ? preset.runs : undefined;
  const placement = titlePlacementOps(project, playhead);
  const fontSize = Math.round(Math.min(200, Math.max(28, project.height * preset.size)));
  return [
    ...placement.ops,
    {
      op: 'clip.setText',
      args: {
        clipId: placement.clipId,
        value: words,
        ...(runs === undefined ? {} : { runs }),
        ...styleArgs(preset.style, fontSize),
      },
    },
  ];
}

/** A grade: the named look plus the tone nudges a preset layers over it. */
export function filterOps(project: Project, preset: FilterPreset, clipId?: string): PresetOp[] {
  return targets(project, clipId).map((target) => ({
    op: 'clip.update',
    args: {
      clipId: target.clipId,
      look: preset.look,
      lookStrength: preset.lookStrength,
      brightness: preset.tone.brightness ?? 0,
      contrast: preset.tone.contrast ?? 0,
      saturation: preset.tone.saturation ?? 0,
      temperature: preset.tone.temperature ?? 0,
      ...(preset.grade === undefined ? {} : { grade: preset.grade }),
    },
  }));
}

/** A picture effect: how the frame moves while the clip plays. */
export function effectOps(project: Project, preset: EffectPreset, clipId?: string): PresetOp[] {
  return targets(project, clipId).map((target) => ({
    op: 'clip.update',
    args: { clipId: target.clipId, motion: preset.motion, motionStrength: preset.motionStrength },
  }));
}

/** A visual-effect preset: sets the clip's ordered VFX stack (picture clips only). */
export function vfxOps(project: Project, preset: VfxPreset, clipId?: string): PresetOp[] {
  return targets(project, clipId).map((target) => ({
    op: 'clip.update',
    args: { clipId: target.clipId, effects: preset.effects.map((item) => ({ ...item })) },
  }));
}

/** The speed keys of a ramp preset scaled to a clip's duration (keys are fractions of the clip). */
export function speedRampKeys(preset: SpeedRampPreset, duration: number): Keyframe[] {
  const keys: Keyframe[] = [];
  for (const key of preset.keys) {
    const at = Math.min(duration, Math.max(0, Number((key.at * duration).toFixed(3))));
    const entry: Keyframe = {
      at,
      value: key.value,
      ease: 'linear',
      ...(key.bezier === undefined ? {} : { bezier: [key.bezier[0], key.bezier[1], key.bezier[2], key.bezier[3]] as [number, number, number, number] }),
    };
    const previous = keys[keys.length - 1];
    if (previous !== undefined && Math.abs(previous.at - at) < 1e-9) keys[keys.length - 1] = entry;
    else keys.push(entry);
  }
  return keys;
}

/** A speed ramp preset: speed keys scaled to the clip's duration, merged into its keyframes. */
export function rampOps(project: Project, preset: SpeedRampPreset, clipId?: string): PresetOp[] {
  const ops: PresetOp[] = [];
  for (const target of targets(project, clipId)) {
    const clip = project.tracks.flatMap((track) => track.clips).find((candidate) => candidate.id === target.clipId);
    if (clip === undefined) continue;
    ops.push({
      op: 'clip.update',
      args: { clipId: clip.id, keyframes: { ...clip.keyframes, speed: speedRampKeys(preset, clip.duration) } },
    });
  }
  return ops;
}

/** A transition preset: attaches the arrival transition to a clip that sits on a cut. */
export function transitionOps(project: Project, preset: TransitionPreset, clipId?: string): PresetOp[] {
  const candidates = clipId !== undefined ? targets(project, clipId) : pictureClips(project);
  return candidates.map((target) => ({
    op: 'clip.update',
    args: { clipId: target.clipId, transition: { kind: preset.kind, duration: preset.duration } },
  }));
}

/** The adjustment sliders: one update per touched clip, only the fields the caller sends. */
export function adjustmentOps(
  project: Project,
  patch: {
    brightness?: number;
    contrast?: number;
    saturation?: number;
    temperature?: number;
    opacity?: number;
  },
  clipId?: string,
): PresetOp[] {
  return targets(project, clipId).map((target) => ({ op: 'clip.update', args: { clipId: target.clipId, ...patch } }));
}

/** Caption style belongs to the track; create the caption track when the film has none. */
export function captionStyleOps(project: Project, preset: CaptionPreset, trackId?: string): PresetOp[] {
  const s = preset.style;
  const style: Partial<CaptionStyle> = {
    fontFamily: s.fontFamily,
    fontSize: 42,
    color: s.color,
    bold: s.bold ?? false,
    italic: s.italic ?? false,
    uppercase: s.uppercase ?? false,
    letterSpacing: s.letterSpacing ?? 0,
    outlineColor: s.outlineColor,
    outlineWidth: s.outlineWidth,
    shadow: s.shadow,
    shadowColor: s.shadowColor,
    box: s.box ?? false,
    boxColor: s.boxColor ?? '#000000',
    boxOpacity: s.boxOpacity ?? 1,
    boxPadding: s.boxPadding ?? 18,
    underline: s.underline ?? false,
    fill: s.fill ?? 'solid',
    fillColor2: s.fillColor2 ?? '#000000',
    fillAngle: s.fillAngle ?? 180,
    reveal: s.reveal ?? 'none',
    revealInterval: s.revealInterval ?? 0.16,
    highlightColor: s.highlightColor ?? '#FFD166',
    curve: s.curve ?? 0,
    glow: s.glow ?? 0,
    glowColor: s.glowColor ?? '#FFFFFF',
    glowStrength: s.glowStrength ?? 0.85,
    outline2Width: s.outline2Width ?? 0,
    outline2Color: s.outline2Color ?? '#FFFFFF',
    frame: s.frame ?? 'none',
    frameColor: s.frameColor ?? '#FFFFFF',
    frameWidth: s.frameWidth ?? 3,
    framePadding: s.framePadding ?? 12,
    extrude: s.extrude ?? 0,
    extrudeAngle: s.extrudeAngle ?? 45,
    extrudeColor: s.extrudeColor ?? '#111111',
    rgbSplit: s.rgbSplit ?? 0,
    rgbAngle: s.rgbAngle ?? 0,
    texture: s.texture ?? 'none',
    textureStrength: s.textureStrength ?? 0.5,
    motionBlur: s.motionBlur ?? 0,
    motionBlurAngle: s.motionBlurAngle ?? 0,
    textBlend: s.textBlend ?? 'normal',
    shadowLayers: s.shadowLayers ?? 0,
    shadowBlur: s.shadowBlur ?? 0,
    easing: s.easing ?? 'linear',
    exitAnimation: s.exitAnimation ?? 'none',
    exitDuration: s.exitDuration ?? 0.35,
    position: preset.position,
    margin: preset.margin,
  };
  if (trackId !== undefined) {
    return [{ op: 'track.update', args: { trackId, caption: style } }];
  }
  const tracks = project.tracks.filter((track) => track.kind === 'caption' && !track.locked);
  if (tracks.length > 0) {
    return tracks.map((track) => ({ op: 'track.update', args: { trackId: track.id, caption: style } }));
  }
  const created = `trk-${preset.id}`;
  return [
    { op: 'track.add', args: { id: created, kind: 'caption' } },
    { op: 'track.update', args: { trackId: created, name: 'Captions', caption: style } },
  ];
}

/** A template dresses the whole film in one batch: grade, move, arrivals, title, captions. */
export function templateOps(project: Project, preset: TemplatePreset, playhead: number): PresetOp[] {
  const filter = findFilter(preset.filter);
  const effect = findEffect(preset.effect);
  const text = findText(preset.text);
  const caption = findCaption(preset.caption);
  const ops: PresetOp[] = [];
  for (const target of pictureClips(project)) {
    if (filter !== undefined) {
      ops.push({
        op: 'clip.update',
        args: {
          ...target,
          look: filter.look,
          lookStrength: filter.lookStrength,
          brightness: filter.tone.brightness ?? 0,
          contrast: filter.tone.contrast ?? 0,
          saturation: filter.tone.saturation ?? 0,
          temperature: filter.tone.temperature ?? 0,
        },
      });
    }
    if (effect !== undefined) {
      ops.push({
        op: 'clip.update',
        args: { ...target, motion: effect.motion, motionStrength: effect.motionStrength },
      });
    }
    ops.push({
      op: 'clip.update',
      args: { ...target, transition: { kind: preset.transition, duration: 0.5 } },
    });
  }
  if (text !== undefined) ops.push(...textPresetOps(project, text, playhead, preset.name));
  if (caption !== undefined) ops.push(...captionStyleOps(project, caption));
  return ops;
}

/** Every preset id the tools accept, grouped by what the id dresses. */
export function presetKind(id: string): 'text' | 'sticker' | 'effect' | 'vfx' | 'transition' | 'filter' | 'caption' | 'template' | 'ramp' | null {
  if (findText(id) !== undefined) return 'text';
  if (findSticker(id) !== undefined) return 'sticker';
  if (findEffect(id) !== undefined) return 'effect';
  if (findVfx(id) !== undefined) return 'vfx';
  if (findTransition(id) !== undefined) return 'transition';
  if (findFilter(id) !== undefined) return 'filter';
  if (findCaption(id) !== undefined) return 'caption';
  if (findTemplate(id) !== undefined) return 'template';
  if (findRamp(id) !== undefined) return 'ramp';
  return null;
}

export type PresetRequest = {
  preset: string;
  /** Seconds on the timeline where a title or template starts. */
  at?: number;
  /** The words a text preset carries. */
  value?: string;
  /** Aim a grade or effect at one clip instead of every picture clip. */
  clipId?: string;
};

/**
 * One entry point for the tools: expand a preset id into its operations. A sticker id returns
 * its kind but no operations here — the art has to be imported first, which needs a file system.
 */
export function presetOps(project: Project, request: PresetRequest): PresetOp[] {
  const kind = presetKind(request.preset);
  if (kind === 'text') {
    const preset = findText(request.preset)!;
    return textPresetOps(project, preset, request.at ?? 0, request.value ?? preset.value ?? preset.name);
  }
  if (kind === 'effect') return effectOps(project, findEffect(request.preset)!, request.clipId);
  if (kind === 'vfx') return vfxOps(project, findVfx(request.preset)!, request.clipId);
  if (kind === 'transition') return transitionOps(project, findTransition(request.preset)!, request.clipId);
  if (kind === 'filter') return filterOps(project, findFilter(request.preset)!, request.clipId);
  if (kind === 'caption') return captionStyleOps(project, findCaption(request.preset)!);
  if (kind === 'template') return templateOps(project, findTemplate(request.preset)!, request.at ?? 0);
  if (kind === 'ramp') return rampOps(project, findRamp(request.preset)!, request.clipId);
  return [];
}