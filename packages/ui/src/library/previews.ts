import { resolveGrade, type Look, type Motion } from '@xuemint/schema';
import type { EffectPreset, FilterPreset, FilterTone } from './catalog.js';

/**
 * Preview photos for the creative catalog. The panel draws each effect and filter on a real
 * still so the person sees what the preset does before dropping it on a clip. The grade and the
 * camera come from the same numbers the renderer uses (@xuemint/schema resolveGrade and the
 * motion table), so the thumbnail is the film in miniature rather than an invented decoration.
 *
 * Photos live in /public/previews and are served at /previews/<name>.jpg.
 */

/** Preset id → preview photo. Every effect and filter has one; unmapped ids fall back. */
const PHOTO: Record<string, string> = {
  // effects — pick a still where the camera move reads at thumbnail size
  'fx-slow-zoom': 'forest-light',
  'fx-push-in': 'desert-caravan',
  'fx-pull-back': 'alpine-lake',
  'fx-pulse': 'studio-fashion',
  'fx-handheld': 'city-walk',
  'fx-drift-left': 'ocean-waves',
  'fx-drift-right': 'jungle-trail',
  'fx-rise': 'mossy-waterfall',
  'fx-float': 'cherry-blossom',
  // filters — pick a still where the tone shift is obvious
  'filter-golden': 'forest-light',
  'filter-cinema': 'city-walk',
  'filter-sepia': 'cherry-blossom',
  'filter-night': 'alpine-lake',
  'filter-dream': 'misty-meadow',
  'filter-sunset': 'ocean-waves',
  'filter-noir': 'studio-fashion',
  'filter-bleach': 'desert-caravan',
  'filter-pop': 'mossy-waterfall',
};

const FALLBACK = 'desert-caravan';

/** Absolute URL of a preset's preview still; unmapped effects cycle cleanly across the bundled photos. */
const EFFECT_PHOTOS = [
  'forest-light',
  'desert-caravan',
  'alpine-lake',
  'studio-fashion',
  'city-walk',
  'ocean-waves',
  'jungle-trail',
  'mossy-waterfall',
  'cherry-blossom',
  'misty-meadow',
];

function hashString(value: string): number {
  let h = 0;
  for (let i = 0; i < value.length; i += 1) {
    h = (h * 31 + value.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

export function previewSrc(id: string): string {
  const mapped = PHOTO[id];
  if (mapped) return `/previews/${mapped}.jpg`;
  if (id.startsWith('fx-')) return `/previews/${EFFECT_PHOTOS[hashString(id) % EFFECT_PHOTOS.length]}.jpg`;
  return `/previews/${FALLBACK}.jpg`;
}

/* ---- grade: CSS and ffmpeg receive the same numbers, only the spelling differs ---- */

function round(value: number): number {
  return Number(value.toFixed(4));
}

export type GradeStyle = { filter: string | null; tint: string | null; tintOpacity: number };

/**
 * A filter preset's grade as CSS: an svg-style filter chain for brightness/contrast/saturation
 * and a warm/cool wash for the temperature, exactly as the stage paints it.
 */
export function gradeStyle(look: Look, lookStrength: number, tone: FilterTone): GradeStyle {
  const grade = resolveGrade({
    look,
    lookStrength,
    brightness: tone.brightness ?? 0,
    contrast: tone.contrast ?? 0,
    saturation: tone.saturation ?? 0,
    temperature: tone.temperature ?? 0,
  });
  const parts: string[] = [];
  if (grade.brightness !== 0) parts.push(`brightness(${round(1 + grade.brightness)})`);
  if (grade.contrast !== 0) parts.push(`contrast(${round(1 + grade.contrast)})`);
  if (grade.saturation !== 0) parts.push(`saturate(${round(1 + grade.saturation)})`);
  return {
    filter: parts.length === 0 ? null : parts.join(' '),
    tint: grade.temperature === 0 ? null : grade.temperature > 0 ? '#FF9A3C' : '#4AA3FF',
    tintOpacity: grade.temperature === 0 ? 0 : Math.min(0.32, Math.abs(grade.temperature) * 0.25),
  };
}

/** Convenience for the filter presets the panel walks. */
export function filterGradeStyle(preset: FilterPreset): GradeStyle {
  return gradeStyle(preset.look, preset.lookStrength, preset.tone);
}

/* ---- motion: the camera the edit pretends to have, looped for the hover preview ---- */

/** Map a clip motion to the CSS animation family the preview uses. */
export function motionKey(motion: Motion): string {
  switch (motion) {
    case 'zoom-in':
    case 'zoom-in-ease':
    case 'dolly-zoom-in':
      return 'zoom-in';
    case 'zoom-out':
    case 'zoom-out-ease':
    case 'dolly-zoom-out':
      return 'zoom-out';
    case 'snap-zoom-in':
    case 'punch-in':
    case 'crash-zoom':
    case 'zoom-bounce':
      return 'punch';
    case 'snap-zoom-out':
    case 'punch-out':
      return 'zoom-out';
    case 'breathe':
    case 'pulse':
    case 'heartbeat':
      return 'breathe';
    case 'pan-left':
    case 'pan-left-ease':
    case 'whip-left':
    case 'drift-diag-tl':
    case 'drift-diag-bl':
      return 'pan-left';
    case 'pan-right':
    case 'pan-right-ease':
    case 'whip-right':
    case 'drift-diag-tr':
    case 'drift-diag-br':
      return 'pan-right';
    case 'pan-up':
    case 'pan-up-ease':
    case 'whip-up':
      return 'pan-up';
    case 'pan-down':
    case 'pan-down-ease':
    case 'whip-down':
      return 'pan-down';
    case 'shake':
    case 'handheld':
    case 'handheld-heavy':
    case 'camera-bump':
    case 'bass-hit':
    case 'impact-slam':
    case 'earthquake':
    case 'jitter':
    case 'shiver':
    case 'glitch-shake':
      return 'shake';
    case 'dutch-left':
    case 'roll-ccw':
      return 'tilt-left';
    case 'dutch-right':
    case 'roll-cw':
    case 'swirl-in':
      return 'tilt-right';
    case 'pendulum':
    case 'sway':
    case 'wobble':
      return 'sway';
    case 'orbit-left':
    case 'orbit-right':
      return 'orbit';
    default:
      return 'none';
  }
}

/** An effect preset's camera as the preview describes it. */
export function effectMotion(preset: EffectPreset): { key: string; strength: number } {
  return { key: motionKey(preset.motion), strength: preset.motionStrength };
}