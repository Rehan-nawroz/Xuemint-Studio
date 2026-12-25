import { describe, expect, it } from 'vitest';
import {
  ClipMaskSchema,
  ClipMasksSchema,
  MAX_MASKS,
  MASK_MIN_SIZE,
  SCHEMA_VERSION,
  isNeutralMasks,
  maskEffectPx,
  parseProject,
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

const CHYRON = { x: 0.1, y: 0.8, width: 0.5, height: 0.12, mode: 'paint', color: '#112233', strength: 12 };

describe('clip masks schema', () => {
  it('defaults mode, colour and strength and normalises the colour lowercase', () => {
    expect(ClipMaskSchema.parse({ x: 0, y: 0, width: 0.5, height: 0.5 })).toEqual({
      x: 0,
      y: 0,
      width: 0.5,
      height: 0.5,
      mode: 'blur',
      color: '#000000',
      strength: 12,
    });
    expect(ClipMaskSchema.parse(CHYRON)).toEqual({ ...CHYRON, color: '#112233' });
    expect(ClipMaskSchema.parse({ ...CHYRON, color: '#AABBCC' }).color).toBe('#aabbcc');
  });

  it('rejects bad modes, colours, strengths, outside regions and unknown fields', () => {
    expect(() => ClipMaskSchema.parse({ ...CHYRON, mode: 'mosaic' })).toThrow();
    expect(() => ClipMaskSchema.parse({ ...CHYRON, color: 'black' })).toThrow();
    expect(() => ClipMaskSchema.parse({ ...CHYRON, color: '#fff' })).toThrow();
    expect(() => ClipMaskSchema.parse({ ...CHYRON, strength: 0 })).toThrow();
    expect(() => ClipMaskSchema.parse({ ...CHYRON, strength: 101 })).toThrow();
    expect(() => ClipMaskSchema.parse({ ...CHYRON, x: -0.1 })).toThrow();
    expect(() => ClipMaskSchema.parse({ ...CHYRON, x: 1 })).toThrow();
    expect(() => ClipMaskSchema.parse({ ...CHYRON, width: MASK_MIN_SIZE / 2 })).toThrow();
    expect(() => ClipMaskSchema.parse({ ...CHYRON, height: 0 })).toThrow();
    expect(() => ClipMaskSchema.parse({ ...CHYRON, x: 0.6, width: 0.5 })).toThrow(/x \+ width <= 1/);
    expect(() => ClipMaskSchema.parse({ ...CHYRON, y: 0.95, height: 0.1 })).toThrow(/y \+ height <= 1/);
    expect(() => ClipMaskSchema.parse({ ...CHYRON, extra: 1 })).toThrow();
    /* A region touching the right and bottom edges is inside the box. */
    expect(ClipMaskSchema.parse({ ...CHYRON, x: 0.5, width: 0.5, y: 0.5, height: 0.5 })).toMatchObject({
      x: 0.5,
      width: 0.5,
      y: 0.5,
      height: 0.5,
    });
  });

  it('caps a clip at 16 regions', () => {
    expect(MAX_MASKS).toBe(16);
    const sixteen = Array.from({ length: MAX_MASKS }, () => CHYRON);
    expect(ClipMasksSchema.parse(sixteen)).toHaveLength(MAX_MASKS);
    expect(() => ClipMasksSchema.parse([...sixteen, CHYRON])).toThrow(/at most 16/);
  });

  it('stores masks on picture clips and refuses them on text clips', () => {
    const project = parseProject(clipDoc({ masks: [CHYRON] }));
    expect(project.tracks[0]!.clips[0]!.masks).toEqual([{ ...CHYRON, color: '#112233' }]);
    expect(parseProject(clipDoc({})).tracks[0]!.clips[0]!.masks).toEqual([]);

    const text = { value: 'Hi', align: 'center', fontSize: 48, color: '#FFFFFF' };
    expect(() => parseProject(clipDoc({ assetId: null, text, masks: [CHYRON] }))).toThrow(/Masks are for picture clips/i);
    expect(() => parseProject(clipDoc({ assetId: null, text, masks: [] }))).not.toThrow();
    expect(() => parseProject(clipDoc({ masks: [{ ...CHYRON, x: 0.8, width: 0.5 }] }))).toThrow();
  });
});

describe('clip masks helpers', () => {
  it('treats missing and empty lists as neutral', () => {
    expect(isNeutralMasks(null)).toBe(true);
    expect(isNeutralMasks(undefined)).toBe(true);
    expect(isNeutralMasks([])).toBe(true);
    expect(isNeutralMasks([CHYRON])).toBe(false);
  });

  it('scales the blur radius / pixelate block with the canvas width from a 1080 reference', () => {
    expect(maskEffectPx(12, 1080)).toBe(12);
    expect(maskEffectPx(12, 1920)).toBeCloseTo(21.333, 2);
    expect(maskEffectPx(4, 64)).toBe(1);
    expect(maskEffectPx(100, 64)).toBeCloseTo(5.926, 2);
  });
});
