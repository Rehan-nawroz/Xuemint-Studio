import { DUOTONE_STOPS, resolveGrade, type ClipEffect, type Look, type Motion, type TransitionKind } from '@xuemint/schema';
import type { EffectPreset, FilterPreset, FilterTone, VfxPreset } from './catalog.js';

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
  if (id.startsWith('fx-') || id.startsWith('vfx-') || id.startsWith('trans-')) {
    return `/previews/${EFFECT_PHOTOS[hashString(id) % EFFECT_PHOTOS.length]}.jpg`;
  }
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

/* ---- VFX: CSS approximations shared by library thumbnails and the Stage preview ---- */

export type VfxCssPreview = {
  filter: string | null;
  tint: string | null;
  tintOpacity: number;
  tintBlend: string;
  transform: string | null;
  scanlines: boolean;
  vignette: number;
  letterbox: number;
  textShadow?: string;
};

/** Build a lightweight CSS preview approximation for an ordered VFX stack. */
export function vfxPreviewStyle(effects: readonly ClipEffect[]): VfxCssPreview {
  const filters: string[] = [];
  let tint: string | null = null;
  let tintOpacity = 0;
  let tintBlend = 'screen';
  let transform: string | null = null;
  let scanlines = false;
  let vignette = 0;
  let letterbox = 0;

  for (const effect of effects) {
    const s = Math.min(2, Math.max(0, effect.strength));
    if (s <= 0) continue;
    switch (effect.id) {
      case 'rgb-split':
      case 'rgb-split-v':
      case 'rgb-split-diag':
      case 'glitch-slices':
        filters.push(`saturate(${round(1 + 0.25 * s)}) contrast(${round(1 + 0.1 * s)})`);
        tint = 'linear-gradient(90deg, rgba(255,40,80,0.45), transparent 45%, rgba(0,220,255,0.45))';
        tintOpacity = Math.min(0.6, 0.28 * s);
        tintBlend = 'screen';
        break;
      case 'scanlines':
        scanlines = true;
        break;
      case 'vhs':
        filters.push(`saturate(${round(Math.max(0.5, 1 - 0.18 * s))}) contrast(${round(1 + 0.08 * s)}) blur(${round(0.4 * s)}px)`);
        scanlines = true;
        break;
      case 'crt':
        scanlines = true;
        vignette = Math.max(vignette, Math.min(0.75, 0.45 * s));
        filters.push(`contrast(${round(1 + 0.12 * s)})`);
        break;
      case 'pixelate':
      case 'digital-mosaic':
        filters.push(`contrast(${round(1 + 0.12 * s)}) blur(${round(0.8 * s)}px)`);
        break;
      case 'bloom':
      case 'halation':
        filters.push(`brightness(${round(1 + 0.12 * s)}) contrast(${round(1 + 0.05 * s)})`);
        tint = effect.id === 'halation' ? 'radial-gradient(circle, rgba(255,95,45,0.45), transparent 70%)' : '#fff3dc';
        tintOpacity = Math.min(0.55, 0.25 * s);
        tintBlend = 'screen';
        break;
      case 'light-leak-warm':
        tint = 'linear-gradient(105deg, rgba(255,140,30,0.9), rgba(255,60,0,0.4) 40%, transparent 72%)';
        tintOpacity = Math.min(0.75, 0.45 * s);
        tintBlend = 'screen';
        break;
      case 'light-leak-cool':
        tint = 'linear-gradient(255deg, rgba(0,210,255,0.85), rgba(40,90,255,0.35) 45%, transparent 75%)';
        tintOpacity = Math.min(0.75, 0.45 * s);
        tintBlend = 'screen';
        break;
      case 'light-leak-prism':
        tint = 'linear-gradient(135deg, rgba(255,60,150,0.65), rgba(255,220,40,0.45) 40%, rgba(0,220,255,0.65) 80%)';
        tintOpacity = Math.min(0.7, 0.42 * s);
        tintBlend = 'screen';
        break;
      case 'film-burn':
        tint = 'radial-gradient(circle at 12% 18%, rgba(255,120,20,0.95), rgba(220,30,0,0.55) 38%, transparent 75%)';
        tintOpacity = Math.min(0.85, 0.58 * s);
        tintBlend = 'screen';
        break;
      case 'strobe-flash':
        filters.push(`brightness(${round(1 + 0.28 * s)}) contrast(${round(1 + 0.1 * s)})`);
        break;
      case 'spotlight':
        vignette = Math.max(vignette, Math.min(0.92, 0.65 * s));
        break;
      case 'dream-blur':
      case 'soft-focus':
      case 'box-blur':
      case 'motion-blur-h':
      case 'motion-blur-v':
      case 'motion-blur-diag':
        filters.push(`blur(${round(Math.min(8, (effect.id === 'soft-focus' ? 2 : 3.2) * s))}px)`);
        break;
      case 'posterize':
        filters.push(`contrast(${round(1 + 0.65 * s)}) saturate(${round(1 + 0.45 * s)})`);
        break;
      case 'edge-detect':
      case 'sketch':
        filters.push(`grayscale(${effect.id === 'sketch' ? 1 : 0.4}) contrast(${round(1 + 0.9 * s)}) invert(${effect.id === 'sketch' ? 0.1 : 0})`);
        break;
      case 'edge-neon':
        filters.push(`contrast(${round(1 + 0.85 * s)}) saturate(2) brightness(0.9)`);
        tint = 'linear-gradient(135deg, rgba(255,0,220,0.5), rgba(0,240,255,0.5))';
        tintOpacity = 0.45;
        tintBlend = 'screen';
        break;
      case 'emboss':
        filters.push(`grayscale(0.85) contrast(${round(1 + 0.4 * s)}) brightness(1.05)`);
        break;
      case 'duotone-cyber':
      case 'duotone-sunset':
      case 'duotone-noir':
      case 'duotone-emerald':
      case 'duotone-rose': {
        const stops = DUOTONE_STOPS[effect.id] ?? ['#111111', '#eeeeee'];
        filters.push(`grayscale(1) contrast(${round(1 + 0.25 * s)})`);
        tint = `linear-gradient(135deg, ${stops[0]}, ${stops[1]})`;
        tintOpacity = Math.min(0.85, 0.58 * s);
        tintBlend = 'color';
        break;
      }
      case 'thermal':
        filters.push('hue-rotate(190deg) saturate(2.8) contrast(1.4)');
        break;
      case 'xray':
        filters.push('grayscale(1) invert(1) contrast(1.25)');
        tint = '#38d2ff';
        tintOpacity = Math.min(0.55, 0.32 * s);
        tintBlend = 'color';
        break;
      case 'mirror-h':
        transform = 'scaleX(-1)';
        break;
      case 'mirror-v':
        transform = 'scaleY(-1)';
        break;
      case 'quad-mirror':
        transform = 'scale(0.92)';
        break;
      case 'fisheye':
        transform = `scale(${round(1 + 0.08 * s)})`;
        vignette = Math.max(vignette, Math.min(0.65, 0.32 * s));
        break;
      case 'pinch':
        transform = `scale(${round(Math.max(0.85, 1 - 0.04 * s))})`;
        break;
      case 'film-grain-8mm':
        vignette = Math.max(vignette, Math.min(0.7, 0.4 * s));
        filters.push(`contrast(${round(1 + 0.1 * s)}) sepia(${round(Math.min(0.4, 0.18 * s))})`);
        break;
      case 'film-grain-16mm':
      case 'film-grain-35mm':
        filters.push(`contrast(${round(1 + 0.06 * s)})`);
        break;
      case 'frame-flicker':
        filters.push(`brightness(${round(1 + 0.08 * s)})`);
        break;
      case 'gate-weave':
        transform = 'scale(1.03)';
        break;
      case 'sepia-vintage':
        filters.push(`sepia(${round(Math.min(1, 0.85 * s))})`);
        break;
      case 'bleach-bypass':
        filters.push(`saturate(${round(Math.max(0.2, 1 - 0.65 * s))}) contrast(${round(1 + 0.3 * s)})`);
        break;
      case 'cinema-scope':
        letterbox = Math.min(0.22, 0.12 * s);
        break;
    }
  }

  return {
    filter: filters.length > 0 ? filters.join(' ') : null,
    tint,
    tintOpacity,
    tintBlend,
    transform,
    scanlines,
    vignette,
    letterbox,
  };
}

export function vfxPresetPreview(preset: VfxPreset): VfxCssPreview {
  return vfxPreviewStyle(preset.effects);
}

/** Map a transition kind to a hover-preview CSS animation family. */
export function transitionPreviewKey(kind: TransitionKind): string {
  if (kind.startsWith('slide') || kind.startsWith('smooth') || kind.startsWith('cover') || kind.startsWith('reveal')) {
    if (kind.endsWith('up')) return 'pan-up';
    if (kind.endsWith('down')) return 'pan-down';
    if (kind.endsWith('right')) return 'pan-right';
    return 'pan-left';
  }
  if (kind.startsWith('wipe') || kind.startsWith('diag') || kind.startsWith('slice') || kind === 'wind-hr') {
    return 'wipe';
  }
  if (kind.startsWith('circle') || kind === 'rect-crop' || kind === 'radial') return 'iris';
  if (kind === 'horz-open' || kind === 'vert-open' || kind === 'squeeze-h' || kind === 'squeeze-v') return 'punch';
  if (kind === 'zoom-in') return 'zoom-in';
  if (kind === 'flash' || kind === 'flash-black' || kind === 'strobe') return 'flash';
  if (kind === 'glitch-cut' || kind === 'pixelize') return 'shake';
  return 'fade';
}