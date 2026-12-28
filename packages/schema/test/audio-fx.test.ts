import { describe, expect, it } from 'vitest';
import { AUDIO_FX_PRESETS, AUDIO_FX_PROFILES, audioFxPresetArgs, findAudioFxPreset, findAudioFxProfile } from '../src/audio-fx.js';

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
});
