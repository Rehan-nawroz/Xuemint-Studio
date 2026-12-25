import { expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { applyBatch, getOp, type Author } from '../src/index.js';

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
    revision: 3,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      { id: 'ast_1', kind: 'video', path: 'assets/ast_1.mp4', duration: 10, width: 320, height: 180 },
      { id: 'ast_2', kind: 'audio', path: 'assets/ast_2.m4a', duration: 10, width: null, height: null },
    ],
    tracks: [
      { id: 'trk_v1', kind: 'video', name: 'Film', locked: true, clips: [{ id: 'clp_a', assetId: 'ast_1', start: 0, duration: 2 }] },
      { id: 'trk_cap', kind: 'caption', name: 'Titles', hidden: true, clips: [] },
    ],
  });
}

it('clears every track and clip in one revision and one history entry', () => {
  const out = applyBatch(fixture(), { author: A, ops: [{ op: 'timeline.clear', args: {} }] });
  expect(out.project.tracks).toEqual([]);
  expect(out.project.revision).toBe(4);
  expect(out.entry.revisionBefore).toBe(3);
  expect(out.entry.revisionAfter).toBe(4);
  expect(out.entry.ops).toHaveLength(1);
  expect(out.project.assets).toHaveLength(2);
  expect(out.project.width).toBe(320);
});

it('keeps the tracks and empties their clips with keepTracks', () => {
  const out = applyBatch(fixture(), { author: A, ops: [{ op: 'timeline.clear', args: { keepTracks: true } }] });
  expect(out.project.tracks.map((track) => track.id)).toEqual(['trk_v1', 'trk_cap']);
  expect(out.project.tracks.every((track) => track.clips.length === 0)).toBe(true);
  expect(out.project.tracks[0]).toMatchObject({ name: 'Film', locked: true });
  expect(out.project.tracks[1]).toMatchObject({ name: 'Titles', hidden: true });
  expect(out.project.revision).toBe(4);
});

it('clears a locked track and rejects unknown arguments', () => {
  expect(() =>
    applyBatch(fixture(), { author: A, ops: [{ op: 'timeline.clear', args: { everything: true } }] }),
  ).toThrowError(expect.objectContaining({ code: 'INVALID_ARGS' }));
  expect(getOp('timeline.clear').destructive).toBe(true);
  expect(getOp('timeline.clear').readOnly).toBe(false);
});

it('rebuilds a whole timeline in clear + one batch (two entries, two revisions)', () => {
  const cleared = applyBatch(fixture(), { author: A, ops: [{ op: 'timeline.clear', args: {} }] });
  const rebuilt = applyBatch(cleared.project, {
    author: A,
    ops: [
      { op: 'track.add', args: { id: 'trk_film', kind: 'video', name: 'Film' } },
      { op: 'track.add', args: { id: 'trk_music', kind: 'audio', name: 'Music' } },
      { op: 'clip.add', args: { id: 'clp_1', trackId: 'trk_film', assetId: 'ast_1', start: 0, duration: 2 } },
      { op: 'clip.add', args: { id: 'clp_2', trackId: 'trk_music', assetId: 'ast_2', start: 0, duration: 2, volume: 0.5 } },
    ],
  });
  expect(cleared.project.revision).toBe(4);
  expect(rebuilt.project.revision).toBe(5);
  expect(rebuilt.entry.ops).toHaveLength(4);
  expect(rebuilt.project.tracks.map((track) => [track.id, track.clips.map((clip) => clip.id)])).toEqual([
    ['trk_film', ['clp_1']],
    ['trk_music', ['clp_2']],
  ]);
});
