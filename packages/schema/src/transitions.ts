import { z } from 'zod';

/**
 * The complete catalogue of clip-arrival transitions supported by Xuemint Studio.
 * The 4 legacy IDs (`dissolve`, `fade`, `slide`, `flash`) keep their exact names
 * and semantics. Minimum duration is 0.03 s so fast beat-cut flashes work cleanly (B9).
 */
export const MIN_TRANSITION_DURATION = 0.03;
export const MAX_TRANSITION_DURATION = 5;

export const TRANSITIONS = [
  // Legacy / core 4
  'dissolve',
  'fade',
  'slide',
  'flash',
  // Fades & dissolves (8)
  'fade-black',
  'fade-white',
  'fade-gray',
  'fade-fast',
  'fade-slow',
  'blur-dissolve',
  'dream-fade',
  'distance',
  // Directional slides, smooths, covers & reveals (12)
  'slide-left',
  'slide-right',
  'slide-up',
  'slide-down',
  'smooth-left',
  'smooth-right',
  'smooth-up',
  'smooth-down',
  'cover-left',
  'cover-right',
  'reveal-left',
  'reveal-right',
  // Wipes & geometry (16)
  'wipe-left',
  'wipe-right',
  'wipe-up',
  'wipe-down',
  'wipe-tl',
  'wipe-tr',
  'wipe-bl',
  'wipe-br',
  'diag-tl',
  'diag-tr',
  'circle-open',
  'circle-close',
  'rect-crop',
  'horz-open',
  'vert-open',
  'radial',
  // Zoom, squeeze, slices & wind (8)
  'zoom-in',
  'squeeze-h',
  'squeeze-v',
  'slice-hl',
  'slice-hr',
  'slice-vu',
  'slice-vd',
  'wind-hr',
  // Energy, glitch & flash (4)
  'flash-black',
  'pixelize',
  'strobe',
  'glitch-cut',
  // Matte-driven (1)
  'subject-reveal',
] as const;

export const TransitionKindSchema = z.enum(TRANSITIONS);
export type TransitionKind = (typeof TRANSITIONS)[number];

export const TransitionSchema = z
  .object({
    kind: TransitionKindSchema,
    duration: z.number().finite().min(MIN_TRANSITION_DURATION).max(MAX_TRANSITION_DURATION),
  })
  .strict();

export type Transition = z.infer<typeof TransitionSchema>;

/** Map a transition kind to its native ffmpeg `xfade` transition name, or null when handled by alpha/fade/overlay. */
export function xfadeNameFor(kind: TransitionKind): string | null {
  switch (kind) {
    case 'fade':
    case 'slide':
    case 'flash':
    case 'flash-black':
    case 'strobe':
    case 'glitch-cut':
    case 'subject-reveal':
      return null;
    case 'dissolve':
      return 'dissolve';
    case 'fade-black':
      return 'fadeblack';
    case 'fade-white':
      return 'fadewhite';
    case 'fade-gray':
      return 'fadegrays';
    case 'fade-fast':
      return 'fadefast';
    case 'fade-slow':
      return 'fadeslow';
    case 'blur-dissolve':
      return 'hblur';
    case 'dream-fade':
      return 'fade';
    case 'distance':
      return 'distance';
    case 'slide-left':
      return 'slideleft';
    case 'slide-right':
      return 'slideright';
    case 'slide-up':
      return 'slideup';
    case 'slide-down':
      return 'slidedown';
    case 'smooth-left':
      return 'smoothleft';
    case 'smooth-right':
      return 'smoothright';
    case 'smooth-up':
      return 'smoothup';
    case 'smooth-down':
      return 'smoothdown';
    case 'cover-left':
      return 'coverleft';
    case 'cover-right':
      return 'coverright';
    case 'reveal-left':
      return 'revealleft';
    case 'reveal-right':
      return 'revealright';
    case 'wipe-left':
      return 'wipeleft';
    case 'wipe-right':
      return 'wiperight';
    case 'wipe-up':
      return 'wipeup';
    case 'wipe-down':
      return 'wipedown';
    case 'wipe-tl':
      return 'wipetl';
    case 'wipe-tr':
      return 'wipetr';
    case 'wipe-bl':
      return 'wipebl';
    case 'wipe-br':
      return 'wipebr';
    case 'diag-tl':
      return 'diagtl';
    case 'diag-tr':
      return 'diagtr';
    case 'circle-open':
      return 'circleopen';
    case 'circle-close':
      return 'circleclose';
    case 'rect-crop':
      return 'rectcrop';
    case 'horz-open':
      return 'horzopen';
    case 'vert-open':
      return 'vertopen';
    case 'radial':
      return 'radial';
    case 'zoom-in':
      return 'zoomin';
    case 'squeeze-h':
      return 'squeezeh';
    case 'squeeze-v':
      return 'squeezev';
    case 'slice-hl':
      return 'hlslice';
    case 'slice-hr':
      return 'hrslice';
    case 'slice-vu':
      return 'vuslice';
    case 'slice-vd':
      return 'vdslice';
    case 'wind-hr':
      return 'hrwind';
    case 'pixelize':
      return 'pixelize';
  }
}

