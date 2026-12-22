import { expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { applyBatch, mergeProjects, type Author } from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };

const WHITE = { top: 0.12, right: 0, bottom: 0.12, left: 0, color: '#FFFFFF' };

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
    ],
  });
}

it('takes frame bars on clip.add and normalises the colour', () => {
  const project = applyBatch(fixture(), {
    author: A,
    ops: [
      {
        op: 'clip.add',
        args: { id: 'clp_b', trackId: 'trk_v1', assetId: 'ast_1', start: 2, duration: 2, bars: WHITE },
      },
    ],
  }).project;
  expect(project.tracks[0]!.clips[1]!.bars).toEqual({ top: 0.12, right: 0, bottom: 0.12, left: 0, color: '#ffffff' });
});

it('updates, replaces and clears frame bars through clip.update', () => {
  const once = applyBatch(fixture(), {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', bars: WHITE } }],
  }).project;
  expect(once.tracks[0]!.clips[0]!.bars).toEqual({ top: 0.12, right: 0, bottom: 0.12, left: 0, color: '#ffffff' });

  /* A partial bars object is refilled with defaults and replaces the whole object. */
  const replaced = applyBatch(once, {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', bars: { left: 0.1, right: 0.1 } } }],
  }).project;
  expect(replaced.tracks[0]!.clips[0]!.bars).toEqual({ top: 0, right: 0.1, bottom: 0, left: 0.1, color: '#000000' });

  const cleared = applyBatch(replaced, {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', bars: { top: 0, right: 0, bottom: 0, left: 0, color: '#000000' } } }],
  }).project;
  expect(cleared.tracks[0]!.clips[0]!.bars).toEqual({ top: 0, right: 0, bottom: 0, left: 0, color: '#000000' });
});

it('refuses frame bars on a text clip with the schema message', () => {
  const text = parseProject({
    ...fixture(),
    tracks: [
      {
        id: 'trk_c',
        kind: 'caption',
        clips: [
          {
            id: 'clp_t',
            assetId: null,
            start: 0,
            duration: 2,
            in: 0,
            text: { value: 'Hi', align: 'center', fontSize: 48, color: '#FFFFFF' },
          },
        ],
      },
    ],
  });
  expect(() =>
    applyBatch(text, { author: A, ops: [{ op: 'clip.update', args: { clipId: 'clp_t', bars: WHITE } }] }),
  ).toThrowError(expect.objectContaining({ code: 'INVALID_ARGS' }));
});

it('merges a frame-bars change against a concurrent change to another field', () => {
  const base = fixture();
  const ours = applyBatch(base, {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', bars: WHITE } }],
  }).project;
  const theirs = applyBatch(base, {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', brightness: 0.2 } }],
  }).project;
  const { project, conflicts } = mergeProjects(base, ours, theirs);
  expect(conflicts).toEqual([]);
  expect(project.tracks[0]!.clips[0]).toMatchObject({ bars: { top: 0.12, bottom: 0.12, color: '#ffffff' }, brightness: 0.2 });
});

it('reports a conflict when both sides change frame bars to different values', () => {
  const base = fixture();
  const ours = applyBatch(base, {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', bars: WHITE } }],
  }).project;
  const theirs = applyBatch(base, {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', bars: { left: 0.1, right: 0.1, color: '#000000' } } }],
  }).project;
  const { conflicts } = mergeProjects(base, ours, theirs);
  expect(conflicts.map((conflict) => conflict.path)).toContain('tracks/trk_v1/clips/clp_a/bars');
});
