import { z } from 'zod';
import { XuemintError } from './errors.js';
import { HexColourSchema, LUMA_B, LUMA_G, LUMA_R, hueSaturationMatrix } from './selective.js';

/**
 * A full colour grade: the panel an editor reaches for after the four basic sliders.
 *
 * The legacy grade fields on a clip (`look`, `brightness`, `contrast`, `saturation`, `temperature`)
 * stay as they were and run first. This object is the second half: exposure and tonal ranges,
 * levels, RGB curves, lift/gamma/gain wheels, eight hue-band secondaries, split-toning, an imported
 * `.cube` LUT and lens-style effects (vignette, grain, glow, sharpen, blur). Every evaluator here
 * is shared by the renderer (a generated 3D LUT for `lut3d` plus ffmpeg's spatial filters) and the
 * Studio stage (the same LUT sampled on a canvas), so preview and export agree.
 */

export const GRADE_EXPOSURE_RANGE = { min: -4, max: 4 } as const;
export const GRADE_HUE_RANGE = { min: -180, max: 180 } as const;
export const CURVE_MAX_POINTS = 17;
export const LUT_DEFAULT_SIZE = 33;
export const CUBE_MAX_SIZE = 64;
export const VIGNETTE_MAX_ANGLE = Math.PI / 3;
export const GRAIN_MAX_STRENGTH = 60;
export const GLOW_MAX_RADIUS = 60;

export const HSL_BANDS = ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta'] as const;
export type HslBand = (typeof HSL_BANDS)[number];
/** Where each secondary sits on the hue wheel, in degrees. */
export const HSL_BAND_CENTRES: Record<HslBand, number> = {
  red: 0,
  orange: 30,
  yellow: 60,
  green: 120,
  aqua: 180,
  blue: 240,
  purple: 280,
  magenta: 330,
};
/** Half-width of one band's reach; adjacent bands meet with a smooth partition of unity. */
export const HSL_BAND_WIDTH = 45;

const Unit = z.number().finite().min(-1).max(1);

export const CurvePointSchema = z
  .object({
    x: z.number().finite().min(0).max(1),
    y: z.number().finite().min(0).max(1),
  })
  .strict();

export type CurvePoint = z.infer<typeof CurvePointSchema>;

export const CurveChannelSchema = z.array(CurvePointSchema).max(CURVE_MAX_POINTS);

export type CurveChannel = z.infer<typeof CurveChannelSchema>;

/** A curve channel's validation; an empty list means identity. */
export function curveProblem(points: readonly CurvePoint[]): string | null {
  if (points.length === 0) return null;
  if (points.length < 2) return 'A curve needs at least two points (or none for identity).';
  for (let index = 1; index < points.length; index += 1) {
    if (points[index]!.x <= points[index - 1]!.x) {
      return 'Curve points must be sorted by x, with no shared x values.';
    }
  }
  return null;
}

export const CurvesSchema = z
  .object({
    master: CurveChannelSchema.default(() => []),
    red: CurveChannelSchema.default(() => []),
    green: CurveChannelSchema.default(() => []),
    blue: CurveChannelSchema.default(() => []),
  })
  .strict();

export type GradeCurves = z.infer<typeof CurvesSchema>;

export const CURVES_NONE: GradeCurves = { master: [], red: [], green: [], blue: [] };

export const LevelsSchema = z
  .object({
    inBlack: z.number().finite().min(0).max(1).default(0),
    inWhite: z.number().finite().min(0).max(1).default(1),
    gamma: z.number().finite().min(0.1).max(10).default(1),
    outBlack: z.number().finite().min(0).max(1).default(0),
    outWhite: z.number().finite().min(0).max(1).default(1),
  })
  .strict();

export type GradeLevels = z.infer<typeof LevelsSchema>;

export const LEVELS_NONE: GradeLevels = { inBlack: 0, inWhite: 1, gamma: 1, outBlack: 0, outWhite: 1 };

export function levelsProblem(levels: GradeLevels): string | null {
  if (levels.inWhite <= levels.inBlack) return 'Levels: the input white point must sit above the input black point.';
  if (levels.outWhite <= levels.outBlack) return 'Levels: the output white point must sit above the output black point.';
  return null;
}

const WheelChannel = z
  .object({
    r: Unit.default(0),
    g: Unit.default(0),
    b: Unit.default(0),
  })
  .strict();

export type GradeWheel = z.infer<typeof WheelChannel>;

export const WHEEL_ZERO: GradeWheel = { r: 0, g: 0, b: 0 };

export const WheelsSchema = z
  .object({
    lift: WheelChannel.default(() => ({ ...WHEEL_ZERO })),
    gamma: WheelChannel.default(() => ({ ...WHEEL_ZERO })),
    gain: WheelChannel.default(() => ({ ...WHEEL_ZERO })),
  })
  .strict();

export type GradeWheels = z.infer<typeof WheelsSchema>;

export const WHEELS_NONE: GradeWheels = {
  lift: { ...WHEEL_ZERO },
  gamma: { ...WHEEL_ZERO },
  gain: { ...WHEEL_ZERO },
};

export const HslBandSchema = z
  .object({
    hue: Unit.default(0),
    saturation: Unit.default(0),
    luminance: Unit.default(0),
  })
  .strict();

export type GradeHslBand = z.infer<typeof HslBandSchema>;

export const HSL_BAND_NONE: GradeHslBand = { hue: 0, saturation: 0, luminance: 0 };

export const HslSchema = z
  .object({
    red: HslBandSchema.default(() => ({ ...HSL_BAND_NONE })),
    orange: HslBandSchema.default(() => ({ ...HSL_BAND_NONE })),
    yellow: HslBandSchema.default(() => ({ ...HSL_BAND_NONE })),
    green: HslBandSchema.default(() => ({ ...HSL_BAND_NONE })),
    aqua: HslBandSchema.default(() => ({ ...HSL_BAND_NONE })),
    blue: HslBandSchema.default(() => ({ ...HSL_BAND_NONE })),
    purple: HslBandSchema.default(() => ({ ...HSL_BAND_NONE })),
    magenta: HslBandSchema.default(() => ({ ...HSL_BAND_NONE })),
  })
  .strict();

export type GradeHsl = z.infer<typeof HslSchema>;

export const HSL_NONE: GradeHsl = {
  red: { ...HSL_BAND_NONE },
  orange: { ...HSL_BAND_NONE },
  yellow: { ...HSL_BAND_NONE },
  green: { ...HSL_BAND_NONE },
  aqua: { ...HSL_BAND_NONE },
  blue: { ...HSL_BAND_NONE },
  purple: { ...HSL_BAND_NONE },
  magenta: { ...HSL_BAND_NONE },
};

