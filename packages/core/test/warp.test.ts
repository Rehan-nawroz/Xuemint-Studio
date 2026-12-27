import { parseProject, regularMeshPoints, type Project } from '@xuemint/schema';
import { describe, expect, it } from 'vitest';
import { applyBatch, mergeProjects, type Author, type OpInvocation } from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };

function fixture(extra: Record<string, unknown> = {}): Project {
  return parseProject({
    schemaVersion: 1,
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
      { id: 'ast_2', kind: 'audio', path: 'assets/ast_2.wav', duration: 10, width: null, height: null, hasAudio: true },
    ],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [
          { id: 'clp_a', assetId: 'ast_1', start: 0, duration: 4, in: 0 },
          { id: 'clp_t', assetId: null, start: 0, duration: 2, text: { value: 'hi' } },
          { id: 'clp_adj', assetId: null, start: 0, duration: 2, adjustment: true },
          { id: 'clp_null', assetId: null, start: 0, duration: 2, nullObject: true },
          { id: 'clp_shape', assetId: null, start: 0, duration: 2, shape: { shapes: [{ kind: 'rect', center: { x: 0.5, y: 0.5 }, size: { w: 0.5, h: 0.5 } }] } },
          { id: 'clp_p', assetId: null, start: 0, duration: 2, particles: { preset: 'dust' } },
        ],
      },
      { id: 'trk_a1', kind: 'audio', clips: [{ id: 'clp_snd', assetId: 'ast_2', start: 0, duration: 4, in: 0 }] },
    ],
    ...extra,
  });
}

const pins = [{ x: 0.5, y: 0.5, keyframes: [{ at: 0, x: 0.5, y: 0.5 }, { at: 2, x: 0.65, y: 0.5 }] }];
const liquify = [{ mode: 'push', x: 0.5, y: 0.5, radius: 0.25, strength: 0.8, dx: 0.1, dy: 0 }];

type Row = {
  name: string;
  project?: Project;
  ops: OpInvocation[];
  expect?: (project: Project) => void;
  error?: string;
};

