import type { TransitionCategory, TransitionKind, VfxCategory, VfxId } from '@xuemint/schema';

export type VfxPreset = {
  id: string;
  name: string;
  category: VfxCategory;
  effects: readonly { id: VfxId; strength: number }[];
  tags: readonly string[];
};

export type TransitionPreset = {
  id: string;
  name: string;
  category: TransitionCategory;
  kind: TransitionKind;
  duration: number;
  tags: readonly string[];
};

export const VFX_CATEGORY_ORDER: readonly VfxCategory[] = [
  'glitch',
  'light',
  'blur',
  'stylize',
  'distort',
  'film',
];

export const TRANSITION_CATEGORY_ORDER: readonly TransitionCategory[] = [
  'fades',
  'slides',
  'wipes',
  'zoom',
  'energy',
  'matte',
];

/**
 * 72 curated visual-effect presets across 6 categories, backed by the 48 LGPL-verified
 * VFX primitives in `@xuemint/schema`. Includes single effects and tasteful stacks.
 */
export const VFX_PRESETS: VfxPreset[] = [
  // ---- glitch (12) ----
  { id: 'vfx-rgb-split', name: 'RGB Split', category: 'glitch', effects: [{ id: 'rgb-split', strength: 1.0 }], tags: ['chromatic', 'aberration', 'cyber', 'music'] },
  { id: 'vfx-rgb-split-hard', name: 'Heavy RGB Split', category: 'glitch', effects: [{ id: 'rgb-split', strength: 1.8 }], tags: ['chromatic', 'intense', 'phonk', 'gaming'] },
  { id: 'vfx-rgb-split-v', name: 'Vertical RGB', category: 'glitch', effects: [{ id: 'rgb-split-v', strength: 1.0 }], tags: ['chromatic', 'vertical', 'retro'] },
  { id: 'vfx-rgb-diag', name: 'Diagonal Prism', category: 'glitch', effects: [{ id: 'rgb-split-diag', strength: 1.1 }], tags: ['prism', 'chromatic', 'dreamy'] },
  { id: 'vfx-glitch-slices', name: 'Glitch Slices', category: 'glitch', effects: [{ id: 'glitch-slices', strength: 1.0 }], tags: ['glitch', 'slice', 'cyber', 'digital'] },
  { id: 'vfx-cyber-glitch', name: 'Cyber Glitch', category: 'glitch', effects: [{ id: 'glitch-slices', strength: 1.1 }, { id: 'rgb-split', strength: 0.9 }], tags: ['cyberpunk', 'gaming', 'esports', 'glitch'] },
  { id: 'vfx-scanlines', name: 'Scanlines', category: 'glitch', effects: [{ id: 'scanlines', strength: 1.0 }], tags: ['crt', 'tv', 'retro', 'monitor'] },
  { id: 'vfx-vhs', name: 'VHS Tape', category: 'glitch', effects: [{ id: 'vhs', strength: 1.0 }], tags: ['vhs', '90s', 'analog', 'retro', 'home-video'] },
  { id: 'vfx-vhs-worn', name: 'Worn VHS', category: 'glitch', effects: [{ id: 'vhs', strength: 1.4 }, { id: 'scanlines', strength: 0.7 }], tags: ['vhs', 'horror', 'found-footage', 'retro'] },
  { id: 'vfx-crt', name: 'CRT Monitor', category: 'glitch', effects: [{ id: 'crt', strength: 1.0 }], tags: ['crt', 'arcade', 'gaming', 'retro'] },
  { id: 'vfx-pixelate', name: 'Pixelate', category: 'glitch', effects: [{ id: 'pixelate', strength: 1.0 }], tags: ['mosaic', 'censor', '8bit', 'retro'] },
  { id: 'vfx-pixel-soft', name: 'Soft Mosaic', category: 'glitch', effects: [{ id: 'pixelate', strength: 0.55 }], tags: ['mosaic', 'blur', 'digital'] },

  // ---- light (12) ----
  { id: 'vfx-bloom', name: 'Soft Bloom', category: 'light', effects: [{ id: 'bloom', strength: 0.9 }], tags: ['glow', 'dreamy', 'aesthetic', 'cinema'] },
  { id: 'vfx-bloom-heavy', name: 'Dream Glow', category: 'light', effects: [{ id: 'bloom', strength: 1.6 }], tags: ['glow', 'fantasy', 'ethereal', 'soft'] },
  { id: 'vfx-halation', name: 'Film Halation', category: 'light', effects: [{ id: 'halation', strength: 1.0 }], tags: ['film', '35mm', 'red', 'highlights', 'cinema'] },
  { id: 'vfx-halation-glow', name: 'Warm Halation', category: 'light', effects: [{ id: 'halation', strength: 1.2 }, { id: 'bloom', strength: 0.5 }], tags: ['film', 'glow', 'warm', 'retro'] },
  { id: 'vfx-leak-warm', name: 'Warm Light Leak', category: 'light', effects: [{ id: 'light-leak-warm', strength: 1.0 }], tags: ['leak', 'amber', 'sunset', 'film'] },
  { id: 'vfx-leak-cool', name: 'Cool Light Leak', category: 'light', effects: [{ id: 'light-leak-cool', strength: 1.0 }], tags: ['leak', 'blue', 'cyan', 'night'] },
  { id: 'vfx-leak-prism', name: 'Prism Light Leak', category: 'light', effects: [{ id: 'light-leak-prism', strength: 1.0 }], tags: ['leak', 'rainbow', 'prism', 'aesthetic'] },
  { id: 'vfx-film-burn', name: 'Film Burn', category: 'light', effects: [{ id: 'film-burn', strength: 1.0 }], tags: ['burn', 'fire', 'orange', 'transition', 'film'] },
  { id: 'vfx-burn-intense', name: 'Hot Film Burn', category: 'light', effects: [{ id: 'film-burn', strength: 1.6 }], tags: ['burn', 'flash', 'energy', 'film'] },
  { id: 'vfx-strobe', name: 'Strobe Hit', category: 'light', effects: [{ id: 'strobe-flash', strength: 1.0 }], tags: ['strobe', 'club', 'edm', 'phonk', 'beat'] },
  { id: 'vfx-beat-flash', name: 'Beat Flash', category: 'light', effects: [{ id: 'strobe-flash', strength: 0.65 }], tags: ['flash', 'beat', 'music', 'tiktok'] },
  { id: 'vfx-spotlight', name: 'Spotlight', category: 'light', effects: [{ id: 'spotlight', strength: 1.0 }], tags: ['focus', 'stage', 'vignette', 'dramatic'] },

  // ---- blur (10) ----
  { id: 'vfx-dream-blur', name: 'Dream Blur', category: 'blur', effects: [{ id: 'dream-blur', strength: 1.0 }], tags: ['dream', 'soft', 'romantic', 'glow'] },
  { id: 'vfx-dream-haze', name: 'Ethereal Haze', category: 'blur', effects: [{ id: 'dream-blur', strength: 1.5 }, { id: 'bloom', strength: 0.45 }], tags: ['haze', 'dream', 'fantasy', 'aesthetic'] },
  { id: 'vfx-motion-blur-h', name: 'Horizontal Blur', category: 'blur', effects: [{ id: 'motion-blur-h', strength: 1.0 }], tags: ['motion', 'speed', 'whip', 'pan'] },
  { id: 'vfx-motion-blur-h-fast', name: 'Whip Speed Blur', category: 'blur', effects: [{ id: 'motion-blur-h', strength: 1.7 }], tags: ['speed', 'whip', 'action', 'fast'] },
  { id: 'vfx-motion-blur-v', name: 'Vertical Blur', category: 'blur', effects: [{ id: 'motion-blur-v', strength: 1.0 }], tags: ['motion', 'fall', 'drop', 'speed'] },
  { id: 'vfx-motion-blur-diag', name: 'Diagonal Blur', category: 'blur', effects: [{ id: 'motion-blur-diag', strength: 1.0 }], tags: ['motion', 'diagonal', 'action', 'tilt'] },
  { id: 'vfx-soft-focus', name: 'Soft Focus', category: 'blur', effects: [{ id: 'soft-focus', strength: 0.8 }], tags: ['portrait', 'beauty', 'soft', 'lens'] },
  { id: 'vfx-heavy-defocus', name: 'Heavy Defocus', category: 'blur', effects: [{ id: 'soft-focus', strength: 1.7 }], tags: ['background', 'bokeh', 'blur', 'title'] },
  { id: 'vfx-box-blur', name: 'Box Blur', category: 'blur', effects: [{ id: 'box-blur', strength: 1.0 }], tags: ['blur', 'censor', 'background', 'clean'] },
  { id: 'vfx-soft-glow-blur', name: 'Pro Diffusion', category: 'blur', effects: [{ id: 'soft-focus', strength: 0.5 }, { id: 'bloom', strength: 0.7 }], tags: ['diffusion', 'mist', 'cinema', 'lens'] },

  // ---- stylize (14) ----
  { id: 'vfx-posterize', name: 'Posterize', category: 'stylize', effects: [{ id: 'posterize', strength: 1.0 }], tags: ['poster', 'comic', 'pop', 'art'] },
  { id: 'vfx-poster-hard', name: 'Pop Art', category: 'stylize', effects: [{ id: 'posterize', strength: 1.6 }], tags: ['warhol', 'graphic', 'bold', 'art'] },
  { id: 'vfx-edge-detect', name: 'Ink Edges', category: 'stylize', effects: [{ id: 'edge-detect', strength: 1.0 }], tags: ['outline', 'comic', 'lines', 'art'] },
  { id: 'vfx-edge-neon', name: 'Neon Edges', category: 'stylize', effects: [{ id: 'edge-neon', strength: 1.0 }], tags: ['neon', 'glow', 'cyber', 'synthwave'] },
  { id: 'vfx-emboss', name: 'Emboss Relief', category: 'stylize', effects: [{ id: 'emboss', strength: 1.0 }], tags: ['3d', 'relief', 'metal', 'texture'] },
  { id: 'vfx-sketch', name: 'Charcoal Sketch', category: 'stylize', effects: [{ id: 'sketch', strength: 1.0 }], tags: ['pencil', 'drawing', 'paper', 'art'] },
  { id: 'vfx-duotone-cyber', name: 'Cyber Duotone', category: 'stylize', effects: [{ id: 'duotone-cyber', strength: 1.0 }], tags: ['duotone', 'cyan', 'magenta', 'synthwave'] },
  { id: 'vfx-duotone-sunset', name: 'Sunset Duotone', category: 'stylize', effects: [{ id: 'duotone-sunset', strength: 1.0 }], tags: ['duotone', 'purple', 'gold', 'aesthetic'] },
  { id: 'vfx-duotone-noir', name: 'Noir Duotone', category: 'stylize', effects: [{ id: 'duotone-noir', strength: 1.0 }], tags: ['duotone', 'bw', 'silver', 'cinema'] },
  { id: 'vfx-duotone-emerald', name: 'Emerald Duotone', category: 'stylize', effects: [{ id: 'duotone-emerald', strength: 1.0 }], tags: ['duotone', 'green', 'matrix', 'scifi'] },
  { id: 'vfx-duotone-rose', name: 'Rose Duotone', category: 'stylize', effects: [{ id: 'duotone-rose', strength: 1.0 }], tags: ['duotone', 'pink', 'aesthetic', 'music'] },
  { id: 'vfx-thermal', name: 'Thermal Heat', category: 'stylize', effects: [{ id: 'thermal', strength: 1.0 }], tags: ['heat', 'infrared', 'predator', 'scifi'] },
  { id: 'vfx-xray', name: 'Medical X-Ray', category: 'stylize', effects: [{ id: 'xray', strength: 1.0 }], tags: ['xray', 'negative', 'horror', 'invert'] },
  { id: 'vfx-cyber-edge', name: 'Synthwire', category: 'stylize', effects: [{ id: 'edge-neon', strength: 1.2 }, { id: 'rgb-split', strength: 0.7 }], tags: ['neon', 'wire', 'cyber', 'music'] },

  // ---- distort (10) ----
  { id: 'vfx-mirror-h', name: 'Mirror Horizontal', category: 'distort', effects: [{ id: 'mirror-h', strength: 1.0 }], tags: ['mirror', 'symmetry', 'trippy', 'music'] },
  { id: 'vfx-mirror-v', name: 'Mirror Vertical', category: 'distort', effects: [{ id: 'mirror-v', strength: 1.0 }], tags: ['mirror', 'reflection', 'water', 'symmetry'] },
  { id: 'vfx-quad-mirror', name: 'Quad Mirror', category: 'distort', effects: [{ id: 'quad-mirror', strength: 1.0 }], tags: ['kaleido', 'symmetry', 'trippy', 'edit'] },
  { id: 'vfx-fisheye', name: 'Fisheye Lens', category: 'distort', effects: [{ id: 'fisheye', strength: 1.0 }], tags: ['lens', 'wide', 'skate', '90s', 'action'] },
  { id: 'vfx-fisheye-soft', name: 'Wide Action', category: 'distort', effects: [{ id: 'fisheye', strength: 0.5 }], tags: ['wide', 'gopro', 'vlog', 'action'] },
  { id: 'vfx-fisheye-heavy', name: 'Hyper Fisheye', category: 'distort', effects: [{ id: 'fisheye', strength: 1.7 }], tags: ['fisheye', 'music-video', 'bold', 'warp'] },
  { id: 'vfx-pinch', name: 'Pinch Warp', category: 'distort', effects: [{ id: 'pinch', strength: 1.0 }], tags: ['warp', 'pincushion', 'distort', 'trippy'] },
  { id: 'vfx-digital-mosaic', name: 'Digital Mosaic', category: 'distort', effects: [{ id: 'digital-mosaic', strength: 1.0 }], tags: ['shuffle', 'glitch', 'scramble', 'digital'] },
  { id: 'vfx-kaleido-cyber', name: 'Cyber Kaleido', category: 'distort', effects: [{ id: 'quad-mirror', strength: 1.0 }, { id: 'rgb-split', strength: 0.8 }], tags: ['kaleido', 'rgb', 'trippy', 'club'] },
  { id: 'vfx-mirror-dream', name: 'Dream Mirror', category: 'distort', effects: [{ id: 'mirror-h', strength: 1.0 }, { id: 'bloom', strength: 0.7 }], tags: ['mirror', 'glow', 'dream', 'aesthetic'] },

  // ---- film (14) ----
  { id: 'vfx-grain-8mm', name: '8mm Vintage', category: 'film', effects: [{ id: 'film-grain-8mm', strength: 1.0 }], tags: ['8mm', 'super8', 'grain', 'vintage', 'home'] },
  { id: 'vfx-grain-16mm', name: '16mm Cinema', category: 'film', effects: [{ id: 'film-grain-16mm', strength: 1.0 }], tags: ['16mm', 'grain', 'indie', 'film'] },
  { id: 'vfx-grain-35mm', name: '35mm Fine', category: 'film', effects: [{ id: 'film-grain-35mm', strength: 1.0 }], tags: ['35mm', 'grain', 'cinema', 'subtle'] },
  { id: 'vfx-flicker', name: 'Projector Flicker', category: 'film', effects: [{ id: 'frame-flicker', strength: 1.0 }], tags: ['flicker', 'projector', 'old', 'vintage'] },
  { id: 'vfx-flicker-heavy', name: 'Heavy Flicker', category: 'film', effects: [{ id: 'frame-flicker', strength: 1.7 }], tags: ['flicker', 'horror', 'unstable', 'strobe'] },
  { id: 'vfx-gate-weave', name: 'Gate Weave', category: 'film', effects: [{ id: 'gate-weave', strength: 1.0 }], tags: ['weave', 'projector', 'film', 'vintage'] },
  { id: 'vfx-sepia', name: 'Sepia Fade', category: 'film', effects: [{ id: 'sepia-vintage', strength: 1.0 }], tags: ['sepia', 'warm', 'antique', 'old'] },
  { id: 'vfx-sepia-old', name: 'Antique Reel', category: 'film', effects: [{ id: 'sepia-vintage', strength: 1.0 }, { id: 'film-grain-8mm', strength: 0.9 }], tags: ['antique', 'sepia', 'grain', 'archive'] },
  { id: 'vfx-bleach-bypass', name: 'Bleach Bypass', category: 'film', effects: [{ id: 'bleach-bypass', strength: 1.0 }], tags: ['gritty', 'silver', 'cinema', 'action'] },
  { id: 'vfx-bleach-grit', name: 'Gritty Bleach', category: 'film', effects: [{ id: 'bleach-bypass', strength: 1.3 }, { id: 'film-grain-16mm', strength: 0.8 }], tags: ['gritty', 'thriller', 'dark', 'film'] },
  { id: 'vfx-cinema-scope', name: 'Cinema Scope', category: 'film', effects: [{ id: 'cinema-scope', strength: 1.0 }], tags: ['letterbox', '2.39', 'widescreen', 'movie'] },
  { id: 'vfx-found-footage', name: 'Found Footage', category: 'film', effects: [{ id: 'vhs', strength: 0.9 }, { id: 'frame-flicker', strength: 0.7 }, { id: 'film-grain-8mm', strength: 0.6 }], tags: ['horror', 'vhs', 'raw', 'documentary'] },
  { id: 'vfx-super8-warm', name: 'Super 8 Memory', category: 'film', effects: [{ id: 'film-grain-8mm', strength: 1.0 }, { id: 'light-leak-warm', strength: 0.85 }, { id: 'gate-weave', strength: 0.6 }], tags: ['super8', 'nostalgia', 'leak', 'vlog'] },
  { id: 'vfx-retro-cam', name: 'Retro Camcorder', category: 'film', effects: [{ id: 'scanlines', strength: 0.55 }, { id: 'film-grain-16mm', strength: 0.75 }, { id: 'halation', strength: 0.6 }], tags: ['camcorder', '90s', 'retro', 'vlog'] },
];