export const SplitSchema = z
  .object({
    shadows: HexColourSchema.default('#000000'),
    highlights: HexColourSchema.default('#ffffff'),
    amount: z.number().finite().min(0).max(1).default(0),
    balance: Unit.default(0),
  })
  .strict();

export type GradeSplit = z.infer<typeof SplitSchema>;

export const SPLIT_NONE: GradeSplit = { shadows: '#000000', highlights: '#ffffff', amount: 0, balance: 0 };

export const LutRefSchema = z
  .object({
    id: z.string().min(1).max(80),
    intensity: z.number().finite().min(0).max(1).default(1),
  })
  .strict();

export type GradeLutRef = z.infer<typeof LutRefSchema>;

export const EffectsSchema = z
  .object({
    vignette: z.number().finite().min(0).max(1).default(0),
    grain: z.number().finite().min(0).max(1).default(0),
    glow: z.number().finite().min(0).max(1).default(0),
    glowRadius: z.number().finite().min(1).max(GLOW_MAX_RADIUS).default(12),
    sharpen: z.number().finite().min(0).max(1).default(0),
    blur: z.number().finite().min(0).max(1).default(0),
  })
  .strict();

export type GradeEffects = z.infer<typeof EffectsSchema>;

export const EFFECTS_NONE: GradeEffects = { vignette: 0, grain: 0, glow: 0, glowRadius: 12, sharpen: 0, blur: 0 };

const emptyCurves = (): GradeCurves => ({ master: [], red: [], green: [], blue: [] });
const emptyWheels = (): GradeWheels => ({
  lift: { ...WHEEL_ZERO },
  gamma: { ...WHEEL_ZERO },
  gain: { ...WHEEL_ZERO },
});
const emptyHsl = (): GradeHsl => ({
  red: { ...HSL_BAND_NONE },
  orange: { ...HSL_BAND_NONE },
  yellow: { ...HSL_BAND_NONE },
  green: { ...HSL_BAND_NONE },
  aqua: { ...HSL_BAND_NONE },
  blue: { ...HSL_BAND_NONE },
  purple: { ...HSL_BAND_NONE },
  magenta: { ...HSL_BAND_NONE },
});

export const GradeSchema = z
  .object({
    exposure: z.number().finite().min(GRADE_EXPOSURE_RANGE.min).max(GRADE_EXPOSURE_RANGE.max).default(0),
    highlights: Unit.default(0),
    shadows: Unit.default(0),
    whites: Unit.default(0),
    blacks: Unit.default(0),
    vibrance: Unit.default(0),
    hue: z.number().finite().min(GRADE_HUE_RANGE.min).max(GRADE_HUE_RANGE.max).default(0),
    levels: LevelsSchema.default(() => ({ ...LEVELS_NONE })),
    curves: CurvesSchema.default(emptyCurves),
    wheels: WheelsSchema.default(emptyWheels),
    hsl: HslSchema.default(emptyHsl),
    split: SplitSchema.default(() => ({ ...SPLIT_NONE })),
    lut: LutRefSchema.nullable().default(null),
    effects: EffectsSchema.default(() => ({ ...EFFECTS_NONE })),
  })
  .strict()
  .superRefine((grade, ctx) => {
    for (const channel of ['master', 'red', 'green', 'blue'] as const) {
      const problem = curveProblem(grade.curves[channel]);
      if (problem !== null) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['curves', channel], message: problem });
      }
    }
    const problem = levelsProblem(grade.levels);
    if (problem !== null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['levels'], message: problem });
    }
  });

export type Grade = z.infer<typeof GradeSchema>;

/** Every field neutral: no advanced grade at all. */
export const GRADE_NONE: Grade = {
  exposure: 0,
  highlights: 0,
  shadows: 0,
  whites: 0,
  blacks: 0,
  vibrance: 0,
  hue: 0,
  levels: { ...LEVELS_NONE },
  curves: emptyCurves(),
  wheels: emptyWheels(),
  hsl: emptyHsl(),
  split: { ...SPLIT_NONE },
  lut: null,
  effects: { ...EFFECTS_NONE },
};

/** A fresh neutral grade, so schema defaults never hand two clips the same nested objects. */
export function neutralGrade(): Grade {
  return {
    exposure: 0,
    highlights: 0,
    shadows: 0,
    whites: 0,
    blacks: 0,
    vibrance: 0,
    hue: 0,
    levels: { ...LEVELS_NONE },
    curves: emptyCurves(),
    wheels: emptyWheels(),
    hsl: emptyHsl(),
    split: { ...SPLIT_NONE },
    lut: null,
    effects: { ...EFFECTS_NONE },
  };
}

const WheelPatch = z.object({ r: Unit.optional(), g: Unit.optional(), b: Unit.optional() }).strict();
const PointsPatch = CurveChannelSchema.optional();

/**
 * What an operation may send to change a grade: only the fields it names. Nested sections merge
 * one level deep (a wheel channel, one HSL band, a curve channel), so an agent can set `exposure`
 * alone or push one band of the HSL panel without resending the rest.
 */
export const GradePatchSchema = z
  .object({
    exposure: z.number().finite().min(GRADE_EXPOSURE_RANGE.min).max(GRADE_EXPOSURE_RANGE.max).optional(),
    highlights: Unit.optional(),
    shadows: Unit.optional(),
    whites: Unit.optional(),
    blacks: Unit.optional(),
    vibrance: Unit.optional(),
    hue: z.number().finite().min(GRADE_HUE_RANGE.min).max(GRADE_HUE_RANGE.max).optional(),
    levels: LevelsSchema.partial().strict().optional(),
    curves: z
      .object({ master: PointsPatch, red: PointsPatch, green: PointsPatch, blue: PointsPatch })
      .strict()
      .optional(),
    wheels: z.object({ lift: WheelPatch.optional(), gamma: WheelPatch.optional(), gain: WheelPatch.optional() }).strict().optional(),
    hsl: z
      .object({
        red: HslBandSchema.partial().strict().optional(),
        orange: HslBandSchema.partial().strict().optional(),
        yellow: HslBandSchema.partial().strict().optional(),
        green: HslBandSchema.partial().strict().optional(),
        aqua: HslBandSchema.partial().strict().optional(),
        blue: HslBandSchema.partial().strict().optional(),
        purple: HslBandSchema.partial().strict().optional(),
        magenta: HslBandSchema.partial().strict().optional(),
      })
      .strict()
      .optional(),
    split: SplitSchema.partial().strict().optional(),
    lut: LutRefSchema.partial().strict().nullable().optional(),
    effects: EffectsSchema.partial().strict().optional(),
  })
  .strict();

export type GradePatch = z.infer<typeof GradePatchSchema>;

