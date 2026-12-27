import { describe, expect, it } from 'vitest';
import {
  AUDIO_ANALYSIS_MAX,
  AUDIO_ENERGY_HOP,
  SCHEMA_VERSION,
  audioImpulse,
  audioSourceValue,
  describeLink,
  linkTableProblem,
  linkValueAt,
  parseProject,
  type Link,
} from '../src/index.js';

const video = { id: 'ast_v', kind: 'video', path: 'assets/v.mp4', duration: 8, width: 320, height: 180, hasAudio: true };
const silent = { id: 'ast_s', kind: 'video', path: 'assets/s.mp4', duration: 8, width: 320, height: 180, hasAudio: false };
const image = { id: 'ast_i', kind: 'image', path: 'assets/i.png', duration: null, width: 320, height: 180, hasAudio: false };
const audio = { id: 'ast_a', kind: 'audio', path: 'assets/a.wav', duration: 8, width: null, height: null, hasAudio: true };

const clip = (id: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  id,
  start: 0,
  duration: 4,
  ...extra,
});

function doc(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: 'prj_audio',
    name: 'Audio test',
    width: 320,
    height: 180,
    fps: 30,
    background: '#0F1F1B',
    tracks: [],
    assets: [video, silent, image, audio],
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

const videoTrack = (id: string, clips: Array<Record<string, unknown>>) => ({ id, kind: 'video', clips });
const audioTrack = (id: string, clips: Array<Record<string, unknown>>) => ({ id, kind: 'audio', clips });

const analysis = (extra: Record<string, unknown> = {}) => ({
  assetId: 'ast_a',
  bpm: 120,
  beatInterval: 0.5,
  beats: [0.5, 1.5, 2.5],
  onsets: [0.25, 1.0],
  energy: { start: 0, hop: 0.5, values: [0, 0.5, 1, 0.5] },
  ...extra,
});

const link = (id: string, target: Record<string, unknown>, source: Record<string, unknown>, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  id,
  target,
  source,
  ...extra,
});

const baseTracks = () => [
  videoTrack('trk_v', [clip('clp_a', { assetId: 'ast_v' }), clip('clp_b', { assetId: 'ast_v', start: 1 }), clip('clp_silent', { assetId: 'ast_s' })]),
  audioTrack('trk_s', [clip('clp_s', { assetId: 'ast_a' })]),
];

describe('A28 audio analysis schema', () => {
  it('defaults audio to [] and fills analysis and energy defaults', () => {
    const plain = parseProject(doc({ tracks: baseTracks() }));
    expect(plain.audio).toEqual([]);

    const parsed = parseProject(
      doc({
        tracks: baseTracks(),
        audio: [{ assetId: 'ast_a' }, { assetId: 'ast_v', energy: { values: [0.25, 1] } }],
      }),
    );
    expect(parsed.audio[0]).toEqual({ assetId: 'ast_a', bpm: null, beatInterval: null, beats: [], onsets: [], energy: null });
    expect(parsed.audio[1]).toEqual({
      assetId: 'ast_v',
      bpm: null,
      beatInterval: null,
      beats: [],
      onsets: [],
      energy: { start: 0, hop: AUDIO_ENERGY_HOP, values: [0.25, 1] },
    });
  });

  it('refuses duplicate analyses, missing assets, unsorted events, empty energy and out-of-range values', () => {
    const bad = (audio: unknown[]) => () => parseProject(doc({ tracks: baseTracks(), audio }));
    expect(bad([analysis(), analysis()])).toThrow(/more than one audio analysis/);
    expect(bad([analysis({ assetId: 'ast_missing' })])).toThrow(/not in this project/);
    expect(bad([analysis({ beats: [1.5, 0.5] })])).toThrow(/beats out of order/);
    expect(bad([analysis({ onsets: [1, 0.5] })])).toThrow(/onsets out of order/);
    expect(bad([analysis({ energy: { start: 0, hop: 0.05, values: [] } })])).toThrow();
    expect(bad([analysis({ energy: { start: 0, hop: 0.05, values: [0.5, 1.5] } })])).toThrow();
    expect(bad([analysis({ bpm: 10 })])).toThrow();
    expect(bad(Array.from({ length: AUDIO_ANALYSIS_MAX + 1 }, (_unused, index) => analysis({ assetId: `ast_${index}` })))).toThrow(
      /at most 32 audio analyses/,
    );
  });
});

