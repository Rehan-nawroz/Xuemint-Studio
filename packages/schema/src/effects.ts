import { z } from 'zod';

/**
 * Composable per-clip visual effects (VFX) supported by both the ffmpeg renderer
 * (using LGPL-verified filters only) and the Studio stage preview.
 * Each clip holds an ordered stack of up to `MAX_CLIP_EFFECTS` effects.
 */
export const MAX_CLIP_EFFECTS = 6;

export const VFX_IDS = [
  // Glitch & digital (8)
  'rgb-split',
  'rgb-split-v',
  'rgb-split-diag',
  'glitch-slices',
  'scanlines',
  'vhs',
  'crt',
  'pixelate',
  // Light, glow & optics (8)
  'bloom',
  'halation',
  'light-leak-warm',
  'light-leak-cool',
  'light-leak-prism',
  'film-burn',
  'strobe-flash',
  'spotlight',
  // Blur & focus (6)
  'dream-blur',
  'motion-blur-h',
  'motion-blur-v',
  'motion-blur-diag',
  'soft-focus',
  'box-blur',
  // Stylize & art (12)
  'posterize',
  'edge-detect',
  'edge-neon',
  'emboss',
  'sketch',
  'duotone-cyber',
  'duotone-sunset',
  'duotone-noir',
  'duotone-emerald',
  'duotone-rose',
  'thermal',
  'xray',
  // Distortion & geometry (6)
  'mirror-h',
  'mirror-v',
  'quad-mirror',
  'fisheye',
  'pinch',
  'digital-mosaic',
  // Film, texture & rhythm (8)
  'film-grain-8mm',
  'film-grain-16mm',
  'film-grain-35mm',
  'frame-flicker',
  'gate-weave',
  'sepia-vintage',
  'bleach-bypass',
  'cinema-scope',
  // Layer styles (6) — BM2
  'layer-drop-shadow',
  'layer-inner-glow',
  'layer-outer-glow',
  'layer-bevel',
  'layer-satin',
  'layer-stroke',
  // Time (3) — BM2
  'echo',
  'posterize-time',
  'time-displacement',
  // Keying (1) — BM2
  'keylight',
  // Simulation (4) — BM2
  'rainfall',
  'caustics',
  'wave-world',
  'shatter',
] as const;

export const VfxIdSchema = z.enum(VFX_IDS);
export type VfxId = (typeof VFX_IDS)[number];

export const ClipEffectSchema = z
  .object({
    id: VfxIdSchema,
    strength: z.number().finite().min(0).max(2).default(1),
  })
  .strict();

export type ClipEffect = z.infer<typeof ClipEffectSchema>;

export const ClipEffectsSchema = z.array(ClipEffectSchema).max(MAX_CLIP_EFFECTS).default([]);

export type VfxCategory = 'glitch' | 'light' | 'blur' | 'stylize' | 'distort' | 'film' | 'layer' | 'time' | 'key' | 'sim';

