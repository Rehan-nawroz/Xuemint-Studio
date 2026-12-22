import {
  newId,
  type CaptionStyle,
  type GradePatch,
  type Look,
  type Motion,
  type Project,
  type TextAnimation,
} from '@xuemint/schema';

/**
 * The creative catalog, shared by the panel and the agent: one vocabulary of named presets
 * (text looks, stickers, picture effects, grades, caption looks, whole-film templates) whose
 * entries expand into ordinary document operations. Keeping the data here means the tools and
 * the interface can never drift apart.
 */

/** An editing operation as the store and the tools pass them: a dotted id and its arguments. */
export type PresetOp = { op: string; args: Record<string, unknown> };

export type TextPresetCategory = 'titles' | 'subtitles' | 'lower' | 'outro';
export type StickerCategory = 'shapes' | 'badges' | 'symbols' | 'faces';
export type EffectCategory = 'motion' | 'energy' | 'drift';
export type FilterCategory = 'film' | 'mood' | 'mono' | 'vivid';
export type CaptionCategory = 'basic' | 'boxed' | 'bold';
export type TemplateCategory = 'social' | 'promo' | 'music';

/** A text look: which typeface fields a preset sets. Font size comes from `size` × canvas height. */
export type TextStyleFields = {
  fontFamily: string;
  color: string;
  bold?: boolean;
  italic?: boolean;
  uppercase?: boolean;
  letterSpacing?: number;
  outlineColor: string;
  outlineWidth: number;
  shadow: number;
  shadowColor: string;
  box?: boolean;
  boxColor?: string;
  boxOpacity?: number;
  boxPadding?: number;
  align?: 'left' | 'center' | 'right';
  x?: number;
  y?: number;
  animation: TextAnimation;
};

export type TextPreset = {
  id: string;
  name: string;
  category: TextPresetCategory;
  /** Text height as a fraction of the canvas height, like the built-in title. */
  size: number;
  style: TextStyleFields;
};

export type StickerPreset = { id: string; name: string; category: StickerCategory };

export type EffectPreset = {
  id: string;
  name: string;
  category: EffectCategory;
  motion: Motion;
  motionStrength: number;
};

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