/** Parse a whole grade, turning schema problems into the same error code every op uses. */
export function parseGrade(value: unknown): Grade {
  const parsed = GradeSchema.safeParse(value);
  if (!parsed.success) {
    const summary = parsed.error.issues.map((issue) => `${issue.path.join('.') || '(grade)'} ${issue.message}`).join('; ');
    throw new XuemintError('INVALID_ARGS', `Invalid colour grade: ${summary}`, { issues: parsed.error.issues });
  }
  return parsed.data;
}

/** Fold a partial grade over an existing one. `lut: null` clears the LUT; arrays replace. */
export function mergeGrade(base: Grade, patch: GradePatch): Grade {
  let lut: GradeLutRef | null = base.lut;
  if (patch.lut === null) lut = null;
  else if (patch.lut !== undefined) {
    const id = patch.lut.id ?? base.lut?.id;
    if (id === undefined) {
      throw new XuemintError('INVALID_ARGS', 'A grade LUT needs an id; send lut: null to clear it.', { lut: patch.lut });
    }
    lut = { id, intensity: patch.lut.intensity ?? base.lut?.intensity ?? 1 };
  }
  const hslBase = base.hsl;
  const hslPatch = patch.hsl;
  const merged = {
    exposure: patch.exposure ?? base.exposure,
    highlights: patch.highlights ?? base.highlights,
    shadows: patch.shadows ?? base.shadows,
    whites: patch.whites ?? base.whites,
    blacks: patch.blacks ?? base.blacks,
    vibrance: patch.vibrance ?? base.vibrance,
    hue: patch.hue ?? base.hue,
    levels: { ...base.levels, ...(patch.levels ?? {}) },
    curves: {
      master: patch.curves?.master ?? base.curves.master,
      red: patch.curves?.red ?? base.curves.red,
      green: patch.curves?.green ?? base.curves.green,
      blue: patch.curves?.blue ?? base.curves.blue,
    },
    wheels: {
      lift: { ...base.wheels.lift, ...(patch.wheels?.lift ?? {}) },
      gamma: { ...base.wheels.gamma, ...(patch.wheels?.gamma ?? {}) },
      gain: { ...base.wheels.gain, ...(patch.wheels?.gain ?? {}) },
    },
    hsl: {
      red: { ...hslBase.red, ...(hslPatch?.red ?? {}) },
      orange: { ...hslBase.orange, ...(hslPatch?.orange ?? {}) },
      yellow: { ...hslBase.yellow, ...(hslPatch?.yellow ?? {}) },
      green: { ...hslBase.green, ...(hslPatch?.green ?? {}) },
      aqua: { ...hslBase.aqua, ...(hslPatch?.aqua ?? {}) },
      blue: { ...hslBase.blue, ...(hslPatch?.blue ?? {}) },
      purple: { ...hslBase.purple, ...(hslPatch?.purple ?? {}) },
      magenta: { ...hslBase.magenta, ...(hslPatch?.magenta ?? {}) },
    },
    split: { ...base.split, ...(patch.split ?? {}) },
    lut,
    effects: { ...base.effects, ...(patch.effects ?? {}) },
  };
  return parseGrade(merged);
}

/** True when nothing in the advanced grade changes the picture. */
export function isNeutralAdvancedGrade(grade: Grade | null | undefined): boolean {
  if (grade === null || grade === undefined) return true;
  if (
    grade.exposure !== 0 ||
    grade.highlights !== 0 ||
    grade.shadows !== 0 ||
    grade.whites !== 0 ||
    grade.blacks !== 0 ||
    grade.vibrance !== 0 ||
    grade.hue !== 0
  ) {
    return false;
  }
  const levels = grade.levels;
  if (
    levels.inBlack !== 0 ||
    levels.inWhite !== 1 ||
    levels.gamma !== 1 ||
    levels.outBlack !== 0 ||
    levels.outWhite !== 1
  ) {
    return false;
  }
  if (grade.curves.master.length > 0 || grade.curves.red.length > 0 || grade.curves.green.length > 0 || grade.curves.blue.length > 0) {
    return false;
  }
  for (const wheel of [grade.wheels.lift, grade.wheels.gamma, grade.wheels.gain]) {
    if (wheel.r !== 0 || wheel.g !== 0 || wheel.b !== 0) return false;
  }
  for (const band of HSL_BANDS) {
    const value = grade.hsl[band];
    if (value.hue !== 0 || value.saturation !== 0 || value.luminance !== 0) return false;
  }
  if (grade.split.amount > 0) return false;
  if (grade.lut !== null && grade.lut.intensity > 0) return false;
  const effects = grade.effects;
  if (effects.vignette > 0 || effects.grain > 0 || effects.glow > 0 || effects.sharpen > 0 || effects.blur > 0) return false;
  return true;
}

function short(value: number): string {
  const fixed = value.toFixed(2);
  return fixed.includes('.') ? fixed.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '') : fixed;
}

/** A compact one-line note of every non-neutral grade field, for timelines and cut lines. */
export function gradeSummary(grade: Grade | null | undefined): string {
  if (grade === null || grade === undefined || isNeutralAdvancedGrade(grade)) return '';
  const parts: string[] = [];
  const push = (label: string, value: number, zero: number) => {
    if (value !== zero) parts.push(`${label} ${short(value)}`);
  };
  push('exp', grade.exposure, 0);
  push('hl', grade.highlights, 0);
  push('sh', grade.shadows, 0);
  push('wh', grade.whites, 0);
  push('bl', grade.blacks, 0);
  push('vib', grade.vibrance, 0);
  push('hue', grade.hue, 0);
  const levels = grade.levels;
  if (levels.inBlack !== 0 || levels.inWhite !== 1 || levels.gamma !== 1 || levels.outBlack !== 0 || levels.outWhite !== 1) {
    parts.push(
      `levels ${short(levels.inBlack)}-${short(levels.inWhite)} g${short(levels.gamma)} out ${short(levels.outBlack)}-${short(levels.outWhite)}`,
    );
  }
  const curves = (['master', 'red', 'green', 'blue'] as const)
    .filter((channel) => grade.curves[channel].length > 0)
    .map((channel) => `${channel}(${grade.curves[channel].length})`);
  if (curves.length > 0) parts.push(`curves ${curves.join(',')}`);
  const wheels = (['lift', 'gamma', 'gain'] as const)
    .filter((wheel) => {
      const value = grade.wheels[wheel];
      return value.r !== 0 || value.g !== 0 || value.b !== 0;
    })
    .map((wheel) => `${wheel} ${short(grade.wheels[wheel].r)}/${short(grade.wheels[wheel].g)}/${short(grade.wheels[wheel].b)}`);
  if (wheels.length > 0) parts.push(`wheels ${wheels.join(' ')}`);
  const hsl = HSL_BANDS.filter((band) => {
    const value = grade.hsl[band];
    return value.hue !== 0 || value.saturation !== 0 || value.luminance !== 0;
  }).map((band) => `${band} ${short(grade.hsl[band].hue)}/${short(grade.hsl[band].saturation)}/${short(grade.hsl[band].luminance)}`);
  if (hsl.length > 0) parts.push(`hsl ${hsl.join(' ')}`);
  if (grade.split.amount > 0) {
    parts.push(`split ${grade.split.shadows}/${grade.split.highlights} ${short(grade.split.amount)} b${short(grade.split.balance)}`);
  }
  if (grade.lut !== null && grade.lut.intensity > 0) parts.push(`lut ${grade.lut.id} ${short(grade.lut.intensity)}`);
  const effects = grade.effects;
  const fx: string[] = [];
  if (effects.vignette > 0) fx.push(`vignette ${short(effects.vignette)}`);
  if (effects.grain > 0) fx.push(`grain ${short(effects.grain)}`);
  if (effects.glow > 0) fx.push(`glow ${short(effects.glow)}@${short(effects.glowRadius)}`);
  if (effects.sharpen > 0) fx.push(`sharpen ${short(effects.sharpen)}`);
  if (effects.blur > 0) fx.push(`blur ${short(effects.blur)}`);
  if (fx.length > 0) parts.push(`fx ${fx.join(' ')}`);
  return parts.join(' ');
}

