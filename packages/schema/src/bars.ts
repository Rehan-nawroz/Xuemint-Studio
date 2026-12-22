import { z } from 'zod';
import { HexColourSchema } from './selective.js';

/**
 * Frame bars: coloured bars drawn over the edges of a picture clip, like the white bars over the
 * Thanos shot or the black bars over the desert cut in the reference edit. Each edge is a
 * fraction of the clip's box (0..0.45, opposite edges leaving at least 10% visible); the colour
 * is any `#rrggbb`. Bars sit above the grade, key and invert — they are framing, not picture —
 * and fade with the clip. The renderer draws them with `drawbox`, the stage as CSS overlays, so
 * the numbers here are the single definition both sides read.
 */
export const BarsSchema = z
  .object({
    top: z.number().finite().min(0).max(0.45).default(0).describe('Bar height at the top edge, as a fraction of the clip box.'),
    right: z.number().finite().min(0).max(0.45).default(0).describe('Bar width at the right edge, as a fraction of the clip box.'),
    bottom: z.number().finite().min(0).max(0.45).default(0).describe('Bar height at the bottom edge, as a fraction of the clip box.'),
    left: z.number().finite().min(0).max(0.45).default(0).describe('Bar width at the left edge, as a fraction of the clip box.'),
    color: HexColourSchema.default('#000000').describe('Bar colour as #rrggbb; defaults to black.'),
  })
  .strict()
  .refine((bars) => bars.left + bars.right <= 0.9, {
    message: 'frame bars must leave at least 10% of the width',
  })
  .refine((bars) => bars.top + bars.bottom <= 0.9, {
    message: 'frame bars must leave at least 10% of the height',
  });

export type Bars = z.infer<typeof BarsSchema>;

export const BARS_NONE: Bars = { top: 0, right: 0, bottom: 0, left: 0, color: '#000000' };

/** True when no edge carries a bar, so a neutral clip gets no bar filters and no stage overlay. */
export function isNeutralBars(bars: Bars | null | undefined): boolean {
  if (!bars) return true;
  return bars.top === 0 && bars.right === 0 && bars.bottom === 0 && bars.left === 0;
}
