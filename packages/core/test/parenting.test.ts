import { describe, expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { applyBatch, mergeProjects, type Author, type OpInvocation } from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };

function fixture(): Project {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_parent1234',
    name: 'Parent demo',
    width: 320,
    height: 180,
    fps: 10,
    background: '#0F1F1B',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      { id: 'ast_v', kind: 'video', path: 'assets/v.mp4', duration: 10, width: 320, height: 180, hasAudio: true },
      { id: 'ast_i', kind: 'image', path: 'assets/i.png', duration: null, width: 320, height: 180, hasAudio: false },
      { id: 'ast_a', kind: 'audio', path: 'assets/a.m4a', duration: 10, width: null, height: null, hasAudio: true },
    ],
    tracks: [
      { id: 'trk_v1', kind: 'video', clips: [] },
      { id: 'trk_v2', kind: 'video', clips: [] },
      { id: 'trk_a1', kind: 'audio', clips: [] },
      { id: 'trk_c1', kind: 'caption', clips: [] },
    ],
  });
}

function run(project: Project, ops: OpInvocation[]): Project {
  return applyBatch(project, { author: A, ops }).project;
}

function clipOf(project: Project, id: string) {
  return [...project.tracks, ...project.compositions.flatMap((comp) => comp.tracks)]
    .flatMap((track) => track.clips)
    .find((clip) => clip.id === id)!;
}

function rig(): Project {
  return run(fixture(), [
    { op: 'clip.add', args: { id: 'clp_null', trackId: 'trk_v1', nullObject: true, start: 0, duration: 4, x: 0.4, y: 0.5 } },
    { op: 'clip.add', args: { id: 'clp_a', trackId: 'trk_v2', assetId: 'ast_v', start: 0, duration: 4, parentId: 'clp_null' } },
    { op: 'clip.add', args: { id: 'clp_b', trackId: 'trk_v2', assetId: 'ast_i', start: 0, duration: 4, parentId: 'clp_a' } },
  ]);
}