/** True when only the spatial effects (which a 3D LUT cannot express) are in play. */
export function hasGradeSpatial(grade: Grade): boolean {
  const effects = grade.effects;
  return effects.vignette > 0 || effects.grain > 0 || effects.glow > 0 || effects.sharpen > 0 || effects.blur > 0;
}

/** True when the colour maths (everything a 3D LUT expresses) changes the picture. */
export function hasGradeColour(grade: Grade): boolean {
  return !isNeutralAdvancedGrade(grade) && (grade.lut === null || grade.lut.intensity === 0 || !onlyLut(grade));
}

function onlyLut(grade: Grade): boolean {
  return (
    grade.exposure === 0 &&
    grade.highlights === 0 &&
    grade.shadows === 0 &&
    grade.whites === 0 &&
    grade.blacks === 0 &&
    grade.vibrance === 0 &&
    grade.hue === 0 &&
    grade.levels.inBlack === 0 &&
    grade.levels.inWhite === 1 &&
    grade.levels.gamma === 1 &&
    grade.levels.outBlack === 0 &&
    grade.levels.outWhite === 1 &&
    grade.curves.master.length === 0 &&
    grade.curves.red.length === 0 &&
    grade.curves.green.length === 0 &&
    grade.curves.blue.length === 0 &&
    grade.wheels.lift.r === 0 &&
    grade.wheels.lift.g === 0 &&
    grade.wheels.lift.b === 0 &&
    grade.wheels.gamma.r === 0 &&
    grade.wheels.gamma.g === 0 &&
    grade.wheels.gamma.b === 0 &&
    grade.wheels.gain.r === 0 &&
    grade.wheels.gain.g === 0 &&
    grade.wheels.gain.b === 0 &&
    HSL_BANDS.every((band) => {
      const value = grade.hsl[band];
      return value.hue === 0 && value.saturation === 0 && value.luminance === 0;
    }) &&
    grade.split.amount === 0
  );
}

/* ------------------------------------------------------------------------------------------------
 * Imported .cube LUTs
 * ---------------------------------------------------------------------------------------------- */

/** A 3D lookup table: `size` entries per axis, RGB triples in 0..1, red varying fastest. */
export type CubeLut = {
  size: number;
  data: Float32Array;
};

export const CUBE_EXTENSIONS = ['.cube'] as const;
export const LUT_MAX_BYTES = 8 * 1024 * 1024;

/** The extension of a `.cube` LUT file, or null when the name is not one. */
export function cubeExtension(file: string): string | null {
  const lower = file.toLowerCase();
  for (const extension of CUBE_EXTENSIONS) {
    if (lower.endsWith(extension)) return extension;
  }
  return null;
}

/**
 * Read a `.cube` 3D LUT. `TITLE`, comments and `DOMAIN_MIN`/`DOMAIN_MAX` are accepted; a 1D LUT
 * or a size outside 2..64 is refused with a plain reason. Values are stored clamped to 0..1.
 */
export function parseCube(text: string): CubeLut {
  let size = 0;
  let domainMin = [0, 0, 0];
  let domainMax = [1, 1, 1];
  const values: number[] = [];
  const lines = text.split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (line.length === 0 || line.startsWith('#')) continue;
    const upper = line.toUpperCase();
    if (upper.startsWith('TITLE')) continue;
    if (upper.startsWith('LUT_1D_SIZE')) {
      throw new XuemintError('INVALID_ARGS', 'A 1D .cube LUT is not supported; import a 3D LUT (LUT_3D_SIZE).', { line });
    }
    if (upper.startsWith('LUT_3D_SIZE')) {
      const parts = line.split(/\s+/);
      size = Number(parts[1]);
      if (!Number.isInteger(size) || size < 2 || size > CUBE_MAX_SIZE) {
        throw new XuemintError('INVALID_ARGS', `A .cube LUT size must be a whole number from 2 to ${CUBE_MAX_SIZE}.`, { line });
      }
      continue;
    }
    if (upper.startsWith('DOMAIN_MIN')) {
      const parts = line.split(/\s+/).slice(1).map(Number);
      if (parts.length === 3 && parts.every(Number.isFinite)) domainMin = parts;
      continue;
    }
    if (upper.startsWith('DOMAIN_MAX')) {
      const parts = line.split(/\s+/).slice(1).map(Number);
      if (parts.length === 3 && parts.every(Number.isFinite)) domainMax = parts;
      continue;
    }
    if (upper.startsWith('LUT_3D_INPUT_RANGE')) continue;
    const parts = line.split(/\s+/).map(Number);
    if (parts.length !== 3 || parts.some((value) => !Number.isFinite(value))) {
      throw new XuemintError('INVALID_ARGS', `A .cube data line must hold three numbers: "${line.slice(0, 80)}".`, { line });
    }
    values.push(parts[0]!, parts[1]!, parts[2]!);
  }
  if (size === 0) {
    throw new XuemintError('INVALID_ARGS', 'The .cube file has no LUT_3D_SIZE line.', {});
  }
  const expected = size * size * size * 3;
  if (values.length !== expected) {
    const entries = values.length / 3;
    throw new XuemintError(
      'INVALID_ARGS',
      `The .cube file has ${entries} colour ${entries === 1 ? 'entry' : 'entries'} but a size-${size} LUT needs ${expected / 3}.`,
      { size, entries },
    );
  }
  const min = domainMin;
  const span = [domainMax[0]! - domainMin[0]!, domainMax[1]! - domainMin[1]!, domainMax[2]! - domainMin[2]!];
  if (span.some((value) => !(value > 0))) {
    throw new XuemintError('INVALID_ARGS', 'The .cube file has an empty DOMAIN_MAX/DOMAIN_MIN range.', {});
  }
  const data = new Float32Array(expected);
  for (let index = 0; index < values.length; index += 3) {
    for (let channel = 0; channel < 3; channel += 1) {
      const normalised = (values[index + channel]! - min[channel]!) / span[channel]!;
      data[index + channel] = clamp01(normalised);
    }
  }
  return { size, data };
}

