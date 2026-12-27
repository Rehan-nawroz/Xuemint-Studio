import { expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { applyBatch, mergeProjects, type Author } from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };

const RECT = { shape: 'rect', points: [{ x: 0.2, y: 0.2 }, { x: 0.6, y: 0.7 }], mode: 'hide' };
const ELLIPSE = { shape: 'ellipse', points: [{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.5 }], mode: 'paint', color: '#AABBCC' };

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
        clips: [{ id: 'clp_a', assetId: 'ast_1', start: 0, duration: 4, in: 0 }],
      },
    ],
  });
}

it('takes shape masks on clip.add and normalises defaults', () => {
  const project = applyBatch(fixture(), {
    author: A,
    ops: [
      {
        op: 'clip.add',
        args: {
          id: 'clp_b',
          trackId: 'trk_v1',
          assetId: 'ast_1',
          start: 4,
          duration: 2,
          mask: [{ shape: 'polygon', points: [{ x: 0.1, y: 0.1 }, { x: 0.8, y: 0.2 }, { x: 0.4, y: 0.9 }], mode: 'paint', color: '#FFAA00' }],
        },
      },
    ],
  }).project;
  expect(project.tracks[0]!.clips[1]!.mask).toEqual([
    {
      shape: 'polygon',
      points: [{ x: 0.1, y: 0.1 }, { x: 0.8, y: 0.2 }, { x: 0.4, y: 0.9 }],
      feather: 0.04,
      invert: false,
      opacity: 1,
      mode: 'paint',
      color: '#ffaa00',
      blurRadius: 12,
      inpaintRadius: 0.1,
      keyframes: [],
    },
  ]);
});

it('adds, replaces and clears shape masks through clip.update', () => {
  const once = applyBatch(fixture(), {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', mask: [RECT] } }],
  }).project;
  expect(once.tracks[0]!.clips[0]!.mask).toEqual([{ ...RECT, feather: 0.04, invert: false, opacity: 1, color: '#000000', blurRadius: 12, inpaintRadius: 0.1, keyframes: [] }]);

  const replaced = applyBatch(once, {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', mask: [RECT, ELLIPSE] } }],
  }).project;
  expect(replaced.tracks[0]!.clips[0]!.mask).toHaveLength(2);
  expect(replaced.tracks[0]!.clips[0]!.mask[1]!.color).toBe('#aabbcc');

  for (const clear of [[], null]) {
    const cleared = applyBatch(replaced, {
      author: A,
      ops: [{ op: 'clip.update', args: { clipId: 'clp_a', mask: clear } }],
    }).project;
    expect(cleared.tracks[0]!.clips[0]!.mask).toEqual([]);
  }
});

it('refuses invalid shape masks, keys past the clip end and masks on a text clip', () => {
  expect(() =>
    applyBatch(fixture(), {
      author: A,
      ops: [{ op: 'clip.update', args: { clipId: 'clp_a', mask: [{ ...RECT, points: [{ x: 0.1, y: 0.1 }, { x: 0.2, y: 0.2 }, { x: 0.3, y: 0.4 }] }] } }],
    }),
  ).toThrowError(expect.objectContaining({ code: 'INVALID_ARGS' }));

  expect(() =>
    applyBatch(fixture(), {
      author: A,
      ops: [
        {
          op: 'clip.update',
          args: { clipId: 'clp_a', mask: [{ ...RECT, keyframes: [{ at: 5, points: RECT.points }] }] },
        },
      ],
    }),
  ).toThrowError(expect.objectContaining({ code: 'INVALID_ARGS' }));

  const text = parseProject({
    ...fixture(),
    tracks: [
      {
        id: 'trk_c',
        kind: 'caption',
        clips: [{ id: 'clp_t', assetId: null, start: 0, duration: 2, in: 0, text: { value: 'Hi', align: 'center', fontSize: 48, color: '#FFFFFF' } }],
      },
    ],
  });
  expect(() =>
    applyBatch(text, { author: A, ops: [{ op: 'clip.update', args: { clipId: 'clp_t', mask: [RECT] } }] }),
  ).toThrowError(expect.objectContaining({ code: 'INVALID_ARGS' }));
});

