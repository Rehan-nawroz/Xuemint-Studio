import { describe, expect, it } from 'vitest';
import { MAX_LINKS, parseProject, type Project } from '@xuemint/schema';
import { applyBatch, mergeProjects, type Author, type OpInvocation } from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };

function fixture(): Project {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_link1234',
    name: 'Link demo',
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

function rig(): Project {
  return run(fixture(), [
    { op: 'clip.add', args: { id: 'clp_a', trackId: 'trk_v1', assetId: 'ast_v', start: 0, duration: 4 } },
    { op: 'clip.add', args: { id: 'clp_b', trackId: 'trk_v2', assetId: 'ast_i', start: 1, duration: 2 } },
    { op: 'clip.add', args: { id: 'clp_s', trackId: 'trk_a1', assetId: 'ast_a', start: 0, duration: 4 } },
    { op: 'group.add', args: { id: 'grp_rig', name: 'Rig', clipIds: ['clp_a'] } },
  ]);
}

describe('property link ops', () => {
  it('link.add mints an id, fills defaults, link.update changes fields and link.remove drops it', () => {
    let project = run(rig(), [
      { op: 'link.add', args: { target: { kind: 'clip', clipId: 'clp_a', property: 'x' }, source: { kind: 'wiggle' } } },
    ]);
    expect(project.links).toHaveLength(1);
    const added = project.links[0]!;
    expect(added.id).toMatch(/^lnk_[0-9a-z]{8}$/);
    expect(added.source).toEqual({ kind: 'wiggle', frequency: 2, amplitude: 0.05, seed: 1, octaves: 1 });
    expect(added.map).toEqual({ scale: 1, offset: 0, clamp: true });
    expect(added.enabled).toBe(true);

    project = run(project, [
      { op: 'link.add', args: { id: 'lnk_ramp', target: { kind: 'group', groupId: 'grp_rig', property: 'opacity' }, source: { kind: 'ramp', from: 0.2, to: 0.8, start: 0, end: 2 } } },
    ]);
    expect(project.links.map((link) => link.id)).toEqual([added.id, 'lnk_ramp']);

    project = run(project, [
      { op: 'link.update', args: { linkId: 'lnk_ramp', source: { kind: 'oscillate', frequency: 3, amplitude: 0.1 }, map: { scale: 2, offset: 0.1 }, enabled: false } },
    ]);
    const updated = project.links.find((link) => link.id === 'lnk_ramp')!;
    expect(updated.source).toEqual({ kind: 'oscillate', frequency: 3, amplitude: 0.1, phase: 0, waveform: 'sine' });
    expect(updated.map).toEqual({ scale: 2, offset: 0.1, clamp: true });
    expect(updated.enabled).toBe(false);
    expect(updated.target).toEqual({ kind: 'group', groupId: 'grp_rig', property: 'opacity' });

    project = run(project, [{ op: 'link.update', args: { linkId: 'lnk_ramp', enabled: true } }]);
    expect(project.links.find((link) => link.id === 'lnk_ramp')!.enabled).toBe(true);

    project = run(project, [{ op: 'link.remove', args: { linkId: 'lnk_ramp' } }]);
    expect(project.links.map((link) => link.id)).toEqual([added.id]);
    expect(() => run(project, [{ op: 'link.remove', args: { linkId: 'lnk_ramp' } }])).toThrow(/No link lnk_ramp/);
    expect(() => run(project, [{ op: 'link.update', args: { linkId: 'lnk_missing', enabled: false } }])).toThrow(/No link lnk_missing/);
  });

  it('refuses duplicate targets, cycles, missing clips, text/adjustment targets, audio non-volume targets and too many links', () => {
    const base = rig();
    const add = (args: Record<string, unknown>): OpInvocation => ({ op: 'link.add', args });
    expect(() =>
      run(base, [
        add({ id: 'lnk_1', target: { kind: 'clip', clipId: 'clp_a', property: 'x' }, source: { kind: 'wiggle' } }),
        add({ id: 'lnk_2', target: { kind: 'clip', clipId: 'clp_a', property: 'x' }, source: { kind: 'oscillate' } }),
      ]),
    ).toThrow(/already has a link/);
    expect(() =>
      run(base, [add({ id: 'lnk_1', target: { kind: 'clip', clipId: 'clp_a', property: 'x' }, source: { kind: 'clip', clipId: 'clp_a', property: 'x' } })]),
    ).toThrow(/Link cycle/);
    expect(() =>
      run(base, [
        add({ id: 'lnk_1', target: { kind: 'clip', clipId: 'clp_a', property: 'x' }, source: { kind: 'clip', clipId: 'clp_b', property: 'y' } }),
        add({ id: 'lnk_2', target: { kind: 'clip', clipId: 'clp_b', property: 'y' }, source: { kind: 'clip', clipId: 'clp_a', property: 'x' } }),
      ]),
    ).toThrow(/Link cycle/);
    expect(() =>
      run(base, [add({ id: 'lnk_1', target: { kind: 'clip', clipId: 'clp_missing', property: 'x' }, source: { kind: 'wiggle' } })]),
    ).toThrow(/target clip clp_missing was not found/);
    expect(() =>
      run(base, [add({ id: 'lnk_1', target: { kind: 'group', groupId: 'grp_missing', property: 'x' }, source: { kind: 'wiggle' } })]),
    ).toThrow(/target layer group grp_missing was not found/);
    expect(() =>
      run(base, [add({ id: 'lnk_1', target: { kind: 'clip', clipId: 'clp_s', property: 'x' }, source: { kind: 'wiggle' } })]),
    ).toThrow(/audio clips can only link volume/);
    const withVolume = run(base, [add({ id: 'lnk_v', target: { kind: 'clip', clipId: 'clp_s', property: 'volume' }, source: { kind: 'ramp', from: 0.2, to: 0.8 } })]);
    expect(withVolume.links).toHaveLength(1);

    const text = run(base, [{ op: 'clip.add', args: { id: 'clp_t', trackId: 'trk_c1', text: { value: 'Hi' }, start: 0, duration: 2 } }]);
    expect(() => run(text, [add({ id: 'lnk_1', target: { kind: 'clip', clipId: 'clp_t', property: 'x' }, source: { kind: 'wiggle' } })])).toThrow(/caption track/);
    const adj = run(base, [{ op: 'clip.add', args: { id: 'clp_adj', trackId: 'trk_v2', adjustment: true, start: 0, duration: 2 } }]);
    expect(() => run(adj, [add({ id: 'lnk_1', target: { kind: 'clip', clipId: 'clp_adj', property: 'x' }, source: { kind: 'wiggle' } })])).toThrow(/adjustment layer/);

    let many = base;
    for (let index = 0; index < MAX_LINKS; index += 1) {
      many = run(many, [
        add({
          id: `lnk_${index}`,
          target: { kind: 'clip', clipId: 'clp_a', property: index === 0 ? 'x' : 'y' },
          source: { kind: 'ramp', from: 0.5, to: 0.5 },
        }),
      ]);
      if (index === 0) {
        // Only two clip targets exist on clp_a; switch to group targets for the rest.
        many = run(many, [{ op: 'link.remove', args: { linkId: 'lnk_0' } }]);
        many = run(many, [
          add({ id: 'lnk_0', target: { kind: 'group', groupId: 'grp_rig', property: 'x' }, source: { kind: 'ramp', from: 0.5, to: 0.5 } }),
        ]);
      }
      if (index > 0) {
        // Replace the previous link's target with a fresh group so each link has a unique target.
        const groups = Array.from({ length: MAX_LINKS }, (_, g) => ({ id: `grp_${g}` }));
        many = { ...many, groups: [...many.groups, ...groups.filter((group) => !many.groups.some((existing) => existing.id === group.id))] };
        many = run(many, [{ op: 'link.remove', args: { linkId: `lnk_${index}` } }]);
        many = run(many, [
          add({ id: `lnk_${index}`, target: { kind: 'group', groupId: `grp_${index}`, property: 'x' }, source: { kind: 'ramp', from: 0.5, to: 0.5 } }),
        ]);
      }
    }
    expect(many.links).toHaveLength(MAX_LINKS);
    expect(() =>
      run(many, [add({ id: 'lnk_over', target: { kind: 'group', groupId: 'grp_rig', property: 'y' }, source: { kind: 'wiggle' } })]),
    ).toThrow(/at most/);
  });

  it('clears links when their clip, group, track or timeline goes away', () => {
    const linked = run(rig(), [
      { op: 'link.add', args: { id: 'lnk_t', target: { kind: 'clip', clipId: 'clp_a', property: 'x' }, source: { kind: 'wiggle' } } },
      { op: 'link.add', args: { id: 'lnk_s', target: { kind: 'clip', clipId: 'clp_b', property: 'x' }, source: { kind: 'clip', clipId: 'clp_a', property: 'opacity' } } },
      { op: 'link.add', args: { id: 'lnk_g', target: { kind: 'group', groupId: 'grp_rig', property: 'opacity' }, source: { kind: 'ramp', from: 0.5, to: 0.5 } } },
      { op: 'link.add', args: { id: 'lnk_gs', target: { kind: 'clip', clipId: 'clp_b', property: 'y' }, source: { kind: 'group', groupId: 'grp_rig', property: 'opacity' } } },
    ]);
    expect(linked.links).toHaveLength(4);

    const removedClip = run(linked, [{ op: 'clip.remove', args: { clipId: 'clp_a' } }]);
    expect(removedClip.links.map((link) => link.id)).toEqual(['lnk_g', 'lnk_gs']);

    const removedGroup = run(linked, [{ op: 'group.remove', args: { groupId: 'grp_rig' } }]);
    expect(removedGroup.links.map((link) => link.id)).toEqual(['lnk_t', 'lnk_s']);

    const removedTrack = run(linked, [{ op: 'track.remove', args: { trackId: 'trk_v1', force: true } }]);
    expect(removedTrack.links.map((link) => link.id)).toEqual(['lnk_g', 'lnk_gs']);

    const cleared = run(linked, [{ op: 'timeline.clear', args: {} }]);
    expect(cleared.links).toEqual([]);
    expect(cleared.groups).toEqual([]);
  });

  it('refuses moving a linked clip between the film and a composition, and refuses clip changes that break a link', () => {
    const linked = run(rig(), [
      { op: 'link.add', args: { id: 'lnk_t', target: { kind: 'clip', clipId: 'clp_b', property: 'x' }, source: { kind: 'wiggle' } } },
      { op: 'link.add', args: { id: 'lnk_s', target: { kind: 'clip', clipId: 'clp_b', property: 'y' }, source: { kind: 'clip', clipId: 'clp_a', property: 'opacity' } } },
    ]);
    const withComp = run(linked, [{ op: 'comp.add', args: { id: 'cmp_a', name: 'Comp' } }]);
    const compTrack = withComp.compositions[0]!.tracks[0]!.id;
    expect(() => run(withComp, [{ op: 'clip.move', args: { clipId: 'clp_b', start: 1, toTrackId: compTrack } }])).toThrow(/used by 2 link\(s\)/);

    // Turning a linked clip into an adjustment layer breaks its link.
    expect(() => run(linked, [{ op: 'clip.update', args: { clipId: 'clp_b', adjustment: true } }])).toThrow(/adjustment layer/);
    // Moving a linked clip within the film is fine.
    const moved = run(linked, [{ op: 'clip.move', args: { clipId: 'clp_b', start: 2, toTrackId: 'trk_v1' } }]);
    expect(moved.links).toHaveLength(2);
  });

  it('keeps links on the first half of a split, copies none on duplicate, and merges links three-way', () => {
    const linked = run(rig(), [
      { op: 'link.add', args: { id: 'lnk_t', target: { kind: 'clip', clipId: 'clp_a', property: 'x' }, source: { kind: 'wiggle' } } },
    ]);
    const split = run(linked, [{ op: 'clip.split', args: { clipId: 'clp_a', at: 2 } }]);
    expect(split.links.map((link) => link.id)).toEqual(['lnk_t']);
    expect(split.links[0]!.target).toEqual({ kind: 'clip', clipId: 'clp_a', property: 'x' });

    const duplicated = run(linked, [{ op: 'clip.duplicate', args: { clipId: 'clp_a' } }]);
    expect(duplicated.links).toHaveLength(1);
    expect(duplicated.links[0]!.target).toEqual({ kind: 'clip', clipId: 'clp_a', property: 'x' });

    const base = rig();
    const ours = run(base, [{ op: 'link.add', args: { id: 'lnk_ours', target: { kind: 'clip', clipId: 'clp_a', property: 'x' }, source: { kind: 'wiggle' } } }]);
    const theirs = run(base, [{ op: 'link.add', args: { id: 'lnk_theirs', target: { kind: 'clip', clipId: 'clp_b', property: 'y' }, source: { kind: 'oscillate' } } }]);
    const merged = mergeProjects(base, ours, theirs);
    expect(merged.conflicts).toEqual([]);
    expect(merged.project.links.map((link) => link.id)).toEqual(['lnk_ours', 'lnk_theirs']);

    const theirsEdit = run(ours, [{ op: 'link.update', args: { linkId: 'lnk_ours', enabled: false } }]);
    const conflict = mergeProjects(base, ours, theirsEdit);
    expect(conflict.project.links[0]!.enabled).toBe(true);
    expect(conflict.conflicts.some((entry) => entry.path === 'links/lnk_ours')).toBe(true);
  });
});
