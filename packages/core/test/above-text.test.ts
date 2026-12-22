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
    ],
  });
}

it('takes aboveText on clip.add', () => {
  const project = applyBatch(fixture(), {
    author: A,
    ops: [
      {
        op: 'clip.add',
        args: { id: 'clp_b', trackId: 'trk_v1', assetId: 'ast_1', start: 2, duration: 2, aboveText: true },
      },
    ],
  }).project;
  expect(project.tracks[0]!.clips[1]!.aboveText).toBe(true);
});

it('sets and clears aboveText through clip.update', () => {
  const on = applyBatch(fixture(), {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', aboveText: true } }],
  }).project;
  expect(on.tracks[0]!.clips[0]!.aboveText).toBe(true);

  const off = applyBatch(on, {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', aboveText: false } }],
  }).project;
  expect(off.tracks[0]!.clips[0]!.aboveText).toBe(false);
});

it('refuses aboveText on a text clip with the schema message', () => {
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
    applyBatch(text, { author: A, ops: [{ op: 'clip.update', args: { clipId: 'clp_t', aboveText: true } }] }),
  ).toThrowError(expect.objectContaining({ code: 'INVALID_ARGS' }));
});

it('merges an aboveText change against a concurrent change to another field', () => {
  const base = fixture();
  const ours = applyBatch(base, {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', aboveText: true } }],
  }).project;
  const theirs = applyBatch(base, {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', brightness: 0.2 } }],
  }).project;
  const { project, conflicts } = mergeProjects(base, ours, theirs);
  expect(conflicts).toEqual([]);
  expect(project.tracks[0]!.clips[0]).toMatchObject({ aboveText: true, brightness: 0.2 });
});

it('keeps an aboveText flip from one side when the other leaves it alone', () => {
  const base = fixture();
  const ours = applyBatch(base, {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', aboveText: true } }],
  }).project;
  const theirs = applyBatch(base, {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', opacity: 0.5 } }],
  }).project;
  const { project, conflicts } = mergeProjects(base, ours, theirs);
  expect(conflicts).toEqual([]);
  expect(project.tracks[0]!.clips[0]).toMatchObject({ aboveText: true, opacity: 0.5 });
});