/**
 * 53 transition presets across 6 categories, covering every single primitive in
 * `TRANSITIONS` so users can browse, search, preview and apply them in one click.
 */
export const TRANSITION_PRESETS: TransitionPreset[] = [
  // ---- fades (10) ----
  { id: 'trans-dissolve', name: 'Dissolve', category: 'fades', kind: 'dissolve', duration: 0.5, tags: ['cross', 'classic', 'smooth'] },
  { id: 'trans-fade', name: 'Fade to Background', category: 'fades', kind: 'fade', duration: 0.45, tags: ['fade', 'classic', 'soft'] },
  { id: 'trans-fade-black', name: 'Dip to Black', category: 'fades', kind: 'fade-black', duration: 0.6, tags: ['black', 'cinema', 'chapter'] },
  { id: 'trans-fade-white', name: 'Dip to White', category: 'fades', kind: 'fade-white', duration: 0.5, tags: ['white', 'dream', 'flash'] },
  { id: 'trans-fade-gray', name: 'Fade Grayscale', category: 'fades', kind: 'fade-gray', duration: 0.6, tags: ['mono', 'moody', 'film'] },
  { id: 'trans-fade-fast', name: 'Fast Fade', category: 'fades', kind: 'fade-fast', duration: 0.25, tags: ['quick', 'snappy', 'cut'] },
  { id: 'trans-fade-slow', name: 'Slow Fade', category: 'fades', kind: 'fade-slow', duration: 1.0, tags: ['gentle', 'ambient', 'outro'] },
  { id: 'trans-blur-dissolve', name: 'Blur Dissolve', category: 'fades', kind: 'blur-dissolve', duration: 0.5, tags: ['blur', 'smooth', 'modern'] },
  { id: 'trans-dream-fade', name: 'Dream Fade', category: 'fades', kind: 'dream-fade', duration: 0.75, tags: ['dreamy', 'soft', 'story'] },
  { id: 'trans-distance', name: 'Distance Blend', category: 'fades', kind: 'distance', duration: 0.55, tags: ['morph', 'art', 'creative'] },

  // ---- slides (13) ----
  { id: 'trans-slide', name: 'Slide In', category: 'slides', kind: 'slide', duration: 0.45, tags: ['classic', 'slide', 'motion'] },
  { id: 'trans-slide-left', name: 'Slide Left', category: 'slides', kind: 'slide-left', duration: 0.45, tags: ['left', 'push', 'clean'] },
  { id: 'trans-slide-right', name: 'Slide Right', category: 'slides', kind: 'slide-right', duration: 0.45, tags: ['right', 'push', 'clean'] },
  { id: 'trans-slide-up', name: 'Slide Up', category: 'slides', kind: 'slide-up', duration: 0.45, tags: ['up', 'reels', 'vertical'] },
  { id: 'trans-slide-down', name: 'Slide Down', category: 'slides', kind: 'slide-down', duration: 0.45, tags: ['down', 'drop', 'vertical'] },
  { id: 'trans-smooth-left', name: 'Smooth Left', category: 'slides', kind: 'smooth-left', duration: 0.55, tags: ['smooth', 'left', 'soft'] },
  { id: 'trans-smooth-right', name: 'Smooth Right', category: 'slides', kind: 'smooth-right', duration: 0.55, tags: ['smooth', 'right', 'soft'] },
  { id: 'trans-smooth-up', name: 'Smooth Up', category: 'slides', kind: 'smooth-up', duration: 0.55, tags: ['smooth', 'up', 'soft'] },
  { id: 'trans-smooth-down', name: 'Smooth Down', category: 'slides', kind: 'smooth-down', duration: 0.55, tags: ['smooth', 'down', 'soft'] },
  { id: 'trans-cover-left', name: 'Cover Left', category: 'slides', kind: 'cover-left', duration: 0.45, tags: ['cover', 'left', 'card'] },
  { id: 'trans-cover-right', name: 'Cover Right', category: 'slides', kind: 'cover-right', duration: 0.45, tags: ['cover', 'right', 'card'] },
  { id: 'trans-reveal-left', name: 'Reveal Left', category: 'slides', kind: 'reveal-left', duration: 0.45, tags: ['reveal', 'left', 'swipe'] },
  { id: 'trans-reveal-right', name: 'Reveal Right', category: 'slides', kind: 'reveal-right', duration: 0.45, tags: ['reveal', 'right', 'swipe'] },

  // ---- wipes (16) ----
  { id: 'trans-wipe-left', name: 'Wipe Left', category: 'wipes', kind: 'wipe-left', duration: 0.45, tags: ['wipe', 'left', 'clean'] },
  { id: 'trans-wipe-right', name: 'Wipe Right', category: 'wipes', kind: 'wipe-right', duration: 0.45, tags: ['wipe', 'right', 'clean'] },
  { id: 'trans-wipe-up', name: 'Wipe Up', category: 'wipes', kind: 'wipe-up', duration: 0.45, tags: ['wipe', 'up', 'vertical'] },
  { id: 'trans-wipe-down', name: 'Wipe Down', category: 'wipes', kind: 'wipe-down', duration: 0.45, tags: ['wipe', 'down', 'vertical'] },
  { id: 'trans-wipe-tl', name: 'Wipe Top-Left', category: 'wipes', kind: 'wipe-tl', duration: 0.5, tags: ['wipe', 'corner', 'diagonal'] },
  { id: 'trans-wipe-tr', name: 'Wipe Top-Right', category: 'wipes', kind: 'wipe-tr', duration: 0.5, tags: ['wipe', 'corner', 'diagonal'] },
  { id: 'trans-wipe-bl', name: 'Wipe Bottom-Left', category: 'wipes', kind: 'wipe-bl', duration: 0.5, tags: ['wipe', 'corner', 'diagonal'] },
  { id: 'trans-wipe-br', name: 'Wipe Bottom-Right', category: 'wipes', kind: 'wipe-br', duration: 0.5, tags: ['wipe', 'corner', 'diagonal'] },
  { id: 'trans-diag-tl', name: 'Diagonal TL', category: 'wipes', kind: 'diag-tl', duration: 0.5, tags: ['diagonal', 'slash', 'dynamic'] },
  { id: 'trans-diag-tr', name: 'Diagonal TR', category: 'wipes', kind: 'diag-tr', duration: 0.5, tags: ['diagonal', 'slash', 'dynamic'] },
  { id: 'trans-circle-open', name: 'Iris Open', category: 'wipes', kind: 'circle-open', duration: 0.55, tags: ['iris', 'circle', 'classic', 'reveal'] },
  { id: 'trans-circle-close', name: 'Iris Close', category: 'wipes', kind: 'circle-close', duration: 0.55, tags: ['iris', 'circle', 'classic', 'outro'] },
  { id: 'trans-rect-crop', name: 'Box Reveal', category: 'wipes', kind: 'rect-crop', duration: 0.5, tags: ['rect', 'box', 'geometry'] },
  { id: 'trans-horz-open', name: 'Barn Door H', category: 'wipes', kind: 'horz-open', duration: 0.5, tags: ['split', 'open', 'doors'] },
  { id: 'trans-vert-open', name: 'Barn Door V', category: 'wipes', kind: 'vert-open', duration: 0.5, tags: ['split', 'open', 'curtain'] },
  { id: 'trans-radial', name: 'Clock Wipe', category: 'wipes', kind: 'radial', duration: 0.6, tags: ['clock', 'radial', 'sweep'] },

  // ---- zoom (8) ----
  { id: 'trans-zoom-in', name: 'Zoom In Cut', category: 'zoom', kind: 'zoom-in', duration: 0.4, tags: ['zoom', 'punch', 'dynamic'] },
  { id: 'trans-squeeze-h', name: 'Squeeze H', category: 'zoom', kind: 'squeeze-h', duration: 0.4, tags: ['squeeze', 'snap', 'whip'] },
  { id: 'trans-squeeze-v', name: 'Squeeze V', category: 'zoom', kind: 'squeeze-v', duration: 0.4, tags: ['squeeze', 'vertical', 'snap'] },
  { id: 'trans-slice-hl', name: 'Slice Left', category: 'zoom', kind: 'slice-hl', duration: 0.45, tags: ['slice', 'strips', 'modern'] },
  { id: 'trans-slice-hr', name: 'Slice Right', category: 'zoom', kind: 'slice-hr', duration: 0.45, tags: ['slice', 'strips', 'modern'] },
  { id: 'trans-slice-vu', name: 'Slice Up', category: 'zoom', kind: 'slice-vu', duration: 0.45, tags: ['slice', 'blinds', 'modern'] },
  { id: 'trans-slice-vd', name: 'Slice Down', category: 'zoom', kind: 'slice-vd', duration: 0.45, tags: ['slice', 'blinds', 'modern'] },
  { id: 'trans-wind-hr', name: 'Wind Sweep', category: 'zoom', kind: 'wind-hr', duration: 0.5, tags: ['wind', 'streak', 'speed'] },

  // ---- energy (5) ----
  { id: 'trans-flash', name: 'White Flash', category: 'energy', kind: 'flash', duration: 0.15, tags: ['flash', 'beat', 'drop', 'phonk'] },
  { id: 'trans-flash-black', name: 'Black Flash', category: 'energy', kind: 'flash-black', duration: 0.12, tags: ['black', 'beat', 'punch', 'hit'] },
  { id: 'trans-pixelize', name: 'Pixelize Cut', category: 'energy', kind: 'pixelize', duration: 0.4, tags: ['pixel', 'digital', 'gaming', 'retro'] },
  { id: 'trans-strobe', name: 'Strobe Cut', category: 'energy', kind: 'strobe', duration: 0.25, tags: ['strobe', 'club', 'edm', 'fast'] },
  { id: 'trans-glitch-cut', name: 'Glitch Cut', category: 'energy', kind: 'glitch-cut', duration: 0.25, tags: ['glitch', 'cyber', 'gaming', 'rgb'] },

  // ---- matte (1) ----
  { id: 'trans-subject-reveal', name: 'Subject Reveal', category: 'matte', kind: 'subject-reveal', duration: 0.8, tags: ['matte', 'cutout', 'subject', 'reveal', 'roto'] },
];
