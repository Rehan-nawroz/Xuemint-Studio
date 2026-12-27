import { describe, expect, it } from 'vitest';
import { MAX_GROUPS, parseProject, type Project } from '@xuemint/schema';
import { applyBatch, mergeProjects, type Author, type OpInvocation } from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };

function fixture(): Project {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_group1234',
    name: 'Group demo',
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
    { op: 'clip.add', args: { id: 'clp_a', trackId: 'trk_v1', assetId: 'ast_v', start: 0, duration: 4 } },
    { op: 'clip.add', args: { id: 'clp_b', trackId: 'trk_v2', assetId: 'ast_i', start: 1, duration: 2 } },
    { op: 'clip.add', args: { id: 'clp_null', trackId: 'trk_v2', nullObject: true, start: 0, duration: 3 } },
  ]);
}

describe('layer group ops', () => {
  it('group.add creates a group with clips, clip.add/update join and leave, group.assign moves clips', () => {
    let project = run(rig(), [
      { op: 'group.add', args: { id: 'grp_rig', name: 'Rig', clipIds: ['clp_a', 'clp_null'] } },
    ]);
    expect(project.groups).toHaveLength(1);
    expect(project.groups[0]!.id).toBe('grp_rig');
    expect(project.groups[0]!.name).toBe('Rig');
    expect(clipOf(project, 'clp_a').groupId).toBe('grp_rig');
    expect(clipOf(project, 'clp_null').groupId).toBe('grp_rig');
    expect(clipOf(project, 'clp_b').groupId).toBeNull();

    project = run(project, [{ op: 'clip.update', args: { clipId: 'clp_b', groupId: 'grp_rig' } }]);
    expect(clipOf(project, 'clp_b').groupId).toBe('grp_rig');
    project = run(project, [{ op: 'clip.update', args: { clipId: 'clp_b', groupId: null } }]);
    expect(clipOf(project, 'clp_b').groupId).toBeNull();

    project = run(project, [{ op: 'group.assign', args: { groupId: 'grp_rig', clipIds: ['clp_b'] } }]);
    expect(clipOf(project, 'clp_b').groupId).toBe('grp_rig');
    project = run(project, [{ op: 'group.assign', args: { groupId: null, clipIds: ['clp_b', 'clp_a'] } }]);
    expect(clipOf(project, 'clp_b').groupId).toBeNull();
    expect(clipOf(project, 'clp_a').groupId).toBeNull();

    /* clip.add can join a group straight away; duplicate and split keep the membership. */
    project = run(project, [
      { op: 'clip.add', args: { id: 'clp_c', trackId: 'trk_v1', assetId: 'ast_v', start: 5, duration: 2, groupId: 'grp_rig' } },
      { op: 'clip.duplicate', args: { clipId: 'clp_c', start: 7 } },
    ]);
    expect(clipOf(project, 'clp_c').groupId).toBe('grp_rig');
    const copy = project.tracks[0]!.clips.find((clip) => clip.id !== 'clp_c' && clip.groupId === 'grp_rig')!;
    expect(copy.groupId).toBe('grp_rig');
    project = run(project, [{ op: 'clip.split', args: { clipId: 'clp_c', at: 6 } }]);
    const halves = project.tracks[0]!.clips.filter((clip) => clip.groupId === 'grp_rig' && clip.id !== copy.id);
    expect(halves).toHaveLength(2);
    expect(halves.every((clip) => clip.groupId === 'grp_rig')).toBe(true);
  });

  it('group.update changes name, collapse, transform, effect and keyframes; group.remove clears members', () => {
    let project = run(rig(), [{ op: 'group.add', args: { id: 'grp_rig', name: 'Rig', clipIds: ['clp_a'] } }]);
    project = run(project, [
      {
        op: 'group.update',
        args: {
          groupId: 'grp_rig',
          name: 'Hero rig',
          collapsed: true,
          x: 0.3,
          y: 0.4,
          scale: 1.5,
          rotation: 15,
          opacity: 0.5,
          motion: 'pan-right',
          motionStrength: 0.5,
          look: 'warm',
          lookStrength: 0.8,
          brightness: 0.1,
          contrast: 0.2,
          saturation: -0.3,
          temperature: 0.4,
          invert: 0.25,
          grade: { exposure: 0.5, effects: { vignette: 0.3 } },
          effects: [{ id: 'bloom', strength: 0.6 }],
          selective: { target: '#ff0000', amount: 0.5 },
          keyframes: { x: [{ at: 0, value: 0.3 }, { at: 2, value: 0.7 }] },
        },
      },
    ]);
    const group = project.groups[0]!;
    expect(group.name).toBe('Hero rig');
    expect(group.collapsed).toBe(true);
    expect(group.x).toBe(0.3);
    expect(group.y).toBe(0.4);
    expect(group.scale).toBe(1.5);
    expect(group.rotation).toBe(15);
    expect(group.opacity).toBe(0.5);
    expect(group.motion).toBe('pan-right');
    expect(group.motionStrength).toBe(0.5);
    expect(group.look).toBe('warm');
    expect(group.lookStrength).toBe(0.8);
    expect(group.brightness).toBe(0.1);
    expect(group.contrast).toBe(0.2);
    expect(group.saturation).toBe(-0.3);
    expect(group.temperature).toBe(0.4);
    expect(group.invert).toBe(0.25);
    expect(group.grade.exposure).toBe(0.5);
    expect(group.grade.effects.vignette).toBe(0.3);
    expect(group.effects).toEqual([{ id: 'bloom', strength: 0.6 }]);
    expect(group.selective?.target).toBe('#ff0000');
    expect(group.keyframes.x).toHaveLength(2);

    /* A partial grade merges section by section; null resets it; {} clears keyframes. */
    project = run(project, [{ op: 'group.update', args: { groupId: 'grp_rig', grade: { highlights: -0.2 } } }]);
    expect(project.groups[0]!.grade.exposure).toBe(0.5);
    expect(project.groups[0]!.grade.highlights).toBe(-0.2);
    project = run(project, [{ op: 'group.update', args: { groupId: 'grp_rig', grade: null, keyframes: {} } }]);
    expect(project.groups[0]!.grade.exposure).toBe(0);
    expect(project.groups[0]!.keyframes).toEqual({});

    project = run(project, [{ op: 'group.remove', args: { groupId: 'grp_rig' } }]);
    expect(project.groups).toEqual([]);
    expect(clipOf(project, 'clp_a').groupId).toBeNull();
    expect(clipOf(project, 'clp_a').assetId).toBe('ast_v');
  });

  it('refuses bad memberships: unknown group, text, adjustment, audio track, comp-internal and cross-container moves', () => {
    const project = run(rig(), [
      { op: 'group.add', args: { id: 'grp_rig', name: 'Rig' } },
      { op: 'comp.add', args: { id: 'cmp_a', name: 'Comp' } },
      { op: 'clip.add', args: { id: 'clp_in', trackId: 'trk_c1', text: { value: 'Hi' }, start: 0, duration: 1 } },
    ]);
    const comp = project.compositions[0]!;
    const compVideo = comp.tracks.find((track) => track.kind === 'video')!.id;
    const withCompClip = run(project, [{ op: 'clip.add', args: { id: 'clp_comp', trackId: compVideo, assetId: 'ast_v', start: 0, duration: 1 } }]);
    const refuse = (base: Project, ops: OpInvocation[], pattern: RegExp) => {
      expect(() => run(base, ops)).toThrow(pattern);
    };
    refuse(project, [{ op: 'clip.update', args: { clipId: 'clp_a', groupId: 'grp_nope' } }], /was not found/);
    refuse(project, [{ op: 'clip.update', args: { clipId: 'clp_in', groupId: 'grp_rig' } }], /text layer|video track/);
    refuse(project, [{ op: 'clip.add', args: { id: 'clp_adj', trackId: 'trk_v1', adjustment: true, start: 0, duration: 1, groupId: 'grp_rig' } }], /adjustment layer/);
    refuse(project, [{ op: 'clip.add', args: { id: 'clp_au', trackId: 'trk_a1', assetId: 'ast_a', start: 0, duration: 1, groupId: 'grp_rig' } }], /video track/);
    refuse(project, [{ op: 'clip.add', args: { id: 'clp_empty', trackId: 'trk_v1', start: 0, duration: 1, groupId: 'grp_rig' } }], /has no transform to group/);
    refuse(withCompClip, [{ op: 'clip.update', args: { clipId: 'clp_comp', groupId: 'grp_rig' } }], /inside a composition/);
    refuse(project, [{ op: 'group.add', args: { id: 'grp_rig', name: 'Again' } }], /already used/);
    refuse(project, [{ op: 'group.update', args: { groupId: 'grp_nope', name: 'x' } }], /was not found/);
    refuse(project, [{ op: 'group.update', args: { groupId: 'grp_rig', motion: 'warp' } }], /invalid arguments|Invalid layer group/);
    refuse(project, [{ op: 'group.update', args: { groupId: 'grp_rig', keyframes: { x: [{ at: 0, value: 5 }] } } }], /outside 0..1/);
    refuse(project, [{ op: 'group.remove', args: { groupId: 'grp_nope' } }], /was not found/);
    refuse(project, [{ op: 'group.assign', args: { groupId: 'grp_rig', clipIds: ['clp_in'] } }], /text layer|video track/);
    refuse(project, [{ op: 'group.assign', args: { groupId: 'grp_rig', clipIds: ['clp_nope'] } }], /No clip/);

    /* A grouped clip cannot move into a composition; an ungrouped one can. */
    const grouped = run(project, [{ op: 'clip.update', args: { clipId: 'clp_a', groupId: 'grp_rig' } }]);
    refuse(grouped, [{ op: 'clip.move', args: { clipId: 'clp_a', start: 0, toTrackId: compVideo } }], /layer group/);
    const moved = run(project, [{ op: 'clip.move', args: { clipId: 'clp_a', start: 0, toTrackId: compVideo } }]);
    expect(moved.compositions[0]!.tracks.find((track) => track.id === compVideo)!.clips.some((clip) => clip.id === 'clp_a')).toBe(true);

    /* Too many groups. */
    const many: OpInvocation[] = Array.from({ length: MAX_GROUPS + 1 }, (_, i) => ({ op: 'group.add', args: { id: `grp_${i}`, name: `G${i}` } }));
    expect(() => run(project, many)).toThrow(/at most 32 layer groups/);
  });

  it('timeline.clear clears groups, track.remove force drops grouped clips, and merge keeps groups and groupId', () => {
    let project = run(rig(), [
      { op: 'group.add', args: { id: 'grp_rig', name: 'Rig', clipIds: ['clp_a', 'clp_b'] } },
      { op: 'group.update', args: { groupId: 'grp_rig', x: 0.25 } },
    ]);
    const cleared = run(project, [{ op: 'timeline.clear', args: {} }]);
    expect(cleared.groups).toEqual([]);
    expect(cleared.tracks).toEqual([]);
    const kept = run(project, [{ op: 'timeline.clear', args: { keepTracks: true } }]);
    expect(kept.groups).toEqual([]);
    expect(kept.tracks.every((track) => track.clips.length === 0)).toBe(true);
    const removed = run(project, [{ op: 'track.remove', args: { trackId: 'trk_v1', force: true } }]);
    expect(removed.groups).toHaveLength(1);
    expect(removed.tracks.some((track) => track.id === 'trk_v1')).toBe(false);

    /* Merge: ours changes the group transform, theirs adds a member and renames the group. */
    const base = project;
    const ours = run(base, [{ op: 'group.update', args: { groupId: 'grp_rig', x: 0.6 } }]);
    const theirs = run(base, [
      { op: 'group.update', args: { groupId: 'grp_rig', name: 'Theirs', collapsed: true } },
      { op: 'clip.update', args: { clipId: 'clp_null', groupId: 'grp_rig' } },
    ]);
    const merged = mergeProjects(base, ours, theirs);
    expect(merged.conflicts).toEqual([]);
    expect(merged.project.groups[0]!.x).toBe(0.6);
    expect(merged.project.groups[0]!.name).toBe('Theirs');
    expect(merged.project.groups[0]!.collapsed).toBe(true);
    expect(clipOf(merged.project, 'clp_null').groupId).toBe('grp_rig');
    /* Both sides changing the same group field is a conflict that keeps ours. */
    const clash = mergeProjects(base, ours, run(base, [{ op: 'group.update', args: { groupId: 'grp_rig', x: 0.9 } }]));
    expect(clash.conflicts.some((conflict) => conflict.path === 'groups/grp_rig/x')).toBe(true);
    expect(clash.project.groups[0]!.x).toBe(0.6);
  });
});