it('slices keyed shape masks on trim and split and keeps the document valid', () => {
  const keyed = {
    ...RECT,
    feather: 0.02,
    keyframes: [
      { at: 0.5, points: [{ x: 0.1, y: 0.1 }, { x: 0.2, y: 0.2 }], feather: 0.06 },
      { at: 2, points: [{ x: 0.3, y: 0.3 }, { x: 0.4, y: 0.4 }] },
      { at: 3.5, points: [{ x: 0.5, y: 0.5 }, { x: 0.6, y: 0.6 }], feather: 0.1 },
    ],
  };
  const withMask = applyBatch(fixture(), {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', mask: [keyed] } }],
  }).project;

  const trimmed = applyBatch(withMask, {
    author: A,
    ops: [{ op: 'clip.trim', args: { clipId: 'clp_a', start: 1, duration: 2 } }],
  }).project;
  expect(() => parseProject(trimmed)).not.toThrow();
  const trimmedKeys = trimmed.tracks[0]!.clips[0]!.mask[0]!.keyframes;
  expect(trimmedKeys.map((key) => key.at)).toEqual([0, 1, 2]);
  expect(trimmedKeys[0]!.points[0]!.x).toBeCloseTo(1 / 6, 6);
  expect(trimmedKeys[0]!.points[0]!.y).toBeCloseTo(1 / 6, 6);
  expect(trimmedKeys[0]!.points[1]!.x).toBeCloseTo(0.2666667, 5);
  expect(trimmedKeys[0]!.points[1]!.y).toBeCloseTo(0.2666667, 5);
  expect(trimmedKeys[0]!.feather).toBeCloseTo(0.06, 6);
  expect(trimmedKeys[2]!.points[0]!.x).toBeCloseTo(0.4333333, 5);
  expect(trimmedKeys[2]!.points[1]!.y).toBeCloseTo(0.5333333, 5);
  expect(trimmedKeys[2]!.feather).toBeCloseTo(0.0866667, 5);

  const split = applyBatch(withMask, {
    author: A,
    ops: [{ op: 'clip.split', args: { clipId: 'clp_a', at: 2 } }],
  }).project;
  expect(() => parseProject(split)).not.toThrow();
  const [first, second] = split.tracks[0]!.clips;
  expect(first!.duration).toBe(2);
  expect(second!.duration).toBe(2);
  expect(first!.mask[0]!.keyframes.every((key) => key.at <= 2 + 1e-9)).toBe(true);
  expect(first!.mask[0]!.keyframes.at(-1)!.points).toEqual([{ x: 0.3, y: 0.3 }, { x: 0.4, y: 0.4 }]);
  expect(second!.mask[0]!.keyframes[0]!.at).toBe(0);
  expect(second!.mask[0]!.keyframes[0]!.points).toEqual([{ x: 0.3, y: 0.3 }, { x: 0.4, y: 0.4 }]);
  expect(second!.mask[0]!.keyframes.at(-1)!.points).toEqual([{ x: 0.5, y: 0.5 }, { x: 0.6, y: 0.6 }]);
  expect(second!.mask[0]!.keyframes.at(-1)!.at).toBeCloseTo(1.5, 6);
});

it('merges a shape-mask change against a concurrent change to another field and reports conflicts', () => {
  const base = fixture();
  const ours = applyBatch(base, {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', mask: [RECT] } }],
  }).project;
  const theirs = applyBatch(base, {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', brightness: 0.2 } }],
  }).project;
  const merged = mergeProjects(base, ours, theirs);
  expect(merged.conflicts).toEqual([]);
  expect(merged.project.tracks[0]!.clips[0]!.mask).toHaveLength(1);
  expect(merged.project.tracks[0]!.clips[0]!.mask[0]!.mode).toBe('hide');
  expect(merged.project.tracks[0]!.clips[0]!.brightness).toBe(0.2);

  const conflict = mergeProjects(
    base,
    ours,
    applyBatch(base, { author: A, ops: [{ op: 'clip.update', args: { clipId: 'clp_a', mask: [ELLIPSE] } }] }).project,
  );
  expect(conflict.conflicts.map((entry) => entry.path)).toContain('tracks/trk_v1/clips/clp_a/mask');
});
