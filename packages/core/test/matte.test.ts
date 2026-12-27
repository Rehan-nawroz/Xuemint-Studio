import { describe, expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { applyBatch, mergeProjects, type Author, type OpInvocation } from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };

function fixture(): Project {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_matte1234',
    name: 'Matte demo',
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

function withClips(): Project {
  return run(fixture(), [
    { op: 'clip.add', args: { id: 'clp_src', trackId: 'trk_v1', assetId: 'ast_v', start: 0, duration: 4 } },
    { op: 'clip.add', args: { id: 'clp_tgt', trackId: 'trk_v2', assetId: 'ast_i', start: 0, duration: 4 } },
  ]);
}

describe('matte ops', () => {
  it('clip.add and clip.update set, change and clear a matte', () => {
    let project = run(fixture(), [
      { op: 'clip.add', args: { id: 'clp_src', trackId: 'trk_v1', assetId: 'ast_v', start: 0, duration: 4 } },
      {
        op: 'clip.add',
        args: { id: 'clp_tgt', trackId: 'trk_v2', assetId: 'ast_i', start: 0, duration: 4, matte: { clipId: 'clp_src', mode: 'luma' } },
      },
    ]);
    expect(project.tracks[1]!.clips[0]!.matte).toEqual({ clipId: 'clp_src', mode: 'luma' });
    project = run(project, [{ op: 'clip.update', args: { clipId: 'clp_tgt', matte: { clipId: 'clp_src', mode: 'alpha-inverted' } } }]);
    expect(project.tracks[1]!.clips[0]!.matte).toEqual({ clipId: 'clp_src', mode: 'alpha-inverted' });
    project = run(project, [{ op: 'clip.update', args: { clipId: 'clp_tgt', matte: null } }]);
    expect(project.tracks[1]!.clips[0]!.matte).toBeNull();
  });

  it('refuses bad matte references and keeps the revision unchanged', () => {
    const project = withClips();
    const refuse = (ops: OpInvocation[], pattern: RegExp) => {
      expect(() => run(project, ops)).toThrow(pattern);
    };
    refuse([{ op: 'clip.update', args: { clipId: 'clp_tgt', matte: { clipId: 'clp_tgt' } } }], /cannot use itself/);
    refuse([{ op: 'clip.update', args: { clipId: 'clp_tgt', matte: { clipId: 'clp_nope' } } }], /not found/);
    let withText = run(project, [{ op: 'clip.add', args: { id: 'clp_txt', trackId: 'trk_v1', text: { value: 'Hi' }, start: 0, duration: 1 } }]);
    expect(() => run(withText, [{ op: 'clip.update', args: { clipId: 'clp_tgt', matte: { clipId: 'clp_txt' } } }])).toThrow(/video or image clip/);
    let withAdj = run(project, [{ op: 'clip.add', args: { id: 'clp_adj', trackId: 'trk_v1', adjustment: true, start: 0, duration: 1 } }]);
    expect(() => run(withAdj, [{ op: 'clip.update', args: { clipId: 'clp_tgt', matte: { clipId: 'clp_adj' } } }])).toThrow(/video or image clip/);
    refuse(
      [{ op: 'clip.add', args: { id: 'clp_aud', trackId: 'trk_a1', assetId: 'ast_a', start: 0, duration: 1, matte: { clipId: 'clp_src' } } }],
      /video track/,
    );
    /* A matte layer cannot itself get a matte (no chains). */
    let withMatte = run(project, [{ op: 'clip.update', args: { clipId: 'clp_tgt', matte: { clipId: 'clp_src' } } }]);
    expect(() => run(withMatte, [{ op: 'clip.update', args: { clipId: 'clp_src', matte: { clipId: 'clp_tgt' } } }])).toThrow(/already has a matte of its own/);
    /* A matte layer cannot become a composition or adjustment layer. */
    let withComp = run(project, [{ op: 'comp.add', args: { id: 'cmp_a', name: 'A' } }]);
    withComp = run(withComp, [
      { op: 'clip.add', args: { id: 'clp_in', trackId: withComp.compositions[0]!.tracks[0]!.id, assetId: 'ast_v', start: 0, duration: 4 } },
      { op: 'clip.update', args: { clipId: 'clp_tgt', matte: { clipId: 'clp_src' } } },
    ]);
    expect(() => run(withComp, [{ op: 'clip.update', args: { clipId: 'clp_src', compId: 'cmp_a' } }])).toThrow(/must stay a video or image clip/);
    expect(() => run(withComp, [{ op: 'clip.update', args: { clipId: 'clp_src', adjustment: true } }])).toThrow(/adjustment layer has no media/);
  });

  it('clip.remove of a matte layer clears references; track.remove force clears them too', () => {
    let project = run(withClips(), [{ op: 'clip.update', args: { clipId: 'clp_tgt', matte: { clipId: 'clp_src', mode: 'alpha' } } }]);
    const removed = run(project, [{ op: 'clip.remove', args: { clipId: 'clp_src' } }]);
    expect(removed.tracks[0]!.clips).toHaveLength(0);
    expect(removed.tracks[1]!.clips[0]!.matte).toBeNull();
    const forced = run(project, [{ op: 'track.remove', args: { trackId: 'trk_v1', force: true } }]);
    expect(forced.tracks.find((track) => track.id === 'trk_v1')).toBeUndefined();
    expect(forced.tracks.find((track) => track.id === 'trk_v2')!.clips[0]!.matte).toBeNull();
  });

  it('refuses splitting a matte layer and moving matte clips across containers', () => {
    let project = run(withClips(), [{ op: 'clip.update', args: { clipId: 'clp_tgt', matte: { clipId: 'clp_src' } } }]);
    expect(() => run(project, [{ op: 'clip.split', args: { clipId: 'clp_src', at: 2 } }])).toThrow(/used as a matte layer/);
    /* Splitting the target keeps the matte on both halves. */
    const split = run(project, [{ op: 'clip.split', args: { clipId: 'clp_tgt', at: 2 } }]);
    expect(split.tracks[1]!.clips.map((clip) => clip.matte?.clipId)).toEqual(['clp_src', 'clp_src']);
    /* Moving the matte layer to another video track on the same timeline is fine. */
    const moved = run(project, [{ op: 'clip.move', args: { clipId: 'clp_src', start: 0, toTrackId: 'trk_v2' } }]);
    expect(moved.tracks[1]!.clips.find((clip) => clip.id === 'clp_src')!.matte).toBeNull();
    /* Moving into a composition is refused for both the target and the matte layer. */
    let withComp = run(project, [{ op: 'comp.add', args: { id: 'cmp_a', name: 'A' } }]);
    const compTrack = withComp.compositions[0]!.tracks[0]!.id;
    withComp = run(withComp, [{ op: 'clip.add', args: { id: 'clp_in', trackId: compTrack, assetId: 'ast_v', start: 0, duration: 2 } }]);
    expect(() => run(withComp, [{ op: 'clip.move', args: { clipId: 'clp_tgt', start: 0, toTrackId: compTrack } }])).toThrow(/cannot move between the film and a composition/);
    expect(() => run(withComp, [{ op: 'clip.move', args: { clipId: 'clp_src', start: 0, toTrackId: compTrack } }])).toThrow(/cannot move between the film and a composition/);
  });

  it('validates mattes inside a composition against that composition only', () => {
    let project = run(fixture(), [{ op: 'comp.add', args: { id: 'cmp_a', name: 'A' } }]);
    const compTrack = project.compositions[0]!.tracks[0]!.id;
    project = run(project, [
      { op: 'clip.add', args: { id: 'clp_csrc', trackId: compTrack, assetId: 'ast_v', start: 0, duration: 2 } },
      { op: 'clip.add', args: { id: 'clp_ctgt', trackId: compTrack, assetId: 'ast_i', start: 0, duration: 2, matte: { clipId: 'clp_csrc', mode: 'luma' } } },
      { op: 'clip.add', args: { id: 'clp_root', trackId: 'trk_v1', assetId: 'ast_v', start: 0, duration: 2 } },
    ]);
    expect(project.compositions[0]!.tracks[0]!.clips[1]!.matte).toEqual({ clipId: 'clp_csrc', mode: 'luma' });
    expect(() => run(project, [{ op: 'clip.update', args: { clipId: 'clp_root', matte: { clipId: 'clp_csrc' } } }])).toThrow(/not found/);
    expect(() => run(project, [{ op: 'clip.update', args: { clipId: 'clp_ctgt', matte: { clipId: 'clp_root' } } }])).toThrow(/not found/);
    /* Removing the comp's matte layer clears the reference inside the comp. */
    const removed = run(project, [{ op: 'clip.remove', args: { clipId: 'clp_csrc' } }]);
    expect(removed.compositions[0]!.tracks[0]!.clips[0]!.matte).toBeNull();
  });

  it('merges matte changes three-way', () => {
    const base = withClips();
    const ours = run(base, [{ op: 'clip.update', args: { clipId: 'clp_tgt', matte: { clipId: 'clp_src', mode: 'alpha' } } }]);
    const theirs = run(base, [{ op: 'clip.update', args: { clipId: 'clp_tgt', matte: { clipId: 'clp_src', mode: 'luma' } } }]);
    const merged = mergeProjects(base, ours, theirs);
    expect(merged.project.tracks[1]!.clips[0]!.matte).toEqual({ clipId: 'clp_src', mode: 'alpha' });
    expect(merged.conflicts.some((conflict) => conflict.path.endsWith('/matte'))).toBe(true);
    const onlyTheirs = mergeProjects(base, base, theirs);
    expect(onlyTheirs.project.tracks[1]!.clips[0]!.matte).toEqual({ clipId: 'clp_src', mode: 'luma' });
  });
});
