import { describe, expect, it } from 'vitest';
import {
  CURVE_MAX_POINTS,
  GRADE_NONE,
  GradePatchSchema,
  GradeSchema,
  SCHEMA_VERSION,
  applyGradeColour,
  applyGradeLutRgba,
  applyGradeSpatialRgba,
  buildGradeLut,
  cubeExtension,
  cubeLookup,
  cubeSize,
  gradeCubeFor,
  isNeutralAdvancedGrade,
  mergeGrade,
  neutralGrade,
  parseCube,
  parseGrade,
  parseProject,
  toCube,
  type CubeLut,
  type Grade,
  type GradePatch,
} from '../src/index.js';

const clipDoc = (clip: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  schemaVersion: SCHEMA_VERSION,
  id: 'prj_abc12345',
  name: 'Demo',
  width: 1920,
  height: 1080,
  fps: 30,
  background: '#0F1F1B',
  revision: 0,
  updatedAt: '2026-01-01T00:00:00.000Z',
  assets: [],
  tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_1', start: 0, duration: 4, in: 0, ...clip }] }],
  ...extra,
});

const patched = (patch: GradePatch, base: Grade = GRADE_NONE): Grade => mergeGrade(base, patch);

describe('advanced grade schema', () => {
  it('defaults every clip to a neutral grade and every project to no LUTs', () => {
    const project = parseProject(clipDoc({}));
    const clip = project.tracks[0]!.clips[0]!;
    expect(clip.grade).toEqual(GRADE_NONE);
    expect(isNeutralAdvancedGrade(clip.grade)).toBe(true);
    expect(project.luts).toEqual([]);
    expect(neutralGrade()).not.toBe(GRADE_NONE);
    expect(neutralGrade()).toEqual(GRADE_NONE);
  });

  it('accepts a full grade and keeps defaults for omitted fields', () => {
    const grade = GradeSchema.parse({
      exposure: 1.5,
      highlights: -0.4,
      shadows: 0.3,
      whites: 0.2,
      blacks: -0.1,
      vibrance: 0.5,
      hue: 15,
      levels: { inBlack: 0.05, inWhite: 0.95, gamma: 1.2 },
      curves: { master: [{ x: 0, y: 0 }, { x: 1, y: 0.9 }] },
      wheels: { lift: { b: 0.1 }, gain: { r: 0.2 } },
      hsl: { red: { saturation: -0.5 } },
      split: { shadows: '#102030', highlights: '#ffe0c0', amount: 0.4, balance: 0.2 },
      lut: { id: 'lut_1', intensity: 0.8 },
      effects: { vignette: 0.3, grain: 0.2, glow: 0.1, sharpen: 0.4, blur: 0.05 },
    });
    expect(grade.levels.outWhite).toBe(1);
    expect(grade.levels.outBlack).toBe(0);
    expect(grade.curves.red).toEqual([]);
    expect(grade.wheels.lift).toEqual({ r: 0, g: 0, b: 0.1 });
    expect(grade.hsl.orange).toEqual({ hue: 0, saturation: 0, luminance: 0 });
    expect(grade.effects.glowRadius).toBe(12);
    expect(isNeutralAdvancedGrade(grade)).toBe(false);
  });

  it('refuses malformed grades and out-of-range values', () => {
    expect(() => GradeSchema.parse({ exposure: 5 })).toThrow();
    expect(() => GradeSchema.parse({ hue: 181 })).toThrow();
    expect(() => GradeSchema.parse({ levels: { inBlack: 0.6, inWhite: 0.4 } })).toThrow(/input white point/i);
    expect(() => GradeSchema.parse({ levels: { outBlack: 0.7, outWhite: 0.5 } })).toThrow(/output white point/i);
    expect(() => GradeSchema.parse({ levels: { gamma: 0.05 } })).toThrow();
    expect(() =>
      GradeSchema.parse({ curves: { master: [{ x: 0.6, y: 0.2 }, { x: 0.4, y: 0.8 }] } }),
    ).toThrow(/sorted by x/i);
    expect(() => GradeSchema.parse({ curves: { master: [{ x: 0.5, y: 0.5 }] } })).toThrow(/at least two points/i);
    expect(() =>
      GradeSchema.parse({
        curves: {
          master: Array.from({ length: CURVE_MAX_POINTS + 1 }, (_, i) => ({ x: i / CURVE_MAX_POINTS, y: i / CURVE_MAX_POINTS })),
        },
      }),
    ).toThrow();
    expect(() => GradeSchema.parse({ effects: { glowRadius: 80 } })).toThrow();
    expect(() => GradeSchema.parse({ split: { shadows: 'blue' } })).toThrow();
    expect(() => GradeSchema.parse({ extra: 1 })).toThrow();
    expect(() => parseGrade({ exposure: 9 })).toThrow(/Invalid colour grade/i);
  });

  it('refuses an advanced grade on text clips but accepts a neutral one', () => {
    const text = { value: 'Hi', align: 'center', fontSize: 48, color: '#FFFFFF' };
    expect(() => parseProject(clipDoc({ assetId: null, text, grade: { exposure: 1 } }))).toThrow(
      /advanced grade is for picture clips/i,
    );
    expect(() => parseProject(clipDoc({ assetId: null, text, grade: { split: { amount: 0.3, shadows: '#112233' } } }))).toThrow(
      /advanced grade is for picture clips/i,
    );
    /* Neutral content with stored colours/settings is still neutral, so a text clip accepts it. */
    expect(() =>
      parseProject(clipDoc({ assetId: null, text, grade: { exposure: 0, split: { shadows: '#112233' } } })),
    ).not.toThrow();
    expect(
      parseProject(clipDoc({ assetId: null, text, grade: { exposure: 0, split: { shadows: '#112233' } } })).tracks[0]!.clips[0]!
        .grade.split.shadows,
    ).toBe('#112233');
  });

  it('stores imported LUT records on the project', () => {
    const lut = {
      id: 'lut_abc12345',
      name: 'Teal Orange',
      path: 'luts/lut_abc12345.cube',
      size: 33,
      sha256: 'a'.repeat(64),
    };
    const project = parseProject(clipDoc({}, { luts: [lut] }));
    expect(project.luts).toEqual([lut]);
    expect(() => parseProject(clipDoc({}, { luts: [{ ...lut, sha256: 'nope' }] }))).toThrow();
    expect(() => parseProject(clipDoc({}, { luts: [{ ...lut, size: 1 }] }))).toThrow();
  });

  it('accepts partial grade patches one section at a time', () => {
    expect(GradePatchSchema.parse({ exposure: 1 })).toEqual({ exposure: 1 });
    expect(GradePatchSchema.parse({ levels: { gamma: 2 } })).toEqual({ levels: { gamma: 2 } });
    expect(GradePatchSchema.parse({ wheels: { lift: { r: 0.2 } } })).toEqual({ wheels: { lift: { r: 0.2 } } });
    expect(GradePatchSchema.parse({ hsl: { green: { hue: 0.3 } } })).toEqual({ hsl: { green: { hue: 0.3 } } });
    expect(GradePatchSchema.parse({ lut: null })).toEqual({ lut: null });
    expect(() => GradePatchSchema.parse({ nope: 1 })).toThrow();
  });
});

