import { describe, expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { applyBatch, audioFxOps, carveOps, type Author } from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };

function fixture(): Project {
  return parseProject({
    schemaVersion: 1,
    id: 'prj_abc12345',
    name: 'Demo',
    width: 1920,
    height: 1080,
    fps: 30,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      { id: 'ast_v', kind: 'video', path: 'assets/ast_v.mp4', duration: 10, width: 1920, height: 1080 },
      { id: 'ast_a', kind: 'audio', path: 'assets/ast_a.mp3', duration: 10, width: null, height: null },
    ],
    tracks: [
      { id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_v', assetId: 'ast_v', start: 0, duration: 4 }] },
      { id: 'trk_voice', kind: 'audio', clips: [{ id: 'clp_voice', assetId: 'ast_a', start: 0, duration: 4 }] },
      { id: 'trk_music', kind: 'audio', clips: [{ id: 'clp_music', assetId: 'ast_a', start: 0, duration: 4 }] },
    ],
  });
}

describe('BM12 audio FX chain and voiceover carve', () => {
  it('applies a preset to every audio clip or one clip with a profile', () => {
    const project = fixture();
    const all = audioFxOps(project, 'voice-clean');
    expect(all.clipIds).toEqual(['clp_voice', 'clp_music']);
    expect(all.ops).toHaveLength(2);
    const out = applyBatch(project, { at: '2026-02-02T00:00:00.000Z', author: A, ops: all.ops }).project;
    const voice = out.tracks[1]!.clips[0]!;
    expect(voice.eq).toEqual({ low: -3, mid: 2.5, high: 1.5, lowHz: 120, midHz: 1000, highHz: 6000 });
    expect(voice.compressor).toMatchObject({ threshold: -18, ratio: 3, attack: 10, release: 150, makeup: 2 });

    const one = audioFxOps(project, 'music-bed', { clipId: 'clp_music', profile: 'music' });
    expect(one.clipIds).toEqual(['clp_music']);
    const bed = applyBatch(project, { at: '2026-02-02T00:00:00.000Z', author: A, ops: one.ops }).project;
    const music = bed.tracks[2]!.clips[0]!;
    expect(music.volume).toBe(0.7);
    expect(music.fadeIn).toBe(0.5);
    expect(music.fadeOut).toBe(1.5);
    expect(music.eq).toMatchObject({ low: 1, mid: -1, high: 1 });
  });

  it('rejects unknown presets, profiles and clips', () => {
    const project = fixture();
    expect(() => audioFxOps(project, 'no-such-preset')).toThrow(/No audio FX preset/);
    expect(() => audioFxOps(project, 'voice-clean', { profile: 'nope' as 'voice' })).toThrow(/No audio FX profile/);
    expect(() => audioFxOps(project, 'voice-clean', { clipId: 'clp_missing' })).toThrow(/No clip/);
  });

  it('carves the music track under the voice track with sidechain ducking', () => {
    const project = fixture();
    const carved = carveOps(project, 'trk_voice', { amount: 14, attack: 20, release: 300, threshold: -28 });
    expect(carved.clipIds).toEqual(['clp_music']);
    expect(carved.duck).toEqual({ by: 'trk_voice', amount: 14, attack: 20, release: 300, threshold: -28 });
    const out = applyBatch(project, { at: '2026-02-02T00:00:00.000Z', author: A, ops: carved.ops }).project;
    expect(out.tracks[2]!.clips[0]!.duck).toEqual({ by: 'trk_voice', amount: 14, attack: 20, release: 300, threshold: -28 });
    expect(out.tracks[1]!.clips[0]!.duck).toBeNull();

    const explicit = carveOps(project, 'trk_voice', { musicTrackId: 'trk_music' });
    expect(explicit.clipIds).toEqual(['clp_music']);
    expect(explicit.duck.amount).toBe(12);
  });

  it('rejects carving a caption track, the same track or a project with no music', () => {
    const project = fixture();
    expect(() => carveOps(project, 'trk_v1', { musicTrackId: 'trk_v1' })).toThrow(/cannot be carved under itself/);
    expect(() => carveOps(project, 'trk_missing')).toThrow(/No track/);
    const noMusic = parseProject({
      schemaVersion: 1,
      id: 'prj_abc12345',
      name: 'Demo',
      width: 1920,
      height: 1080,
      fps: 30,
      background: '#000000',
      revision: 0,
      updatedAt: '2026-01-01T00:00:00.000Z',
      tracks: [
        { id: 'trk_voice', kind: 'audio', clips: [] },
        { id: 'trk_cap', kind: 'caption', clips: [] },
      ],
    });
    expect(() => carveOps(noMusic, 'trk_voice')).toThrow(/No music clips/);
    expect(() => carveOps(noMusic, 'trk_cap')).toThrow(/caption track/);
  });
});
