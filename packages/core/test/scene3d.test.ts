import { CAMERA_DEFAULTS, parseProject, type Project } from '@xuemint/schema';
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
    assets: [{ id: 'ast_1', kind: 'video', path: 'assets/ast_1.mp4', duration: 10, width: 320, height: 180 }],
    tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_1', start: 0, duration: 4, in: 0 }] }],
    ...extra,
  });
}

type Row = {
  name: string;
  project?: Project;
  ops: OpInvocation[];
  expect?: (project: Project) => void;
  error?: string;
};

const rows: Row[] = [
  {
    name: 'camera.set turns the camera on and moves it',
    ops: [{ op: 'camera.set', args: { enabled: true, x: 0.4, y: 0.6, z: 1.5, rotateY: -12, fov: 40, aperture: 0.5 } }],
    expect: (p) => {
      expect(p.camera).toMatchObject({ enabled: true, x: 0.4, y: 0.6, z: 1.5, rotateY: -12, fov: 40, aperture: 0.5 });
      expect(p.camera.rotateX).toBe(0);
      expect(p.camera.focus).toBe(1);
    },
  },
  {
    name: 'camera.set keeps fields it does not name',
    project: fixture({ camera: { enabled: true, x: 0.3, z: 1.4, aperture: 0.4 } }),
    ops: [{ op: 'camera.set', args: { y: 0.7 } }],
    expect: (p) => {
      expect(p.camera).toMatchObject({ enabled: true, x: 0.3, y: 0.7, z: 1.4, aperture: 0.4 });
    },
  },
  {
    name: 'camera.set replaces and clears move keys',
    ops: [
      { op: 'camera.set', args: { enabled: true, keys: [{ at: 0, x: 0.2, ease: 'ease-in-out' }, { at: 2, x: 0.8, z: 1.2 }] } },
      { op: 'camera.set', args: { keys: [{ at: 0, rotateY: 10 }] } },
    ],
    expect: (p) => {
      expect(p.camera.keys).toEqual([{ at: 0, rotateY: 10, ease: 'linear' }]);
    },
  },
  {
    name: 'camera.set clears keys with null and resets with reset',
    project: fixture({ camera: { enabled: true, x: 0.3, keys: [{ at: 0, x: 0.2, ease: 'linear' }] } }),
    ops: [{ op: 'camera.set', args: { keys: null } }, { op: 'camera.set', args: { reset: true } }],
    expect: (p) => {
      expect(p.camera).toEqual({ ...CAMERA_DEFAULTS, keys: [] });
    },
  },
  { name: 'camera.set refuses an out-of-range field', ops: [{ op: 'camera.set', args: { fov: 5 } }], error: 'INVALID_ARGS' },
  { name: 'camera.set refuses an empty call', ops: [{ op: 'camera.set', args: {} }], error: 'INVALID_ARGS' },
  { name: 'camera.set refuses too many keys', ops: [{ op: 'camera.set', args: { keys: Array.from({ length: 25 }, (_, i) => ({ at: i * 0.1, x: 0.5 })) } }], error: 'INVALID_ARGS' },
  {
    name: 'light.add fills defaults and generates an id',
    ops: [{ op: 'light.add', args: { x: 0.25, y: 0.75 } }],
    expect: (p) => {
      expect(p.lights).toHaveLength(1);
      expect(p.lights[0]).toMatchObject({ x: 0.25, y: 0.75, z: 1, color: '#FFFFFF', intensity: 1, radius: 2 });
      expect(p.lights[0]!.id).toMatch(/^lit_/);
    },
  },
  {
    name: 'light.add accepts an explicit id and colour',
    ops: [{ op: 'light.add', args: { id: 'key', x: 0.5, y: 0.2, z: 2, color: '#FFD0A0', intensity: 1.5, radius: 3 } }],
    expect: (p) => {
      expect(p.lights[0]).toEqual({ id: 'key', x: 0.5, y: 0.2, z: 2, color: '#FFD0A0', intensity: 1.5, radius: 3, shadows: false });
    },
  },
  { name: 'light.add refuses a duplicate id', project: fixture({ lights: [{ id: 'key', x: 0.5, y: 0.5, z: 1, color: '#FFFFFF', intensity: 1, radius: 2 }] }), ops: [{ op: 'light.add', args: { id: 'key', x: 0.2, y: 0.2 } }], error: 'INVALID_ARGS' },
  { name: 'light.add refuses a bad colour', ops: [{ op: 'light.add', args: { x: 0.5, y: 0.5, color: 'white' } }], error: 'INVALID_ARGS' },
  {
    name: 'light.add refuses a fifth light',
    project: fixture({
      lights: [0, 1, 2, 3].map((i) => ({ id: `l${i}`, x: 0.5, y: 0.5, z: 1, color: '#FFFFFF', intensity: 1, radius: 2 })),
    }),
    ops: [{ op: 'light.add', args: { x: 0.2, y: 0.2 } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'light.update moves and recolours one light',
    project: fixture({ lights: [{ id: 'key', x: 0.5, y: 0.5, z: 1, color: '#FFFFFF', intensity: 1, radius: 2 }] }),
    ops: [{ op: 'light.update', args: { lightId: 'key', x: 0.2, color: '#00FFAA', intensity: 0.5 } }],
    expect: (p) => {
      expect(p.lights[0]).toEqual({ id: 'key', x: 0.2, y: 0.5, z: 1, color: '#00FFAA', intensity: 0.5, radius: 2, shadows: false });
    },
  },
  { name: 'light.update refuses an unknown light', ops: [{ op: 'light.update', args: { lightId: 'nope', x: 0.2 } }], error: 'LIGHT_NOT_FOUND' },
  { name: 'light.update refuses an empty call', project: fixture({ lights: [{ id: 'key', x: 0.5, y: 0.5, z: 1, color: '#FFFFFF', intensity: 1, radius: 2 }] }), ops: [{ op: 'light.update', args: { lightId: 'key' } }], error: 'INVALID_ARGS' },
  {
    name: 'light.remove drops one light',
    project: fixture({ lights: [{ id: 'key', x: 0.5, y: 0.5, z: 1, color: '#FFFFFF', intensity: 1, radius: 2 }, { id: 'fill', x: 0.2, y: 0.2, z: 1, color: '#FFFFFF', intensity: 1, radius: 2 }] }),
    ops: [{ op: 'light.remove', args: { lightId: 'key' } }],
    expect: (p) => {
      expect(p.lights.map((light) => light.id)).toEqual(['fill']);
    },
  },
  { name: 'light.remove refuses an unknown light', ops: [{ op: 'light.remove', args: { lightId: 'nope' } }], error: 'LIGHT_NOT_FOUND' },
  {
    name: 'clip.add places a picture clip in depth and tilt',
    ops: [{ op: 'clip.add', args: { id: 'clp_b', trackId: 'trk_v1', assetId: 'ast_1', start: 5, duration: 1, z: 0.5, rotateX: 15, rotateY: -25 } }],
    expect: (p) => {
      expect(p.tracks[0]!.clips.find((clip) => clip.id === 'clp_b')).toMatchObject({ z: 0.5, rotateX: 15, rotateY: -25 });
    },
  },
  {
    name: 'clip.update changes depth and tilt',
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', z: -0.5, rotateX: 30, rotateY: 45 } }],
    expect: (p) => {
      expect(p.tracks[0]!.clips[0]).toMatchObject({ z: -0.5, rotateX: 30, rotateY: 45 });
    },
  },
  { name: 'clip.update refuses a depth past the camera', ops: [{ op: 'clip.update', args: { clipId: 'clp_a', z: 1 } }], error: 'INVALID_ARGS' },
  { name: 'clip.update refuses an out-of-range tilt', ops: [{ op: 'clip.update', args: { clipId: 'clp_a', rotateY: 200 } }], error: 'INVALID_ARGS' },
  {
    name: 'clip.update accepts depth and tilt keyframes',
    ops: [
      {
        op: 'clip.update',
        args: {
          clipId: 'clp_a',
          keyframes: {
            z: [{ at: 0, value: 0, ease: 'linear' }, { at: 2, value: 0.6, ease: 'ease-in-out' }],
            rotateY: [{ at: 0, value: 0, ease: 'linear' }, { at: 4, value: 60, ease: 'linear' }],
          },
        },
      },
    ],
    expect: (p) => {
      expect(p.tracks[0]!.clips[0]!.keyframes.z).toHaveLength(2);
      expect(p.tracks[0]!.clips[0]!.keyframes.rotateY).toHaveLength(2);
    },
  },
];

for (const row of rows) {
  it(row.name, () => {
    let outcome: Project | undefined;
    try {
      outcome = applyBatch(row.project ?? fixture(), { author: A, ops: row.ops });
    } catch (error) {
      if (row.error === undefined) throw error;
      expect((error as { code?: string }).code).toBe(row.error);
      return;
    }
    if (row.error !== undefined) throw new Error(`expected ${row.error}`);
    row.expect?.(outcome!.project);
  });
}

describe('scene3d merge', () => {
  it('merges depth edits on different clips and reports a depth both sides changed', () => {
    const base = fixture();
    const ours = applyBatch(base, { author: A, ops: [{ op: 'clip.update', args: { clipId: 'clp_a', z: 0.4 } }] }).project;
    const theirs = applyBatch(base, { author: A, ops: [{ op: 'clip.update', args: { clipId: 'clp_a', rotateY: 20 } }] }).project;
    const merged = mergeProjects(base, ours, theirs);
    expect(merged.conflicts).toEqual([]);
    expect(merged.project.tracks[0]!.clips[0]).toMatchObject({ z: 0.4, rotateY: 20 });
    const clash = applyBatch(base, { author: A, ops: [{ op: 'clip.update', args: { clipId: 'clp_a', z: -0.4 } }] }).project;
    const conflict = mergeProjects(base, ours, clash);
    expect(conflict.conflicts).toEqual([{ path: 'tracks/trk_v1/clips/clp_a/z', kind: 'both-modified', winner: 'ours' }]);
    expect(conflict.project.tracks[0]!.clips[0]!.z).toBe(0.4);
  });

  it('merges camera and lights edits from both sides', () => {
    const base = fixture();
    const ours = applyBatch(base, { author: A, ops: [{ op: 'camera.set', args: { enabled: true, x: 0.4 } }, { op: 'light.add', args: { id: 'key', x: 0.5, y: 0.5 } }] }).project;
    const theirs = applyBatch(base, { author: A, ops: [{ op: 'light.add', args: { id: 'fill', x: 0.2, y: 0.2 } }] }).project;
    const merged = mergeProjects(base, ours, theirs);
    expect(merged.conflicts).toEqual([]);
    expect(merged.project.camera).toMatchObject({ enabled: true, x: 0.4 });
    expect(merged.project.lights.map((light) => light.id)).toEqual(['key', 'fill']);
    const clash = applyBatch(base, { author: A, ops: [{ op: 'camera.set', args: { enabled: true, x: 0.7 } }] }).project;
    const conflict = mergeProjects(base, ours, clash);
    expect(conflict.conflicts).toEqual([{ path: 'camera', kind: 'both-modified', winner: 'ours' }]);
    expect(conflict.project.camera.x).toBe(0.4);
  });
});