describe('mergeGrade', () => {
  it('folds partial patches over the base without dropping untouched sections', () => {
    const base = patched({
      exposure: 1,
      highlights: -0.2,
      levels: { inBlack: 0.1, gamma: 1.5 },
      wheels: { lift: { r: 0.1, b: -0.1 } },
      hsl: { red: { saturation: -0.4, hue: 0.2 } },
      split: { amount: 0.5, shadows: '#204060' },
      effects: { vignette: 0.4, grain: 0.1 },
    });
    const next = mergeGrade(base, {
      exposure: 0.5,
      levels: { inWhite: 0.9 },
      wheels: { lift: { g: 0.3 } },
      hsl: { red: { hue: -0.3 }, blue: { luminance: -0.5 } },
      split: { balance: 0.4 },
      effects: { grain: 0.6 },
    });
    expect(next.exposure).toBe(0.5);
    expect(next.highlights).toBe(-0.2);
    expect(next.levels).toEqual({ inBlack: 0.1, inWhite: 0.9, gamma: 1.5, outBlack: 0, outWhite: 1 });
    expect(next.wheels.lift).toEqual({ r: 0.1, g: 0.3, b: -0.1 });
    expect(next.hsl.red).toEqual({ hue: -0.3, saturation: -0.4, luminance: 0 });
    expect(next.hsl.blue).toEqual({ hue: 0, saturation: 0, luminance: -0.5 });
    expect(next.split).toEqual({ shadows: '#204060', highlights: '#ffffff', amount: 0.5, balance: 0.4 });
    expect(next.effects).toEqual({ ...base.effects, grain: 0.6 });
    /* The base is untouched. */
    expect(base.levels.inWhite).toBe(1);
    expect(base.hsl.red.hue).toBe(0.2);
  });

  it('replaces curve channels wholesale and refuses invalid merged results', () => {
    const base = patched({
      curves: {
        master: [{ x: 0, y: 0 }, { x: 1, y: 0.8 }],
        red: [{ x: 0, y: 0.2 }, { x: 1, y: 1 }],
      },
    });
    const next = mergeGrade(base, { curves: { master: [{ x: 0, y: 0.1 }, { x: 1, y: 1 }] } });
    expect(next.curves.master).toEqual([{ x: 0, y: 0.1 }, { x: 1, y: 1 }]);
    expect(next.curves.red).toEqual([{ x: 0, y: 0.2 }, { x: 1, y: 1 }]);
    expect(() => mergeGrade(base, { levels: { inBlack: 0.95, inWhite: 0.2 } })).toThrow(/Invalid colour grade/i);
    expect(() => mergeGrade(base, { curves: { red: [{ x: 0.5, y: 0.5 }] } })).toThrow(/Invalid colour grade/i);
  });

  it('sets a LUT reference, updates its intensity, and clears it with null', () => {
    const base = patched({ lut: { id: 'lut_a', intensity: 0.5 } });
    expect(mergeGrade(base, { lut: { intensity: 0.9 } }).lut).toEqual({ id: 'lut_a', intensity: 0.9 });
    expect(mergeGrade(base, { lut: { id: 'lut_b' } }).lut).toEqual({ id: 'lut_b', intensity: 0.5 });
    expect(mergeGrade(base, { lut: null }).lut).toBeNull();
    expect(mergeGrade(base, { lut: { intensity: 0.2 } }).lut).toEqual({ id: 'lut_a', intensity: 0.2 });
    expect(() => mergeGrade(GRADE_NONE, { lut: { intensity: 0.5 } })).toThrow(/needs an id/i);
    const fresh = mergeGrade(GRADE_NONE, { lut: { id: 'lut_a' } });
    expect(fresh.lut).toEqual({ id: 'lut_a', intensity: 1 });
  });

  it('reports neutral vs active sections', () => {
    expect(isNeutralAdvancedGrade(undefined)).toBe(true);
    expect(isNeutralAdvancedGrade(null)).toBe(true);
    expect(isNeutralAdvancedGrade(patched({ effects: { glowRadius: 30 } }))).toBe(true);
    expect(isNeutralAdvancedGrade(patched({ split: { amount: 0 } }))).toBe(true);
    expect(isNeutralAdvancedGrade(patched({ lut: { id: 'lut_a', intensity: 0 } }))).toBe(true);
    expect(isNeutralAdvancedGrade(patched({ effects: { vignette: 0.01 } }))).toBe(false);
    expect(isNeutralAdvancedGrade(patched({ hsl: { aqua: { hue: 0.1 } } }))).toBe(false);
    expect(isNeutralAdvancedGrade(patched({ lut: { id: 'lut_a', intensity: 0.2 } }))).toBe(false);
  });
});

