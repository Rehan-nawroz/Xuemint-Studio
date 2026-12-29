import { describe, expect, it } from 'vitest';
import {
  AUDIO_EQ_BANDS_NONE,
  AudioEqBandSchema,
  MAX_EQ_BANDS,
  isNeutralEqBands,
  parseProject,
} from '../src/index.js';
import {
  AUDIO_FX_EQ_3,
  AUDIO_FX_EQ_5,
  AUDIO_FX_JOBS,
  AUDIO_FX_PRESETS,
  AUDIO_FX_PROFILES,
  audioFxJobArgs,
  audioFxPresetArgs,
  findAudioFxJob,
  findAudioFxPreset,
  findAudioFxProfile,
} from '../src/audio-fx.js';

describe('BM12 audio FX presets and profiles', () => {
  it('lists unique presets across categories and the three profiles', () => {
    const ids = AUDIO_FX_PRESETS.map((preset) => preset.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThanOrEqual(12);
    for (const id of ['voice-clean', 'voice-broadcast', 'music-bed', 'music-cinematic', 'rumble-cut', 'voice-phone', 'loud']) {
      expect(findAudioFxPreset(id)?.id).toBe(id);
    }
    expect(Object.keys(AUDIO_FX_PROFILES).sort()).toEqual(['music', 'sfx', 'voice']);
    expect(findAudioFxProfile('voice')?.eq?.mid).toBe(2);
    expect(findAudioFxProfile('nope')).toBeUndefined();
  });

  it('expands a preset alone and layered over a profile', () => {
    const clean = findAudioFxPreset('voice-clean')!;
    const alone = audioFxPresetArgs(clean);
    expect(alone.eq).toEqual({ low: -3, mid: 2.5, high: 1.5 });
    expect(alone.compressor).toEqual({ threshold: -18, ratio: 3, attack: 10, release: 150, makeup: 2 });
    expect(alone.volume).toBeUndefined();

    const overVoice = audioFxPresetArgs(clean, 'voice');
    expect(overVoice.eq).toEqual({ low: -3, mid: 2.5, high: 1.5 });
    expect(overVoice.volume).toBe(1);

    const bed = audioFxPresetArgs(findAudioFxPreset('music-bed')!, 'music');
    expect(bed.eq).toEqual({ low: 1, mid: -1, high: 1 });
    expect(bed.volume).toBe(0.7);
    expect(bed.fadeIn).toBe(0.5);
    expect(bed.fadeOut).toBe(1.5);

    const phone = audioFxPresetArgs(findAudioFxPreset('voice-phone')!, 'voice');
    expect(phone.eq).toEqual({ low: -12, mid: 6, high: -9 });
    expect(phone.compressor).toEqual({ threshold: -22, ratio: 6, attack: 3, release: 100, makeup: 4 });
    expect(phone.volume).toBe(1);
  });

  it('ships the HyperFrames-derived character and space presets with parametric bands', () => {
    const ids = AUDIO_FX_PRESETS.map((preset) => preset.id);
    for (const id of ['megaphone', 'lofi-tape', 'pa-system', 'intercom', 'chipmunk', 'giant', 'monster', 'room-tight', 'room-natural', 'hall', 'slap-echo', 'dub-throw']) {
      expect(ids).toContain(id);
    }
    expect(new Set(ids).size).toBe(ids.length);
    expect(AUDIO_FX_PRESETS.some((preset) => preset.category === 'space')).toBe(true);

    const megaphone = audioFxPresetArgs(findAudioFxPreset('megaphone')!);
    expect(megaphone.eqBands).toEqual([
      { kind: 'highpass', hz: 700, gain: 0, q: 0.707 },
      { kind: 'lowpass', hz: 4000, gain: 0, q: 0.707 },
      { kind: 'peaking', hz: 1900, gain: 14, q: 3 },
      { kind: 'peaking', hz: 3200, gain: 6, q: 3 },
    ]);
    expect(megaphone.compressor).toEqual({ threshold: -20, ratio: 6, attack: 3, release: 100, makeup: 4 });
    expect(megaphone.reverb).toEqual({ send: 0.28, decay: 0.12, predelay: 65 });

    const chipmunk = audioFxPresetArgs(findAudioFxPreset('chipmunk')!);
    expect(chipmunk.pitch).toBe(7);
    expect(chipmunk.eqBands).toEqual([{ kind: 'highshelf', hz: 4000, gain: 3, q: 1 }]);

    const clean = audioFxPresetArgs(findAudioFxPreset('voice-clean')!);
    expect(clean.eqBands).toBeUndefined();
  });

  it('lists the peaking jobs, finds them and expands one into a band', () => {
    expect(AUDIO_FX_JOBS.map((job) => job.id)).toEqual(['tame-boominess', 'reduce-mud', 'reduce-boxiness', 'add-clarity', 'soften-harshness']);
    expect(findAudioFxJob('add-clarity')?.band).toEqual({ hz: 3000, gain: 2.5, q: 1 });
    expect(findAudioFxJob('nope')).toBeUndefined();
    expect(audioFxJobArgs(findAudioFxJob('reduce-mud')!)).toEqual({ eqBands: [{ kind: 'peaking', hz: 250, gain: -3, q: 1.2 }] });
    expect(AUDIO_FX_EQ_3.map((band) => band.kind)).toEqual(['lowshelf', 'peaking', 'highshelf']);
    expect(AUDIO_FX_EQ_5.map((band) => band.hz)).toEqual([160, 350, 1000, 3000, 9000]);
  });

  it('validates parametric EQ bands on clips', () => {
    expect(MAX_EQ_BANDS).toBe(8);
    expect(AUDIO_EQ_BANDS_NONE).toEqual([]);
    expect(AudioEqBandSchema.parse({ hz: 250 })).toEqual({ kind: 'peaking', hz: 250, gain: 0, q: 1 });
    expect(AudioEqBandSchema.parse({ kind: 'highpass', hz: 80 })).toEqual({ kind: 'highpass', hz: 80, gain: 0, q: 1 });
    expect(() => AudioEqBandSchema.parse({ hz: 10 })).toThrow();
    expect(() => AudioEqBandSchema.parse({ hz: 250, gain: 40 })).toThrow();
    expect(() => AudioEqBandSchema.parse({ hz: 250, kind: 'notch' })).toThrow();
    expect(() => AudioEqBandSchema.parse({ hz: 250, extra: 1 })).toThrow();

    expect(isNeutralEqBands([])).toBe(true);
    expect(isNeutralEqBands(null)).toBe(true);
    expect(isNeutralEqBands([{ kind: 'peaking', hz: 250, gain: 0, q: 1 }])).toBe(true);
    expect(isNeutralEqBands([{ kind: 'peaking', hz: 250, gain: -3, q: 1 }])).toBe(false);
    expect(isNeutralEqBands([{ kind: 'highpass', hz: 80, gain: 0, q: 0.707 }])).toBe(false);

    const project = parseProject({
      schemaVersion: 3,
      id: 'prj_eq',
      name: 'EQ',
      width: 64,
      height: 36,
      fps: 10,
      background: '#000000',
      revision: 0,
      updatedAt: '2026-01-01T00:00:00.000Z',
      tracks: [
        {
          id: 'trk_a',
          kind: 'audio',
          clips: [{ id: 'clp_a', start: 0, duration: 1, eqBands: [{ kind: 'peaking', hz: 250, gain: -3, q: 1.2 }] }],
        },
        { id: 'trk_b', kind: 'audio', clips: [{ id: 'clp_b', start: 0, duration: 1 }] },
      ],
    });
    expect(project.tracks[0]!.clips[0]!.eqBands).toEqual([{ kind: 'peaking', hz: 250, gain: -3, q: 1.2 }]);
    expect(project.tracks[1]!.clips[0]!.eqBands).toEqual([]);
    expect(() =>
      parseProject({
        schemaVersion: 3,
        id: 'prj_eq2',
        name: 'EQ',
        width: 64,
        height: 36,
        fps: 10,
        background: '#000000',
        revision: 0,
        updatedAt: '2026-01-01T00:00:00.000Z',
        tracks: [
          {
            id: 'trk_a',
            kind: 'audio',
            clips: [{ id: 'clp_a', start: 0, duration: 1, eqBands: Array.from({ length: MAX_EQ_BANDS + 1 }, () => ({ hz: 250 })) }],
          },
        ],
      }),
    ).toThrow();
  });
});