describe('parenting ops', () => {
  it('clip.add creates a null object and parented clips; clip.update sets, changes and clears the parent', () => {
    let project = rig();
    const nullClip = clipOf(project, 'clp_null');
    expect(nullClip.nullObject).toBe(true);
    expect(nullClip.assetId).toBeNull();
    expect(nullClip.x).toBe(0.4);
    expect(clipOf(project, 'clp_a').parentId).toBe('clp_null');
    expect(clipOf(project, 'clp_b').parentId).toBe('clp_a');

    project = run(project, [{ op: 'clip.update', args: { clipId: 'clp_b', parentId: null } }]);
    expect(clipOf(project, 'clp_b').parentId).toBeNull();
    project = run(project, [{ op: 'clip.update', args: { clipId: 'clp_b', parentId: 'clp_null' } }]);
    expect(clipOf(project, 'clp_b').parentId).toBe('clp_null');

    /* An empty clip can become a null object and turn back into an inert empty clip. */
    let empty = run(fixture(), [{ op: 'clip.add', args: { id: 'clp_empty', trackId: 'trk_v1', start: 0, duration: 2 } }]);
    empty = run(empty, [{ op: 'clip.update', args: { clipId: 'clp_empty', nullObject: true } }]);
    expect(clipOf(empty, 'clp_empty').nullObject).toBe(true);
    empty = run(empty, [{ op: 'clip.update', args: { clipId: 'clp_empty', nullObject: false } }]);
    expect(clipOf(empty, 'clp_empty').nullObject).toBe(false);
  });

  it('refuses bad parents: self, missing, cycles, depth, text, adjustment, audio track and cross-container', () => {
    const project = rig();
    const refuse = (ops: OpInvocation[], pattern: RegExp) => {
      expect(() => run(project, ops)).toThrow(pattern);
    };
    refuse([{ op: 'clip.update', args: { clipId: 'clp_a', parentId: 'clp_a' } }], /cannot be its own parent/);
    refuse([{ op: 'clip.update', args: { clipId: 'clp_a', parentId: 'clp_nope' } }], /not found/);
    refuse([{ op: 'clip.update', args: { clipId: 'clp_null', parentId: 'clp_b' } }], /cycle/);
    refuse([{ op: 'clip.add', args: { id: 'clp_txt', trackId: 'trk_v1', text: { value: 'Hi' }, start: 0, duration: 1, parentId: 'clp_null' } }], /text layers keep their own animation/);
    refuse([{ op: 'clip.add', args: { id: 'clp_adj', trackId: 'trk_v1', adjustment: true, start: 0, duration: 1, parentId: 'clp_null' } }], /adjustment layer has no transform/);
    refuse([{ op: 'clip.add', args: { id: 'clp_aud', trackId: 'trk_a1', assetId: 'ast_a', start: 0, duration: 1, parentId: 'clp_null' } }], /video track/);
    refuse([{ op: 'clip.add', args: { id: 'clp_badnull', trackId: 'trk_v1', nullObject: true, assetId: 'ast_v', start: 0, duration: 1 } }], /has no media/);
    refuse([{ op: 'clip.update', args: { clipId: 'clp_a', nullObject: true } }], /has no media/);

    let withText = run(project, [{ op: 'clip.add', args: { id: 'clp_txt', trackId: 'trk_v1', text: { value: 'Hi' }, start: 0, duration: 1 } }]);
    expect(() => run(withText, [{ op: 'clip.update', args: { clipId: 'clp_a', parentId: 'clp_txt' } }])).toThrow(/text layers cannot be parents/);
    let withAdj = run(project, [{ op: 'clip.add', args: { id: 'clp_adj', trackId: 'trk_v1', adjustment: true, start: 0, duration: 1 } }]);
    expect(() => run(withAdj, [{ op: 'clip.update', args: { clipId: 'clp_a', parentId: 'clp_adj' } }])).toThrow(/adjustment layers have no transform/);

    /* A parent cannot stop being a picture, composition or null object clip. */
    expect(() => run(project, [{ op: 'clip.update', args: { clipId: 'clp_a', adjustment: true } }])).toThrow(/adjustment layer has no media/);
    expect(() => run(project, [{ op: 'clip.update', args: { clipId: 'clp_a', nullObject: true } }])).toThrow(/has no media/);

    /* Chains cap at 8 parents. */
    let deep = project;
    for (let i = 0; i < 6; i += 1) {
      deep = run(deep, [{ op: 'clip.add', args: { id: `clp_d${i}`, trackId: 'trk_v1', nullObject: true, start: 0, duration: 4, parentId: i === 0 ? 'clp_b' : `clp_d${i - 1}` } }]);
    }
    expect(() =>
      run(deep, [{ op: 'clip.add', args: { id: 'clp_d6', trackId: 'trk_v1', nullObject: true, start: 0, duration: 4, parentId: 'clp_d5' } }]),
    ).toThrow(/deeper than 8 levels/);

    /* A composition is its own container: a root clip cannot parent to a comp clip and vice versa. */
    let withComp = run(project, [{ op: 'comp.add', args: { id: 'cmp_a', name: 'A' } }]);
    const compTrack = withComp.compositions[0]!.tracks[0]!.id;
    withComp = run(withComp, [
      { op: 'clip.add', args: { id: 'clp_in', trackId: compTrack, assetId: 'ast_v', start: 0, duration: 4 } },
    ]);
    expect(() => run(withComp, [{ op: 'clip.update', args: { clipId: 'clp_in', parentId: 'clp_null' } }])).toThrow(/not found/);
    expect(() => run(withComp, [{ op: 'clip.update', args: { clipId: 'clp_a', parentId: 'clp_in' } }])).toThrow(/not found/);
    /* Moving a parent or a child between the film and a composition is refused. */
    expect(() => run(withComp, [{ op: 'clip.move', args: { clipId: 'clp_null', start: 0, toTrackId: compTrack } }])).toThrow(/parent of 1 clip/);
    expect(() => run(withComp, [{ op: 'clip.move', args: { clipId: 'clp_a', start: 0, toTrackId: compTrack } }])).toThrow(/has a parent/);
  });

  it('clip.remove clears children parents; track.remove force clears them too', () => {
    let project = rig();
    const removed = run(project, [{ op: 'clip.remove', args: { clipId: 'clp_null' } }]);
    expect(clipOf(removed, 'clp_a').parentId).toBeNull();
    expect(clipOf(removed, 'clp_b').parentId).toBe('clp_a');

    const trackRemoved = run(project, [{ op: 'track.remove', args: { trackId: 'trk_v1', force: true } }]);
    expect(clipOf(trackRemoved, 'clp_a').parentId).toBeNull();
    expect(clipOf(trackRemoved, 'clp_b').parentId).toBe('clp_a');
  });

  it('clip.split keeps children on the first half and clip.duplicate keeps the parent', () => {
    const project = rig();
    const split = run(project, [{ op: 'clip.split', args: { clipId: 'clp_null', at: 2 } }]);
    const nulls = split.tracks[0]!.clips;
    expect(nulls).toHaveLength(2);
    expect(nulls[0]!.id).toBe('clp_null');
    expect(nulls[1]!.nullObject).toBe(true);
    expect(clipOf(split, 'clp_a').parentId).toBe('clp_null');
    expect(clipOf(split, 'clp_b').parentId).toBe('clp_a');

    const dup = run(project, [{ op: 'clip.duplicate', args: { clipId: 'clp_a' } }]);
    const copies = dup.tracks[1]!.clips.filter((clip) => clip.id !== 'clp_a' && clip.id !== 'clp_b');
    expect(copies).toHaveLength(1);
    expect(copies[0]!.parentId).toBe('clp_null');
    expect(copies[0]!.start).toBe(4);
  });

  it('mergeProjects merges parentId and nullObject', () => {
    const base = rig();
    const ours = run(base, [{ op: 'clip.update', args: { clipId: 'clp_b', parentId: 'clp_null' } }]);
    const theirs = run(base, [{ op: 'clip.update', args: { clipId: 'clp_b', x: 0.7 } }]);
    const merged = mergeProjects(base, ours, theirs);
    expect(merged.conflicts).toEqual([]);
    expect(clipOf(merged.project, 'clp_b').parentId).toBe('clp_null');
    expect(clipOf(merged.project, 'clp_b').x).toBe(0.7);
    expect(clipOf(merged.project, 'clp_null').nullObject).toBe(true);
  });
});
