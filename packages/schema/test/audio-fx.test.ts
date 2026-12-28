import { describe, expect, it } from 'vitest';
import {
  COMPRESSOR_RANGES,
  MULTIBAND_RANGES,
  REVERB_RANGES,
  SCHEMA_VERSION,
  CompressorSchema,
  MultibandSchema,
  ReverbSchema,
  describeAudioFx,
  isNeutralCompressor,
  isNeutralMultiband,
  isNeutralReverb,
  masteringActive,
  masteringProblem,
  parseProject,
  resolveMastering,
} from '../src/index.js';

const audio = { id: 'ast_a', kind: 'audio', path: 'assets/a.wav', duration: 8, width: null, height: null, hasAudio: true };
const video = { id: 'ast_v', kind: 'video', path: 'assets/v.mp4', duration: 8, width: 320, height: 180, hasAudio: true };

function doc(clips: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: 'prj_audio_fx',
    name: 'Audio FX test',
    width: 320,
    height: 180,
    fps: 30,
    background: '#000000',
    tracks: [{ id: 'trk_a', kind: 'audio', clips }],
    assets: [audio, video],
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...extra,
  };
}

const clip = (extra: Record<string, unknown> = {}) => ({ id: 'clp_a', assetId: 'ast_a', start: 0, duration: 4, ...extra });

