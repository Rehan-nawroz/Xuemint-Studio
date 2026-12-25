import { z } from 'zod';
import { HexColourSchema } from './selective.js';

/**
 * Rectangular masks for covering baked-in graphics (a broadcast chyron, a watermark, a logo
 * burned into the source): each region sits on the clip's box in canvas fractions with the
 * top-left corner, and either paints a solid colour, blurs the region or pixelates it.
 * `strength` is the blur radius or the pixelate block size in pixels at a 1080-wide reference;
 * the renderer and the stage scale it with the canvas width. Paint ignores `strength` and uses
 * `color`. Masks sit after the grade, colour key and invert and under the bars, opacity and
 * fades, so a mask covers the graded picture and fades with the clip.
 */
export const MASK_MODES = ['blur', 'paint', 'pixelate'] as const;

export const MaskModeSchema = z.enum(MASK_MODES);

export type MaskMode = z.infer<typeof MaskModeSchema>;

/** At most this many mask regions per clip; enough for a ticker, a logo and a corner bug. */
export const MAX_MASKS = 16;

/** Smallest side of a mask region, as a fraction of the clip box. */
export const MASK_MIN_SIZE = 0.01;

export const ClipMaskSchema = z
  .object({
    x: z.number().finite().min(0).max(0.99).describe('Left edge of the region, as a fraction of the clip box width.'),
    y: z.number().finite().min(0).max(0.99).describe('Top edge of the region, as a fraction of the clip box height.'),
    width: z.number().finite().min(MASK_MIN_SIZE).max(1).describe('Region width, as a fraction of the clip box width.'),
    height: z.number().finite().min(MASK_MIN_SIZE).max(1).describe('Region height, as a fraction of the clip box height.'),
    mode: MaskModeSchema.default('blur').describe("What the mask does to the region: 'blur', 'paint' (solid colour) or 'pixelate'."),
    color: HexColourSchema.default('#000000').describe("Paint colour as #rrggbb; only used when mode is 'paint'."),
    strength: z
      .number()
      .finite()
      .min(1)
      .max(100)
      .default(12)
      .describe('Blur radius or pixelate block size in pixels at a 1080-wide reference (1..100); ignored for paint.'),
  })
  .strict()
  .refine((mask) => mask.x + mask.width <= 1 + 1e-9, {
    message: 'mask region must stay inside the clip box (x + width <= 1)',
  })
  .refine((mask) => mask.y + mask.height <= 1 + 1e-9, {
    message: 'mask region must stay inside the clip box (y + height <= 1)',
  });

export type ClipMask = z.infer<typeof ClipMaskSchema>;

export const ClipMasksSchema = z
  .array(ClipMaskSchema)
  .max(MAX_MASKS, { message: `at most ${MAX_MASKS} mask regions per clip` })
  .default([]);

/** True when no region covers anything, so a clip gets no mask filters and no stage overlay. */
export function isNeutralMasks(masks: readonly ClipMask[] | null | undefined): boolean {
  return !masks || masks.length === 0;
}

/** Blur radius or pixelate block in device pixels at a canvas width; `strength` is at 1080 wide. */
export function maskEffectPx(strength: number, canvasWidth: number): number {
  return Math.max(1, (strength * canvasWidth) / 1080);
}
