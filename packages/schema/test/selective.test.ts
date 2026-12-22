import { describe, expect, it } from 'vitest';
import {
  SCHEMA_VERSION,
  SelectiveSchema,
  applyInvertRgba,
  applySelectivePixel,
  applySelectiveRgba,
  hueSaturationMatrix,
  isNeutralSelective,
  parseProject,
  resolveSelective,
  type Selective,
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

const BLUE_KEY: Selective = {
  target: '#0000ff',
  tolerance: 0.3,
  softness: 0.25,
  hue: -120,
  saturation: 0.2,
  amount: 1,
  region: null,
};

describe('selective key schema', () => {
  it('defaults a key and stores the target colour lowercase', () => {
    const key = SelectiveSchema.parse({ target: '#0000FF' });
    expect(key).toEqual({ target: '#0000ff', tolerance: 0.3, softness: 0.25, hue: 0, saturation: 0, amount: 1, region: null });
  });

  it('fills a region with defaults and rectangle corrections', () => {
    const key = SelectiveSchema.parse({ target: '#ff8800', region: { x: 0.2, shape: 'rect' } });
    expect(key.region).toEqual({ x: 0.2, y: 0.5, width: 0.25, height: 0.25, shape: 'rect', feather: 0.25 });
  });

  it('rejects bad colours, out-of-range numbers and unknown fields', () => {
    expect(() => SelectiveSchema.parse({ target: 'blue' })).toThrow();
    expect(() => SelectiveSchema.parse({ target: '#12345' })).toThrow();
    expect(() => SelectiveSchema.parse({ target: '#0000ff', hue: 200 })).toThrow();
    expect(() => SelectiveSchema.parse({ target: '#0000ff', saturation: 2 })).toThrow();
    expect(() => SelectiveSchema.parse({ target: '#0000ff', tolerance: -0.1 })).toThrow();
    expect(() => SelectiveSchema.parse({ target: '#0000ff', region: { width: 0 } })).toThrow();
    expect(() => SelectiveSchema.parse({ target: '#0000ff', extra: 1 })).toThrow();
  });

  it('stores invert and selective on picture clips and refuses them on text clips', () => {
    const project = parseProject(clipDoc({ invert: 0.5, selective: BLUE_KEY }));
    const clip = project.tracks[0]!.clips[0]!;
    expect(clip.invert).toBe(0.5);
    expect(clip.selective).toMatchObject({ target: '#0000ff', hue: -120 });
    expect(parseProject(clipDoc({})).tracks[0]!.clips[0]).toMatchObject({ invert: 0, selective: null });

    const text = { value: 'Hi', align: 'center', fontSize: 48, color: '#FFFFFF' };
    expect(() => parseProject(clipDoc({ assetId: null, text, invert: 0.5 }))).toThrow(/picture clips/i);
    expect(() => parseProject(clipDoc({ assetId: null, text, selective: BLUE_KEY }))).toThrow(/picture clips/i);
    expect(() => parseProject(clipDoc({ invert: 1.5 }))).toThrow();
  });
});

describe('selective helpers', () => {
  it('treats missing, amount 0 and zero hue/saturation as neutral', () => {
    expect(isNeutralSelective(null)).toBe(true);
    expect(isNeutralSelective({ ...BLUE_KEY, hue: 0, saturation: 0 })).toBe(true);
    expect(isNeutralSelective({ ...BLUE_KEY, amount: 0 })).toBe(true);
    expect(isNeutralSelective(BLUE_KEY)).toBe(false);
  });

  it('turns blue green and leaves other colours alone', () => {
    const resolved = resolveSelective(BLUE_KEY);
    const [r, g, b] = applySelectivePixel(resolved, 0, 0, 255, 0.5, 0.5);
    expect(r).toBeCloseTo(0, 0);
    expect(g).toBeGreaterThan(90);
    expect(b).toBeCloseTo(0, 0);
    /* Red is far from the blue target in chroma, so the key does not touch it. */
    expect(applySelectivePixel(resolved, 255, 0, 0, 0.5, 0.5)).toEqual([255, 0, 0]);
    /* Greys have no chroma to key on. */
    expect(applySelectivePixel(resolved, 255, 255, 255, 0.5, 0.5)).toEqual([255, 255, 255]);
  });

  it('returns the identity matrix at neutral and keeps luma under hue rotation', () => {
    expect(hueSaturationMatrix(0, 0)).toEqual([
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ]);
    const matrix = hueSaturationMatrix(90, 0);
    for (const row of matrix) expect(row[0] + row[1] + row[2]).toBeCloseTo(1, 6);
  });

  it('applies the key to RGBA pixels in place and keeps alpha', () => {
    const data = new Uint8ClampedArray([
      0, 0, 255, 128, 255, 0, 0, 200,
    ]);
    applySelectiveRgba(data, 2, 1, BLUE_KEY);
    expect(data[0]).toBe(0);
    expect(data[1]).toBeGreaterThan(90);
    expect(data[2]).toBe(0);
    expect(data[3]).toBe(128);
    expect([data[4], data[5], data[6], data[7]]).toEqual([255, 0, 0, 200]);
    /* A neutral key is a no-op. */
    const untouched = new Uint8ClampedArray([0, 0, 255, 255]);
    applySelectiveRgba(untouched, 1, 1, { ...BLUE_KEY, hue: 0, saturation: 0 });
    expect(Array.from(untouched)).toEqual([0, 0, 255, 255]);
  });

  it('limits the key to a region and lets the same colour through outside it', () => {
    const flat = () => new Uint8ClampedArray(8 * 4).fill(0).map((_zero, index) => (index % 4 === 2 ? 255 : index % 4 === 3 ? 255 : 0));
    const data = flat();
    /* Rect covering the left quarter of an 8 x 1 strip (pixels 0..2), no feather: pixels 3..7 are not keyed. */
    const region = { x: 0.125, y: 0.5, width: 0.25, height: 1, shape: 'rect' as const, feather: 0 };
    applySelectiveRgba(data, 8, 1, { ...BLUE_KEY, region });
    expect(data[1]).toBeGreaterThan(90);
    expect(data[9]).toBeGreaterThan(90);
    expect(data[13]).toBe(0);
    expect(data[29]).toBe(0);
  });

  it('mixes every channel toward its negative', () => {
    const data = new Uint8ClampedArray([10, 20, 30, 255]);
    applyInvertRgba(data, 1);
    expect(Array.from(data)).toEqual([245, 235, 225, 255]);
    const half = new Uint8ClampedArray([10, 20, 30, 255]);
    applyInvertRgba(half, 0.25);
    /* 10 * (1 - 0.5) + 255 * 0.25 = 68.75, rounded by the clamped array to 69. */
    expect(half[0]).toBe(69);
    const none = new Uint8ClampedArray([10, 20, 30, 255]);
    applyInvertRgba(none, 0);
    expect(Array.from(none)).toEqual([10, 20, 30, 255]);
  });
});