/** The size of a LUT's `.cube` text header without parsing the whole table. */
export function cubeSize(text: string): number {
  const match = /^\s*LUT_3D_SIZE\s+(\d+)/im.exec(text);
  const size = match === null ? NaN : Number(match[1]);
  if (!Number.isInteger(size) || size < 2 || size > CUBE_MAX_SIZE) {
    throw new XuemintError('INVALID_ARGS', `A .cube LUT size must be a whole number from 2 to ${CUBE_MAX_SIZE}.`, {});
  }
  return size;
}

/* ------------------------------------------------------------------------------------------------
 * Colour maths
 * ---------------------------------------------------------------------------------------------- */

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function clamp(value: number, low: number, high: number): number {
  return value < low ? low : value > high ? high : value;
}

function toLinear(value: number): number {
  return value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
}

function toSrgb(value: number): number {
  const v = clamp01(value);
  return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

/* Precomputed slopes for a curve, so a 33³ LUT build does not redo them per sample. */
type PreparedCurve = {
  points: readonly CurvePoint[];
  slopes: number[];
};

function prepareCurve(points: readonly CurvePoint[]): PreparedCurve | null {
  if (points.length < 2) return null;
  const n = points.length;
  const h: number[] = [];
  const d: number[] = [];
  for (let i = 0; i < n - 1; i += 1) {
    const dx = points[i + 1]!.x - points[i]!.x;
    h.push(dx);
    d.push((points[i + 1]!.y - points[i]!.y) / dx);
  }
  const slopes: number[] = new Array(n).fill(0);
  /* Interior slopes: weighted harmonic mean of the two adjacent secants (Fritsch–Carlson). */
  for (let i = 1; i < n - 1; i += 1) {
    const before = d[i - 1]!;
    const after = d[i]!;
    if (before * after <= 0) {
      slopes[i] = 0;
    } else {
      const w1 = 2 * h[i]! + h[i - 1]!;
      const w2 = h[i]! + 2 * h[i - 1]!;
      slopes[i] = (w1 + w2) / (w1 / before + w2 / after);
    }
  }
  const endSlope = (d0: number, d1: number, h0: number, h1: number): number => {
    let m = ((2 * h0 + h1) * d0 - h0 * d1) / (h0 + h1);
    if (m * d0 <= 0) m = 0;
    else if (d0 * d1 < 0 && Math.abs(m) > 3 * Math.abs(d0)) m = 3 * d0;
    else if (Math.abs(m) > 3 * Math.abs(d0)) m = 3 * d0;
    return m;
  };
  if (n === 2) {
    slopes[0] = d[0]!;
    slopes[1] = d[0]!;
  } else {
    slopes[0] = endSlope(d[0]!, d[1]!, h[0]!, h[1]!);
    slopes[n - 1] = endSlope(d[n - 2]!, d[n - 3]!, h[n - 2]!, h[n - 3]!);
  }
  return { points, slopes };
}

function curveAt(curve: PreparedCurve | null, x: number): number {
  if (curve === null) return x;
  const { points, slopes } = curve;
  const n = points.length;
  if (x <= points[0]!.x) return points[0]!.y;
  if (x >= points[n - 1]!.x) return points[n - 1]!.y;
  let i = 0;
  while (i < n - 2 && x > points[i + 1]!.x) i += 1;
  const p1 = points[i]!;
  const p2 = points[i + 1]!;
  const h = p2.x - p1.x;
  const t = (x - p1.x) / h;
  const t2 = t * t;
  const t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;
  return clamp01(h00 * p1.y + h10 * h * slopes[i]! + h01 * p2.y + h11 * h * slopes[i + 1]!);
}

/** RGB (0..1) → HSV (hue 0..360, s 0..1, v 0..1). */
function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  let hue = 0;
  if (delta > 1e-9) {
    if (max === r) hue = ((g - b) / delta) % 6;
    else if (max === g) hue = (b - r) / delta + 2;
    else hue = (r - g) / delta + 4;
    hue *= 60;
    if (hue < 0) hue += 360;
  }
  const saturation = max <= 1e-9 ? 0 : delta / max;
  return [hue, saturation, max];
}

function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  const hue = ((h % 360) + 360) % 360;
  const c = v * s;
  const hp = hue / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r = 0;
  let g = 0;
  let b = 0;
  if (hp < 1) [r, g, b] = [c, x, 0];
  else if (hp < 2) [r, g, b] = [x, c, 0];
  else if (hp < 3) [r, g, b] = [0, c, x];
  else if (hp < 4) [r, g, b] = [0, x, c];
  else if (hp < 5) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const m = v - c;
  return [r + m, g + m, b + m];
}

function smooth01(value: number): number {
  const t = clamp01(value);
  return t * t * (3 - 2 * t);
}

/* Full band weights for the HSL panel at one hue: smooth partition of unity over all 8 bands. */
function hslWeights(hue: number): number[] {
  const weights: number[] = [];
  for (const band of HSL_BANDS) {
    const centre = HSL_BAND_CENTRES[band];
    let diff = Math.abs(hue - centre) % 360;
    if (diff > 180) diff = 360 - diff;
    weights.push(smooth01(1 - diff / HSL_BAND_WIDTH));
  }
  return weights;
}

type PreparedGrade = {
  grade: Grade;
  cube: CubeLut | null;
  curves: {
    master: PreparedCurve | null;
    red: PreparedCurve | null;
    green: PreparedCurve | null;
    blue: PreparedCurve | null;
  };
  splitShadows: [number, number, number];
  splitHighlights: [number, number, number];
  hsl: { weights: number[][] } | null;
  hueMatrix: readonly [readonly [number, number, number], readonly [number, number, number], readonly [number, number, number]] | null;
};

function parseColour(hex: string): [number, number, number] {
  return [parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255];
}

/** One pixel through the whole colour grade (no spatial effects). Input and output are 0..1 RGB. */
export function applyGradeColour(grade: Grade, r: number, g: number, b: number, cube: CubeLut | null = null): [number, number, number] {
  const prepared = prepareGrade(grade, cube);
  const out = gradePixel(prepared, r, g, b);
  return [out[0], out[1], out[2]];
}