describe('grade colour maths', () => {
  it('applies exposure in linear light', () => {
    const plus = applyGradeColour(patched({ exposure: 1 }), 0.5, 0.5, 0.5);
    expect(plus[0]).toBeCloseTo(0.686, 3);
    expect(applyGradeColour(GRADE_NONE, 0.5, 0.25, 0.75)).toEqual([0.5, 0.25, 0.75]);
    /* Blacks stay black under exposure. */
    expect(applyGradeColour(patched({ exposure: -2 }), 0, 0, 0)).toEqual([0, 0, 0]);
  });

  it('pushes shadows and highlights apart with additive luma-weighted masks', () => {
    const lifted = applyGradeColour(patched({ shadows: 1 }), 0.2, 0.2, 0.2);
    const expected = 0.2 + 0.4 * 0.8 * 0.8;
    expect(lifted[0]).toBeCloseTo(expected, 5);
    /* Highlights barely move a dark pixel and strongly move a light one. */
    expect(applyGradeColour(patched({ highlights: 1 }), 0.2, 0.2, 0.2)[0]).toBeCloseTo(0.2 + 0.4 * 0.04, 5);
    expect(applyGradeColour(patched({ whites: 1 }), 0.5, 0.5, 0.5)[0]).toBeCloseTo(0.5 + 0.25 * 0.0625, 5);
    expect(applyGradeColour(patched({ blacks: -1 }), 0.5, 0.5, 0.5)[0]).toBeCloseTo(0.5 - 0.25 * 0.0625, 5);
  });

  it('maps levels through input black/white, gamma and output black/white', () => {
    const grade = patched({ levels: { inBlack: 0.2, inWhite: 0.8, gamma: 2, outBlack: 0.1, outWhite: 0.9 } });
    /* 0.5 → (0.5-0.2)/0.6 = 0.5 → 0.5^(1/2) = 0.7071 → 0.1 + 0.7071*0.8 = 0.6657 */
    expect(applyGradeColour(grade, 0.5, 0.5, 0.5)[0]).toBeCloseTo(0.1 + Math.sqrt(0.5) * 0.8, 5);
    expect(applyGradeColour(grade, 0.1, 0.1, 0.1)[0]).toBeCloseTo(0.1, 5);
    expect(applyGradeColour(grade, 0.9, 0.9, 0.9)[0]).toBeCloseTo(0.9, 5);
    expect(applyGradeColour(patched({ levels: { inBlack: 0.2 } }), 0.1, 0.1, 0.1)[0]).toBe(0);
  });

  it('evaluates curves with monotone cubic interpolation and channel curves separately', () => {
    const master = patched({ curves: { master: [{ x: 0, y: 0 }, { x: 0.5, y: 0.8 }, { x: 1, y: 1 }] } });
    expect(applyGradeColour(master, 0.5, 0.5, 0.5)[0]).toBeCloseTo(0.8, 5);
    expect(applyGradeColour(master, 0, 0, 0)).toEqual([0, 0, 0]);
    expect(applyGradeColour(master, 1, 1, 1)[0]).toBeCloseTo(1, 5);
    /* Monotone: samples across the segment never go backwards. */
    let previous = -1;
    for (let x = 0; x <= 0.5; x += 0.025) {
      const y = applyGradeColour(master, x, x, x)[0];
      expect(y).toBeGreaterThanOrEqual(previous - 1e-9);
      expect(y).toBeLessThanOrEqual(0.8 + 1e-9);
      previous = y;
    }
    /* Outside the point range the curve holds the end values. */
    const held = patched({ curves: { master: [{ x: 0.2, y: 0.4 }, { x: 0.8, y: 0.6 }] } });
    expect(applyGradeColour(held, 0.05, 0.05, 0.05)[0]).toBeCloseTo(0.4, 5);
    expect(applyGradeColour(held, 0.95, 0.95, 0.95)[0]).toBeCloseTo(0.6, 5);
    /* A red-only curve moves red and leaves green/blue alone. */
    const redOnly = patched({ curves: { red: [{ x: 0, y: 0.5 }, { x: 1, y: 1 }] } });
    expect(applyGradeColour(redOnly, 0.5, 0.5, 0.5)).toEqual([0.75, 0.5, 0.5]);
  });

  it('moves lift, gamma and gain per channel in that order', () => {
    expect(applyGradeColour(patched({ wheels: { lift: { r: 0.4 } } }), 0, 0, 0)[0]).toBeCloseTo(0.2, 5);
    expect(applyGradeColour(patched({ wheels: { gamma: { g: 1 } } }), 0.5, 0.25, 0.5)[1]).toBeCloseTo(0.5, 5);
    expect(applyGradeColour(patched({ wheels: { gamma: { g: -1 } } }), 0.5, 0.25, 0.5)[1]).toBeCloseTo(0.0625, 5);
    expect(applyGradeColour(patched({ wheels: { gain: { b: 1 } } }), 0.5, 0.25, 0.4)[2]).toBeCloseTo(0.8, 5);
    /* Order: lift first, then gamma, then gain on the same channel. */
    const all = patched({ wheels: { lift: { r: 0.2 }, gamma: { r: 1 }, gain: { r: 0.6 } } });
    /* 0.2 + 0.1 = 0.3 → sqrt(0.3) → *1.6 */
    expect(applyGradeColour(all, 0.2, 0.2, 0.2)[0]).toBeCloseTo(Math.sqrt(0.3) * 1.6, 5);
  });

  it('rotates hue and boosts muted colour more with vibrance', () => {
    const rotated = applyGradeColour(patched({ hue: 120 }), 1, 0, 0);
    expect(rotated[0]).toBeLessThan(0.2);
    expect(rotated[1]).toBeGreaterThan(0.4);
    expect(applyGradeColour(patched({ hue: 0 }), 1, 0, 0)).toEqual([1, 0, 0]);
    /* Greys are untouched by vibrance and saturated red is nearly saturated already. */
    expect(applyGradeColour(patched({ vibrance: 1 }), 0.5, 0.5, 0.5)).toEqual([0.5, 0.5, 0.5]);
    const red = applyGradeColour(patched({ vibrance: 1 }), 1, 0, 0);
    const muted = applyGradeColour(patched({ vibrance: 1 }), 0.5, 0.4, 0.45);
    expect(red[1]).toBe(0);
    expect(muted[0] - muted[2]).toBeGreaterThan(0.5 - 0.45);
  });

  it('adjusts each HSL band independently with smooth band weights', () => {
    /* Pure red: red band at full weight, gated by high saturation. */
    expect(applyGradeColour(patched({ hsl: { red: { saturation: -1 } } }), 1, 0, 0)[0]).toBeCloseTo(1, 5);
    expect(applyGradeColour(patched({ hsl: { red: { saturation: -1 } } }), 1, 0, 0)[1]).toBeCloseTo(1, 5);
    expect(applyGradeColour(patched({ hsl: { red: { saturation: -1 } } }), 1, 0, 0)[2]).toBeCloseTo(1, 5);
    const yellow = applyGradeColour(patched({ hsl: { red: { hue: 1 } } }), 1, 0, 0);
    expect(yellow[0]).toBeCloseTo(1, 5);
    expect(yellow[1]).toBeCloseTo(1, 5);
    expect(yellow[2]).toBeCloseTo(0, 5);
    expect(applyGradeColour(patched({ hsl: { red: { luminance: -1 } } }), 1, 0, 0)).toEqual([0, 0, 0]);
    /* Pure green is outside the red band's 45° reach. */
    expect(applyGradeColour(patched({ hsl: { red: { saturation: -1 } } }), 0, 1, 0)).toEqual([0, 1, 0]);
    /* Band centre list matches the fixed wheel positions. */
    expect(Object.keys(GRADE_NONE.hsl)).toEqual(['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta']);
  });

  it('tints shadows and highlights with split-toning', () => {
    const grade = patched({ split: { shadows: '#0000ff', highlights: '#ff0000', amount: 1 } });
    const dark = applyGradeColour(grade, 0.2, 0.2, 0.2);
    /* low = 1 - 0.2/0.5 = 0.6, high = 0 */
    expect(dark[0]).toBeCloseTo(0.08, 5);
    expect(dark[1]).toBeCloseTo(0.08, 5);
    expect(dark[2]).toBeCloseTo(0.2, 5);
    const light = applyGradeColour(grade, 0.8, 0.8, 0.8);
    /* high = (0.8-0.5)/0.5 = 0.6, low = 0: screen red into the highlights */
    expect(light[0]).toBeCloseTo(0.8 + 0.2 * 1 * 0.6, 5);
    expect(light[1]).toBeCloseTo(0.8, 5);
    expect(light[2]).toBeCloseTo(0.8, 5);
    /* Amount 0 is neutral whatever the colours are. */
    expect(applyGradeColour(patched({ split: { shadows: '#0000ff', amount: 0 } }), 0.2, 0.2, 0.2)).toEqual([0.2, 0.2, 0.2]);
    /* A positive balance pushes the pivot down so highlights start earlier. */
    const shifted = patched({ split: { shadows: '#000000', highlights: '#ff0000', amount: 1, balance: 1 } });
    /* pivot = 0.15, high = (0.4-0.15)/0.85 */
    expect(applyGradeColour(shifted, 0.4, 0.4, 0.4)[0]).toBeCloseTo(0.4 + 0.6 * ((0.4 - 0.15) / 0.85), 4);
    expect(applyGradeColour(shifted, 0.4, 0.4, 0.4)[1]).toBeCloseTo(0.4, 5);
  });
});