describe('A28 audio link source', () => {
  it('fills audio source defaults and validates the source clip and its analysis', () => {
    const parsed = parseProject(
      doc({
        tracks: baseTracks(),
        audio: [analysis()],
        links: [link('lnk_beat', { kind: 'clip', clipId: 'clp_a', property: 'scale' }, { kind: 'audio', clipId: 'clp_s' })],
      }),
    );
    expect(parsed.links[0]!.source).toEqual({ kind: 'audio', clipId: 'clp_s', feature: 'beat', attack: 0, decay: 0.2, delay: 0 });

    const problem = (links: unknown[], audioEntries: unknown[] = [analysis()]) => {
      try {
        parseProject(doc({ tracks: baseTracks(), audio: audioEntries, links }));
        return null;
      } catch (error) {
        return String((error as Error).message);
      }
    };
    expect(problem([link('lnk_x', { kind: 'clip', clipId: 'clp_a', property: 'scale' }, { kind: 'audio', clipId: 'clp_missing' })])).toMatch(
      /audio source clip clp_missing was not found/,
    );
    expect(problem([link('lnk_x', { kind: 'clip', clipId: 'clp_a', property: 'scale' }, { kind: 'audio', clipId: 'clp_silent' })])).toMatch(
      /no sound to analyse/,
    );
    expect(problem([link('lnk_x', { kind: 'clip', clipId: 'clp_a', property: 'scale' }, { kind: 'audio', clipId: 'clp_s' })], [])).toMatch(
      /has no audio analysis yet/,
    );
    expect(problem([link('lnk_x', { kind: 'clip', clipId: 'clp_a', property: 'scale' }, { kind: 'audio', clipId: 'clp_s', feature: 'loudness' })])).toMatch(
      /Invalid|invalid/,
    );
    expect(problem([link('lnk_x', { kind: 'clip', clipId: 'clp_a', property: 'scale' }, { kind: 'audio', clipId: 'clp_s', decay: 0 })])).toMatch(
      /Invalid|invalid/,
    );
  });

  it('evaluates beat and onset impulses with attack, decay, delay and the clip source window', () => {
    expect(audioImpulse(-0.1, 0, 0.2)).toBe(0);
    expect(audioImpulse(0, 0, 0.2)).toBe(1);
    expect(audioImpulse(0.1, 0, 0.2)).toBeCloseTo(0.5, 6);
    expect(audioImpulse(0.2, 0, 0.2)).toBe(0);
    expect(audioImpulse(0.05, 0.1, 0.2)).toBeCloseTo(0.5, 6);
    expect(audioImpulse(0.1, 0.1, 0.2)).toBeCloseTo(1, 6);
    expect(audioImpulse(0.2, 0.1, 0.2)).toBeCloseTo(0.5, 6);

    const project = parseProject(
      doc({
        tracks: baseTracks(),
        audio: [analysis()],
        links: [
          link('lnk_beat', { kind: 'clip', clipId: 'clp_a', property: 'scale' }, { kind: 'audio', clipId: 'clp_s', feature: 'beat', decay: 0.2 }, { map: { scale: 0.1, offset: 1 } }),
          link('lnk_onset', { kind: 'clip', clipId: 'clp_a', property: 'opacity' }, { kind: 'audio', clipId: 'clp_s', feature: 'onset', attack: 0.1, decay: 0.2 }),
        ],
      }),
    );
    const scale = (at: number) => linkValueAt(project, { kind: 'clip', clipId: 'clp_a', property: 'scale' }, at);
    expect(scale(0.4)).toBeCloseTo(1, 6);
    expect(scale(0.5)).toBeCloseTo(1.1, 6);
    expect(scale(0.6)).toBeCloseTo(1.05, 6);
    expect(scale(0.7)).toBeCloseTo(1, 6);
    expect(scale(1.5)).toBeCloseTo(1.1, 6);
    const opacity = (at: number) => linkValueAt(project, { kind: 'clip', clipId: 'clp_a', property: 'opacity' }, at);
    expect(opacity(0.2)).toBeCloseTo(0, 6);
    expect(opacity(0.3)).toBeCloseTo(0.5, 6);
    expect(opacity(0.35)).toBeCloseTo(1, 6);
    expect(opacity(0.45)).toBeCloseTo(0.5, 6);
    expect(opacity(0.55)).toBeCloseTo(0, 6);

    const delayed = parseProject(
      doc({
        tracks: baseTracks(),
        audio: [analysis()],
        links: [link('lnk_d', { kind: 'clip', clipId: 'clp_a', property: 'scale' }, { kind: 'audio', clipId: 'clp_s', feature: 'beat', decay: 0.2, delay: 0.25 }, { map: { scale: 0.1, offset: 1 } })],
      }),
    );
    expect(linkValueAt(delayed, { kind: 'clip', clipId: 'clp_a', property: 'scale' }, 0.5)).toBeCloseTo(1, 6);
    expect(linkValueAt(delayed, { kind: 'clip', clipId: 'clp_a', property: 'scale' }, 0.75)).toBeCloseTo(1.1, 6);
    expect(linkValueAt(delayed, { kind: 'clip', clipId: 'clp_a', property: 'scale' }, 0.85)).toBeCloseTo(1.05, 6);

    /* Trimmed clip: in 0.5, start 1 -> beat 0.5 lands at 1.0, beat 1.5 at 2.0; the 2.5 beat is outside a 1 s window. */
    const trimmed = parseProject(
      doc({
        tracks: [videoTrack('trk_v', [clip('clp_a', { assetId: 'ast_v' })]), audioTrack('trk_s', [clip('clp_s', { assetId: 'ast_a', start: 1, in: 0.5, duration: 1 })])],
        audio: [analysis()],
        links: [link('lnk_t', { kind: 'clip', clipId: 'clp_a', property: 'scale' }, { kind: 'audio', clipId: 'clp_s', feature: 'beat', decay: 0.2 }, { map: { scale: 0.1, offset: 1 } })],
      }),
    );
    const trimmedScale = (at: number) => linkValueAt(trimmed, { kind: 'clip', clipId: 'clp_a', property: 'scale' }, at);
    expect(trimmedScale(0.9)).toBeCloseTo(1, 6);
    expect(trimmedScale(1.0)).toBeCloseTo(1.1, 6);
    expect(trimmedScale(2.0)).toBeCloseTo(1.1, 6);
    expect(trimmedScale(2.5)).toBeCloseTo(1, 6);

    /* Speed 2: beat 0.5 lands at 0.25, beat 1.5 at 0.75. */
    const fast = parseProject(
      doc({
        tracks: [videoTrack('trk_v', [clip('clp_a', { assetId: 'ast_v' })]), audioTrack('trk_s', [clip('clp_s', { assetId: 'ast_a', speed: 2 })])],
        audio: [analysis()],
        links: [link('lnk_f', { kind: 'clip', clipId: 'clp_a', property: 'scale' }, { kind: 'audio', clipId: 'clp_s', feature: 'beat', decay: 0.2 }, { map: { scale: 0.1, offset: 1 } })],
      }),
    );
    expect(linkValueAt(fast, { kind: 'clip', clipId: 'clp_a', property: 'scale' }, 0.25)).toBeCloseTo(1.1, 6);
    expect(linkValueAt(fast, { kind: 'clip', clipId: 'clp_a', property: 'scale' }, 0.75)).toBeCloseTo(1.1, 6);
  });

  it('evaluates the energy envelope with interpolation, start offset, clamp and disabled links', () => {
    const project = parseProject(
      doc({
        tracks: baseTracks(),
        audio: [analysis()],
        links: [link('lnk_e', { kind: 'clip', clipId: 'clp_a', property: 'opacity' }, { kind: 'audio', clipId: 'clp_s', feature: 'energy' })],
      }),
    );
    const opacity = (at: number) => linkValueAt(project, { kind: 'clip', clipId: 'clp_a', property: 'opacity' }, at);
    expect(opacity(-0.5)).toBeCloseTo(0, 6);
    expect(opacity(0.25)).toBeCloseTo(0.25, 6);
    expect(opacity(0.5)).toBeCloseTo(0.5, 6);
    expect(opacity(0.75)).toBeCloseTo(0.75, 6);
    expect(opacity(1.0)).toBeCloseTo(1, 6);
    expect(opacity(1.5)).toBeCloseTo(0.5, 6);
    expect(opacity(2.0)).toBeCloseTo(0.5, 6);

    const shifted = parseProject(
      doc({
        tracks: baseTracks(),
        audio: [analysis({ energy: { start: 1, hop: 0.5, values: [0.2, 0.8] } })],
        links: [link('lnk_e', { kind: 'clip', clipId: 'clp_a', property: 'opacity' }, { kind: 'audio', clipId: 'clp_s', feature: 'energy' })],
      }),
    );
    expect(linkValueAt(shifted, { kind: 'clip', clipId: 'clp_a', property: 'opacity' }, 0.5)).toBeCloseTo(0, 6);
    expect(linkValueAt(shifted, { kind: 'clip', clipId: 'clp_a', property: 'opacity' }, 1.25)).toBeCloseTo(0.5, 6);
    expect(linkValueAt(shifted, { kind: 'clip', clipId: 'clp_a', property: 'opacity' }, 1.5)).toBeCloseTo(0.8, 6);

    const off = parseProject(
      doc({
        tracks: baseTracks(),
        audio: [analysis()],
        links: [link('lnk_e', { kind: 'clip', clipId: 'clp_a', property: 'opacity' }, { kind: 'audio', clipId: 'clp_s', feature: 'energy' }, { enabled: false })],
      }),
    );
    expect(linkValueAt(off, { kind: 'clip', clipId: 'clp_a', property: 'opacity' }, 1.0)).toBeNull();

    /* A group target reads the same audio source. */
    const group = parseProject(
      doc({
        tracks: baseTracks(),
        groups: [{ id: 'grp_rig', name: 'Rig' }],
        audio: [analysis()],
        links: [link('lnk_g', { kind: 'group', groupId: 'grp_rig', property: 'scale' }, { kind: 'audio', clipId: 'clp_s', feature: 'beat', decay: 0.2 }, { map: { scale: 0.5, offset: 1 } })],
      }),
    );
    expect(linkValueAt(group, { kind: 'group', groupId: 'grp_rig', property: 'scale' }, 0.5)).toBeCloseTo(1.5, 6);
    expect(linkValueAt(group, { kind: 'group', groupId: 'grp_rig', property: 'scale' }, 0.6)).toBeCloseTo(1.25, 6);
  });

  it('describes audio links compactly and reports table problems', () => {
    const beat: Link = {
      id: 'lnk_b',
      target: { kind: 'clip', clipId: 'clp_a', property: 'scale' },
      source: { kind: 'audio', clipId: 'clp_s', feature: 'beat', attack: 0, decay: 0.2, delay: 0 },
      map: { scale: 0.1, offset: 1, clamp: true },
      enabled: true,
    };
    expect(describeLink(beat)).toBe('clp_a.scale ← audio clp_s beat decay 0.2s ×0.1 +1');
    expect(describeLink({ ...beat, source: { kind: 'audio', clipId: 'clp_s', feature: 'onset', attack: 0.05, decay: 0.3, delay: 0.25 } })).toBe(
      'clp_a.scale ← audio clp_s onset attack 0.05s decay 0.3s delay 0.25s ×0.1 +1',
    );
    expect(describeLink({ ...beat, source: { kind: 'audio', clipId: 'clp_s', feature: 'energy', attack: 0, decay: 0.2, delay: 0 } })).toBe(
      'clp_a.scale ← audio clp_s energy ×0.1 +1',
    );
    expect(describeLink({ ...beat, enabled: false })).toContain('(off)');

    const project = parseProject(doc({ tracks: baseTracks(), audio: [analysis()] }));
    expect(linkTableProblem(project)).toBeNull();
    expect(audioSourceValue(project, { kind: 'audio', clipId: 'clp_s', feature: 'beat', attack: 0, decay: 0.2, delay: 0 }, 0.5)).toBeCloseTo(1, 6);
  });
});
