import { describe, expect, it } from 'vitest';
import {
  MAX_ROTO_MASKS,
  RotoMaskSchema,
  RotoMasksSchema,
  SCHEMA_VERSION,
  applyRotoRgba,
  isNeutralRoto,
  parseProject,
  rotoCoverage,
  rotoMaskCoverage,
  rotoProblem,
  rotoShapeAt,
  type RotoMask,
} from '../src/index.js';

const clipDoc = (clip: Record<string, unknown>) => ({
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
});

const RECT = { shape: 'rect', points: [{ x: 0.25, y: 0.25 }, { x: 0.75, y: 0.75 }] };

function parsed(mask: Record<string, unknown>): RotoMask {
  return RotoMaskSchema.parse(mask);
}

describe('shape mask schema', () => {
  it('defaults fields and normalises colour lowercase', () => {
    const mask = parsed(RECT);
    expect(mask).toEqual({
      shape: 'rect',
      points: [{ x: 0.25, y: 0.25 }, { x: 0.75, y: 0.75 }],
      feather: 0.04,
      invert: false,
      opacity: 1,
      mode: 'show',
      color: '#000000',
      blurRadius: 12,
      inpaintRadius: 0.1,
      keyframes: [],
    });
    expect(parsed({ ...RECT, color: '#AABBCC', mode: 'paint' }).color).toBe('#aabbcc');
  });

  it('rejects bad kinds, modes, colours, ranges, point counts and unknown fields', () => {
    expect(() => RotoMaskSchema.parse({ ...RECT, shape: 'star' })).toThrow();
    expect(() => RotoMaskSchema.parse({ ...RECT, mode: 'fade' })).toThrow();
    expect(() => RotoMaskSchema.parse({ ...RECT, color: 'red' })).toThrow();
    expect(() => RotoMaskSchema.parse({ ...RECT, opacity: 1.2 })).toThrow();
    expect(() => RotoMaskSchema.parse({ ...RECT, feather: 0.6 })).toThrow();
    expect(() => RotoMaskSchema.parse({ ...RECT, blurRadius: 0 })).toThrow();
    expect(() => RotoMaskSchema.parse({ ...RECT, blurRadius: 101 })).toThrow();
    expect(() => RotoMaskSchema.parse({ ...RECT, inpaintRadius: 0.005 })).toThrow();
    expect(() => RotoMaskSchema.parse({ ...RECT, inpaintRadius: 0.6 })).toThrow();
    expect(parsed({ ...RECT, mode: 'inpaint' }).mode).toBe('inpaint');
    expect(() => RotoMaskSchema.parse({ ...RECT, extra: 1 })).toThrow();
    expect(() => RotoMaskSchema.parse({ ...RECT, points: [{ x: 0.1, y: 0.1 }] })).toThrow(/at least 2|exactly 2/i);
    expect(() =>
      RotoMaskSchema.parse({ ...RECT, shape: 'ellipse', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 0.5, y: 0.5 }] }),
    ).toThrow(/exactly 2/);
    expect(() => RotoMaskSchema.parse({ ...RECT, shape: 'polygon', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] })).toThrow(
      /at least 3/,
    );
    expect(() => RotoMaskSchema.parse({ ...RECT, points: [{ x: 1.2, y: 0 }, { x: 0.5, y: 0.5 }] })).toThrow();
  });

  it('validates keyframe ordering, point counts and clip-relative times', () => {
    const keyed = {
      ...RECT,
      keyframes: [
        { at: 0, points: [{ x: 0.1, y: 0.1 }, { x: 0.4, y: 0.4 }] },
        { at: 1, points: [{ x: 0.4, y: 0.4 }, { x: 0.9, y: 0.9 }], ease: 'ease-in' },
      ],
    };
    expect(RotoMaskSchema.parse(keyed).keyframes[0]!.ease).toBe('linear');
    expect(RotoMaskSchema.parse(keyed).keyframes[1]!.ease).toBe('ease-in');
    expect(() =>
      RotoMaskSchema.parse({ ...RECT, keyframes: [{ at: 1, points: RECT.points }, { at: 1, points: RECT.points }] }),
    ).toThrow(/strictly ascending/);
    expect(() =>
      RotoMaskSchema.parse({
        ...RECT,
        keyframes: [{ at: 0, points: [{ x: 0, y: 0 }, { x: 0.2, y: 0.2 }, { x: 0.1, y: 0.2 }] }],
      }),
    ).toThrow(/must match/);
    expect(parseProject(clipDoc({ mask: [keyed] }))).toBeTruthy();
    expect(() => parseProject(clipDoc({ duration: 0.5, mask: [keyed] }))).toThrow(/past the clip's end/);
  });

  it('caps a clip at 16 shapes and refuses shape masks on text clips', () => {
    expect(MAX_ROTO_MASKS).toBe(16);
    const sixteen = Array.from({ length: MAX_ROTO_MASKS }, () => RECT);
    expect(RotoMasksSchema.parse(sixteen)).toHaveLength(MAX_ROTO_MASKS);
    expect(() => RotoMasksSchema.parse([...sixteen, RECT])).toThrow(/at most 16/);
    const text = { value: 'Hi', align: 'center', fontSize: 48, color: '#FFFFFF' };
    expect(() => parseProject(clipDoc({ assetId: null, text, mask: [RECT] }))).toThrow(/Shape masks are for picture clips/);
    expect(() => parseProject(clipDoc({ assetId: null, text, mask: [] }))).not.toThrow();
    expect(parseProject(clipDoc({})).tracks[0]!.clips[0]!.mask).toEqual([]);
  });
});