describe('A18 audio FX schema', () => {
  it('defaults reverb, compressor and multiband to off and fills their defaults when asked', () => {
    const plain = parseProject(doc([clip()]));
    const plainClip = plain.tracks[0]!.clips[0]!;
    expect(plainClip.reverb).toBeNull();
    expect(plainClip.compressor).toBeNull();
    expect(plainClip.multiband).toBeNull();
    expect(isNeutralReverb(plainClip.reverb)).toBe(true);
    expect(isNeutralCompressor(plainClip.compressor)).toBe(true);
    expect(isNeutralMultiband(plainClip.multiband)).toBe(true);

    const filled = parseProject(doc([clip({ reverb: {}, compressor: {}, multiband: {} })]));
    const filledClip = filled.tracks[0]!.clips[0]!;
    expect(filledClip.reverb).toEqual({ send: 0.35, decay: 1.8, predelay: 20 });
    expect(filledClip.compressor).toEqual({ threshold: -18, ratio: 4, attack: 20, release: 250, makeup: 0 });
    expect(filledClip.multiband).toEqual({
      lowHz: 200,
      highHz: 4000,
      low: { threshold: -18, ratio: 3, makeup: 0 },
      mid: { threshold: -18, ratio: 3, makeup: 0 },
      high: { threshold: -18, ratio: 3, makeup: 0 },
    });
    expect(isNeutralReverb(filledClip.reverb)).toBe(false);
    expect(isNeutralCompressor(filledClip.compressor)).toBe(false);
    expect(isNeutralMultiband(filledClip.multiband)).toBe(false);
  });

  it('enforces the ranges and refuses a multiband whose highHz is not above lowHz', () => {
    expect(REVERB_RANGES.send).toEqual({ min: 0, max: 1 });
    expect(COMPRESSOR_RANGES.ratio).toEqual({ min: 1, max: 20 });
    expect(MULTIBAND_RANGES.highHz).toEqual({ min: 1000, max: 20000 });
    expect(ReverbSchema.safeParse({ send: 1.2 }).success).toBe(false);
    expect(ReverbSchema.safeParse({ decay: 0.05 }).success).toBe(false);
    expect(ReverbSchema.safeParse({ predelay: 250 }).success).toBe(false);
    expect(CompressorSchema.safeParse({ threshold: -70 }).success).toBe(false);
    expect(CompressorSchema.safeParse({ ratio: 25 }).success).toBe(false);
    expect(CompressorSchema.safeParse({ attack: 0 }).success).toBe(false);
    expect(CompressorSchema.safeParse({ release: 0.5 }).success).toBe(false);
    expect(CompressorSchema.safeParse({ makeup: 30 }).success).toBe(false);
    expect(MultibandSchema.safeParse({ lowHz: 500, highHz: 400 }).success).toBe(false);
    expect(MultibandSchema.safeParse({ lowHz: 500, highHz: 500 }).success).toBe(false);
    expect(MultibandSchema.safeParse({ lowHz: 300, highHz: 3000 }).success).toBe(true);
    expect(MultibandSchema.safeParse({ low: { ratio: 0.5 } }).success).toBe(false);
    expect(() => parseProject(doc([clip({ reverb: { send: 2 } })]))).toThrow();
    expect(() => parseProject(doc([clip({ compressor: { ratio: 0 } })]))).toThrow();
    expect(() => parseProject(doc([clip({ multiband: { lowHz: 900, highHz: 800 } })]))).toThrow();
  });

  it('refuses sound FX on text, adjustment, null, shape, model and particle layers', () => {
    const text = { id: 'clp_t', start: 0, duration: 2, text: { value: 'Hi' } };
    expect(() => parseProject(doc([text], { tracks: [{ id: 'trk_c', kind: 'caption', clips: [text] }] }))).not.toThrow();
    for (const field of ['reverb', 'compressor', 'multiband'] as const) {
      const value = field === 'reverb' ? { send: 0.5 } : field === 'compressor' ? { ratio: 4 } : { lowHz: 200, highHz: 4000 };
      const badText = { id: 'clp_t', start: 0, duration: 2, text: { value: 'Hi' }, [field]: value };
      expect(() => parseProject(doc([badText], { tracks: [{ id: 'trk_c', kind: 'caption', clips: [badText] }] }))).toThrow(/text layers have no sound/);
      const badAdjust = { id: 'clp_adj', start: 0, duration: 2, adjustment: true, [field]: value };
      expect(() => parseProject(doc([badAdjust], { tracks: [{ id: 'trk_v', kind: 'video', clips: [badAdjust] }] }))).toThrow(/adjustment layer has no sound/);
      const badNull = { id: 'clp_n', start: 0, duration: 2, nullObject: true, [field]: value };
      expect(() => parseProject(doc([badNull], { tracks: [{ id: 'trk_v', kind: 'video', clips: [badNull] }] }))).toThrow(/null object has no sound/);
    }
  });

  it('describes the sound extras for timeline notes and stays empty when neutral', () => {
    expect(describeAudioFx({})).toBe('');
    expect(describeAudioFx({ reverb: { send: 0, decay: 2, predelay: 10 }, compressor: { threshold: -18, ratio: 1, attack: 20, release: 250, makeup: 0 } })).toBe('');
    expect(describeAudioFx({ reverb: { send: 0.5, decay: 2.4, predelay: 20 } })).toBe(' reverb 0.5/2.4s');
    expect(describeAudioFx({ compressor: { threshold: -20, ratio: 6, attack: 20, release: 250, makeup: 3 } })).toBe(' comp -20/6');
    expect(describeAudioFx({ multiband: { lowHz: 150, highHz: 5000, low: { threshold: -18, ratio: 4, makeup: 0 }, mid: { threshold: -18, ratio: 2, makeup: 0 }, high: { threshold: -18, ratio: 3, makeup: 0 } } })).toBe(' multiband 150/5000 4/2/3');
    expect(describeAudioFx({ reverb: { send: 0.4, decay: 1.5, predelay: 0 }, compressor: { threshold: -12, ratio: 3, attack: 10, release: 100, makeup: 0 } })).toBe(' reverb 0.4/1.5s comp -12/3');
  });

  it('carries a master-bus compressor through mastering validation and resolution', () => {
    expect(masteringProblem({})).toBeNull();
    expect(masteringProblem({ compressor: { threshold: -18, ratio: 4, attack: 20, release: 250, makeup: 0 } })).toBeNull();
    expect(masteringProblem({ compressor: { threshold: -18, ratio: 99, attack: 20, release: 250, makeup: 0 } })).toMatch(/Master compressor/);
    const plain = resolveMastering({});
    expect(plain.compressor).toBeNull();
    expect(plain.truePeak).toBeNull();
    expect(masteringActive(plain)).toBe(false);
    const compressed = resolveMastering({ compressor: { threshold: -20, ratio: 3, attack: 10, release: 120, makeup: 2 } });
    expect(compressed.compressor).toEqual({ threshold: -20, ratio: 3, attack: 10, release: 120, makeup: 2 });
    expect(compressed.truePeak).toBe(-1.5);
    expect(masteringActive(compressed)).toBe(true);
    const neutral = resolveMastering({ compressor: { threshold: -20, ratio: 1, attack: 10, release: 120, makeup: 0 } });
    expect(neutral.truePeak).toBeNull();
    expect(masteringActive(neutral)).toBe(false);
  });
});