/** Whether a transition holds the outgoing clip's last frame underneath the incoming clip. */
export function transitionHoldsPrevious(kind: TransitionKind): boolean {
  return kind !== 'fade' && kind !== 'flash' && kind !== 'flash-black' && kind !== 'strobe' && kind !== 'glitch-cut';
}

export type TransitionCategory = 'fades' | 'slides' | 'wipes' | 'zoom' | 'energy' | 'matte';

export function transitionCategory(kind: TransitionKind): TransitionCategory {
  switch (kind) {
    case 'dissolve':
    case 'fade':
    case 'fade-black':
    case 'fade-white':
    case 'fade-gray':
    case 'fade-fast':
    case 'fade-slow':
    case 'blur-dissolve':
    case 'dream-fade':
    case 'distance':
      return 'fades';
    case 'slide':
    case 'slide-left':
    case 'slide-right':
    case 'slide-up':
    case 'slide-down':
    case 'smooth-left':
    case 'smooth-right':
    case 'smooth-up':
    case 'smooth-down':
    case 'cover-left':
    case 'cover-right':
    case 'reveal-left':
    case 'reveal-right':
      return 'slides';
    case 'wipe-left':
    case 'wipe-right':
    case 'wipe-up':
    case 'wipe-down':
    case 'wipe-tl':
    case 'wipe-tr':
    case 'wipe-bl':
    case 'wipe-br':
    case 'diag-tl':
    case 'diag-tr':
    case 'circle-open':
    case 'circle-close':
    case 'rect-crop':
    case 'horz-open':
    case 'vert-open':
    case 'radial':
      return 'wipes';
    case 'zoom-in':
    case 'squeeze-h':
    case 'squeeze-v':
    case 'slice-hl':
    case 'slice-hr':
    case 'slice-vu':
    case 'slice-vd':
    case 'wind-hr':
      return 'zoom';
    case 'flash':
    case 'flash-black':
    case 'pixelize':
    case 'strobe':
    case 'glitch-cut':
      return 'energy';
    case 'subject-reveal':
      return 'matte';
  }
}

/** Deterministic strobe brightness envelope (0 = full flash, 1 = clear) shared by stage & ffmpeg. */
export function strobeFlashAmount(progress: number): number {
  const p = Math.min(1, Math.max(0, progress));
  const wave = Math.cos(p * Math.PI * 5);
  return Math.max(0, (1 - p) * (wave > 0 ? 0.92 : 0.25));
}

/** Deterministic glitch-cut jitter offsets in canvas-width fraction shared by stage & ffmpeg. */
export const GLITCH_CUT_STEPS: readonly number[] = [0.045, -0.06, 0.035, -0.025, 0.015, 0];

export function glitchCutOffset(progress: number): number {
  const p = Math.min(1, Math.max(0, progress));
  if (p >= 1) return 0;
  const idx = Math.min(GLITCH_CUT_STEPS.length - 1, Math.floor(p * GLITCH_CUT_STEPS.length));
  return GLITCH_CUT_STEPS[idx] ?? 0;
}