describe('grade LUT and .cube files', () => {
  const identityCube: CubeLut = (() => {
    const size = 3;
    const data = new Float32Array(size * size * size * 3);
    let index = 0;
    for (let b = 0; b < size; b += 1) {
      for (let g = 0; g < size; g += 1) {
        for (let r = 0; r < size; r += 1) {
          data[index] = r / (size - 1);
          data[index + 1] = g / (size - 1);
          data[index + 2] = b / (size - 1);
          index += 3;
        }
      }
    }
    return { size, data };
  })();

  it('builds an identity LUT for a neutral grade and samples it without changes', () => {
    const lut = buildGradeLut(GRADE_NONE, null, 5);
    expect(lut.size).toBe(5);
    expect(cubeLookup(lut, 0.25, 0.5, 0.75)).toEqual(cubeLookup(lut, 0.25, 0.5, 0.75));
    const [r, g, b] = cubeLookup(lut, 0.25, 0.5, 0.75);
    expect(r).toBeCloseTo(0.25, 4);
    expect(g).toBeCloseTo(0.5, 4);
    expect(b).toBeCloseTo(0.75, 4);
    const pixels = new Uint8ClampedArray([10, 80, 160, 255, 200, 40, 20, 128]);
    applyGradeLutRgba(pixels, buildGradeLut(GRADE_NONE));
    expect(Array.from(pixels)).toEqual([10, 80, 160, 255, 200, 40, 20, 128]);
  });

  it('embeds colour maths and an imported LUT (scaled by intensity) in the generated table', () => {
    const bright = buildGradeLut(patched({ exposure: 1 }), null, 17);
    const [r, g, b] = cubeLookup(bright, 0.5, 0.5, 0.5);
    expect(r).toBeCloseTo(0.686, 2);
    expect(g).toBeCloseTo(0.686, 2);
    expect(b).toBeCloseTo(0.686, 2);

    /* A red→blue swap LUT at full tilt. */
    const swap: CubeLut = { size: 2, data: new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1, 1, 0, 1, 1, 0, 1, 1, 1, 1, 1, 1, 1]) };
    expect(cubeLookup(swap, 1, 0, 0)).toEqual([0, 0, 1]);
    const full = applyGradeColour(patched({ lut: { id: 'x', intensity: 1 } }), 1, 0, 0, swap);
    expect(full[0]).toBeCloseTo(0, 5);
    expect(full[2]).toBeCloseTo(1, 5);
    const half = applyGradeColour(patched({ lut: { id: 'x', intensity: 0.5 } }), 1, 0, 0, swap);
    expect(half[0]).toBeCloseTo(0.5, 5);
    expect(half[2]).toBeCloseTo(0.5, 5);
    /* Without the cube the LUT reference does nothing. */
    expect(applyGradeColour(patched({ lut: { id: 'x', intensity: 1 } }), 1, 0, 0, null)).toEqual([1, 0, 0]);
    expect(gradeCubeFor(patched({ lut: { id: 'x', intensity: 1 } }), new Map([['x', swap]]))).toBe(swap);
    expect(gradeCubeFor(patched({ lut: { id: 'x', intensity: 0 } }), new Map([['x', swap]]))).toBeNull();
    expect(gradeCubeFor(patched({ lut: { id: 'y', intensity: 1 } }), new Map([['x', swap]]))).toBeNull();
  });

  it('writes and reads .cube text with red varying fastest', () => {
    const text = toCube(identityCube, 'Test');
    expect(text).toContain('TITLE "Test"');
    expect(text).toContain('LUT_3D_SIZE 3');
    const parsed = parseCube(text);
    expect(parsed.size).toBe(3);
    expect(Array.from(parsed.data).map((value) => Math.round(value * 1000) / 1000)).toEqual(
      Array.from(identityCube.data).map((value) => Math.round(value * 1000) / 1000),
    );
    /* First data line is black, second is red (red fastest), matching the uv order. */
    const lines = text.trim().split('\n').filter((line) => /^\d/.test(line));
    expect(lines[0]).toBe('0.000000 0.000000 0.000000');
    expect(lines[1]).toBe('0.500000 0.000000 0.000000');
    expect(lines[3]).toBe('0.000000 0.500000 0.000000');
    expect(cubeSize(text)).toBe(3);
  });

  it('accepts comments, DOMAIN ranges and CRLF in .cube files', () => {
    const text = [
      '# a comment',
      'TITLE "Range"',
      'LUT_3D_SIZE 2',
      'DOMAIN_MIN 0.0 0.0 0.0',
      'DOMAIN_MAX 2.0 2.0 2.0',
      '',
      '0 0 0',
      '2 0 0',
      '0 2 0',
      '2 2 0',
      '0 0 2',
      '2 0 2',
      '0 2 2',
      '2 2 2',
    ].join('\r\n');
    const lut = parseCube(text);
    expect(lut.size).toBe(2);
    expect(cubeLookup(lut, 0.5, 0.5, 0.5)).toEqual([0.5, 0.5, 0.5]);
    expect(cubeLookup(lut, 1, 1, 1)).toEqual([1, 1, 1]);
  });

  it('refuses 1D LUTs, missing or bad sizes, wrong entry counts and junk lines', () => {
    expect(() => parseCube('LUT_1D_SIZE 4\n0 0 0\n')).toThrow(/1D .cube LUT is not supported/i);
    expect(() => parseCube('0 0 0\n')).toThrow(/no LUT_3D_SIZE/i);
    expect(() => parseCube('LUT_3D_SIZE 1\n0 0 0\n')).toThrow(/from 2 to 64/i);
    expect(() => parseCube('LUT_3D_SIZE 65\n')).toThrow(/from 2 to 64/i);
    expect(() => parseCube('LUT_3D_SIZE 2\n0 0 0\n')).toThrow(/has 1 colour entry but a size-2 LUT needs 8/i);
    expect(() =>
      parseCube('LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 oops\n'),
    ).toThrow(/three numbers/i);
    expect(() => parseCube('LUT_3D_SIZE 2\nDOMAIN_MIN 1 1 1\nDOMAIN_MAX 0 0 0\n' + '0 0 0\n'.repeat(8))).toThrow(/DOMAIN_MIN/i);
    expect(cubeSize('TITLE "x"\nLUT_3D_SIZE 17\n')).toBe(17);
    expect(cubeExtension('Film.CUBE')).toBe('.cube');
    expect(cubeExtension('film.cube.txt')).toBeNull();
  });
});

