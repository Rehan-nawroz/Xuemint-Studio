import { z } from 'zod';

/**
 * A selective colour key: pick one colour (for example blue or the warm tones of a face) and push
 * only the pixels near it in hue/saturation — the secondary correction an editor uses to turn a
 * character's eyes green or recolour one accent without touching the rest of the frame. An optional
 * region (a rectangle or ellipse in canvas fractions, with a soft edge) limits the key to part of
 * the frame, so the same blue elsewhere in the shot is left alone.
 *
 * The numbers here are shared by the Studio stage (canvas pixels) and the renderer (`geq`), so
 * the preview and the export agree.
 */

const HEX = /^#[0-9A-Fa-f]{6}$/;

/** Rec.709 luma coefficients: the same weights the renderer and the stage use. */
export const LUMA_R = 0.213;
export const LUMA_G = 0.715;
export const LUMA_B = 0.072;

export type RgbMatrix = readonly [
  readonly [number, number, number],
  readonly [number, number, number],
  readonly [number, number, number],
];

/** A `#rrggbb` colour; stored lowercase so equal colours compare equal in merges and tests. */
export const HexColourSchema = z
  .string()
  .regex(HEX, 'a colour must look like #rrggbb')
  .transform((value) => value.toLowerCase());

export const SelectiveRegionSchema = z
  .object({
    x: z.number().finite().min(0).max(1).default(0.5).describe('Region centre across the canvas, 0 to 1.'),
    y: z.number().finite().min(0).max(1).default(0.5).describe('Region centre down the canvas, 0 to 1.'),
    width: z.number().finite().min(0.01).max(1).default(0.25).describe('Region width as a fraction of the canvas.'),
    height: z.number().finite().min(0.01).max(1).default(0.25).describe('Region height as a fraction of the canvas.'),
    shape: z.enum(['rect', 'ellipse']).default('ellipse'),
    feather: z
      .number()
      .finite()
      .min(0)
      .max(1)
      .default(0.25)
      .describe('How soft the region edge is; 0 is a hard edge, 1 fades across the region.'),
  })
  .strict();

export type SelectiveRegion = z.infer<typeof SelectiveRegionSchema>;

export const SelectiveSchema = z
  .object({
    target: HexColourSchema.describe('The colour to key on, as #rrggbb.'),
    tolerance: z
      .number()
      .finite()
      .min(0)
      .max(1)
      .default(0.3)
      .describe('How far in chroma a pixel may sit from the target and still be keyed.'),
    softness: z
      .number()
      .finite()
      .min(0)
      .max(1)
      .default(0.25)
      .describe('How gradually the key fades out beyond the tolerance.'),
    hue: z.number().finite().min(-180).max(180).default(0).describe('Hue shift in degrees for keyed pixels.'),
    saturation: z
      .number()
      .finite()
      .min(-1)
      .max(1)
      .default(0)
      .describe('Saturation change for keyed pixels: -1 is grey, 0 unchanged, 1 doubles it.'),
    amount: z.number().finite().min(0).max(1).default(1).describe('How far the keyed recolour is mixed in.'),
    region: SelectiveRegionSchema.nullable()
      .default(null)
      .describe('Optional rectangle or ellipse (canvas fractions) that limits the key to part of the frame.'),
  })
  .strict();

export type Selective = z.infer<typeof SelectiveSchema>;

export function parseHex(hex: string): [number, number, number] {
  const value = hex.startsWith('#') ? hex.slice(1) : hex;
  return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)];
}

function multiply(a: RgbMatrix, b: RgbMatrix): RgbMatrix {
  const cell = (row: number, column: number): number =>
    a[row]![0] * b[0]![column]! + a[row]![1] * b[1]![column]! + a[row]![2] * b[2]![column]!;
  return [
    [cell(0, 0), cell(0, 1), cell(0, 2)],
    [cell(1, 0), cell(1, 1), cell(1, 2)],
    [cell(2, 0), cell(2, 1), cell(2, 2)],
  ];
}

/**
 * Rotate hue (degrees) around the luma axis, then scale saturation around it — the same linear
 * colour matrix the CSS `hue-rotate()`/`saturate()` filters use, so a hue shift keeps the
 * picture's brightness instead of blowing out its new colour. Returns `S × H`.
 */