function prepareGrade(grade: Grade, cube: CubeLut | null): PreparedGrade {
  const lutActive = grade.lut !== null && grade.lut.intensity > 0;
  const usedCube = lutActive ? cube : null;
  let hsl: PreparedGrade['hsl'] = null;
  if (HSL_BANDS.some((band) => grade.hsl[band].hue !== 0 || grade.hsl[band].saturation !== 0 || grade.hsl[band].luminance !== 0)) {
    /* Cache the 360°-of-whole-degrees weight table; hue lookups round to the nearest degree. */
    const table: number[][] = [];
    for (let degree = 0; degree < 360; degree += 1) table.push(hslWeights(degree));
    hsl = { weights: table };
  }
  return {
    grade,
    cube: usedCube,
    curves: {
      master: prepareCurve(grade.curves.master),
      red: prepareCurve(grade.curves.red),
      green: prepareCurve(grade.curves.green),
      blue: prepareCurve(grade.curves.blue),
    },
    splitShadows: parseColour(grade.split.shadows),
    splitHighlights: parseColour(grade.split.highlights),
    hsl,
    hueMatrix: grade.hue !== 0 ? hueSaturationMatrix(grade.hue, 0) : null,
  };
}

function gradePixel(prepared: PreparedGrade, inputR: number, inputG: number, inputB: number): [number, number, number] {
  const { grade } = prepared;
  let r = clamp01(inputR);
  let g = clamp01(inputG);
  let b = clamp01(inputB);

  /* 1. Exposure in linear light. */
  if (grade.exposure !== 0) {
    const gain = Math.pow(2, grade.exposure);
    r = toSrgb(toLinear(r) * gain);
    g = toSrgb(toLinear(g) * gain);
    b = toSrgb(toLinear(b) * gain);
  }

  /* 2. Tonal ranges: shadows/highlights broad, blacks/whites tight, luma-weighted and additive. */
  if (grade.shadows !== 0 || grade.highlights !== 0 || grade.blacks !== 0 || grade.whites !== 0) {
    const y = clamp01(LUMA_R * r + LUMA_G * g + LUMA_B * b);
    const dark = 1 - y;
    const delta =
      0.4 * grade.shadows * dark * dark +
      0.4 * grade.highlights * y * y +
      0.25 * grade.blacks * dark * dark * dark * dark +
      0.25 * grade.whites * y * y * y * y;
    r = clamp01(r + delta);
    g = clamp01(g + delta);
    b = clamp01(b + delta);
  }

  /* 3. Hue rotation around the luma axis. */
  if (prepared.hueMatrix !== null) {
    const m = prepared.hueMatrix;
    const nr = m[0][0] * r + m[0][1] * g + m[0][2] * b;
    const ng = m[1][0] * r + m[1][1] * g + m[1][2] * b;
    const nb = m[2][0] * r + m[2][1] * g + m[2][2] * b;
    r = clamp01(nr);
    g = clamp01(ng);
    b = clamp01(nb);
  }

  /* 4. Vibrance: saturation scaled more on muted colours than on already-saturated ones. */
  if (grade.vibrance !== 0) {
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const sat = max > 1e-9 ? (max - min) / max : 0;
    const factor = 1 + grade.vibrance * (1 - sat);
    const y = LUMA_R * r + LUMA_G * g + LUMA_B * b;
    r = clamp01(y + (r - y) * factor);
    g = clamp01(y + (g - y) * factor);
    b = clamp01(y + (b - y) * factor);
  }

  /* 5. Levels (input black/white, gamma, output black/white) per channel. */
  const levels = grade.levels;
  if (
    levels.inBlack !== 0 ||
    levels.inWhite !== 1 ||
    levels.gamma !== 1 ||
    levels.outBlack !== 0 ||
    levels.outWhite !== 1
  ) {
    const spanIn = levels.inWhite - levels.inBlack;
    const spanOut = levels.outWhite - levels.outBlack;
    const curve = (value: number): number => {
      let v = clamp01((value - levels.inBlack) / spanIn);
      if (levels.gamma !== 1) v = Math.pow(v, 1 / levels.gamma);
      return clamp01(levels.outBlack + v * spanOut);
    };
    r = curve(r);
    g = curve(g);
    b = curve(b);
  }

  /* 6. Master curve, then each channel's own curve. */
  r = curveAt(prepared.curves.master, r);
  g = curveAt(prepared.curves.master, g);
  b = curveAt(prepared.curves.master, b);
  r = curveAt(prepared.curves.red, r);
  g = curveAt(prepared.curves.green, g);
  b = curveAt(prepared.curves.blue, b);

  /* 7. Lift → gamma → gain, per channel. */
  const wheels = grade.wheels;
  const wheel = (value: number, lift: number, gamma: number, gain: number): number => {
    let v = clamp01(value + lift * 0.5);
    if (gamma !== 0) v = Math.pow(Math.max(v, 1e-6), Math.pow(2, -gamma));
    return clamp01(v * (1 + gain));
  };
  if (
    wheels.lift.r !== 0 ||
    wheels.lift.g !== 0 ||
    wheels.lift.b !== 0 ||
    wheels.gamma.r !== 0 ||
    wheels.gamma.g !== 0 ||
    wheels.gamma.b !== 0 ||
    wheels.gain.r !== 0 ||
    wheels.gain.g !== 0 ||
    wheels.gain.b !== 0
  ) {
    r = wheel(r, wheels.lift.r, wheels.gamma.r, wheels.gain.r);
    g = wheel(g, wheels.lift.g, wheels.gamma.g, wheels.gain.g);
    b = wheel(b, wheels.lift.b, wheels.gamma.b, wheels.gain.b);
  }

  /* 8. Eight-band HSL secondaries. */
  if (prepared.hsl !== null) {
    const [hue, sat, val] = rgbToHsv(r, g, b);
    if (sat > 0.04 && val > 1e-6) {
      const weights = prepared.hsl.weights[Math.round(hue) % 360]!;
      const gate = smooth01((sat - 0.04) / 0.12);
      let dHue = 0;
      let dSat = 0;
      let dLum = 0;
      HSL_BANDS.forEach((band, index) => {
        const w = weights[index]! * gate;
        if (w <= 0) return;
        const value = grade.hsl[band];
        dHue += value.hue * w;
        dSat += value.saturation * w;
        dLum += value.luminance * w;
      });
      if (dHue !== 0 || dSat !== 0 || dLum !== 0) {
        const [nr, ng, nb] = hsvToRgb(
          hue + dHue * 60,
          clamp01(sat * (1 + dSat)),
          clamp01(val * (1 + dLum)),
        );
        r = nr;
        g = ng;
        b = nb;
      }
    }
  }

  /* 9. Split-toning: multiply the shadows, screen the highlights, with a balance shift. */
  if (grade.split.amount > 0) {
    const amount = grade.split.amount;
    const y = clamp01(LUMA_R * r + LUMA_G * g + LUMA_B * b);
    const pivot = 0.5 - grade.split.balance * 0.35;
    const low = clamp01(1 - y / Math.max(pivot, 1e-3));
    const high = clamp01((y - pivot) / Math.max(1 - pivot, 1e-3));
    const shadow = prepared.splitShadows;
    const highlight = prepared.splitHighlights;
    r = clamp01(r * (1 + (shadow[0] - 1) * amount * low) + (1 - r) * highlight[0] * amount * high);
    g = clamp01(g * (1 + (shadow[1] - 1) * amount * low) + (1 - g) * highlight[1] * amount * high);
    b = clamp01(b * (1 + (shadow[2] - 1) * amount * low) + (1 - b) * highlight[2] * amount * high);
  }

  /* 10. Imported .cube LUT, mixed by intensity. */
  if (prepared.cube !== null && grade.lut !== null) {
    const sampled = cubeLookup(prepared.cube, r, g, b);
    const k = clamp01(grade.lut.intensity);
    r = r + (sampled[0] - r) * k;
    g = g + (sampled[1] - g) * k;
    b = b + (sampled[2] - b) * k;
  }

  return [clamp01(r), clamp01(g), clamp01(b)];
}

