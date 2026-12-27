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
      { id: 'ast_m1', kind: 'model', path: 'assets/ast_m1.obj', duration: null, width: null, height: null },
    ],
    tracks: [
      { id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_1', start: 0, duration: 4, in: 0 }] },
      { id: 'trk_v2', kind: 'video', clips: [{ id: 'clp_m', assetId: 'ast_m1', start: 0, duration: 4, model: {} }] },
    ],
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
    name: 'clip.add attaches a default model layer when the asset is a model',
    ops: [{ op: 'clip.add', args: { id: 'clp_b', trackId: 'trk_v1', assetId: 'ast_m1', start: 5, duration: 2 } }],
    expect: (p) => {
      const clip = p.tracks[0]!.clips.find((candidate) => candidate.id === 'clp_b')!;
      expect(clip.model).toEqual({ yaw: 0, pitch: 0, roll: 0, spin: 0, size: 0.8, color: '#ffffff', ambient: 0.35, wireframe: false, keys: [] });
      expect(clip.assetId).toBe('ast_m1');
    },
  },
  {
    name: 'clip.add accepts explicit model settings',
    ops: [{ op: 'clip.add', args: { id: 'clp_b', trackId: 'trk_v1', assetId: 'ast_m1', start: 5, duration: 2, model: { yaw: 45, pitch: 10, size: 0.5, color: '#FF8800', wireframe: true } } }],
    expect: (p) => {
      const clip = p.tracks[0]!.clips.find((candidate) => candidate.id === 'clp_b')!;
      expect(clip.model).toMatchObject({ yaw: 45, pitch: 10, size: 0.5, color: '#ff8800', wireframe: true, spin: 0 });
    },
  },
  {
    name: 'clip.add refuses a model layer on a non-model asset',
    ops: [{ op: 'clip.add', args: { id: 'clp_b', trackId: 'trk_v1', assetId: 'ast_1', start: 5, duration: 2, model: {} } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'clip.add refuses a model layer without an asset',
    ops: [{ op: 'clip.add', args: { id: 'clp_b', trackId: 'trk_v1', start: 5, duration: 2, model: {} } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'clip.add refuses a model layer combined with a shape',
    ops: [{ op: 'clip.add', args: { id: 'clp_b', trackId: 'trk_v1', assetId: 'ast_m1', start: 5, duration: 2, model: {}, shape: { shapes: [{ kind: 'rect', center: { x: 0.5, y: 0.5 }, size: { w: 0.2, h: 0.2 } }] } } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'clip.setModel replaces the model layer and keeps the asset and timing',
    ops: [{ op: 'clip.setModel', args: { clipId: 'clp_m', model: { yaw: 30, spin: 90, size: 0.6, ambient: 0.5, keys: [{ at: 0, yaw: 0 }, { at: 2, yaw: 180, ease: 'ease-in-out' }] } } }],
    expect: (p) => {
      const clip = p.tracks[1]!.clips[0]!;
      expect(clip.assetId).toBe('ast_m1');
      expect(clip.start).toBe(0);
      expect(clip.duration).toBe(4);
      expect(clip.model).toMatchObject({ yaw: 30, spin: 90, size: 0.6, ambient: 0.5 });
      expect(clip.model!.keys).toHaveLength(2);
      expect(clip.model!.keys[1]).toEqual({ at: 2, yaw: 180, ease: 'ease-in-out' });
    },
  },
  { name: 'clip.setModel refuses a clip that is not a model layer', ops: [{ op: 'clip.setModel', args: { clipId: 'clp_a', model: {} } }], error: 'NOT_MODEL_CLIP' },
  { name: 'clip.setModel refuses an unknown clip', ops: [{ op: 'clip.setModel', args: { clipId: 'nope', model: {} } }], error: 'CLIP_NOT_FOUND' },
  { name: 'clip.setModel refuses out-of-range rotation', ops: [{ op: 'clip.setModel', args: { clipId: 'clp_m', model: { yaw: 400 } } }], error: 'INVALID_ARGS' },
  { name: 'clip.setModel refuses a key past the clip end', ops: [{ op: 'clip.setModel', args: { clipId: 'clp_m', model: { keys: [{ at: 9, yaw: 90 }] } } }], error: 'INVALID_ARGS' },
  { name: 'clip.setModel refuses non-ascending keys', ops: [{ op: 'clip.setModel', args: { clipId: 'clp_m', model: { keys: [{ at: 2 }, { at: 1 }] } } }], error: 'INVALID_ARGS' },
  {
    name: 'asset.remove refuses while a model clip uses the asset and force removes the clip',
    ops: [{ op: 'asset.remove', args: { assetId: 'ast_m1' } }],
    error: 'ASSET_IN_USE',
  },
  {
    name: 'asset.remove force removes the model clip too',
    ops: [{ op: 'asset.remove', args: { assetId: 'ast_m1', force: true } }],
    expect: (p) => {
      expect(p.assets.map((asset) => asset.id)).toEqual(['ast_1']);
      expect(p.tracks[1]!.clips).toEqual([]);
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

describe('model merge', () => {
  it('merges a model edit from one side with other edits from the other', () => {
    const base = fixture();
    const ours = applyBatch(base, { author: A, ops: [{ op: 'clip.setModel', args: { clipId: 'clp_m', model: { yaw: 45 } } }] }).project;
    const theirs = applyBatch(base, { author: A, ops: [{ op: 'clip.update', args: { clipId: 'clp_a', opacity: 0.5 } }] }).project;
    const merged = mergeProjects(base, ours, theirs);
    expect(merged.conflicts).toEqual([]);
    expect(merged.project.tracks[1]!.clips[0]!.model!.yaw).toBe(45);
    expect(merged.project.tracks[0]!.clips[0]!.opacity).toBe(0.5);
  });

  it('reports a model both sides changed', () => {
    const base = fixture();
    const ours = applyBatch(base, { author: A, ops: [{ op: 'clip.setModel', args: { clipId: 'clp_m', model: { yaw: 45 } } }] }).project;
    const theirs = applyBatch(base, { author: A, ops: [{ op: 'clip.setModel', args: { clipId: 'clp_m', model: { pitch: 20 } } }] }).project;
    const merged = mergeProjects(base, ours, theirs);
    expect(merged.conflicts).toEqual([{ path: 'tracks/trk_v2/clips/clp_m/model', kind: 'both-modified', winner: 'ours' }]);
    expect(merged.project.tracks[1]!.clips[0]!.model!.yaw).toBe(45);
  });
});