describe('grade spatial effects', () => {
  const solid = (size: number, r: number, g: number, b: number): Uint8ClampedArray => {
    const data = new Uint8ClampedArray(size * size * 4);
    for (let index = 0; index < data.length; index += 4) {
      data[index] = r;
      data[index + 1] = g;
      data[index + 2] = b;
      data[index + 3] = 255;
    }
    return data;
  };

  it('darkens the corners with a vignette falloff and leaves the centre alone', () => {
    const data = solid(101, 255, 255, 255);
    applyGradeSpatialRgba(data, 101, 101, patched({ effects: { vignette: 1 } }));
    const at = (x: number, y: number) => data[(y * 101 + x) * 4]!;
    expect(at(50, 50)).toBeGreaterThan(250);
    /* Corner radius 1, angle 60°: cos(60°)⁴ = 0.0625 → ≈ 16 */
    expect(at(0, 0)).toBeLessThan(22);
    expect(at(0, 0)).toBeGreaterThan(10);
    expect(at(0, 50)).toBeGreaterThan(at(0, 0));
    /* Neutral grade leaves pixels exactly as they were. */
    const untouched = solid(11, 10, 20, 30);
    applyGradeSpatialRgba(untouched, 11, 11, GRADE_NONE);
    expect(Array.from(untouched)).toEqual(Array.from(solid(11, 10, 20, 30)));
  });

  it('adds deterministic grain whose spread follows the amount', () => {
    const small = solid(64, 128, 128, 128);
    applyGradeSpatialRgba(small, 64, 64, patched({ effects: { grain: 0.25 } }), 3);
    const big = solid(64, 128, 128, 128);
    applyGradeSpatialRgba(big, 64, 64, patched({ effects: { grain: 0.5 } }), 3);
    const stats = (data: Uint8ClampedArray) => {
      let sum = 0;
      let sumSq = 0;
      let changed = 0;
      for (let index = 0; index < data.length; index += 4) {
        const value = data[index]!;
        sum += value;
        sumSq += value * value;
        if (value !== 128) changed += 1;
      }
      const count = data.length / 4;
      const mean = sum / count;
      return { mean, sd: Math.sqrt(sumSq / count - mean * mean), changed };
    };
    const a = stats(small);
    const b = stats(big);
    expect(a.mean).toBeCloseTo(128, 0);
    expect(b.sd).toBeGreaterThan(a.sd * 1.6);
    expect(a.changed).toBeGreaterThan(0);
    /* Same seed, same grain. */
    const again = solid(64, 128, 128, 128);
    applyGradeSpatialRgba(again, 64, 64, patched({ effects: { grain: 0.25 } }), 3);
    expect(Array.from(again)).toEqual(Array.from(small));
    const other = solid(64, 128, 128, 128);
    applyGradeSpatialRgba(other, 64, 64, patched({ effects: { grain: 0.25 } }), 9);
    expect(Array.from(other)).not.toEqual(Array.from(small));
  });

  it('softens an edge with blur and sharpens it with sharpen', () => {
    const edge = (): Uint8ClampedArray => {
      const data = solid(9, 0, 0, 0);
      for (let y = 0; y < 9; y += 1) {
        for (let x = 5; x < 9; x += 1) {
          const index = (y * 9 + x) * 4;
          data[index] = 255;
          data[index + 1] = 255;
          data[index + 2] = 255;
        }
      }
      return data;
    };
    const blurred = edge();
    applyGradeSpatialRgba(blurred, 9, 9, patched({ effects: { blur: 0.2 } }));
    const at = (data: Uint8ClampedArray, x: number, y: number) => data[(y * 9 + x) * 4]!;
    expect(at(blurred, 4, 4)).toBeGreaterThan(0);
    expect(at(blurred, 5, 4)).toBeLessThan(255);
    /* Sharpen overshoots the bright side of an edge and undershoots the dark side. */
    const sharpened = edge();
    applyGradeSpatialRgba(sharpened, 9, 9, patched({ effects: { sharpen: 1 } }));
    expect(at(sharpened, 4, 4)).toBeLessThan(0.5);
    expect(at(sharpened, 5, 4)).toBe(255);
  });

  it('glows a bright square onto its dark surroundings over a screen blend', () => {
    const size = 64;
    const frame = (): Uint8ClampedArray => {
      const data = solid(size, 0, 0, 0);
      for (let y = 12; y < 24; y += 1) {
        for (let x = 24; x < 40; x += 1) {
          const index = (y * size + x) * 4;
          data[index] = 235;
          data[index + 1] = 235;
          data[index + 2] = 235;
        }
      }
      return data;
    };
    const glowing = frame();
    applyGradeSpatialRgba(glowing, size, size, patched({ effects: { glow: 0.8, glowRadius: 24 } }));
    const at = (x: number, y: number) => glowing[(y * size + x) * 4]!;
    expect(at(32, 18)).toBeGreaterThan(230);
    expect(at(20, 18)).toBeGreaterThan(20);
    expect(at(20, 18)).toBeLessThan(200);
    /* The halo fades with distance from the square. */
    expect(at(20, 18)).toBeGreaterThan(at(2, 2));
  });
});