const rows: Row[] = [
  {
    name: 'warp.set stores pins, a regular mesh and liquify strokes',
    ops: [{ op: 'warp.set', args: { clipId: 'clp_a', pins, mesh: { cols: 3, rows: 3 }, liquify } }],
    expect: (p) => {
      const warp = p.tracks[0]!.clips[0]!.warp;
      expect(warp).not.toBeNull();
      expect(warp!.pins).toHaveLength(1);
      expect(warp!.pins[0]!.keyframes).toHaveLength(2);
      expect(warp!.pins[0]!.keyframes[1]!.x).toBe(0.65);
      expect(warp!.mesh!.cols).toBe(3);
      expect(warp!.mesh!.rows).toBe(3);
      expect(warp!.mesh!.points).toEqual(regularMeshPoints(3, 3));
      expect(warp!.mesh!.keyframes).toEqual([]);
      expect(warp!.liquify).toHaveLength(1);
      expect(warp!.liquify[0]!.mode).toBe('push');
      expect(warp!.liquify[0]!.radius).toBe(0.25);
    },
  },
  {
    name: 'warp.set stores a mesh with explicit points and keyframes',
    ops: [
      {
        op: 'warp.set',
        args: {
          clipId: 'clp_a',
          mesh: {
            cols: 2,
            rows: 2,
            points: regularMeshPoints(2, 2),
            keyframes: [{ at: 0, points: regularMeshPoints(2, 2) }, { at: 2, points: regularMeshPoints(2, 2).map((point) => ({ x: point.x, y: point.y + 0.1 })) }],
          },
        },
      },
    ],
    expect: (p) => {
      const warp = p.tracks[0]!.clips[0]!.warp;
      expect(warp!.mesh!.keyframes).toHaveLength(2);
      expect(warp!.mesh!.keyframes[1]!.points[0]!.y).toBeCloseTo(0.1, 6);
      expect(warp!.pins).toEqual([]);
      expect(warp!.liquify).toEqual([]);
    },
  },
  {
    name: 'warp.set refuses an unknown clip',
    ops: [{ op: 'warp.set', args: { clipId: 'clp_none', pins } }],
    error: 'CLIP_NOT_FOUND',
  },
  {
    name: 'warp.set refuses a text clip',
    ops: [{ op: 'warp.set', args: { clipId: 'clp_t', pins } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'warp.set refuses an adjustment layer',
    ops: [{ op: 'warp.set', args: { clipId: 'clp_adj', pins } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'warp.set refuses a null object',
    ops: [{ op: 'warp.set', args: { clipId: 'clp_null', pins } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'warp.set refuses a shape layer',
    ops: [{ op: 'warp.set', args: { clipId: 'clp_shape', pins } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'warp.set refuses a particle layer',
    ops: [{ op: 'warp.set', args: { clipId: 'clp_p', pins } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'warp.set refuses an audio clip',
    ops: [{ op: 'warp.set', args: { clipId: 'clp_snd', pins } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'warp.set refuses a keyframe past the clip duration',
    ops: [{ op: 'warp.set', args: { clipId: 'clp_a', pins: [{ x: 0.5, y: 0.5, keyframes: [{ at: 9, x: 0.6, y: 0.5 }] }] } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'warp.set refuses a mesh with the wrong point count',
    ops: [{ op: 'warp.set', args: { clipId: 'clp_a', mesh: { cols: 3, rows: 3, points: regularMeshPoints(2, 2) } } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'warp.set refuses a liquify stroke with a bad radius',
    ops: [{ op: 'warp.set', args: { clipId: 'clp_a', liquify: [{ mode: 'push', x: 0.5, y: 0.5, radius: 0.005 }] } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'warp.remove clears the warp',
    project: fixture({
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [{ id: 'clp_a', assetId: 'ast_1', start: 0, duration: 4, warp: { pins, mesh: null, liquify } }],
        },
      ],
    }),
    ops: [{ op: 'warp.remove', args: { clipId: 'clp_a' } }],
    expect: (p) => {
      expect(p.tracks[0]!.clips[0]!.warp).toBeNull();
    },
  },
  {
    name: 'warp.remove refuses a clip with no warp',
    ops: [{ op: 'warp.remove', args: { clipId: 'clp_a' } }],
    error: 'INVALID_ARGS',
  },
];

for (const row of rows) {
  it(row.name, () => {
    let outcome: Project | undefined;
    try {
      outcome = applyBatch(row.project ?? fixture(), { author: A, ops: row.ops }).project;
    } catch (error) {
      if (row.error === undefined) throw error;
      expect((error as { code?: string }).code).toBe(row.error);
      return;
    }
    if (row.error !== undefined) throw new Error(`expected ${row.error}`);
    row.expect?.(outcome!);
  });
}

describe('warp merge (A40)', () => {
  const warped = (x: number): Project =>
    fixture({
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            {
              id: 'clp_a',
              assetId: 'ast_1',
              start: 0,
              duration: 4,
              warp: { pins: [{ x: 0.5, y: 0.5, keyframes: [{ at: 0, x, y: 0.5 }] }], mesh: null, liquify: [] },
            },
          ],
        },
      ],
    });

  it('takes their warp when ours did not change it', () => {
    const base = fixture();
    const ours = fixture();
    const theirs = warped(0.6);
    const { project, conflicts } = mergeProjects(base, ours, theirs);
    expect(project.tracks[0]!.clips[0]!.warp?.pins[0]!.keyframes[0]!.x).toBe(0.6);
    expect(conflicts).toEqual([]);
  });

  it('reports a conflict when both sides warp the same clip differently', () => {
    const base = fixture();
    const ours = warped(0.6);
    const theirs = warped(0.7);
    const { project, conflicts } = mergeProjects(base, ours, theirs);
    expect(project.tracks[0]!.clips[0]!.warp?.pins[0]!.keyframes[0]!.x).toBe(0.6);
    expect(conflicts.some((conflict) => conflict.path === 'tracks/trk_v1/clips/clp_a/warp')).toBe(true);
  });
});
