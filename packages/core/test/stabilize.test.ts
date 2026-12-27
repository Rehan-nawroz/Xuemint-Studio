import { parseProject, type Project } from '@xuemint/schema';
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
          { id: 'clp_shape', assetId: null, start: 0, duration: 2, shape: { shapes: [{ kind: 'rect', center: { x: 0.5, y: 0.5 }, size: { w: 0.5, h: 0.5 } }] } },
          { id: 'clp_p', assetId: null, start: 0, duration: 2, particles: { preset: 'dust' } },
        ],
      },
      { id: 'trk_a1', kind: 'audio', clips: [{ id: 'clp_snd', assetId: 'ast_2', start: 0, duration: 4, in: 0 }] },
    ],
    ...extra,
  });
}

const path = [
  { at: 0, x: 0.02, y: -0.01, scale: 1.111111, rotation: 0, shear: 0 },
  { at: 2, x: -0.02, y: 0.01, scale: 1.111111, rotation: 0.5, shear: -0.004 },
  { at: 4, x: 0, y: 0, scale: 1.111111, rotation: 0, shear: 0 },
];

type Row = {
  name: string;
  project?: Project;
  ops: OpInvocation[];
  expect?: (project: Project) => void;
  error?: string;
};

const rows: Row[] = [
  {
    name: 'stabilize.set stores the settings and correction path on the clip',
    ops: [
      {
        op: 'stabilize.set',
        args: { clipId: 'clp_a', smoothness: 0.6, crop: 0.08, method: 'similarity', rollingShutter: 0.5, path },
      },
    ],
    expect: (p) => {
      const clip = p.tracks[0]!.clips[0]!;
      expect(clip.stabilize).not.toBeNull();
      expect(clip.stabilize!.smoothness).toBe(0.6);
      expect(clip.stabilize!.crop).toBe(0.08);
      expect(clip.stabilize!.method).toBe('similarity');
      expect(clip.stabilize!.rollingShutter).toBe(0.5);
      expect(clip.stabilize!.path).toHaveLength(3);
      expect(clip.stabilize!.path[1]!.shear).toBe(-0.004);
    },
  },
  {
    name: 'stabilize.set fills defaults for omitted settings',
    ops: [{ op: 'stabilize.set', args: { clipId: 'clp_a', path } }],
    expect: (p) => {
      const stabilize = p.tracks[0]!.clips[0]!.stabilize!;
      expect(stabilize.smoothness).toBe(0.5);
      expect(stabilize.crop).toBe(0.05);
      expect(stabilize.method).toBe('position');
      expect(stabilize.rollingShutter).toBe(0);
    },
  },
  {
    name: 'stabilize.set replaces an earlier stabilisation',
    project: fixture({ tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_1', start: 0, duration: 4, stabilize: { smoothness: 0.2, crop: 0.02, method: 'position', rollingShutter: 0, path: [{ at: 0, x: 0, y: 0, scale: 1.05, rotation: 0, shear: 0 }] } }] }] }),
    ops: [{ op: 'stabilize.set', args: { clipId: 'clp_a', smoothness: 0.9, crop: 0.1, method: 'similarity', path } }],
    expect: (p) => {
      const stabilize = p.tracks[0]!.clips[0]!.stabilize!;
      expect(stabilize.smoothness).toBe(0.9);
      expect(stabilize.path).toHaveLength(3);
    },
  },
  {
    name: 'stabilize.set refuses an audio-track clip',
    ops: [{ op: 'stabilize.set', args: { clipId: 'clp_snd', path } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'stabilize.set refuses an adjustment layer',
    ops: [{ op: 'stabilize.set', args: { clipId: 'clp_adj', path } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'stabilize.set refuses a text clip',
    ops: [{ op: 'stabilize.set', args: { clipId: 'clp_t', path } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'stabilize.set refuses a shape clip',
    ops: [{ op: 'stabilize.set', args: { clipId: 'clp_shape', path } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'stabilize.set refuses a particle clip',
    ops: [{ op: 'stabilize.set', args: { clipId: 'clp_p', path } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'stabilize.set refuses a clip without an asset',
    project: fixture({ tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_null', assetId: null, start: 0, duration: 2, nullObject: true }] }] }),
    ops: [{ op: 'stabilize.set', args: { clipId: 'clp_null', path } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'stabilize.set refuses a path past the clip end',
    ops: [{ op: 'stabilize.set', args: { clipId: 'clp_a', path: [{ at: 9, x: 0, y: 0, scale: 1, rotation: 0, shear: 0 }] } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'stabilize.set refuses a descending path',
    ops: [
      {
        op: 'stabilize.set',
        args: {
          clipId: 'clp_a',
          path: [
            { at: 1, x: 0, y: 0, scale: 1, rotation: 0, shear: 0 },
            { at: 1, x: 0, y: 0, scale: 1, rotation: 0, shear: 0 },
          ],
        },
      },
    ],
    error: 'INVALID_ARGS',
  },
  {
    name: 'stabilize.set refuses an unknown clip',
    ops: [{ op: 'stabilize.set', args: { clipId: 'clp_none', path } }],
    error: 'CLIP_NOT_FOUND',
  },
  {
    name: 'stabilize.remove clears the stabilisation',
    project: fixture({ tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_1', start: 0, duration: 4, stabilize: { smoothness: 0.5, crop: 0.05, method: 'position', rollingShutter: 0, path: [{ at: 0, x: 0, y: 0, scale: 1.05, rotation: 0, shear: 0 }] } }] }] }),
    ops: [{ op: 'stabilize.remove', args: { clipId: 'clp_a' } }],
    expect: (p) => {
      expect(p.tracks[0]!.clips[0]!.stabilize).toBeNull();
    },
  },
  {
    name: 'stabilize.remove refuses a clip that is not stabilised',
    ops: [{ op: 'stabilize.remove', args: { clipId: 'clp_a' } }],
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

describe('stabilize merge (A37)', () => {
  const stabilized = (smoothness: number): Project =>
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
              stabilize: { smoothness, crop: 0.05, method: 'position', rollingShutter: 0, path: [{ at: 0, x: 0, y: 0, scale: 1.05, rotation: 0, shear: 0 }] },
            },
          ],
        },
      ],
    });

  it('takes their stabilisation when ours did not change it', () => {
    const base = fixture();
    const ours = fixture();
    const theirs = stabilized(0.7);
    const { project, conflicts } = mergeProjects(base, ours, theirs);
    expect(project.tracks[0]!.clips[0]!.stabilize?.smoothness).toBe(0.7);
    expect(conflicts).toEqual([]);
  });

  it('reports a conflict when both sides stabilise the same clip differently', () => {
    const base = fixture();
    const ours = stabilized(0.3);
    const theirs = stabilized(0.8);
    const { project, conflicts } = mergeProjects(base, ours, theirs);
    expect(project.tracks[0]!.clips[0]!.stabilize?.smoothness).toBe(0.3);
    expect(conflicts.some((conflict) => conflict.path === 'tracks/trk_v1/clips/clp_a/stabilize')).toBe(true);
  });
});
