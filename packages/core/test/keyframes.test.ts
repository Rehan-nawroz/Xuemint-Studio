import { expect, it } from 'vitest';
import { parseProject, type Clip, type Project } from '@xuemint/schema';
import { applyBatch, mergeProjects, type Author } from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };

function fixture(clip: Record<string, unknown> = {}): Project {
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
    assets: [
      { id: 'ast_1', kind: 'video', path: 'assets/ast_1.mp4', duration: 20, width: 320, height: 180 },
      { id: 'ast_2', kind: 'video', path: 'assets/ast_2.mp4', duration: 20, width: 320, height: 180 },
    ],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [{ id: 'clp_a', assetId: 'ast_1', start: 0, duration: 4, in: 0.5, ...clip }],
      },
    ],
  });
}

function only(project: Project): Clip {
  return project.tracks[0]!.clips[0]!;
}

it('adds a clip with keyframes and stores default linear ease', () => {
  const out = applyBatch(fixture({ id: 'clp_b', start: 10 }), {
    author: A,
    ops: [
      {
        op: 'clip.add',
        args: {
          trackId: 'trk_v1',
          assetId: 'ast_2',
          start: 0,
          duration: 3,
          keyframes: {
            scale: [
              { at: 0, value: 0.5 },
              { at: 3, value: 1.5, ease: 'ease-in-out' },
            ],
            speed: [{ at: 0, value: 1, ease: 'hold' }],
          },
        },
      },
    ],
  });
  const added = out.project.tracks[0]!.clips.find((clip) => clip.assetId === 'ast_2')!;
  expect(added.keyframes.scale).toEqual([
    { at: 0, value: 0.5, ease: 'linear' },
    { at: 3, value: 1.5, ease: 'ease-in-out' },
  ]);
  expect(added.keyframes.speed).toEqual([{ at: 0, value: 1, ease: 'hold' }]);
});

it('replaces and clears keyframes through clip.update', () => {
  const set = applyBatch(fixture(), {
    author: A,
    ops: [
      {
        op: 'clip.update',
        args: { clipId: 'clp_a', keyframes: { opacity: [{ at: 0, value: 1 }, { at: 4, value: 0 }] } },
      },
    ],
  });
  expect(only(set.project).keyframes.opacity).toHaveLength(2);
  const cleared = applyBatch(set.project, {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', keyframes: {} } }],
  });
  expect(only(cleared.project).keyframes).toEqual({});
});

it('refuses keyframes the schema cannot accept without corrupting the clip', () => {
  /* x is out of the 0..1 range: the batch is rejected, the clip keeps its previous keyframes. */
  expect(() =>
    applyBatch(fixture(), {
      author: A,
      ops: [{ op: 'clip.update', args: { clipId: 'clp_a', keyframes: { x: [{ at: 0, value: 5 }] } } }],
    }),
  ).toThrow();
});

it('trims a speed-ramped clip using the area under the curve and rebases its keys', () => {
  const source = fixture({
    duration: 4,
    in: 0.5,
    keyframes: {
      scale: [
        { at: 0, value: 1, ease: 'linear' },
        { at: 2, value: 3, ease: 'linear' },
      ],
      speed: [
        { at: 0, value: 1, ease: 'linear' },
        { at: 2, value: 3, ease: 'linear' },
      ],
    },
  });
  /* One second into a 1 -> 3 ramp consumes ∫0..1 (1 + t) dt = 1.5 source seconds. */
  const out = applyBatch(source, {
    author: A,
    ops: [{ op: 'clip.trim', args: { clipId: 'clp_a', start: 1 } }],
  });
  const clip = only(out.project);
  expect(clip.start).toBe(1);
  expect(clip.in).toBeCloseTo(2);
  expect(clip.duration).toBeCloseTo(3);
  expect(clip.keyframes.scale).toEqual([
    { at: 0, value: 2, ease: 'linear' },
    { at: 1, value: 3, ease: 'linear' },
  ]);
  expect(clip.keyframes.speed).toEqual([
    { at: 0, value: 2, ease: 'linear' },
    { at: 1, value: 3, ease: 'linear' },
  ]);
});

it('splits a keyframed clip at the seam, keeping both halves animated', () => {
  const source = fixture({
    duration: 4,
    in: 0.5,
    keyframes: {
      scale: [
        { at: 0, value: 1, ease: 'linear' },
        { at: 2, value: 3, ease: 'linear' },
        { at: 4, value: 1, ease: 'linear' },
      ],
      speed: [
        { at: 0, value: 1, ease: 'linear' },
        { at: 2, value: 3, ease: 'linear' },
        { at: 4, value: 3, ease: 'linear' },
      ],
    },
  });
  const out = applyBatch(source, {
    author: A,
    ops: [{ op: 'clip.split', args: { clipId: 'clp_a', at: 2 } }],
  });
  const [first, second] = out.project.tracks[0]!.clips.sort((a, b) => a.start - b.start);
  expect(first!.duration).toBeCloseTo(2);
  expect(first!.keyframes.scale).toEqual([
    { at: 0, value: 1, ease: 'linear' },
    { at: 2, value: 3, ease: 'linear' },
  ]);
  expect(second!.start).toBeCloseTo(2);
  /* The ramp 1 -> 3 over 2 s consumes 4 source seconds. */
  expect(second!.in).toBeCloseTo(0.5 + 4);
  expect(second!.duration).toBeCloseTo(2);
  expect(second!.keyframes.scale).toEqual([
    { at: 0, value: 3, ease: 'linear' },
    { at: 2, value: 1, ease: 'linear' },
  ]);
});

it('slices keyframes at the new end when the tail is trimmed', () => {
  const source = fixture({
    start: 0,
    duration: 4,
    in: 0,
    keyframes: { opacity: [{ at: 0, value: 1, ease: 'linear' }, { at: 4, value: 0, ease: 'linear' }] },
  });
  const out = applyBatch(source, {
    author: A,
    ops: [{ op: 'clip.trim', args: { clipId: 'clp_a', duration: 3 } }],
  });
  const clip = only(out.project);
  /* Timing is kept, not rescaled: the 0 -> 4 fade is cut at 3, where it has reached 0.25. */
  expect(clip.keyframes.opacity).toEqual([
    { at: 0, value: 1, ease: 'linear' },
    { at: 3, value: 0.25, ease: 'linear' },
  ]);
});

it('reports a 3-way conflict when both sides changed keyframes', () => {
  const base = fixture();
  const ours = fixture({ keyframes: { scale: [{ at: 0, value: 2, ease: 'linear' }] } });
  const theirs = fixture({ keyframes: { scale: [{ at: 0, value: 3, ease: 'linear' }] } });
  const { conflicts, project } = mergeProjects(base, ours, theirs);
  expect(conflicts.some((conflict) => conflict.path.includes('keyframes'))).toBe(true);
  expect(only(project).keyframes.scale?.[0]?.value).toBe(2);
});
