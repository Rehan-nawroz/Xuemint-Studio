import { describe, expect, it } from 'vitest';
import {
  MAX_COMP_DEPTH,
  SCHEMA_VERSION,
  compAncestorDepth,
  compClipLocalSpan,
  compDepth,
  compDuration,
  compGraphProblem,
  compHasAudio,
  compOfTrack,
  findComp,
  iterCompClips,
  parseProject,
  type Composition,
} from '../src/index.js';

const asset = { id: 'ast_v', kind: 'video', path: 'assets/v.mp4', duration: 8, width: 320, height: 180, hasAudio: true };

function comp(id: string, clips: Array<Record<string, unknown>> = [], kind: 'video' | 'audio' | 'caption' = 'video'): Composition {
  return {
    id,
    name: id,
    tracks: [
      {
        id: `trk_${id}`,
        kind,
        clips: clips as never,
        name: '',
        locked: false,
        hidden: false,
        muted: false,
        caption: null,
      },
    ],
  };
}

function doc(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: 'prj_comp',
    name: 'Comp test',
    width: 320,
    height: 180,
    fps: 30,
    background: '#0F1F1B',
    tracks: [],
    assets: [asset],
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

const clip = (id: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  id,
  start: 0,
  duration: 2,
  ...extra,
});

describe('compositions schema', () => {
  it('defaults compositions to empty and compId to null', () => {
    const project = parseProject(doc({ tracks: [{ id: 'trk_root', kind: 'video', clips: [clip('clp_a', { assetId: 'ast_v' })] }] }));
    expect(project.compositions).toEqual([]);
    expect(project.tracks[0]!.clips[0]!.compId).toBeNull();
  });

  it('reads a version-3 document as version 4 with empty compositions', () => {
    const project = parseProject({
      ...doc({ tracks: [{ id: 'trk_root', kind: 'video', clips: [clip('clp_a', { assetId: 'ast_v' })] }] }),
      schemaVersion: 3,
    });
    expect(project.schemaVersion).toBe(4);
    expect(project.compositions).toEqual([]);
    expect(project.tracks[0]!.clips[0]!.compId).toBeNull();
  });

  it('accepts a comp clip on a video track and measures comp length', () => {
    const project = parseProject(
      doc({
        compositions: [comp('cmp_a', [clip('clp_in', { assetId: 'ast_v', start: 0.5, duration: 2.5 })])],
        tracks: [{ id: 'trk_root', kind: 'video', clips: [clip('clp_root', { compId: 'cmp_a', duration: 2 })] }],
      }),
    );
    expect(project.tracks[0]!.clips[0]!.compId).toBe('cmp_a');
    expect(project.tracks[0]!.clips[0]!.assetId).toBeNull();
    expect(compDuration(project.compositions[0]!)).toBe(3);
    expect(findComp(project, 'cmp_a')?.name).toBe('cmp_a');
    expect(compOfTrack(project, 'trk_cmp_a')?.id).toBe('cmp_a');
    expect(compOfTrack(project, 'trk_root')).toBeNull();
    expect(iterCompClips(project)).toHaveLength(1);
    expect(compClipLocalSpan(project.tracks[0]!.clips[0]!)).toBe(2);
    expect(compGraphProblem(project)).toBeNull();
  });

  it('refuses a comp clip on audio or caption tracks', () => {
    for (const kind of ['audio', 'caption'] as const) {
      expect(() =>
        parseProject(
          doc({
            compositions: [comp('cmp_a', [clip('clp_in', { assetId: 'ast_v' })])],
            tracks: [{ id: 'trk_root', kind, clips: [clip('clp_root', { compId: 'cmp_a' })] }],
          }),
        ),
      ).toThrow(/can only sit on a video track/);
    }
  });

  it('refuses a comp clip that also carries an asset, text or adjustment', () => {
    const base = {
      compositions: [comp('cmp_a', [clip('clp_in', { assetId: 'ast_v' })])],
    };
    expect(() =>
      parseProject(doc({ ...base, tracks: [{ id: 'trk_root', kind: 'video', clips: [clip('clp_root', { compId: 'cmp_a', assetId: 'ast_v' })] }] })),
    ).toThrow(/either an asset or a composition/);
    expect(() =>
      parseProject(
        doc({
          ...base,
          tracks: [{ id: 'trk_root', kind: 'video', clips: [clip('clp_root', { compId: 'cmp_a', text: { value: 'Hi' } })] }],
        }),
      ),
    ).toThrow(/composition clip has no text/);
    expect(() =>
      parseProject(doc({ ...base, tracks: [{ id: 'trk_root', kind: 'video', clips: [clip('clp_root', { compId: 'cmp_a', adjustment: true })] }] })),
    ).toThrow(/adjustment layer has no composition/);
  });

  it('refuses a clip pointing at an unknown composition', () => {
    expect(() =>
      parseProject(doc({ tracks: [{ id: 'trk_root', kind: 'video', clips: [clip('clp_root', { compId: 'cmp_missing' })] }] })),
    ).toThrow(/does not have/);
  });

  it('refuses a self-reference and a two-comp cycle', () => {
    expect(() =>
      parseProject(
        doc({
          compositions: [comp('cmp_a', [clip('clp_in', { compId: 'cmp_a' })])],
        }),
      ),
    ).toThrow(/cycle/);
    expect(() =>
      parseProject(
        doc({
          compositions: [
            comp('cmp_a', [clip('clp_a', { compId: 'cmp_b' })]),
            comp('cmp_b', [clip('clp_b', { compId: 'cmp_a' })]),
          ],
        }),
      ),
    ).toThrow(/cycle/);
  });

  it('accepts depth 4 and refuses depth 5', () => {
    const chain = (depth: number): Composition[] => {
      const list: Composition[] = [];
      for (let level = 1; level <= depth; level += 1) {
        const child = level < depth ? `cmp_${level + 1}` : null;
        list.push(
          comp(
            `cmp_${level}`,
            [clip(`clp_${level}`, child === null ? { assetId: 'ast_v' } : { compId: child })],
          ),
        );
      }
      return list;
    };
    const four = parseProject(doc({ compositions: chain(4) }));
    expect(compDepth(four, 'cmp_1')).toBe(4);
    expect(compAncestorDepth(four, 'cmp_4')).toBe(3);
    expect(compGraphProblem(four)).toBeNull();
    expect(MAX_COMP_DEPTH).toBe(4);
    expect(() => parseProject(doc({ compositions: chain(5) }))).toThrow(/nest at most 4 deep/);
  });

  it('refuses duplicate comp ids, clip ids and track ids across the film and its comps', () => {
    expect(() =>
      parseProject(
        doc({
          compositions: [comp('cmp_a', [clip('clp_in', { assetId: 'ast_v' })]), comp('cmp_a', [clip('clp_other', { assetId: 'ast_v' })])],
        }),
      ),
    ).toThrow(/used more than once/);
    expect(() =>
      parseProject(
        doc({
          compositions: [comp('cmp_a', [clip('clp_same', { assetId: 'ast_v' })])],
          tracks: [{ id: 'trk_root', kind: 'video', clips: [clip('clp_same', { assetId: 'ast_v' })] }],
        }),
      ),
    ).toThrow(/Clip id clp_same is used more than once/);
    expect(() =>
      parseProject(
        doc({
          compositions: [comp('cmp_a', [clip('clp_in', { assetId: 'ast_v' })])],
          tracks: [{ id: 'trk_cmp_a', kind: 'video', clips: [] }],
        }),
      ),
    ).toThrow(/Track id trk_cmp_a is used more than once/);
  });

  it('detects comp audio through nested comps', () => {
    const silent = parseProject(
      doc({
        compositions: [
          comp('cmp_leaf', [clip('clp_leaf', { assetId: 'ast_v' })]),
          comp('cmp_top', [clip('clp_top', { compId: 'cmp_leaf' })]),
        ],
      }),
    );
    expect(compHasAudio(silent, 'cmp_top')).toBe(true);
    const quiet = parseProject(
      doc({
        assets: [{ ...asset, hasAudio: false }],
        compositions: [comp('cmp_leaf', [clip('clp_leaf', { assetId: 'ast_v' })])],
      }),
    );
    expect(compHasAudio(quiet, 'cmp_leaf')).toBe(false);
    const audio = parseProject(
      doc({
        compositions: [comp('cmp_audio', [clip('clp_audio', { assetId: 'ast_a' })], 'audio')],
        assets: [asset, { id: 'ast_a', kind: 'audio', path: 'assets/a.m4a', duration: 4, width: null, height: null, hasAudio: true }],
      }),
    );
    expect(compHasAudio(audio, 'cmp_audio')).toBe(true);
  });
});
