import { describe, expect, it } from 'vitest';
import { BARS_NONE, BarsSchema, SCHEMA_VERSION, isNeutralBars, parseProject } from '../src/index.js';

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

const WHITE_LETTERBOX = { top: 0.12, right: 0, bottom: 0.12, left: 0, color: '#FFFFFF' };

describe('frame bars schema', () => {
  it('defaults every edge to zero and stores the colour lowercase', () => {
    expect(BarsSchema.parse({})).toEqual({ top: 0, right: 0, bottom: 0, left: 0, color: '#000000' });
    expect(BarsSchema.parse(WHITE_LETTERBOX)).toEqual({ top: 0.12, right: 0, bottom: 0.12, left: 0, color: '#ffffff' });
    expect(BARS_NONE).toEqual({ top: 0, right: 0, bottom: 0, left: 0, color: '#000000' });
  });

  it('rejects bad colours, out-of-range edges, bars that hide the picture and unknown fields', () => {
    expect(() => BarsSchema.parse({ color: 'white' })).toThrow();
    expect(() => BarsSchema.parse({ color: '#fff' })).toThrow();
    expect(() => BarsSchema.parse({ top: -0.1 })).toThrow();
    expect(() => BarsSchema.parse({ top: 0.46 })).toThrow();
    expect(() => BarsSchema.parse({ left: 0.45, right: 0.46 })).toThrow();
    expect(() => BarsSchema.parse({ top: 0.45, bottom: 0.45 + 0.01 })).toThrow();
    expect(() => BarsSchema.parse({ top: 0.46, bottom: 0.46 })).toThrow();
    expect(() => BarsSchema.parse({ extra: 1 })).toThrow();
    /* Opposite edges may each take 0.45: 10% of the picture stays visible. */
    expect(BarsSchema.parse({ top: 0.45, bottom: 0.45 })).toMatchObject({ top: 0.45, bottom: 0.45 });
  });

  it('stores bars on picture clips and refuses them on text clips', () => {
    const project = parseProject(clipDoc({ bars: WHITE_LETTERBOX }));
    expect(project.tracks[0]!.clips[0]!.bars).toEqual({ top: 0.12, right: 0, bottom: 0.12, left: 0, color: '#ffffff' });
    expect(parseProject(clipDoc({})).tracks[0]!.clips[0]!.bars).toEqual(BARS_NONE);

    const text = { value: 'Hi', align: 'center', fontSize: 48, color: '#FFFFFF' };
    expect(() => parseProject(clipDoc({ assetId: null, text, bars: WHITE_LETTERBOX }))).toThrow(/Frame bars are for picture clips/i);
    /* A zeroed bars object with a non-default colour is still neutral, so a text clip accepts it. */
    expect(() => parseProject(clipDoc({ assetId: null, text, bars: { top: 0, right: 0, bottom: 0, left: 0, color: '#ffffff' } }))).not.toThrow();
    expect(() => parseProject(clipDoc({ bars: { top: 0.5 } }))).toThrow();
  });
});

describe('frame bars helpers', () => {
  it('treats missing, zeroed and colour-only bars as neutral', () => {
    expect(isNeutralBars(null)).toBe(true);
    expect(isNeutralBars(undefined)).toBe(true);
    expect(isNeutralBars(BARS_NONE)).toBe(true);
    expect(isNeutralBars({ top: 0, right: 0, bottom: 0, left: 0, color: '#ffffff' })).toBe(true);
    expect(isNeutralBars({ top: 0.1, right: 0, bottom: 0, left: 0, color: '#000000' })).toBe(false);
    expect(isNeutralBars({ top: 0, right: 0, bottom: 0, left: 0.05, color: '#000000' })).toBe(false);
  });
});
