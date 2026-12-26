import { describe, expect, it } from 'vitest';
import { compDuration, parseProject, type Project } from '@xuemint/schema';
import { applyBatch, getOp, mergeProjects, opNames, type Author, type OpInvocation } from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };

function fixture(): Project {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_comp1234',
    name: 'Comp demo',
    width: 320,
    height: 180,
    fps: 10,
    background: '#0F1F1B',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      { id: 'ast_v', kind: 'video', path: 'assets/v.mp4', duration: 10, width: 320, height: 180, hasAudio: true },
      { id: 'ast_a', kind: 'audio', path: 'assets/a.m4a', duration: 10, width: null, height: null, hasAudio: true },
    ],
    tracks: [
      { id: 'trk_v1', kind: 'video', clips: [] },
      { id: 'trk_a1', kind: 'audio', clips: [] },
      { id: 'trk_c1', kind: 'caption', clips: [] },
    ],
  });
}

function run(project: Project, ops: OpInvocation[]): Project {
  return applyBatch(project, { author: A, ops }).project;
}

/** A comp with one 2 s video clip on its video track. */
function withComp(): Project {
  let project = run(fixture(), [{ op: 'comp.add', args: { id: 'cmp_a', name: 'Intro' } }]);
  const comp = project.compositions[0]!;
  project = run(project, [
    { op: 'clip.add', args: { id: 'clp_in', trackId: comp.tracks[0]!.id, assetId: 'ast_v', start: 0, duration: 2 } },
  ]);
  return project;
}