export function vfxCategory(id: VfxId): VfxCategory {
  switch (id) {
    case 'rgb-split':
    case 'rgb-split-v':
    case 'rgb-split-diag':
    case 'glitch-slices':
    case 'scanlines':
    case 'vhs':
    case 'crt':
    case 'pixelate':
      return 'glitch';
    case 'bloom':
    case 'halation':
    case 'light-leak-warm':
    case 'light-leak-cool':
    case 'light-leak-prism':
    case 'film-burn':
    case 'strobe-flash':
    case 'spotlight':
      return 'light';
    case 'dream-blur':
    case 'motion-blur-h':
    case 'motion-blur-v':
    case 'motion-blur-diag':
    case 'soft-focus':
    case 'box-blur':
      return 'blur';
    case 'posterize':
    case 'edge-detect':
    case 'edge-neon':
    case 'emboss':
    case 'sketch':
    case 'duotone-cyber':
    case 'duotone-sunset':
    case 'duotone-noir':
    case 'duotone-emerald':
    case 'duotone-rose':
    case 'thermal':
    case 'xray':
      return 'stylize';
    case 'mirror-h':
    case 'mirror-v':
    case 'quad-mirror':
    case 'fisheye':
    case 'pinch':
    case 'digital-mosaic':
      return 'distort';
    case 'film-grain-8mm':
    case 'film-grain-16mm':
    case 'film-grain-35mm':
    case 'frame-flicker':
    case 'gate-weave':
    case 'sepia-vintage':
    case 'bleach-bypass':
    case 'cinema-scope':
      return 'film';
    case 'layer-drop-shadow':
    case 'layer-inner-glow':
    case 'layer-outer-glow':
    case 'layer-bevel':
    case 'layer-satin':
    case 'layer-stroke':
      return 'layer';
    case 'echo':
    case 'posterize-time':
    case 'time-displacement':
      return 'time';
    case 'keylight':
      return 'key';
    case 'rainfall':
    case 'caustics':
    case 'wave-world':
    case 'shatter':
      return 'sim';
  }
}

export function isNeutralEffects(effects: readonly ClipEffect[] | undefined): boolean {
  return !effects || effects.length === 0 || effects.every((item) => item.strength <= 0);
}

/** Duotone shadow/highlight colour stops shared by the ffmpeg renderer and the Studio preview. */
export const DUOTONE_STOPS: Readonly<
  Partial<Record<VfxId, readonly [string, string]>>
> = {
  'duotone-cyber': ['#0b1930', '#ff2ed1'],
  'duotone-sunset': ['#2c1654', '#ffbe55'],
  'duotone-noir': ['#111317', '#e9edf2'],
  'duotone-emerald': ['#062c22', '#52f2b8'],
  'duotone-rose': ['#33102b', '#ff9ec2'],
};

/** Expanded blend mode list: keeps all 7 legacy modes plus 9 pro LGPL-verified modes. */
export const BLEND_MODES = [
  // Legacy 7
  'normal',
  'screen',
  'add',
  'lighten',
  'multiply',
  'darken',
  'difference',
  // Expanded 9
  'overlay',
  'hardlight',
  'softlight',
  'exclusion',
  'dodge',
  'vividlight',
  'linearlight',
  'negation',
  'phoenix',
  // Expanded 5 (BM2)
  'pinlight',
  'subtract',
  'divide',
  'grainmerge',
  'grainextract',
] as const;

export const BlendSchema = z.enum(BLEND_MODES);
export type Blend = (typeof BLEND_MODES)[number];

/** Neutral padding colour for a blend mode so frames outside the clip window stay untouched. */
export function blendIdentityColor(blend: Exclude<Blend, 'normal'>): 'black' | 'white' | '0x808080' {
  switch (blend) {
    case 'multiply':
    case 'darken':
    case 'divide':
      return 'white';
    case 'overlay':
    case 'hardlight':
    case 'softlight':
    case 'vividlight':
    case 'linearlight':
    case 'pinlight':
    case 'grainmerge':
    case 'grainextract':
      return '0x808080';
    default:
      return 'black';
  }
}

/** Human-friendly CSS `mix-blend-mode` approximation for the Studio stage preview. */
export function blendToCss(blend: Blend): string {
  switch (blend) {
    case 'normal':
      return 'normal';
    case 'add':
      return 'plus-lighter';
    case 'dodge':
      return 'color-dodge';
    case 'hardlight':
      return 'hard-light';
    case 'softlight':
      return 'soft-light';
    case 'vividlight':
      return 'hard-light';
    case 'linearlight':
      return 'overlay';
    case 'negation':
      return 'difference';
    case 'phoenix':
      return 'exclusion';
    case 'pinlight':
      return 'lighten';
    case 'subtract':
      return 'difference';
    case 'divide':
      return 'color-dodge';
    case 'grainmerge':
      return 'overlay';
    case 'grainextract':
      return 'hard-light';
    default:
      return blend;
  }
}
