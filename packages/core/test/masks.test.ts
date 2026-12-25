import { expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { applyBatch, mergeProjects, type Author } from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };

const CHYRON = { x: 0.1, y: 0.8, width: 0.5, height: 0.12, mode: 'paint', color: '#112233', strength: 12 };
const LOGO = { x: 0.75, y: 0.05, width: 0.2, height: 0.15, mode: 'blur', strength: 20 };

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

it('takes masks on clip.add and normalises defaults', () => {
  const project = applyBatch(fixture(), {
    author: A,
    ops: [
      {
        op: 'clip.add',
        args: {
          id: 'clp_b',
          trackId: 'trk_v1',
          assetId: 'ast_1',
          start: 2,
          duration: 2,
          masks: [{ x: 0, y: 0, width: 0.3, height: 0.2, mode: 'pixelate', color: '#AABBCC' }],
        },
      },
    ],
  }).project;
  expect(project.tracks[0]!.clips[1]!.masks).toEqual([
    { x: 0, y: 0, width: 0.3, height: 0.2, mode: 'pixelate', color: '#aabbcc', strength: 12 },
  ]);
});

it('adds, replaces and clears masks through clip.update', () => {
  const once = applyBatch(fixture(), {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', masks: [CHYRON] } }],
  }).project;
  expect(once.tracks[0]!.clips[0]!.masks).toEqual([{ ...CHYRON, color: '#112233' }]);

  const replaced = applyBatch(once, {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', masks: [CHYRON, LOGO] } }],
  }).project;
  expect(replaced.tracks[0]!.clips[0]!.masks).toHaveLength(2);

  for (const clear of [[], null]) {
    const cleared = applyBatch(replaced, {
      author: A,
      ops: [{ op: 'clip.update', args: { clipId: 'clp_a', masks: clear } }],
    }).project;
    expect(cleared.tracks[0]!.clips[0]!.masks).toEqual([]);
  }
});

it('refuses masks that leave the clip box and masks on a text clip', () => {
  expect(() =>
    applyBatch(fixture(), {
      author: A,
      ops: [{ op: 'clip.update', args: { clipId: 'clp_a', masks: [{ ...CHYRON, x: 0.8 }] } }],
    }),
  ).toThrowError(expect.objectContaining({ code: 'INVALID_ARGS' }));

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
    applyBatch(text, { author: A, ops: [{ op: 'clip.update', args: { clipId: 'clp_t', masks: [CHYRON] } }] }),
  ).toThrowError(expect.objectContaining({ code: 'INVALID_ARGS' }));
});

it('merges a masks change against a concurrent change to another field', () => {
  const base = fixture();
  const ours = applyBatch(base, {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', masks: [CHYRON] } }],
  }).project;
  const theirs = applyBatch(base, {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', brightness: 0.2 } }],
  }).project;
  const { project, conflicts } = mergeProjects(base, ours, theirs);
  expect(conflicts).toEqual([]);
  expect(project.tracks[0]!.clips[0]!.masks).toEqual([{ ...CHYRON, color: '#112233' }]);
  expect(project.tracks[0]!.clips[0]!.brightness).toBe(0.2);
});

it('reports a conflict when both sides change masks to different values', () => {
  const base = fixture();
  const ours = applyBatch(base, {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', masks: [CHYRON] } }],
  }).project;
  const theirs = applyBatch(base, {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', masks: [LOGO] } }],
  }).project;
  const { conflicts } = mergeProjects(base, ours, theirs);
  expect(conflicts.map((conflict) => conflict.path)).toContain('tracks/trk_v1/clips/clp_a/masks');
});
