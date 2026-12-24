import { expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { applyBatch, type Author } from '../src/index.js';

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
      { id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_1', start: 0, duration: 2 }] },
      { id: 'trk_v2', kind: 'caption', clips: [] },
    ],
  });
}

it('adds a named track in one op (no follow-up track.update)', () => {
  const out = applyBatch(fixture(), {
    author: A,
    ops: [{ op: 'track.add', args: { id: 'trk_music', kind: 'audio', name: 'Music' } }],
  });
  expect(out.project.tracks.at(-1)).toMatchObject({ id: 'trk_music', kind: 'audio', name: 'Music', clips: [] });
  const unnamed = applyBatch(fixture(), { author: A, ops: [{ op: 'track.add', args: { kind: 'caption' } }] });
  expect(unnamed.project.tracks.at(-1)?.name).toBe('');
  expect(() =>
    applyBatch(fixture(), { author: A, ops: [{ op: 'track.add', args: { kind: 'audio', name: 'x'.repeat(101) } }] }),
  ).toThrowError(expect.objectContaining({ code: 'INVALID_ARGS' }));
});

it('moves a track to the end of the stack', () => {
  const out = applyBatch(fixture(), { author: A, ops: [{ op: 'track.update', args: { trackId: 'trk_v1', index: 1 } }] });
  expect(out.project.tracks.map((track) => track.id)).toEqual(['trk_v2', 'trk_v1']);
});

it('refuses an index outside the stack', () => {
  expect(() =>
    applyBatch(fixture(), { author: A, ops: [{ op: 'track.update', args: { trackId: 'trk_v2', index: 2 } }] }),
  ).toThrowError(
    expect.objectContaining({ code: 'INVALID_ARGS', details: expect.objectContaining({ requestedIndex: 2, tracks: 2 }) }),
  );
});

it('renames a track and sets its flags', () => {
  const out = applyBatch(fixture(), {
    author: A,
    ops: [{ op: 'track.update', args: { trackId: 'trk_v2', name: 'Words', hidden: true, muted: true } }],
  });
  expect(out.project.tracks[1]).toMatchObject({ name: 'Words', hidden: true, muted: true, locked: false });
});

it('sets, merges and clears a caption style', () => {
  const set = applyBatch(fixture(), {
    author: A,
    ops: [{ op: 'track.update', args: { trackId: 'trk_v2', caption: { fontSize: 64, position: 'top' } } }],
  }).project;
  expect(set.tracks[1]!.caption).toMatchObject({ fontFamily: 'Arial', fontSize: 64, position: 'top', box: false });

  const merged = applyBatch(set, {
    author: A,
    ops: [{ op: 'track.update', args: { trackId: 'trk_v2', caption: { box: true } } }],
  }).project;
  expect(merged.tracks[1]!.caption).toMatchObject({ fontSize: 64, position: 'top', box: true });

  const cleared = applyBatch(merged, {
    author: A,
    ops: [{ op: 'track.update', args: { trackId: 'trk_v2', caption: null } }],
  }).project;
  expect(cleared.tracks[1]!.caption).toBeNull();
});

it('refuses an update with no fields', () => {
  expect(() => applyBatch(fixture(), { author: A, ops: [{ op: 'track.update', args: { trackId: 'trk_v2' } }] })).toThrowError(
    expect.objectContaining({ code: 'INVALID_ARGS' }),
  );
});

it('refuses removing a locked track', () => {
  const locked = applyBatch(fixture(), {
    author: A,
    ops: [{ op: 'track.update', args: { trackId: 'trk_v2', locked: true } }],
  }).project;
  expect(() => applyBatch(locked, { author: A, ops: [{ op: 'track.remove', args: { trackId: 'trk_v2' } }] })).toThrowError(
    expect.objectContaining({ code: 'TRACK_LOCKED', details: expect.objectContaining({ trackId: 'trk_v2' }) }),
  );
});

it('unlocks a locked track through track.update', () => {
  const locked = applyBatch(fixture(), {
    author: A,
    ops: [{ op: 'track.update', args: { trackId: 'trk_v2', locked: true } }],
  }).project;
  const out = applyBatch(locked, { author: A, ops: [{ op: 'track.update', args: { trackId: 'trk_v2', locked: false } }] });
  expect(out.project.tracks[1]!.locked).toBe(false);
});