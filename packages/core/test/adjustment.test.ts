import { expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { applyBatch, mergeProjects, type Author } from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };

function fixture(): Project {
  return parseProject({
    schemaVersion: 3,
    id: 'prj_abc12345',
    name: 'Demo',
    width: 320,
    height: 180,
    fps: 10,
    background: '#0F1F1B',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [{ id: 'ast_1', kind: 'video', path: 'assets/ast_1.mp4', duration: 10, width: 320, height: 180 }],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [{ id: 'clp_a', assetId: 'ast_1', start: 0, duration: 2, in: 0 }],
      },
      { id: 'trk_a1', kind: 'audio', clips: [] },
      { id: 'trk_c1', kind: 'caption', clips: [] },
    ],
  });
}

it('adds an adjustment layer on a video track through clip.add', () => {
  const project = applyBatch(fixture(), {
    author: A,
    ops: [
      {
        op: 'clip.add',
        args: {
          id: 'clp_adj',
          trackId: 'trk_v1',
          start: 0.5,
          duration: 1,
          adjustment: true,
          invert: 1,
          grade: { exposure: 0.4 },
        },
      },
    ],
  }).project;
  const clip = project.tracks[0]!.clips[1]!;
  expect(clip).toMatchObject({
    id: 'clp_adj',
    assetId: null,
    adjustment: true,
    start: 0.5,
    duration: 1,
    invert: 1,
  });
  expect(clip.grade.exposure).toBe(0.4);
});

it('refuses an adjustment layer on audio and caption tracks', () => {
  for (const trackId of ['trk_a1', 'trk_c1']) {
    expect(() =>
      applyBatch(fixture(), {
        author: A,
        ops: [{ op: 'clip.add', args: { id: 'clp_adj', trackId, start: 0, duration: 1, adjustment: true } }],
      }),
    ).toThrowError(expect.objectContaining({ code: 'INVALID_ARGS' }));
  }
});

it('turns an empty clip into an adjustment layer and bypasses it with clip.update', () => {
  const empty = applyBatch(fixture(), {
    author: A,
    ops: [{ op: 'clip.add', args: { id: 'clp_empty', trackId: 'trk_v1', start: 0, duration: 2 } }],
  }).project;
  expect(empty.tracks[0]!.clips[1]!.adjustment).toBe(false);

  const on = applyBatch(empty, {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_empty', adjustment: true, invert: 1 } }],
  }).project;
  expect(on.tracks[0]!.clips[1]!.adjustment).toBe(true);

  const off = applyBatch(on, {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_empty', adjustment: false } }],
  }).project;
  expect(off.tracks[0]!.clips[1]!.adjustment).toBe(false);
  expect(off.tracks[0]!.clips[1]!.invert).toBe(1);
});

it('refuses making a clip with media or text an adjustment layer, and refuses moving a layer to an audio track', () => {
  expect(() =>
    applyBatch(fixture(), {
      author: A,
      ops: [{ op: 'clip.update', args: { clipId: 'clp_a', adjustment: true } }],
    }),
  ).toThrowError(expect.objectContaining({ code: 'INVALID_ARGS' }));

  const withLayer = applyBatch(fixture(), {
    author: A,
    ops: [{ op: 'clip.add', args: { id: 'clp_adj', trackId: 'trk_v1', start: 0, duration: 1, adjustment: true } }],
  }).project;
  expect(() =>
    applyBatch(withLayer, {
      author: A,
      ops: [{ op: 'clip.move', args: { clipId: 'clp_adj', toTrackId: 'trk_a1', start: 0 } }],
    }),
  ).toThrowError(expect.objectContaining({ code: 'INVALID_ARGS' }));
});

it('leaves the revision untouched when an adjustment edit is refused', () => {
  const before = fixture();
  let error: unknown;
  try {
    applyBatch(before, {
      author: A,
      ops: [
        { op: 'clip.add', args: { id: 'clp_adj', trackId: 'trk_v1', start: 0, duration: 1, adjustment: true } },
        { op: 'clip.add', args: { id: 'clp_bad', trackId: 'trk_a1', start: 0, duration: 1, adjustment: true } },
      ],
    });
  } catch (caught) {
    error = caught;
  }
  expect(error).toMatchObject({ code: 'INVALID_ARGS' });
  expect(before.revision).toBe(0);
  expect(before.tracks[0]!.clips).toHaveLength(1);
});

it('merges an adjustment toggle against a concurrent grade change on the same clip', () => {
  const base = applyBatch(fixture(), {
    author: A,
    ops: [{ op: 'clip.add', args: { id: 'clp_adj', trackId: 'trk_v1', start: 0, duration: 1, adjustment: true } }],
  }).project;
  const ours = applyBatch(base, {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_adj', adjustment: false } }],
  }).project;
  const theirs = applyBatch(base, {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_adj', brightness: 0.2 } }],
  }).project;
  const { project, conflicts } = mergeProjects(base, ours, theirs);
  expect(conflicts).toEqual([]);
  expect(project.tracks[0]!.clips[1]).toMatchObject({ adjustment: false, brightness: 0.2 });
});
