import { describe, expect, it } from 'vitest';
import { SCHEMA_VERSION, parseProject } from '../src/index.js';

const TEXT = { value: 'Hi', align: 'center', fontSize: 48, color: '#FFFFFF' };
const ROTO_RECT = [{ shape: 'rect', points: [{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.5 }] }];

const clipDoc = (clip: Record<string, unknown>) => ({
  schemaVersion: SCHEMA_VERSION,
  id: 'prj_adj12345',
  name: 'Demo',
  width: 1920,
  height: 1080,
  fps: 30,
  background: '#0F1F1B',
  revision: 0,
  updatedAt: '2026-01-01T00:00:00.000Z',
  assets: [{ id: 'ast_1', kind: 'video', path: 'assets/ast_1.mp4', duration: 10, width: 1920, height: 1080 }],
  tracks: [
    {
      id: 'trk_v1',
      kind: 'video',
      clips: [{ id: 'clp_adj', assetId: null, start: 0, duration: 4, in: 0, adjustment: true, ...clip }],
    },
  ],
});

const parseClip = (clip: Record<string, unknown>) => parseProject(clipDoc(clip)).tracks[0]!.clips[0]!;

describe('adjustment layer schema', () => {
  it('defaults adjustment to false and accepts an empty adjustment clip with grade, effects, key, invert and aboveText', () => {
    const plain = parseProject({
      ...clipDoc({}),
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [{ id: 'clp_pic', assetId: 'ast_1', start: 0, duration: 4, in: 0 }],
        },
      ],
    }).tracks[0]!.clips[0]!;
    expect(plain.adjustment).toBe(false);

    const clip = parseClip({
      aboveText: true,
      look: 'cinematic',
      brightness: 0.1,
      grade: { exposure: 0.5 },
      effects: [{ id: 'bloom', strength: 0.5 }],
      invert: 0.5,
      selective: { target: '#FF0000', tolerance: 0.2, softness: 0.1, hue: 10, saturation: 0.2, amount: 1, region: null },
    });
    expect(clip.adjustment).toBe(true);
    expect(clip.aboveText).toBe(true);
    expect(clip.grade.exposure).toBe(0.5);
    expect(clip.effects).toEqual([{ id: 'bloom', strength: 0.5 }]);
    expect(clip.invert).toBe(0.5);
    expect(clip.selective?.target).toBe('#ff0000');
  });

  it('accepts adjustment: false on a normal picture clip and rejects non-boolean values', () => {
    const off = parseClip({ adjustment: false, assetId: 'ast_1' });
    expect(off.adjustment).toBe(false);
    expect(() => parseClip({ adjustment: 'yes' })).toThrow();
    expect(() => parseClip({ adjustment: 1 })).toThrow();
  });

  const forbidden: [string, Record<string, unknown>, RegExp][] = [
    ['text', { text: TEXT }, /An adjustment layer has no text/i],
    ['assetId', { assetId: 'ast_1' }, /An adjustment layer has no media/i],
    ['transition', { transition: { kind: 'dissolve', duration: 0.5 } }, /no cut; transitions attach to picture clips/i],
    ['blend', { blend: 'screen' }, /blend modes are for picture clips/i],
    ['crop', { crop: { left: 0.1 } }, /crop is for picture clips/i],
    ['bars', { bars: { top: 0.1 } }, /frame bars are for picture clips/i],
    ['masks', { masks: [{ x: 0, y: 0, width: 0.2, height: 0.2 }] }, /rectangular masks are for picture clips/i],
    ['mask', { mask: ROTO_RECT }, /shape masks are for picture clips/i],
    ['flipH', { flipH: true }, /flips are for picture clips/i],
    ['flipV', { flipV: true }, /flips are for picture clips/i],
    ['in', { in: 1 }, /in stays 0/i],
    ['speed', { speed: 2 }, /speed stays 1/i],
    ['volume', { volume: 0.5 }, /sound controls are for media clips/i],
    ['eq', { eq: { mid: 3 } }, /sound controls are for media clips/i],
    ['pitch', { pitch: 2 }, /sound controls are for media clips/i],
    ['duck', { duck: { by: 'trk_v1' } }, /sound controls are for media clips/i],
    ['x', { x: 0.4 }, /position, scale and rotation are for picture clips/i],
    ['y', { y: 0.4 }, /position, scale and rotation are for picture clips/i],
    ['scale', { scale: 1.2 }, /position, scale and rotation are for picture clips/i],
    ['rotation', { rotation: 10 }, /position, scale and rotation are for picture clips/i],
    ['opacity', { opacity: 0.5 }, /opacity is for picture clips/i],
    ['fadeIn', { fadeIn: 0.2 }, /fades are for media clips/i],
    ['fadeOut', { fadeOut: 0.2 }, /fades are for media clips/i],
    ['audioFadeIn', { audioFadeIn: 0.2 }, /fades are for media clips/i],
    ['audioFadeOut', { audioFadeOut: 0.2 }, /fades are for media clips/i],
    ['motion', { motion: 'zoom-in' }, /motion is for picture clips/i],
  ];

  it.each(forbidden)('refuses %s on an adjustment layer', (_field, patch, message) => {
    expect(() => parseClip(patch)).toThrow(message);
  });

  it('refuses keyframes on an adjustment layer', () => {
    for (const property of ['scale', 'x', 'y', 'rotation', 'opacity', 'speed', 'volume'] as const) {
      expect(() =>
        parseClip({ keyframes: { [property]: [{ at: 0, value: 1 }] } }),
      ).toThrow(/keyframes are for picture and sound clips/i);
    }
  });
});