export function hueSaturationMatrix(hueDeg: number, saturation: number): RgbMatrix {
  if (hueDeg === 0 && saturation === 0) {
    return [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ];
  }
  const radians = (hueDeg * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const h: RgbMatrix = [
    [LUMA_R + cos * (1 - LUMA_R) - sin * LUMA_R, LUMA_G - cos * LUMA_G - sin * LUMA_G, LUMA_B - cos * LUMA_B + sin * (1 - LUMA_B)],
    [LUMA_R - cos * LUMA_R + sin * 0.143, LUMA_G + cos * (1 - LUMA_G) + sin * 0.14, LUMA_B - cos * LUMA_B - sin * 0.283],
    [LUMA_R - cos * LUMA_R - sin * (1 - LUMA_R), LUMA_G - cos * LUMA_G + sin * LUMA_G, LUMA_B + cos * (1 - LUMA_B) + sin * LUMA_B],
  ];
  if (saturation === 0) return h;
  const k = 1 + saturation;
  const s: RgbMatrix = [
    [LUMA_R + k * (1 - LUMA_R), LUMA_G * (1 - k), LUMA_B * (1 - k)],
    [LUMA_R * (1 - k), LUMA_G + k * (1 - LUMA_G), LUMA_B * (1 - k)],
    [LUMA_R * (1 - k), LUMA_G * (1 - k), LUMA_B + k * (1 - LUMA_B)],
  ];
  return multiply(s, h);
}

/** A key that changes nothing: no target push (hue and saturation both 0) or amount 0. */
export function isNeutralSelective(selective: Selective | null | undefined): boolean {
  if (selective === null || selective === undefined) return true;
  if (selective.amount <= 0) return true;
  return selective.hue === 0 && selective.saturation === 0;
}

export type ResolvedSelective = {
  target: readonly [number, number, number];
  targetCb: number;
  targetCr: number;
  tolerance: number;
  softness: number;
  amount: number;
  matrix: RgbMatrix;
  region: SelectiveRegion | null;
};

/**
 * Flatten a selective key into the constants both evaluators need. `softness` is never zero so
 * the mask can divide by it without a special case.
 */
export function resolveSelective(selective: Selective): ResolvedSelective {
  const [r, g, b] = parseHex(selective.target);
  const lum = (LUMA_R * r + LUMA_G * g + LUMA_B * b) / 255;
  return {
    target: [r, g, b],
    targetCb: b / 255 - lum,
    targetCr: r / 255 - lum,
    tolerance: selective.tolerance,
    softness: Math.max(selective.softness, 1e-4),
    amount: selective.amount,
    matrix: hueSaturationMatrix(selective.hue, selective.saturation),
    region: selective.region,
  };
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** Smoothstep between 0 and 1: eases the mask at both ends like the renderer's `s*s*(3-2*s)`. */
function smooth(value: number): number {
  return value * value * (3 - 2 * value);
}

/**
 * How strongly one pixel is keyed, 0..1: target colour and region masks multiplied by `amount`.
 * The renderer's `geq` expressions spell out the same arithmetic.
 */
export function selectiveWeight(
  resolved: ResolvedSelective,
  r: number,
  g: number,
  b: number,
  nx: number,
  ny: number,
): number {
  const lum = (LUMA_R * r + LUMA_G * g + LUMA_B * b) / 255;
  const cb = b / 255 - lum;
  const cr = r / 255 - lum;
  const distance = Math.hypot(cb - resolved.targetCb, cr - resolved.targetCr);
  const colour = 1 - smooth(clamp((distance - resolved.tolerance) / resolved.softness, 0, 1));
  if (colour <= 0) return 0;
  let region = 1;
  const box = resolved.region;
  if (box !== null) {
    let outside: number;
    if (box.shape === 'rect') {
      outside = Math.max(Math.abs(nx - box.x) - box.width / 2, Math.abs(ny - box.y) - box.height / 2);
      const feather = Math.max((box.feather * Math.min(box.width, box.height)) / 2, 1e-4);
      region = 1 - smooth(clamp(outside / feather, 0, 1));
    } else {
      const dx = (nx - box.x) / (box.width / 2);
      const dy = (ny - box.y) / (box.height / 2);
      const feather = Math.max(box.feather, 1e-4);
      region = 1 - smooth(clamp((Math.hypot(dx, dy) - 1) / feather, 0, 1));
    }
  }
  return resolved.amount * colour * region;
}

/** One keyed pixel: the mask decides how much the matrix output replaces the original. */
export function applySelectivePixel(
  resolved: ResolvedSelective,
  r: number,
  g: number,
  b: number,
  nx: number,
  ny: number,
): [number, number, number] {
  const weight = selectiveWeight(resolved, r, g, b, nx, ny);
  if (weight <= 0) return [r, g, b];
  const m = resolved.matrix;
  const rTarget = clamp(m[0][0] * r + m[0][1] * g + m[0][2] * b, 0, 255);
  const gTarget = clamp(m[1][0] * r + m[1][1] * g + m[1][2] * b, 0, 255);
  const bTarget = clamp(m[2][0] * r + m[2][1] * g + m[2][2] * b, 0, 255);
  return [r + (rTarget - r) * weight, g + (gTarget - g) * weight, b + (bTarget - b) * weight];
}

/**
 * Apply a selective key to RGBA pixels in place (`width * height * 4` bytes, as canvas
 * `getImageData` returns). Alpha is untouched. A neutral key is a no-op.
 */
export function applySelectiveRgba(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  selective: Selective | null | undefined,
): void {
  if (selective === null || selective === undefined || isNeutralSelective(selective)) return;
  const resolved = resolveSelective(selective);
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  for (let y = 0; y < height; y += 1) {
    /* Pixel indices over size, the same coordinates the renderer's `X/W` and `Y/H` give it. */
    const ny = y / h;
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const r = data[index]!;
      const g = data[index + 1]!;
      const b = data[index + 2]!;
      const weight = selectiveWeight(resolved, r, g, b, x / w, ny);
      if (weight <= 0) continue;
      const m = resolved.matrix;
      const rTarget = clamp(m[0][0] * r + m[0][1] * g + m[0][2] * b, 0, 255);
      const gTarget = clamp(m[1][0] * r + m[1][1] * g + m[1][2] * b, 0, 255);
      const bTarget = clamp(m[2][0] * r + m[2][1] * g + m[2][2] * b, 0, 255);
      data[index] = r + (rTarget - r) * weight;
      data[index + 1] = g + (gTarget - g) * weight;
      data[index + 2] = b + (bTarget - b) * weight;
    }
  }
}

/** Mix every channel toward its negative: `channel*(1-2k) + 255k`, the renderer's `lutrgb` form. */
export function applyInvertRgba(data: Uint8ClampedArray, invert: number): void {
  if (!(invert > 0)) return;
  const k = clamp(invert, 0, 1);
  const scale = 1 - 2 * k;
  const lift = 255 * k;
  for (let index = 0; index < data.length; index += 4) {
    data[index] = data[index]! * scale + lift;
    data[index + 1] = data[index + 1]! * scale + lift;
    data[index + 2] = data[index + 2]! * scale + lift;
  }
}