/** Sample a 3D LUT with trilinear interpolation (red fastest in the table). */
export function cubeLookup(cube: CubeLut, r: number, g: number, b: number): [number, number, number] {
  const { size, data } = cube;
  const max = size - 1;
  const fr = clamp01(r) * max;
  const fg = clamp01(g) * max;
  const fb = clamp01(b) * max;
  const r0 = Math.min(max - 1, Math.floor(fr));
  const g0 = Math.min(max - 1, Math.floor(fg));
  const b0 = Math.min(max - 1, Math.floor(fb));
  const tr = fr - r0;
  const tg = fg - g0;
  const tb = fb - b0;
  const index = (ri: number, gi: number, bi: number): number => (ri + size * (gi + size * bi)) * 3;
  const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
  const result: [number, number, number] = [0, 0, 0];
  for (let channel = 0; channel < 3; channel += 1) {
    const c000 = data[index(r0, g0, b0) + channel]!;
    const c100 = data[index(r0 + 1, g0, b0) + channel]!;
    const c010 = data[index(r0, g0 + 1, b0) + channel]!;
    const c110 = data[index(r0 + 1, g0 + 1, b0) + channel]!;
    const c001 = data[index(r0, g0, b0 + 1) + channel]!;
    const c101 = data[index(r0 + 1, g0, b0 + 1) + channel]!;
    const c011 = data[index(r0, g0 + 1, b0 + 1) + channel]!;
    const c111 = data[index(r0 + 1, g0 + 1, b0 + 1) + channel]!;
    const x00 = lerp(c000, c100, tr);
    const x10 = lerp(c010, c110, tr);
    const x01 = lerp(c001, c101, tr);
    const x11 = lerp(c011, c111, tr);
    result[channel] = lerp(lerp(x00, x10, tg), lerp(x01, x11, tg), tb);
  }
  return result;
}

/* ------------------------------------------------------------------------------------------------
 * Generated LUT, .cube text and the canvas sampler
 * ---------------------------------------------------------------------------------------------- */

/** Build the 3D lookup table for a grade's colour maths (everything except spatial effects). */
export function buildGradeLut(grade: Grade, cube: CubeLut | null = null, size: number = LUT_DEFAULT_SIZE): CubeLut {
  const prepared = prepareGrade(grade, cube);
  const data = new Float32Array(size * size * size * 3);
  const max = size - 1;
  let index = 0;
  for (let bi = 0; bi < size; bi += 1) {
    const b = bi / max;
    for (let gi = 0; gi < size; gi += 1) {
      const g = gi / max;
      for (let ri = 0; ri < size; ri += 1) {
        const [r, gg, bb] = gradePixel(prepared, ri / max, g, b);
        data[index] = r;
        data[index + 1] = gg;
        data[index + 2] = bb;
        index += 3;
      }
    }
  }
  return { size, data };
}

/** Serialize a LUT as the `.cube` text ffmpeg's `lut3d` reads (red varies fastest). */
export function toCube(lut: CubeLut, title = 'xuemint'): string {
  const lines: string[] = [`TITLE "${title.replace(/"/g, "'")}"`, `LUT_3D_SIZE ${lut.size}`, 'DOMAIN_MIN 0.0 0.0 0.0', 'DOMAIN_MAX 1.0 1.0 1.0'];
  for (let index = 0; index < lut.data.length; index += 3) {
    lines.push(`${lut.data[index]!.toFixed(6)} ${lut.data[index + 1]!.toFixed(6)} ${lut.data[index + 2]!.toFixed(6)}`);
  }
  return `${lines.join('\n')}\n`;
}

/** Apply a grade's 3D LUT to RGBA pixels in place (alpha untouched). */
export function applyGradeLutRgba(data: Uint8ClampedArray, lut: CubeLut): void {
  const { size, data: table } = lut;
  if (size < 2) return;
  const max = size - 1;
  const ss = size * size;
  for (let index = 0; index < data.length; index += 4) {
    const fr = (data[index]! / 255) * max;
    const fg = (data[index + 1]! / 255) * max;
    const fb = (data[index + 2]! / 255) * max;
    const r0 = Math.min(max - 1, Math.floor(fr));
    const g0 = Math.min(max - 1, Math.floor(fg));
    const b0 = Math.min(max - 1, Math.floor(fb));
    const tr = fr - r0;
    const tg = fg - g0;
    const tb = fb - b0;
    const base = (r0 + size * g0 + ss * b0) * 3;
    const stepR = 3;
    const stepG = size * 3;
    const stepB = ss * 3;
    for (let channel = 0; channel < 3; channel += 1) {
      const i000 = base + channel;
      const c000 = table[i000]!;
      const c100 = table[i000 + stepR]!;
      const c010 = table[i000 + stepG]!;
      const c110 = table[i000 + stepR + stepG]!;
      const c001 = table[i000 + stepB]!;
      const c101 = table[i000 + stepB + stepR]!;
      const c011 = table[i000 + stepB + stepG]!;
      const c111 = table[i000 + stepB + stepG + stepR]!;
      const x00 = c000 + (c100 - c000) * tr;
      const x10 = c010 + (c110 - c010) * tr;
      const x01 = c001 + (c101 - c001) * tr;
      const x11 = c011 + (c111 - c011) * tr;
      const top = x00 + (x10 - x00) * tg;
      const bottom = x01 + (x11 - x01) * tg;
      data[index + channel] = Math.round((top + (bottom - top) * tb) * 255);
    }
  }
}

/* A deterministic pseudo-random source for grain, so a still preview does not flicker while paused. */
function noiseAt(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return ((h >>> 0) / 0xffffffff) * 2 - 1;
}

