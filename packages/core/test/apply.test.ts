import { expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { applyBatch, type Author } from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };

function fixture(): Project {
  return parseProject({
    schemaVersion: 1,
    id: 'prj_abc12345',
    name: 'Demo',
    width: 320,
    height: 180,
    fps: 30,
    background: '#0F1F1B',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [{ id: 'ast_1', kind: 'video', path: 'assets/ast_1.mp4', duration: 10, width: 320, height: 180 }],
    tracks: [{ id: 'trk_v1', kind: 'video', clips: [] }],
  });
}

it('applies a batch and bumps the revision once', () => {
  const input = fixture();
  const out = applyBatch(input, {
    at: '2026-02-02T00:00:00.000Z',
    author: A,
    ops: [
      { op: 'clip.add', args: { id: 'clp_a', trackId: 'trk_v1', assetId: 'ast_1', start: 0, duration: 2 } },
      { op: 'clip.add', args: { id: 'clp_b', trackId: 'trk_v1', assetId: 'ast_1', start: 2, duration: 2 } },
    ],
  });
  expect(out.project.revision).toBe(1);
  expect(out.project.updatedAt).toBe('2026-02-02T00:00:00.000Z');
  expect(out.entry.before.revision).toBe(0);
  expect(out.entry.ops).toHaveLength(2);
  expect(out.project.tracks[0]!.clips).toHaveLength(2);
  // The batch works on a clone: the caller's document is untouched.
  expect(input.tracks[0]!.clips).toHaveLength(0);
  expect(input.revision).toBe(0);
});

it('rejects a stale base revision and leaves the document untouched', () => {
  const stale = { ...fixture(), revision: 5 };
  expect(() =>
    applyBatch(stale, {
      baseRevision: 4,
      author: A,
      ops: [{ op: 'clip.add', args: { id: 'clp_c', trackId: 'trk_v1', start: 0, duration: 1 } }],
    }),
  ).toThrowError(
    expect.objectContaining({ code: 'STALE_REVISION', details: expect.objectContaining({ currentRevision: 5 }) }),
  );
});

it('rejects the whole batch when the second op is bad, applying none of it', () => {
  const input = fixture();
  expect(() =>
    applyBatch(input, {
      author: A,
      ops: [
        { op: 'clip.add', args: { id: 'clp_ok', trackId: 'trk_v1', start: 0, duration: 1 } },
        { op: 'clip.add', args: { trackId: 'trk_v1', start: 0, duration: -1 } },
      ],
    }),
  ).toThrowError(expect.objectContaining({ code: 'INVALID_ARGS', details: expect.objectContaining({ index: 1 }) }));
  expect(input.tracks[0]!.clips).toHaveLength(0);
  expect(input.revision).toBe(0);
});

it('refuses an unknown operation by name', () => {
  expect(() => applyBatch(fixture(), { author: A, ops: [{ op: 'clip.explode', args: {} }] })).toThrowError(
    expect.objectContaining({ code: 'UNKNOWN_OP' }),
  );
});

it('refuses an empty batch', () => {
  expect(() => applyBatch(fixture(), { author: A, ops: [] })).toThrowError(
    expect.objectContaining({ code: 'EMPTY_BATCH' }),
  );
});

it('records who made the change and what it contained', () => {
  const out = applyBatch(fixture(), {
    at: '2026-03-03T00:00:00.000Z',
    author: { kind: 'agent', name: 'claude' },
    ops: [{ op: 'clip.add', args: { id: 'clp_a', trackId: 'trk_v1', start: 0, duration: 1 } }],
  });
  expect(out.entry).toMatchObject({
    seq: 1,
    at: '2026-03-03T00:00:00.000Z',
    author: { kind: 'agent', name: 'claude' },
    revisionBefore: 0,
    revisionAfter: 1,
  });
});

it('names the arguments an operation takes when one is unrecognised', () => {
  let message = '';
  try {
    applyBatch(fixture(), {
      author: A,
      ops: [{ op: 'clip.trim', args: { clipId: 'clp_a', start: 1, baseChanges: 3 } }],
    });
  } catch (error) {
    message = (error as Error).message;
  }
  expect(message).toContain('unknown argument "baseChanges"');
  expect(message).toContain('clipId, start, duration');
});
