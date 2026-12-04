import type { Look, Motion, TextAnimation } from '@mintdit/schema';

/**
 * The creative catalog the left panel browses. Every entry is data the apply layer turns into
 * ordinary document operations, so the panel stays a picker and the timeline stays the truth.
 */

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