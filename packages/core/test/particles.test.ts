import { parseProject, type Project } from '@xuemint/schema';
import { describe, expect, it } from 'vitest';
import { applyBatch, mergeProjects, particlePlacementOps, type Author, type OpInvocation } from '../src/index.js';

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
    tracks: [
      { id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_1', start: 0, duration: 4, in: 0 }] },
      { id: 'trk_v2', kind: 'video', clips: [{ id: 'clp_p', assetId: null, start: 0, duration: 4, particles: {} }] },
      { id: 'trk_a1', kind: 'audio', clips: [] },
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
    name: 'clip.add creates a particle clip with a preset and overrides',
    ops: [{ op: 'clip.add', args: { id: 'clp_b', trackId: 'trk_v1', start: 5, duration: 3, particles: { preset: 'snow', count: 30, seed: 4 } } }],
    expect: (p) => {
      const clip = p.tracks[0]!.clips.find((candidate) => candidate.id === 'clp_b')!;
      expect(clip.particles).toEqual({ preset: 'snow', count: 30, seed: 4 });
      expect(clip.assetId).toBeNull();
      expect(clip.shape).toBeNull();
      expect(clip.model).toBeNull();
    },
  },
  {
    name: 'clip.add defaults a particle layer to dust with seed 1',
    ops: [{ op: 'clip.add', args: { id: 'clp_b', trackId: 'trk_v1', start: 5, duration: 3, particles: {} } }],
    expect: (p) => {
      const clip = p.tracks[0]!.clips.find((candidate) => candidate.id === 'clp_b')!;
      expect(clip.particles).toEqual({ preset: 'dust', seed: 1 });
    },
  },
  {
    name: 'clip.add refuses a particle layer combined with an asset',
    ops: [{ op: 'clip.add', args: { id: 'clp_b', trackId: 'trk_v1', assetId: 'ast_1', start: 5, duration: 3, particles: {} } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'clip.add refuses a particle layer combined with text',
    ops: [{ op: 'clip.add', args: { id: 'clp_b', trackId: 'trk_v1', start: 5, duration: 3, text: { value: 'hi' }, particles: {} } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'clip.add refuses a particle layer on an audio track',
    ops: [{ op: 'clip.add', args: { id: 'clp_b', trackId: 'trk_a1', start: 0, duration: 3, particles: {} } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'clip.add refuses an out-of-range particle count',
    ops: [{ op: 'clip.add', args: { id: 'clp_b', trackId: 'trk_v1', start: 5, duration: 3, particles: { count: 999 } } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'clip.setParticles replaces the particle layer and keeps timing and transform',
    ops: [{ op: 'clip.setParticles', args: { clipId: 'clp_p', particles: { preset: 'sparks', count: 50, seed: 9, color: '#FF0000' } } }],
    expect: (p) => {
      const clip = p.tracks[1]!.clips[0]!;
      expect(clip.particles).toEqual({ preset: 'sparks', count: 50, seed: 9, color: '#ff0000' });
      expect(clip.start).toBe(0);
      expect(clip.duration).toBe(4);
      expect(clip.x).toBe(0.5);
      expect(clip.assetId).toBeNull();
    },
  },
  {
    name: 'clip.setParticles accepts an empty layer and falls back to the preset defaults',
    ops: [{ op: 'clip.setParticles', args: { clipId: 'clp_p', particles: { preset: 'confetti' } } }],
    expect: (p) => {
      expect(p.tracks[1]!.clips[0]!.particles).toEqual({ preset: 'confetti', seed: 1 });
    },
  },
  { name: 'clip.setParticles refuses a clip that is not a particle layer', ops: [{ op: 'clip.setParticles', args: { clipId: 'clp_a', particles: {} } }], error: 'NOT_PARTICLE_CLIP' },
  { name: 'clip.setParticles refuses an unknown clip', ops: [{ op: 'clip.setParticles', args: { clipId: 'nope', particles: {} } }], error: 'CLIP_NOT_FOUND' },
  { name: 'clip.setParticles refuses out-of-range count', ops: [{ op: 'clip.setParticles', args: { clipId: 'clp_p', particles: { count: 0 } } }], error: 'INVALID_ARGS' },
  { name: 'clip.setParticles refuses out-of-range speed', ops: [{ op: 'clip.setParticles', args: { clipId: 'clp_p', particles: { speed: 9 } } }], error: 'INVALID_ARGS' },
  { name: 'clip.setParticles refuses an unknown field', ops: [{ op: 'clip.setParticles', args: { clipId: 'clp_p', particles: { preset: 'dust', bogus: 1 } } }], error: 'INVALID_ARGS' },
  {
    name: 'clip.setParticles accepts a sprite image asset and clip.add places a sprite particle layer',
    project: fixture({
      assets: [
        { id: 'ast_1', kind: 'video', path: 'assets/ast_1.mp4', duration: 10, width: 320, height: 180 },
        { id: 'ast_bill', kind: 'image', path: 'assets/bill.png', duration: null, width: 1200, height: 505 },
      ],
    }),
    ops: [
      { op: 'clip.setParticles', args: { clipId: 'clp_p', particles: { preset: 'confetti', sprite: 'ast_bill' } } },
      { op: 'clip.add', args: { id: 'clp_b', trackId: 'trk_v1', start: 5, duration: 3, particles: { preset: 'confetti', sprite: 'ast_bill' } } },
    ],
    expect: (p) => {
      expect(p.tracks[1]!.clips[0]!.particles).toEqual({ preset: 'confetti', seed: 1, sprite: 'ast_bill' });
      expect(p.tracks[0]!.clips.find((candidate) => candidate.id === 'clp_b')!.particles).toEqual({
        preset: 'confetti',
        seed: 1,
        sprite: 'ast_bill',
      });
    },
  },
  {
    name: 'clip.setParticles refuses a sprite asset that is not an image',
    ops: [{ op: 'clip.setParticles', args: { clipId: 'clp_p', particles: { preset: 'confetti', sprite: 'ast_1' } } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'clip.add refuses a missing sprite asset',
    ops: [{ op: 'clip.add', args: { id: 'clp_b', trackId: 'trk_v1', start: 5, duration: 3, particles: { preset: 'confetti', sprite: 'ast_missing' } } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'clip.setParticles refuses a locked track',
    project: fixture({ tracks: [{ id: 'trk_v1', kind: 'video', locked: true, clips: [{ id: 'clp_p', assetId: null, start: 0, duration: 4, particles: {} }] }] }),
    ops: [{ op: 'clip.setParticles', args: { clipId: 'clp_p', particles: { preset: 'snow' } } }],
    error: 'TRACK_LOCKED',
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

describe('particle placement (A35)', () => {
  it('creates a video track and a particle clip when the project has none', () => {
    const empty = fixture({ tracks: [] });
    const placement = particlePlacementOps(empty, 2, 'snow', 3);
    expect(placement.start).toBe(2);
    expect(placement.ops.map((op) => op.op)).toEqual(['track.add', 'clip.add']);
    const out = applyBatch(empty, { author: A, ops: placement.ops }).project;
    expect(out.tracks).toHaveLength(1);
    expect(out.tracks[0]!.kind).toBe('video');
    const clip = out.tracks[0]!.clips[0]!;
    expect(clip.id).toBe(placement.clipId);
    expect(clip.particles).toEqual({ preset: 'snow', seed: 1 });
    expect(clip.start).toBe(2);
    expect(clip.duration).toBe(3);
  });

  it('reuses the first free video track and lands after a clip that is in the way', () => {
    const base = fixture();
    const placement = particlePlacementOps(base, 0, 'sparks', 4);
    expect(placement.trackId).toBe('trk_v1');
    expect(placement.start).toBe(4);
    expect(placement.ops.map((op) => op.op)).toEqual(['clip.add']);
    const out = applyBatch(base, { author: A, ops: placement.ops }).project;
    expect(out.tracks[0]!.clips.map((clip) => clip.id)).toEqual(['clp_a', placement.clipId]);
    expect(out.tracks[0]!.clips[1]!.particles).toEqual({ preset: 'sparks', seed: 1 });
  });

  it('honours an explicit track and refuses an audio or unknown track', () => {
    const base = fixture();
    const placement = particlePlacementOps(base, 1, 'dust', 2, 'trk_v2');
    expect(placement.trackId).toBe('trk_v2');
    expect(placement.start).toBe(4);
    expect(() => particlePlacementOps(base, 0, 'dust', 2, 'trk_a1')).toThrow(/video track/i);
    expect(() => particlePlacementOps(base, 0, 'dust', 2, 'trk_nope')).toThrow(/No track/i);
  });
});

describe('particle merge (A35)', () => {
  it('merges a particle edit from one side with other edits from the other', () => {
    const base = fixture();
    const ours = applyBatch(base, { author: A, ops: [{ op: 'clip.setParticles', args: { clipId: 'clp_p', particles: { preset: 'snow', count: 20 } } }] }).project;
    const theirs = applyBatch(base, { author: A, ops: [{ op: 'clip.update', args: { clipId: 'clp_a', opacity: 0.5 } }] }).project;
    const merged = mergeProjects(base, ours, theirs);
    expect(merged.conflicts).toEqual([]);
    expect(merged.project.tracks[1]!.clips[0]!.particles).toEqual({ preset: 'snow', count: 20, seed: 1 });
    expect(merged.project.tracks[0]!.clips[0]!.opacity).toBe(0.5);
  });

  it('reports a particle layer both sides changed', () => {
    const base = fixture();
    const ours = applyBatch(base, { author: A, ops: [{ op: 'clip.setParticles', args: { clipId: 'clp_p', particles: { preset: 'snow' } } }] }).project;
    const theirs = applyBatch(base, { author: A, ops: [{ op: 'clip.setParticles', args: { clipId: 'clp_p', particles: { preset: 'smoke' } } }] }).project;
    const merged = mergeProjects(base, ours, theirs);
    expect(merged.conflicts).toEqual([{ path: 'tracks/trk_v2/clips/clp_p/particles', kind: 'both-modified', winner: 'ours' }]);
    expect(merged.project.tracks[1]!.clips[0]!.particles!.preset).toBe('snow');
  });
});
