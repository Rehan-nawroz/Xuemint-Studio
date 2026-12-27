import { describe, expect, it } from 'vitest';
import {
  MATTE_MODES,
  SCHEMA_VERSION,
  matteProblem,
  matteSourceIds,
  matteTargetsOf,
  matteValue,
  parseProject,
  subjectRevealAmount,
  transitionCategory,
  xfadeNameFor,
} from '../src/index.js';

const asset = { id: 'ast_v', kind: 'video', path: 'assets/v.mp4', duration: 8, width: 320, height: 180, hasAudio: true };
const still = { id: 'ast_i', kind: 'image', path: 'assets/i.png', duration: null, width: 320, height: 180, hasAudio: false };

const clip = (id: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  id,
  start: 0,
  duration: 2,
  ...extra,
});

function doc(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: 'prj_matte',
    name: 'Matte test',
    width: 320,
    height: 180,
    fps: 30,
    background: '#0F1F1B',
    tracks: [],
    assets: [asset, still],
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

const videoTrack = (id: string, clips: Array<Record<string, unknown>>) => ({ id, kind: 'video', clips });

describe('A23 matte schema', () => {
  it('defaults matte to null and parses all four modes', () => {
    const parsed = parseProject(doc({ tracks: [videoTrack('trk_a', [clip('clp_a', { assetId: 'ast_v' })])] }));
    expect(parsed.tracks[0]!.clips[0]!.matte).toBeNull();
    expect(MATTE_MODES).toEqual(['alpha', 'alpha-inverted', 'luma', 'luma-inverted']);
    for (const mode of MATTE_MODES) {
      const ok = parseProject(
        doc({
          tracks: [
            videoTrack('trk_a', [
              clip('clp_src', { assetId: 'ast_v' }),
              clip('clp_tgt', { assetId: 'ast_i', matte: { clipId: 'clp_src', mode } }),
            ]),
          ],
        }),
      );
      expect(ok.tracks[0]!.clips[1]!.matte).toEqual({ clipId: 'clp_src', mode });
    }
  });

  it('defaults the mode to alpha and refuses self, missing, non-picture and chained matte sources', () => {
    const ok = parseProject(
      doc({
        tracks: [
          videoTrack('trk_a', [
            clip('clp_src', { assetId: 'ast_v' }),
            clip('clp_tgt', { assetId: 'ast_i', matte: { clipId: 'clp_src' } }),
          ]),
        ],
      }),
    );
    expect(ok.tracks[0]!.clips[1]!.matte).toEqual({ clipId: 'clp_src', mode: 'alpha' });

    const bad = (clips: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}) =>
      parseProject(doc({ tracks: [videoTrack('trk_a', clips)], ...extra })).tracks[0]!.clips;
    expect(() => bad([clip('clp_a', { assetId: 'ast_v', matte: { clipId: 'clp_a' } })])).toThrow(/cannot use itself/);
    expect(() => bad([clip('clp_a', { assetId: 'ast_v', matte: { clipId: 'clp_missing' } })])).toThrow(/not found/);
    expect(() =>
      bad([
        clip('clp_txt', { text: { value: 'Hi' } }),
        clip('clp_a', { assetId: 'ast_v', matte: { clipId: 'clp_txt' } }),
      ]),
    ).toThrow(/video or image clip/);
    expect(() =>
      bad([
        clip('clp_adj', { adjustment: true }),
        clip('clp_a', { assetId: 'ast_v', matte: { clipId: 'clp_adj' } }),
      ]),
    ).toThrow(/video or image clip/);
    expect(() =>
      bad([
        clip('clp_src', { assetId: 'ast_v' }),
        clip('clp_mid', { assetId: 'ast_i', matte: { clipId: 'clp_src' } }),
        clip('clp_top', { assetId: 'ast_v', matte: { clipId: 'clp_mid' } }),
      ]),
    ).toThrow(/cannot be chained/);
  });

  it('refuses matte on text and adjustment clips and on non-video tracks', () => {
    expect(() =>
      parseProject(
        doc({
          tracks: [
            videoTrack('trk_a', [
              clip('clp_src', { assetId: 'ast_v' }),
              clip('clp_txt', { text: { value: 'Hi' }, matte: { clipId: 'clp_src' } }),
            ]),
          ],
        }),
      ),
    ).toThrow(/matte is for picture clips/);
    expect(() =>
      parseProject(
        doc({
          tracks: [
            videoTrack('trk_a', [
              clip('clp_src', { assetId: 'ast_v' }),
              clip('clp_adj', { adjustment: true, matte: { clipId: 'clp_src' } }),
            ]),
          ],
        }),
      ),
    ).toThrow(/mattes are for picture clips/);
    expect(() =>
      parseProject(
        doc({
          tracks: [
            videoTrack('trk_a', [clip('clp_src', { assetId: 'ast_v' })]),
            { id: 'trk_audio', kind: 'audio', clips: [clip('clp_aud', { assetId: 'ast_v', matte: { clipId: 'clp_src' } })] },
          ],
        }),
      ),
    ).toThrow(/can only sit on a video track/);
  });

  it('validates matte references inside compositions against the same composition only', () => {
    const comp = (clips: Array<Record<string, unknown>>) => ({
      id: 'cmp_a',
      name: 'A',
      tracks: [videoTrack('trk_comp', clips)],
    });
    const ok = parseProject(
      doc({
        tracks: [videoTrack('trk_root', [clip('clp_root', { assetId: 'ast_v' })])],
        compositions: [
          comp([
            clip('clp_csrc', { assetId: 'ast_v' }),
            clip('clp_ctgt', { assetId: 'ast_i', matte: { clipId: 'clp_csrc', mode: 'luma' } }),
          ]),
        ],
      }),
    );
    expect(ok.compositions[0]!.tracks[0]!.clips[1]!.matte).toEqual({ clipId: 'clp_csrc', mode: 'luma' });
    expect(() =>
      parseProject(
        doc({
          tracks: [videoTrack('trk_root', [clip('clp_root', { assetId: 'ast_v' })])],
          compositions: [comp([clip('clp_ctgt', { assetId: 'ast_i', matte: { clipId: 'clp_root' } })])],
        }),
      ),
    ).toThrow(/not found/);
    expect(() =>
      parseProject(
        doc({
          tracks: [videoTrack('trk_root', [clip('clp_root', { assetId: 'ast_v', matte: { clipId: 'clp_csrc' } })])],
          compositions: [comp([clip('clp_csrc', { assetId: 'ast_v' })])],
        }),
      ),
    ).toThrow(/not found/);
  });

  it('allows a composition clip as a matte target but not as a matte source', () => {
    const comp = { id: 'cmp_a', name: 'A', tracks: [videoTrack('trk_comp', [clip('clp_inner', { assetId: 'ast_v' })])] };
    const ok = parseProject(
      doc({
        tracks: [
          videoTrack('trk_a', [
            clip('clp_src', { assetId: 'ast_v' }),
            clip('clp_comp', { compId: 'cmp_a', matte: { clipId: 'clp_src', mode: 'alpha-inverted' } }),
          ]),
        ],
        compositions: [comp],
      }),
    );
    expect(ok.tracks[0]!.clips[1]!.matte).toEqual({ clipId: 'clp_src', mode: 'alpha-inverted' });
    expect(() =>
      parseProject(
        doc({
          tracks: [
            videoTrack('trk_a', [
              clip('clp_comp', { compId: 'cmp_a' }),
              clip('clp_tgt', { assetId: 'ast_i', matte: { clipId: 'clp_comp' } }),
            ]),
          ],
          compositions: [comp],
        }),
      ),
    ).toThrow(/video or image clip/);
  });

  it('exposes matte helpers and the subject-reveal transition', () => {
    expect(matteValue('alpha', 0.4, 0.9)).toBeCloseTo(0.4);
    expect(matteValue('alpha-inverted', 0.4, 0.9)).toBeCloseTo(0.6);
    expect(matteValue('luma', 1, 0.25)).toBeCloseTo(0.25);
    expect(matteValue('luma', 0, 0.25)).toBeCloseTo(0);
    expect(matteValue('luma-inverted', 1, 0.25)).toBeCloseTo(0.75);
    expect(subjectRevealAmount(0)).toBe(1);
    expect(subjectRevealAmount(0.6)).toBe(1);
    expect(subjectRevealAmount(0.8)).toBeCloseTo(0.5);
    expect(subjectRevealAmount(1)).toBe(0);
    expect(transitionCategory('subject-reveal')).toBe('matte');
    expect(xfadeNameFor('subject-reveal')).toBeNull();
    const tracks = [
      { clips: [{ id: 'a', assetId: 'ast_v', matte: null }, { id: 'b', assetId: 'ast_i', matte: { clipId: 'a', mode: 'alpha' as const } }] },
    ];
    expect([...matteSourceIds(tracks)]).toEqual(['a']);
    expect(matteTargetsOf(tracks, 'a').map((c) => c.id)).toEqual(['b']);
    expect(matteProblem(tracks, tracks[0]!.clips[1]!)).toBeNull();
    expect(matteProblem(tracks, { id: 'x', assetId: 'ast_v', matte: { clipId: 'a', mode: 'alpha' } })).toBeNull();
  });
});
