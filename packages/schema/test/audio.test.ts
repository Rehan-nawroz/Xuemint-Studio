import { describe, expect, it } from 'vitest';
import {
  AUDIO_EQ_NONE,
  AudioEqSchema,
  DUCK_RANGES,
  DuckSchema,
  EQ_GAIN_RANGE,
  PITCH_RANGE,
  SCHEMA_VERSION,
  duckRatio,
  isNeutralEq,
  parseProject,
  sliceKeyframes,
} from '../src/index.js';

const clipDoc = (clip: Record<string, unknown>, kind = 'audio') => ({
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
  tracks: [{ id: 'trk_1', kind, clips: [{ id: 'clp_a', assetId: 'ast_1', start: 0, duration: 4, in: 0, ...clip }] }],
});

const firstClip = (clip: Record<string, unknown>, kind = 'audio') =>
  parseProject(clipDoc(clip, kind)).tracks[0]!.clips[0]!;

describe('clip audio defaults and limits', () => {
  it('fills neutral EQ, zero pitch, no duck and allows boosted volume', () => {
    const clip = firstClip({});
    expect(clip.eq).toEqual(AUDIO_EQ_NONE);
    expect(clip.pitch).toBe(0);
    expect(clip.duck).toBeNull();
    expect(clip.volume).toBe(1);
    expect(firstClip({ volume: 4 }).volume).toBe(4);
    expect(() => firstClip({ volume: 4.5 })).toThrow();
  });

  it('bounds EQ gains and band centres', () => {
    expect(EQ_GAIN_RANGE).toEqual({ min: -24, max: 24 });
    expect(AudioEqSchema.parse({ low: 12, lowHz: 80 }).lowHz).toBe(80);
    expect(isNeutralEq(AUDIO_EQ_NONE)).toBe(true);
    expect(isNeutralEq({ ...AUDIO_EQ_NONE, lowHz: 400 })).toBe(true);
    expect(isNeutralEq({ ...AUDIO_EQ_NONE, mid: -3 })).toBe(false);
    expect(() => AudioEqSchema.parse({ high: 30 })).toThrow();
    expect(() => AudioEqSchema.parse({ lowHz: 10 })).toThrow();
    expect(() => AudioEqSchema.parse({ midHz: 20000 })).toThrow();
  });

  it('bounds pitch and ducking controls', () => {
    expect(PITCH_RANGE).toEqual({ min: -12, max: 12 });
    expect(firstClip({ pitch: -12 }).pitch).toBe(-12);
    expect(() => firstClip({ pitch: 13 })).toThrow();
    const duck = firstClip({ duck: { by: 'trk_voice', amount: 8 } }).duck!;
    expect(duck).toEqual({ by: 'trk_voice', amount: 8, attack: 15, release: 250, threshold: -30 });
    expect(DUCK_RANGES.amount.max).toBe(24);
    expect(() => DuckSchema.parse({ by: '' })).toThrow();
    expect(() => DuckSchema.parse({ by: 'x', amount: 25 })).toThrow();
    expect(() => DuckSchema.parse({ by: 'x', attack: 0 })).toThrow();
    expect(() => DuckSchema.parse({ by: 'x', release: 6000 })).toThrow();
    expect(() => DuckSchema.parse({ by: 'x', threshold: 3 })).toThrow();
    expect(() => DuckSchema.parse({ by: 'x', unknown: true })).toThrow();
  });

  it('turns the requested duck depth into a sidechain ratio', () => {
    expect(duckRatio(0, -30)).toBe(1);
    /* 12 dB at the default -30 threshold: reference excess is 18 dB, slope 12/20 = 0.6 → ratio 2.5. */
    expect(duckRatio(12, -30)).toBeCloseTo(2.5, 5);
    expect(duckRatio(6, -30)).toBeCloseTo(1.4286, 3);
    expect(duckRatio(12, -20)).toBeCloseTo(2.5, 5);
    /* A shallow threshold leaves less headroom above it, so the ratio climbs to the ceiling. */
    expect(duckRatio(12, -6)).toBe(20);
    expect(duckRatio(12, -3)).toBe(20);
    expect(duckRatio(24, -30)).toBeCloseTo(1 / (1 - 24 / 26), 5);
    expect(duckRatio(30, -30)).toBeCloseTo(1 / (1 - 30 / 32), 5);
    expect(duckRatio(18, 0)).toBe(20);
  });
});

describe('sound-only fields on text clips and volume keyframes', () => {
  it('refuses EQ, pitch and ducking on text layers', () => {
    const text = { value: 'Hi' };
    expect(() => firstClip({ assetId: null, text, eq: { low: 4 } }, 'video')).toThrow(/Audio EQ is for sound clips/);
    expect(() => firstClip({ assetId: null, text, pitch: 2 }, 'video')).toThrow(/Pitch is for sound clips/);
    expect(() => firstClip({ assetId: null, text, duck: { by: 'trk_1' } }, 'video')).toThrow(/Ducking is for sound clips/);
  });

  it('accepts volume keyframes on picture and sound clips within 0..4', () => {
    const clip = firstClip({
      keyframes: { volume: [{ at: 0, value: 0.2 }, { at: 2, value: 2 }] },
    });
    expect(clip.keyframes.volume).toHaveLength(2);
    expect(firstClip({ keyframes: { volume: [{ at: 0, value: 4 }] } }).keyframes.volume![0]!.value).toBe(4);
    expect(() => firstClip({ keyframes: { volume: [{ at: 0, value: 4.5 }] } })).toThrow(/outside 0\.\.4 for volume/);
    expect(() => firstClip({ keyframes: { volume: [{ at: 0, value: -0.1 }] } })).toThrow(/outside 0\.\.4 for volume/);
    expect(() => firstClip({ assetId: null, text: { value: 'x' }, keyframes: { volume: [{ at: 0, value: 1 }] } }, 'video'))
      .toThrow(/keyframes are for picture and sound clips/);
  });

  it('slices volume keyframes on trim like the other properties', () => {
    const keys = [{ at: 0, value: 0, ease: 'linear' as const }, { at: 1, value: 1, ease: 'linear' as const }, { at: 3, value: 1, ease: 'linear' as const }];
    const sliced = sliceKeyframes({ volume: keys }, 0.5, 2);
    expect(sliced.volume?.map((key) => key.at)).toEqual([0, 0.5, 1.5]);
    expect(sliced.volume?.map((key) => key.value)).toEqual([0.5, 1, 1]);
  });
});