export type CaptionPreset = {
  id: string;
  name: string;
  category: CaptionCategory;
  position: 'bottom' | 'center' | 'top';
  margin: number;
  style: TextStyleFields;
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

export const TEXT_PRESETS: TextPreset[] = [
  {
    id: 'text-punch',
    name: 'Punch',
    category: 'titles',
    size: 0.1,
    style: {
      fontFamily: 'Arial Black',
      color: '#FFFFFF',
      bold: true,
      uppercase: true,
      letterSpacing: 2,
      outlineColor: '#000000',
      outlineWidth: 5,
      shadow: 3,
      shadowColor: '#000000',
      animation: 'pop',
    },
  },
  {
    id: 'text-clean-slate',
    name: 'Clean Slate',
    category: 'titles',
    size: 0.09,
    style: {
      fontFamily: 'Arial',
      color: '#FFFFFF',
      outlineColor: '#000000',
      outlineWidth: 0,
      shadow: 2,
      shadowColor: '#000000',
      animation: 'fade',
    },
  },
  {
    id: 'text-editorial',
    name: 'Editorial',
    category: 'titles',
    size: 0.09,
    style: {
      fontFamily: 'Georgia',
      color: '#F2E9DC',
      italic: true,
      letterSpacing: 1,
      outlineColor: '#000000',
      outlineWidth: 0,
      shadow: 3,
      shadowColor: '#000000',
      animation: 'rise',
    },
  },
  {
    id: 'text-boxed-header',
    name: 'Boxed Header',
    category: 'titles',
    size: 0.08,
    style: {
      fontFamily: 'Arial',
      color: '#FFFFFF',
      bold: true,
      outlineColor: '#000000',
      outlineWidth: 0,
      shadow: 0,
      shadowColor: '#000000',
      box: true,
      boxColor: '#141618',
      boxOpacity: 0.85,
      boxPadding: 26,
      animation: 'slide',
    },
  },
  {
    id: 'text-sub-light',
    name: 'Light Sub',
    category: 'subtitles',
    size: 0.05,
    style: {
      fontFamily: 'Arial',
      color: '#FFFFFF',
      outlineColor: '#000000',
      outlineWidth: 2,
      shadow: 1,
      shadowColor: '#000000',
      y: 0.82,
      animation: 'fade',
    },
  },
  {
    id: 'text-sub-bold',
    name: 'Bold Sub',
    category: 'subtitles',
    size: 0.055,
    style: {
      fontFamily: 'Arial Black',
      color: '#FFFFFF',
      outlineColor: '#000000',
      outlineWidth: 3,
      shadow: 2,
      shadowColor: '#000000',
      y: 0.82,
      animation: 'rise',
    },
  },
  {
    id: 'text-karaoke',
    name: 'Karaoke',
    category: 'subtitles',
    size: 0.06,
    style: {
      fontFamily: 'Arial Black',
      color: '#FFD166',
      bold: true,
      outlineColor: '#000000',
      outlineWidth: 3,
      shadow: 2,
      shadowColor: '#000000',
      y: 0.8,
      animation: 'pop',
    },
  },
  {
    id: 'text-lower-bar',
    name: 'Lower Bar',
    category: 'lower',
    size: 0.055,
    style: {
      fontFamily: 'Arial',
      color: '#FFFFFF',
      bold: true,
      align: 'left',
      x: 0.36,
      y: 0.8,
      outlineColor: '#000000',
      outlineWidth: 0,
      shadow: 0,
      shadowColor: '#000000',
      box: true,
      boxColor: '#141618',
      boxOpacity: 0.8,
      boxPadding: 20,
      animation: 'slide',
    },
  },
  {
    id: 'text-lower-line',
    name: 'Lower Line',
    category: 'lower',
    size: 0.05,
    style: {
      fontFamily: 'Arial',
      color: '#FFFFFF',
      bold: true,
      align: 'left',
      x: 0.36,
      y: 0.82,
      outlineColor: '#D6336C',
      outlineWidth: 1,
      shadow: 2,
      shadowColor: '#000000',
      animation: 'rise',
    },
  },
  {
    id: 'text-end-card',
    name: 'End Card',
    category: 'outro',
    size: 0.11,
    style: {
      fontFamily: 'Arial Black',
      color: '#FFFFFF',
      uppercase: true,
      letterSpacing: 3,
      outlineColor: '#000000',
      outlineWidth: 4,
      shadow: 3,
      shadowColor: '#000000',
      animation: 'zoom',
    },
  },
  {
    id: 'text-call-out',
    name: 'Call Out',
    category: 'outro',
    size: 0.08,
    style: {
      fontFamily: 'Arial Black',
      color: '#D6336C',
      bold: true,
      uppercase: true,
      letterSpacing: 2,
      outlineColor: '#FFFFFF',
      outlineWidth: 2,
      shadow: 2,
      shadowColor: '#000000',
      animation: 'stamp',
    },
  },
  {
    id: 'text-credits',
    name: 'Credits',
    category: 'outro',
    size: 0.045,
    style: {
      fontFamily: 'Georgia',
      color: '#F2E9DC',
      italic: true,
      letterSpacing: 2,
      outlineColor: '#000000',
      outlineWidth: 0,
      shadow: 1,
      shadowColor: '#000000',
      animation: 'fade',
    },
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

export const EFFECT_PRESETS: EffectPreset[] = [
  { id: 'fx-slow-zoom', name: 'Slow Zoom', category: 'motion', motion: 'zoom-in', motionStrength: 0.35 },
  { id: 'fx-push-in', name: 'Push In', category: 'motion', motion: 'zoom-in', motionStrength: 0.8 },
  { id: 'fx-pull-back', name: 'Pull Back', category: 'motion', motion: 'zoom-out', motionStrength: 0.6 },
  { id: 'fx-pulse', name: 'Pulse', category: 'energy', motion: 'zoom-in', motionStrength: 1.3 },
  { id: 'fx-handheld', name: 'Handheld', category: 'energy', motion: 'shake', motionStrength: 0.5 },
  { id: 'fx-drift-left', name: 'Drift Left', category: 'drift', motion: 'pan-left', motionStrength: 0.5 },
  { id: 'fx-drift-right', name: 'Drift Right', category: 'drift', motion: 'pan-right', motionStrength: 0.5 },
  { id: 'fx-rise', name: 'Rise', category: 'drift', motion: 'pan-up', motionStrength: 0.4 },
  { id: 'fx-float', name: 'Float', category: 'drift', motion: 'pan-down', motionStrength: 0.3 },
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

export const CAPTION_PRESETS: CaptionPreset[] = [
  {
    id: 'caption-clean',
    name: 'Clean',
    category: 'basic',
    position: 'bottom',
    margin: 10,
    style: {
      fontFamily: 'Arial',
      color: '#FFFFFF',
      outlineColor: '#000000',
      outlineWidth: 2,
      shadow: 1,
      shadowColor: '#000000',
      animation: 'fade',
    },
  },
  {
    id: 'caption-top-note',
    name: 'Top Note',
    category: 'basic',
    position: 'top',
    margin: 12,
    style: {
      fontFamily: 'Arial',
      color: '#FFFFFF',
      outlineColor: '#000000',
      outlineWidth: 2,
      shadow: 1,
      shadowColor: '#000000',
      animation: 'fade',
    },
  },
  {
    id: 'caption-boxed',
    name: 'Boxed',
    category: 'boxed',
    position: 'bottom',
    margin: 12,
    style: {
      fontFamily: 'Arial',
      color: '#FFFFFF',
      outlineColor: '#000000',
      outlineWidth: 0,
      shadow: 0,
      shadowColor: '#000000',
      box: true,
      boxColor: '#141618',
      boxOpacity: 0.85,
      boxPadding: 18,
      animation: 'fade',
    },
  },
  {
    id: 'caption-bold',
    name: 'Bold',
    category: 'bold',
    position: 'bottom',
    margin: 10,
    style: {
      fontFamily: 'Arial Black',
      color: '#FFFFFF',
      bold: true,
      outlineColor: '#000000',
      outlineWidth: 3,
      shadow: 2,
      shadowColor: '#000000',
      animation: 'rise',
    },
  },
  {
    id: 'caption-warm',
    name: 'Warm',
    category: 'bold',
    position: 'bottom',
    margin: 10,
    style: {
      fontFamily: 'Arial Black',
      color: '#FFD166',
      bold: true,
      outlineColor: '#000000',
      outlineWidth: 3,
      shadow: 2,
      shadowColor: '#000000',
      animation: 'pop',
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
  text: ['titles', 'subtitles', 'lower', 'outro'],
  stickers: ['shapes', 'badges', 'symbols', 'faces'],
  effects: ['motion', 'energy', 'drift'],
  filters: ['film', 'mood', 'mono', 'vivid'],
  captions: ['basic', 'boxed', 'bold'],
  templates: ['social', 'promo', 'music'],
};

export function findText(id: string): TextPreset | undefined {
  return TEXT_PRESETS.find((preset) => preset.id === id);
}
export function findSticker(id: string): StickerPreset | undefined {
  return STICKER_PRESETS.find((preset) => preset.id === id);
}
export function findEffect(id: string): EffectPreset | undefined {
  return EFFECT_PRESETS.find((preset) => preset.id === id);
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

/** Put an editable title on the first free caption track, creating one when needed. */
export function titlePlacementOps(project: Project, playhead: number, duration = 3): TitlePlacement {
  const existing = project.tracks.find((track) => track.kind === 'caption' && !track.locked);
  const trackId = existing?.id ?? newId('trk');
  const clipId = newId('clp');
  const ops: PresetOp[] = [];
  if (existing === undefined) ops.push({ op: 'track.add', args: { id: trackId, kind: 'caption' } });
  const start = freeStart(project, trackId, playhead, duration);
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
  };
}

/** A styled title at the playhead: place it first, then dress it with one style pass. */
export function textPresetOps(project: Project, preset: TextPreset, playhead: number, value = 'Your title'): PresetOp[] {
  const placement = titlePlacementOps(project, playhead);
  const fontSize = Math.round(Math.min(200, Math.max(28, project.height * preset.size)));
  return [
    ...placement.ops,
    { op: 'clip.setText', args: { clipId: placement.clipId, value, ...styleArgs(preset.style, fontSize) } },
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
export function captionStyleOps(project: Project, preset: CaptionPreset): PresetOp[] {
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
    position: preset.position,
    margin: preset.margin,
  };
  const tracks = project.tracks.filter((track) => track.kind === 'caption' && !track.locked);
  if (tracks.length > 0) {
    return tracks.map((track) => ({ op: 'track.update', args: { trackId: track.id, caption: style } }));
  }
  const trackId = `trk-${preset.id}`;
  return [
    { op: 'track.add', args: { id: trackId, kind: 'caption', name: 'Captions' } },
    { op: 'track.update', args: { trackId, caption: style } },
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
export function presetKind(id: string): 'text' | 'sticker' | 'effect' | 'filter' | 'caption' | 'template' | null {
  if (findText(id) !== undefined) return 'text';
  if (findSticker(id) !== undefined) return 'sticker';
  if (findEffect(id) !== undefined) return 'effect';
  if (findFilter(id) !== undefined) return 'filter';
  if (findCaption(id) !== undefined) return 'caption';
  if (findTemplate(id) !== undefined) return 'template';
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
    return textPresetOps(project, preset, request.at ?? 0, request.value ?? preset.name);
  }
  if (kind === 'effect') return effectOps(project, findEffect(request.preset)!, request.clipId);
  if (kind === 'filter') return filterOps(project, findFilter(request.preset)!, request.clipId);
  if (kind === 'caption') return captionStyleOps(project, findCaption(request.preset)!);
  if (kind === 'template') return templateOps(project, findTemplate(request.preset)!, request.at ?? 0);
  return [];
}