describe('composition ops', () => {
  it('registers comp.add, comp.update and comp.remove as batch-only ops', () => {
    for (const name of ['comp.add', 'comp.update', 'comp.remove']) {
      expect(opNames()).toContain(name);
      expect(getOp(name).expose).toBe(false);
    }
  });

  it('comp.add creates a video and an audio track; comp.update renames', () => {
    const project = withComp();
    expect(project.compositions).toHaveLength(1);
    expect(project.compositions[0]).toMatchObject({ id: 'cmp_a', name: 'Intro' });
    expect(project.compositions[0]!.tracks.map((track) => track.kind)).toEqual(['video', 'audio']);
    expect(project.compositions[0]!.tracks.map((track) => track.name)).toEqual(['Video', 'Audio']);
    expect(compDuration(project.compositions[0]!)).toBe(2);
    const renamed = run(project, [{ op: 'comp.update', args: { comp: 'cmp_a', name: 'Opening' } }]);
    expect(renamed.compositions[0]!.name).toBe('Opening');
    expect(() => run(project, [{ op: 'comp.add', args: { id: 'cmp_a', name: 'Dup' } }])).toThrow(/already used/);
  });

  it('places a comp on a video track and edits the clip with the usual ops', () => {
    let project = withComp();
    project = run(project, [
      { op: 'clip.add', args: { id: 'clp_root', trackId: 'trk_v1', compId: 'cmp_a', start: 1, duration: 2 } },
    ]);
    const root = project.tracks[0]!.clips[0]!;
    expect(root).toMatchObject({ id: 'clp_root', compId: 'cmp_a', assetId: null, start: 1, duration: 2, in: 0 });
    project = run(project, [{ op: 'clip.update', args: { clipId: 'clp_root', opacity: 0.5, grade: { exposure: 0.3 } } }]);
    expect(project.tracks[0]!.clips[0]!.opacity).toBe(0.5);
    expect(project.tracks[0]!.clips[0]!.grade.exposure).toBe(0.3);
    project = run(project, [{ op: 'clip.trim', args: { clipId: 'clp_root', duration: 1.5 } }]);
    expect(project.tracks[0]!.clips[0]!.duration).toBe(1.5);
    project = run(project, [{ op: 'clip.split', args: { clipId: 'clp_root', at: 1.75 } }]);
    expect(project.tracks[0]!.clips).toHaveLength(2);
    const tail = project.tracks[0]!.clips.find((clip) => clip.start === 1.75)!;
    expect(tail.compId).toBe('cmp_a');
    expect(tail.in).toBe(0.75);
    project = run(project, [{ op: 'clip.duplicate', args: { clipId: 'clp_root', start: 4 } }]);
    expect(project.tracks[0]!.clips.filter((clip) => clip.compId === 'cmp_a')).toHaveLength(3);
  });

  it('edits clips and tracks inside a comp with the existing ops', () => {
    let project = withComp();
    const comp = project.compositions[0]!;
    const videoTrack = comp.tracks[0]!.id;
    project = run(project, [
      { op: 'track.add', args: { id: 'trk_comp_extra', kind: 'video', name: 'Overlay', comp: 'cmp_a' } },
      { op: 'clip.add', args: { id: 'clp_in2', trackId: 'trk_comp_extra', assetId: 'ast_v', start: 1, duration: 1 } },
    ]);
    expect(project.compositions[0]!.tracks.map((track) => track.id)).toContain('trk_comp_extra');
    project = run(project, [{ op: 'track.update', args: { trackId: 'trk_comp_extra', name: 'Top', index: 0 } }]);
    expect(project.compositions[0]!.tracks[0]).toMatchObject({ id: 'trk_comp_extra', name: 'Top' });
    project = run(project, [{ op: 'clip.move', args: { clipId: 'clp_in2', start: 2, toTrackId: videoTrack } }]);
    expect(project.compositions[0]!.tracks[0]!.clips).toHaveLength(0);
    expect(project.compositions[0]!.tracks[1]!.clips.map((clip) => clip.id)).toContain('clp_in2');
    project = run(project, [{ op: 'clip.trim', args: { clipId: 'clp_in', duration: 1.5 } }]);
    expect(project.compositions[0]!.tracks[1]!.clips.find((clip) => clip.id === 'clp_in')!.duration).toBe(1.5);
    project = run(project, [{ op: 'clip.slip', args: { clipId: 'clp_in', by: 0.5 } }]);
    expect(project.compositions[0]!.tracks[1]!.clips.find((clip) => clip.id === 'clp_in')!.in).toBe(0.5);
    project = run(project, [{ op: 'clip.remove', args: { clipId: 'clp_in2' } }]);
    expect(project.compositions[0]!.tracks[1]!.clips.map((clip) => clip.id)).toEqual(['clp_in']);
    project = run(project, [{ op: 'track.remove', args: { trackId: 'trk_comp_extra' } }]);
    expect(project.compositions[0]!.tracks.map((track) => track.id)).not.toContain('trk_comp_extra');
  });

  it('refuses a clip id already used inside a comp', () => {
    const project = withComp();
    expect(() =>
      run(project, [{ op: 'clip.add', args: { id: 'clp_in', trackId: 'trk_v1', assetId: 'ast_v', start: 0, duration: 1 } }]),
    ).toThrow(/already used/);
  });

  it('refuses a comp clip that is too long, unknown, mixed with an asset or on the wrong track', () => {
    const project = withComp();
    expect(() =>
      run(project, [{ op: 'clip.add', args: { id: 'clp_long', trackId: 'trk_v1', compId: 'cmp_a', start: 0, duration: 3 } }]),
    ).toThrow(/only 2s long/);
    expect(() =>
      run(project, [{ op: 'clip.add', args: { id: 'clp_speed', trackId: 'trk_v1', compId: 'cmp_a', start: 0, duration: 1.5, speed: 2 } }]),
    ).toThrow(/only 2s long/);
    expect(() =>
      run(project, [{ op: 'clip.add', args: { id: 'clp_unknown', trackId: 'trk_v1', compId: 'cmp_missing', start: 0, duration: 1 } }]),
    ).toThrow(/No composition cmp_missing/);
    expect(() =>
      run(project, [
        { op: 'clip.add', args: { id: 'clp_both', trackId: 'trk_v1', compId: 'cmp_a', assetId: 'ast_v', start: 0, duration: 1 } },
      ]),
    ).toThrow(/either an asset or a composition/);
    expect(() =>
      run(project, [{ op: 'clip.add', args: { id: 'clp_audio', trackId: 'trk_a1', compId: 'cmp_a', start: 0, duration: 1 } }]),
    ).toThrow(/only sit on a video track/);
    expect(() =>
      run(project, [{ op: 'clip.add', args: { id: 'clp_adj', trackId: 'trk_v1', compId: 'cmp_a', adjustment: true, start: 0, duration: 1 } }]),
    ).toThrow(/adjustment layer has no composition/);
  });

  it('refuses a cycle and nesting deeper than 4', () => {
    let project = withComp();
    const compTrack = project.compositions[0]!.tracks[0]!.id;
    expect(() =>
      run(project, [{ op: 'clip.add', args: { id: 'clp_self', trackId: compTrack, compId: 'cmp_a', start: 0, duration: 1 } }]),
    ).toThrow(/cycle/);

    /* Build cmp_b holding cmp_a, cmp_c holding cmp_b, cmp_d holding cmp_c: depth 4. */
    project = run(project, [{ op: 'comp.add', args: { id: 'cmp_b', name: 'B' } }]);
    project = run(project, [
      { op: 'clip.add', args: { id: 'clp_b', trackId: project.compositions[1]!.tracks[0]!.id, compId: 'cmp_a', start: 0, duration: 2 } },
    ]);
    project = run(project, [{ op: 'comp.add', args: { id: 'cmp_c', name: 'C' } }]);
    project = run(project, [
      { op: 'clip.add', args: { id: 'clp_c', trackId: project.compositions[2]!.tracks[0]!.id, compId: 'cmp_b', start: 0, duration: 2 } },
    ]);
    project = run(project, [{ op: 'comp.add', args: { id: 'cmp_d', name: 'D' } }]);
    project = run(project, [
      { op: 'clip.add', args: { id: 'clp_d', trackId: project.compositions[3]!.tracks[0]!.id, compId: 'cmp_c', start: 0, duration: 2 } },
    ]);
    /* Putting cmp_d inside a new comp would be depth 5. */
    project = run(project, [{ op: 'comp.add', args: { id: 'cmp_e', name: 'E' } }]);
    expect(() =>
      run(project, [
        { op: 'clip.add', args: { id: 'clp_e', trackId: project.compositions[4]!.tracks[0]!.id, compId: 'cmp_d', start: 0, duration: 2 } },
      ]),
    ).toThrow(/nest 5 levels deep/);
    /* Putting a new comp inside cmp_a (three comps above it) is also depth 5. */
    project = run(project, [{ op: 'comp.add', args: { id: 'cmp_f', name: 'F' } }]);
    project = run(project, [
      { op: 'clip.add', args: { id: 'clp_f', trackId: project.compositions[5]!.tracks[0]!.id, assetId: 'ast_v', start: 0, duration: 1 } },
    ]);
    expect(() =>
      run(project, [
        { op: 'clip.add', args: { id: 'clp_f_in_a', trackId: compTrack, compId: 'cmp_f', start: 0, duration: 1 } },
      ]),
    ).toThrow(/nest 5 levels deep/);
    /* A cycle through two comps is refused too. */
    expect(() =>
      run(project, [
        { op: 'clip.add', args: { id: 'clp_cycle', trackId: project.compositions[0]!.tracks[0]!.id, compId: 'cmp_b', start: 0, duration: 2 } },
      ]),
    ).toThrow(/cycle/);
  });

  it('comp.remove refuses while used and force removes the clips that play it', () => {
    let project = withComp();
    project = run(project, [
      { op: 'clip.add', args: { id: 'clp_root', trackId: 'trk_v1', compId: 'cmp_a', start: 0, duration: 2 } },
    ]);
    expect(() => run(project, [{ op: 'comp.remove', args: { comp: 'cmp_a' } }])).toThrowError(
      expect.objectContaining({ code: 'COMP_IN_USE' }),
    );
    const forced = run(project, [{ op: 'comp.remove', args: { comp: 'cmp_a', force: true } }]);
    expect(forced.compositions).toEqual([]);
    expect(forced.tracks[0]!.clips).toEqual([]);
    expect(() => run(project, [{ op: 'comp.remove', args: { comp: 'cmp_missing' } }])).toThrowError(
      expect.objectContaining({ code: 'COMP_NOT_FOUND' }),
    );
  });

  it('timeline.clear clears the root timeline only and keeps compositions', () => {
    let project = withComp();
    project = run(project, [
      { op: 'clip.add', args: { id: 'clp_root', trackId: 'trk_v1', compId: 'cmp_a', start: 0, duration: 2 } },
    ]);
    const cleared = run(project, [{ op: 'timeline.clear', args: {} }]);
    expect(cleared.tracks).toEqual([]);
    expect(cleared.compositions).toHaveLength(1);
    expect(cleared.compositions[0]!.tracks[0]!.clips).toHaveLength(1);
  });

  it('asset.remove scans comp clips and force removes them', () => {
    const project = withComp();
    expect(() => run(project, [{ op: 'asset.remove', args: { assetId: 'ast_v' } }])).toThrowError(
      expect.objectContaining({ code: 'ASSET_IN_USE' }),
    );
    const forced = run(project, [{ op: 'asset.remove', args: { assetId: 'ast_v', force: true } }]);
    expect(forced.assets.map((asset) => asset.id)).toEqual(['ast_a']);
    expect(forced.compositions[0]!.tracks[0]!.clips).toEqual([]);
  });

  it('clip.update compId switches a clip to a comp and clears its asset', () => {
    let project = withComp();
    project = run(project, [
      { op: 'clip.add', args: { id: 'clp_media', trackId: 'trk_v1', assetId: 'ast_v', start: 0, duration: 2 } },
    ]);
    project = run(project, [{ op: 'clip.update', args: { clipId: 'clp_media', compId: 'cmp_a' } }]);
    expect(project.tracks[0]!.clips[0]).toMatchObject({ compId: 'cmp_a', assetId: null });
    project = run(project, [{ op: 'clip.update', args: { clipId: 'clp_media', compId: null } }]);
    expect(project.tracks[0]!.clips[0]).toMatchObject({ compId: null, assetId: null });
  });

  it('merges compositions three-way by id and reports conflicts', () => {
    const base = withComp();
    const ours = run(base, [{ op: 'comp.update', args: { comp: 'cmp_a', name: 'Ours' } }]);
    const theirs = run(base, [{ op: 'comp.update', args: { comp: 'cmp_a', name: 'Theirs' } }]);
    const merged = mergeProjects(base, ours, theirs);
    expect(merged.project.compositions[0]!.name).toBe('Ours');
    expect(merged.conflicts).toEqual([{ path: 'compositions/cmp_a/name', kind: 'both-modified', winner: 'ours' }]);
    const added = run(base, [{ op: 'comp.add', args: { id: 'cmp_b', name: 'B' } }]);
    const both = mergeProjects(base, ours, added);
    expect(both.project.compositions.map((comp) => comp.id)).toEqual(['cmp_a', 'cmp_b']);
    expect(both.conflicts).toEqual([]);
  });
});