describe('shape mask helpers', () => {
  it('treats missing and empty lists as neutral', () => {
    expect(isNeutralRoto(null)).toBe(true);
    expect(isNeutralRoto(undefined)).toBe(true);
    expect(isNeutralRoto([])).toBe(true);
    expect(isNeutralRoto([parsed(RECT)])).toBe(false);
  });

  it('reports problems directly', () => {
    expect(rotoProblem(parsed(RECT))).toBeNull();
    expect(rotoProblem(parsed(RECT), 2)).toBeNull();
    const late = parsed({ ...RECT, keyframes: [{ at: 3, points: RECT.points }] });
    expect(rotoProblem(late, 2)).toMatch(/past the clip's end/);
  });

  it('interpolates keyed points and feather with easing, hold and clamping', () => {
    const mask = parsed({
      ...RECT,
      feather: 0.02,
      keyframes: [
        { at: 1, points: [{ x: 0.1, y: 0.1 }, { x: 0.3, y: 0.3 }], feather: 0.1 },
        { at: 2, points: [{ x: 0.5, y: 0.5 }, { x: 0.7, y: 0.7 }], feather: 0.2 },
        { at: 3, points: [{ x: 0.5, y: 0.5 }, { x: 0.9, y: 0.9 }], ease: 'hold' },
      ],
    });
    expect(rotoShapeAt(mask, 0)).toEqual({ points: [{ x: 0.1, y: 0.1 }, { x: 0.3, y: 0.3 }], feather: 0.1 });
    const mid = rotoShapeAt(mask, 1.5);
    expect(mid.points[0]!.x).toBeCloseTo(0.3, 6);
    expect(mid.points[1]!.y).toBeCloseTo(0.5, 6);
    expect(mid.feather).toBeCloseTo(0.15, 6);
    const second = rotoShapeAt(mask, 2.5);
    expect(second.points).toEqual([{ x: 0.5, y: 0.5 }, { x: 0.7, y: 0.7 }]);
    expect(second.feather).toBeCloseTo(0.2, 6);
    expect(rotoShapeAt(mask, 9)).toEqual({ points: [{ x: 0.5, y: 0.5 }, { x: 0.9, y: 0.9 }], feather: 0.2 });
    const eased = parsed({
      ...RECT,
      keyframes: [
        { at: 0, points: [{ x: 0, y: 0 }, { x: 0.2, y: 0.2 }] },
        { at: 1, points: [{ x: 0, y: 0 }, { x: 0.2, y: 0.2 }] },
        { at: 2, points: [{ x: 0.8, y: 0.8 }, { x: 1, y: 1 }], ease: 'ease-in' },
      ],
    });
    expect(rotoShapeAt(eased, 1.5).points[0]!.x).toBeCloseTo(0.2, 6);
    expect(rotoShapeAt(parsed(RECT), 99)).toEqual({ points: RECT.points, feather: 0.04 });
  });

  it('computes feathered coverage for every shape with invert', () => {
    const w = 100;
    const h = 100;
    expect(rotoCoverage('rect', RECT.points, 0.04, 50, 50, w, h)).toBe(1);
    expect(rotoCoverage('rect', RECT.points, 0.04, 5, 5, w, h)).toBe(0);
    expect(rotoCoverage('rect', RECT.points, 0.04, 25, 50, w, h)).toBeCloseTo(0.5, 5);
    const inverted = { ...parsed(RECT), invert: true };
    expect(rotoMaskCoverage(inverted, RECT.points, 0.04, 50, 50, w, h)).toBe(0);
    expect(rotoMaskCoverage(inverted, RECT.points, 0.04, 5, 5, w, h)).toBe(1);
    const ellipsePoints = [{ x: 0.25, y: 0.25 }, { x: 0.75, y: 0.75 }];
    expect(rotoCoverage('ellipse', ellipsePoints, 0.02, 50, 50, w, h)).toBe(1);
    expect(rotoCoverage('ellipse', ellipsePoints, 0.02, 26, 26, w, h)).toBe(0);
    const triangle = [{ x: 0.5, y: 0.1 }, { x: 0.9, y: 0.9 }, { x: 0.1, y: 0.9 }];
    expect(rotoCoverage('polygon', triangle, 0.01, 50, 70, w, h)).toBe(1);
    expect(rotoCoverage('polygon', triangle, 0.01, 20, 20, w, h)).toBe(0);
    expect(rotoCoverage('polygon', triangle, 0.01, 10, 20, w, h)).toBe(0);
    expect(rotoCoverage('rect', RECT.points, 0, 50, 50, w, h)).toBe(1);
    expect(rotoCoverage('rect', RECT.points, 0, 10, 50, w, h)).toBe(0);
  });
});

describe('applyRotoRgba', () => {
  const solid = (w: number, h: number, r = 200, g = 100, b = 50, a = 255): Uint8ClampedArray => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i += 1) {
      data[i * 4] = r;
      data[i * 4 + 1] = g;
      data[i * 4 + 2] = b;
      data[i * 4 + 3] = a;
    }
    return data;
  };
  const px = (data: Uint8ClampedArray, x: number, y: number): number[] => [
    data[(y * 10 + x) * 4]!,
    data[(y * 10 + x) * 4 + 1]!,
    data[(y * 10 + x) * 4 + 2]!,
    data[(y * 10 + x) * 4 + 3]!,
  ];

  it('hide cuts alpha inside the shape only', () => {
    const data = solid(10, 10);
    const mask = parsed({ ...RECT, mode: 'hide', feather: 0 });
    applyRotoRgba(data, 10, 10, [mask], 0);
    expect(px(data, 5, 5)[3]).toBe(0);
    expect(px(data, 0, 0)[3]).toBe(255);
    expect(px(data, 5, 5).slice(0, 3)).toEqual([200, 100, 50]);
  });

  it('show keeps alpha inside the shape and removes it outside', () => {
    const data = solid(10, 10);
    applyRotoRgba(data, 10, 10, [parsed({ ...RECT, mode: 'show', feather: 0 })], 0);
    expect(px(data, 5, 5)[3]).toBe(255);
    expect(px(data, 1, 1)[3]).toBe(0);
    const half = solid(10, 10);
    applyRotoRgba(half, 10, 10, [parsed({ ...RECT, mode: 'show', feather: 0, opacity: 0.5 })], 0);
    expect(px(half, 1, 1)[3]).toBe(128);
    expect(px(half, 5, 5)[3]).toBe(255);
  });

  it('paint mixes colour and alpha by coverage times opacity', () => {
    const data = solid(10, 10);
    applyRotoRgba(data, 10, 10, [parsed({ ...RECT, mode: 'paint', feather: 0, color: '#FF0000', opacity: 0.5 })], 0);
    expect(px(data, 5, 5)).toEqual([228, 50, 25, 255]);
    expect(px(data, 1, 1)).toEqual([200, 100, 50, 255]);
    const transparent = solid(10, 10, 200, 100, 50, 0);
    applyRotoRgba(transparent, 10, 10, [parsed({ ...RECT, mode: 'paint', feather: 0, color: '#00FF00' })], 0);
    expect(px(transparent, 5, 5)).toEqual([0, 255, 0, 255]);
    expect(px(transparent, 1, 1)[3]).toBe(0);
  });

  it('blur mixes a blurred copy inside the shape and leaves alpha alone', () => {
    /* Left half bright, right half dark; the blur softens the dark side near the border inside the shape. */
    const w = 16;
    const h = 16;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const p = (y * w + x) * 4;
        const v = x < 8 ? 220 : 30;
        data[p] = v;
        data[p + 1] = v;
        data[p + 2] = v;
        data[p + 3] = 180;
      }
    }
    const mask = parsed({
      shape: 'rect',
      points: [{ x: 0.25, y: 0.25 }, { x: 0.75, y: 0.75 }],
      mode: 'blur',
      feather: 0.1,
      blurRadius: 40,
    });
    applyRotoRgba(data, w, h, [mask], 0);
    const at = (x: number, y: number) => data[(y * w + x) * 4]!;
    /* Inside the shape at the first dark column, the bright neighbour lifts the pixel. */
    expect(at(8, 8)).toBeGreaterThan(30);
    expect(at(8, 8)).toBeLessThan(220);
    /* Outside the shape nothing changes. */
    expect(at(1, 1)).toBe(220);
    expect(at(14, 14)).toBe(30);
    expect(data[(8 * w + 10) * 4 + 3]).toBe(180);
  });

  it('stacks shapes bottom to top, respects invert and maps a cropped box', () => {
    const data = solid(10, 10);
    const hide = parsed({ ...RECT, mode: 'hide', feather: 0 });
    const paint = parsed({
      shape: 'ellipse',
      points: [{ x: 0.25, y: 0.25 }, { x: 0.75, y: 0.75 }],
      mode: 'paint',
      feather: 0,
      color: '#0000FF',
    });
    applyRotoRgba(data, 10, 10, [hide, paint], 0);
    expect(px(data, 5, 5)).toEqual([0, 0, 255, 255]);
    expect(px(data, 3, 3)[3]).toBe(0);
    expect(px(data, 0, 0)[3]).toBe(255);

    const inverted = solid(10, 10);
    applyRotoRgba(inverted, 10, 10, [parsed({ ...RECT, mode: 'hide', feather: 0, invert: true })], 0);
    expect(px(inverted, 5, 5)[3]).toBe(255);
    expect(px(inverted, 1, 1)[3]).toBe(0);

    /* Buffer shows the right half of the box (box x 0.5..1): rect x 0.55..0.75 lands at buffer 10..50%. */
    const cropped = solid(10, 10);
    const right = parsed({
      shape: 'rect',
      points: [{ x: 0.55, y: 0.25 }, { x: 0.75, y: 0.75 }],
      mode: 'hide',
      feather: 0.02,
    });
    applyRotoRgba(cropped, 10, 10, [right], 0, { x: 0.5, y: 0, width: 0.5, height: 1 });
    expect(px(cropped, 4, 5)[3]).toBe(0);
    expect(px(cropped, 0, 5)[3]).toBe(255);
    expect(px(cropped, 9, 5)[3]).toBe(255);
  });
});
