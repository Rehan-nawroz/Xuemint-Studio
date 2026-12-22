import { expect, it } from 'vitest';
import { parseProject, type Clip, type Project } from '@xuemint/schema';
import { applyBatch, type Author } from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };

function fixture(clips: Clip[]): Project {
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
    tracks: [{ id: 'trk_v1', kind: 'video', clips }],
  });
}

function clip(project: Project, id: string): Clip {
  return project.tracks[0]!.clips.find((candidate) => candidate.id === id)!;
}

it('accepts a transition across a cut even when another clip overlaps the cut', () => {
  const start = fixture([
    { id: 'clp_a', assetId: 'ast_1', start: 0, duration: 4 },
    { id: 'clp_over', assetId: 'ast_1', start: 2, duration: 3 },
    { id: 'clp_c', assetId: 'ast_1', start: 4, duration: 2 },
  ]);
  const out = applyBatch(start, {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_c', transition: { kind: 'dissolve', duration: 0.5 } } }],
  });
  expect(clip(out.project, 'clp_c').transition).toEqual({ kind: 'dissolve', duration: 0.5 });
});

it('still refuses a transition when no picture clip ends at the cut', () => {
  const start = fixture([
    { id: 'clp_a', assetId: 'ast_1', start: 0, duration: 4 },
    { id: 'clp_over', assetId: 'ast_1', start: 2, duration: 3 },
    { id: 'clp_c', assetId: 'ast_1', start: 7, duration: 1 },
  ]);
  expect(() =>
    applyBatch(start, {
      author: A,
      ops: [{ op: 'clip.update', args: { clipId: 'clp_c', transition: { kind: 'dissolve', duration: 0.5 } } }],
    }),
  ).toThrowError(expect.objectContaining({ code: 'TRANSITION_NEEDS_CUT' }));
});

it('keeps a transition when a clip is moved to overlap across its cut', () => {
  const start = fixture([
    { id: 'clp_a', assetId: 'ast_1', start: 0, duration: 4 },
    { id: 'clp_c', assetId: 'ast_1', start: 4, duration: 2, transition: { kind: 'dissolve', duration: 0.5 } },
  ]);
  const added = applyBatch(start, {
    author: A,
    ops: [{ op: 'clip.add', args: { id: 'clp_over', trackId: 'trk_v1', assetId: 'ast_1', start: 2, duration: 3 } }],
  });
  expect(clip(added.project, 'clp_c').transition).not.toBeNull();
  const moved = applyBatch(added.project, {
    author: A,
    ops: [{ op: 'clip.move', args: { clipId: 'clp_over', start: 3 } }],
  });
  expect(clip(moved.project, 'clp_c').transition).not.toBeNull();
  expect(clip(moved.project, 'clp_over')).toMatchObject({ start: 3, duration: 3 });
});

it('slides a clip between its touching neighbours while an overlapping clip stays put', () => {
  const start = fixture([
    { id: 'clp_a', assetId: 'ast_1', start: 0, duration: 2 },
    { id: 'clp_b', assetId: 'ast_1', start: 2, duration: 1 },
    { id: 'clp_d', assetId: 'ast_1', start: 2.5, duration: 1.5 },
    { id: 'clp_c', assetId: 'ast_1', start: 3, duration: 1 },
  ]);
  const out = applyBatch(start, { author: A, ops: [{ op: 'clip.slide', args: { clipId: 'clp_b', by: 0.5 } }] });
  expect(clip(out.project, 'clp_a')).toMatchObject({ start: 0, duration: 2.5 });
  expect(clip(out.project, 'clp_b')).toMatchObject({ start: 2.5, duration: 1 });
  expect(clip(out.project, 'clp_c')).toMatchObject({ start: 3.5, duration: 0.5, in: 0.5 });
  expect(clip(out.project, 'clp_d')).toMatchObject({ start: 2.5, duration: 1.5 });
});

it('rolls the cut against the touching clip even when an overlapping clip starts earlier', () => {
  const start = fixture([
    { id: 'clp_a', assetId: 'ast_1', start: 0, duration: 2 },
    { id: 'clp_b', assetId: 'ast_1', start: 2, duration: 2 },
    { id: 'clp_d', assetId: 'ast_1', start: 3, duration: 2 },
    { id: 'clp_c', assetId: 'ast_1', start: 4, duration: 1 },
  ]);
  const out = applyBatch(start, { author: A, ops: [{ op: 'clip.roll', args: { clipId: 'clp_b', by: 0.5 } }] });
  expect(clip(out.project, 'clp_b')).toMatchObject({ start: 2, duration: 2.5 });
  expect(clip(out.project, 'clp_c')).toMatchObject({ start: 4.5, duration: 0.5, in: 0.5 });
  expect(clip(out.project, 'clp_d')).toMatchObject({ start: 3, duration: 2 });
});

it('allows overlapping clips on a caption and an audio track alike', () => {
  const project = parseProject({
    schemaVersion: 3,
    id: 'prj_abc12345',
    name: 'Demo',
    width: 320,
    height: 180,
    fps: 10,
    background: '#0F1F1B',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      { id: 'ast_1', kind: 'video', path: 'assets/ast_1.mp4', duration: 10, width: 320, height: 180 },
      { id: 'ast_s', kind: 'audio', path: 'assets/ast_s.wav', duration: 10, width: null, height: null },
    ],
    tracks: [
      { id: 'trk_c', kind: 'caption', clips: [] },
      { id: 'trk_a', kind: 'audio', clips: [] },
    ],
  });
  const out = applyBatch(project, {
    author: A,
    ops: [
      { op: 'clip.add', args: { id: 'clp_t1', trackId: 'trk_c', start: 0, duration: 2, text: { value: 'One', fontSize: 32, color: '#FFFFFF' } } },
      { op: 'clip.add', args: { id: 'clp_t2', trackId: 'trk_c', start: 1, duration: 2, text: { value: 'Two', fontSize: 32, color: '#FFFFFF' } } },
      { op: 'clip.add', args: { id: 'clp_a1', trackId: 'trk_a', assetId: 'ast_s', start: 0, duration: 3 } },
      { op: 'clip.add', args: { id: 'clp_a2', trackId: 'trk_a', assetId: 'ast_s', start: 1, duration: 3 } },
    ],
  });
  expect(out.project.tracks[0]!.clips.map((c) => c.id)).toEqual(['clp_t1', 'clp_t2']);
  expect(out.project.tracks[1]!.clips.map((c) => c.id)).toEqual(['clp_a1', 'clp_a2']);
});