/** One separable box pass (sliding window, edges clamped) approximating part of a Gaussian blur. */
function boxBlurRgba(src: Uint8ClampedArray, dst: Uint8ClampedArray, width: number, height: number, horizontal: boolean, radius: number): void {
  const lineLength = horizontal ? width : height;
  const lines = horizontal ? height : width;
  const count = radius * 2 + 1;
  const at = (line: number, t: number): number => {
    const clamped = t < 0 ? 0 : t >= lineLength ? lineLength - 1 : t;
    const x = horizontal ? clamped : line;
    const y = horizontal ? line : clamped;
    return (y * width + x) * 4;
  };
  for (let line = 0; line < lines; line += 1) {
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    for (let k = -radius; k <= radius; k += 1) {
      const i = at(line, k);
      sumR += src[i]!;
      sumG += src[i + 1]!;
      sumB += src[i + 2]!;
    }
    for (let t = 0; t < lineLength; t += 1) {
      const i = at(line, t);
      dst[i] = Math.round(sumR / count);
      dst[i + 1] = Math.round(sumG / count);
      dst[i + 2] = Math.round(sumB / count);
      const leaving = at(line, t - radius);
      const entering = at(line, t + radius + 1);
      sumR += src[entering]! - src[leaving]!;
      sumG += src[entering + 1]! - src[leaving + 1]!;
      sumB += src[entering + 2]! - src[leaving + 2]!;
    }
  }
}

/**
 * Spatial effects on RGBA pixels in the renderer's order: glow (a blurred copy screened back over
 * the picture at `glow` opacity, mirroring ffmpeg's `gblur` + `blend=screen` branch), blur,
 * unsharp-style sharpen, vignette (the same cos(angle·r)⁴ falloff ffmpeg's `vignette` draws,
 * corner radius 1) and uniform grain. Leave `seed` fixed for stills.
 */
export function applyGradeSpatialRgba(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  grade: Grade,
  seed = 7,
): void {
  const effects = grade.effects;
  if (width <= 0 || height <= 0) return;
  const w = width;
  const h = height;
  const { vignette, grain, sharpen, blur, glow, glowRadius } = effects;

  if (glow > 0) {
    /* ffmpeg's glow branch: gblur sigma = glowRadius / 2, then `blend=screen` mixed at `glow`. */
    const sigma = Math.max(0.1, glowRadius / 2);
    const radius = Math.max(1, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2));
    const base = new Uint8ClampedArray(data);
    const soft = new Uint8ClampedArray(data);
    const scratch = new Uint8ClampedArray(data);
    for (let round = 0; round < 3; round += 1) {
      boxBlurRgba(soft, scratch, w, h, true, radius);
      boxBlurRgba(scratch, soft, w, h, false, radius);
    }
    for (let index = 0; index < data.length; index += 4) {
      for (let channel = 0; channel < 3; channel += 1) {
        const back = base[index + channel]!;
        const blurred = soft[index + channel]!;
        const screened = 255 - ((255 - back) * (255 - blurred)) / 255;
        data[index + channel] = Math.round(back + (screened - back) * glow);
      }
    }
  }

  if (blur > 0) {
    /* Three box passes along each axis approximate a Gaussian without needing a second canvas. */
    const radius = Math.max(1, Math.round(blur * 6));
    const copy = new Uint8ClampedArray(data);
    const pass = (horizontal: boolean): void => {
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          let sumR = 0;
          let sumG = 0;
          let sumB = 0;
          let count = 0;
          for (let k = -radius; k <= radius; k += 1) {
            const sx = horizontal ? clamp(x + k, 0, w - 1) : x;
            const sy = horizontal ? y : clamp(y + k, 0, h - 1);
            const i = (sy * w + sx) * 4;
            sumR += copy[i]!;
            sumG += copy[i + 1]!;
            sumB += copy[i + 2]!;
            count += 1;
          }
          const index = (y * w + x) * 4;
          data[index] = Math.round(sumR / count);
          data[index + 1] = Math.round(sumG / count);
          data[index + 2] = Math.round(sumB / count);
        }
      }
      copy.set(data);
    };
    pass(true);
    pass(false);
  }

  if (sharpen > 0) {
    const amount = sharpen * 1.2;
    const copy = new Uint8ClampedArray(data);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const index = (y * w + x) * 4;
        for (let channel = 0; channel < 3; channel += 1) {
          const at = (px: number, py: number): number => copy[(clamp(py, 0, h - 1) * w + clamp(px, 0, w - 1)) * 4 + channel]!;
          const centre = copy[index + channel]!;
          const around = at(x - 1, y) + at(x + 1, y) + at(x, y - 1) + at(x, y + 1);
          const blurred = (around + centre * 2) / 6;
          data[index + channel] = Math.round(clamp(centre + (centre - blurred) * amount, 0, 255));
        }
      }
    }
  }

  if (vignette > 0) {
    const angle = vignette * VIGNETTE_MAX_ANGLE;
    const cx = (w - 1) / 2;
    const cy = (h - 1) / 2;
    const diagonal = Math.hypot(w / 2, h / 2);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const radius = Math.hypot(x - cx, y - cy) / diagonal;
        const c = Math.cos(angle * radius);
        const factor = c <= 0 ? 0 : c * c * c * c;
        if (factor >= 0.9999) continue;
        const index = (y * w + x) * 4;
        data[index] = Math.round(data[index]! * factor);
        data[index + 1] = Math.round(data[index + 1]! * factor);
        data[index + 2] = Math.round(data[index + 2]! * factor);
      }
    }
  }

  if (grain > 0) {
    /* ffmpeg's `noise=alls=<strength>:allf=t+u` at 8-bit: uniform ±0.509·strength levels (strength 60 at full grain). */
    const amplitude = grain * GRAIN_MAX_STRENGTH * 0.509;
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const index = (y * w + x) * 4;
        const base = noiseAt(x, y, seed);
        for (let channel = 0; channel < 3; channel += 1) {
          const n = base * 0.6 + noiseAt(x * 3 + channel, y * 5 - channel, seed + 11) * 0.4;
          data[index + channel] = Math.max(0, Math.min(255, Math.round(data[index + channel]! + n * amplitude)));
        }
      }
    }
  }
}

/* ------------------------------------------------------------------------------------------------
 * Project-level LUT records
 * ---------------------------------------------------------------------------------------------- */

/** An imported `.cube` LUT bundled with the project, stored under `luts/<id>.cube`. */
export const LutSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1).max(100),
    path: z.string().min(1),
    size: z.number().int().min(2).max(CUBE_MAX_SIZE),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();

export type Lut = z.infer<typeof LutSchema>;

/** Look up the `.cube` table a grade references among the project's imported LUTs. */
export function gradeCubeFor(grade: Grade, cubes: ReadonlyMap<string, CubeLut>): CubeLut | null {
  if (grade.lut === null || grade.lut.intensity <= 0) return null;
  return cubes.get(grade.lut.id) ?? null;
}
