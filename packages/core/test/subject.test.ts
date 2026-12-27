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

const square = [
  { x: 0.3, y: 0.3 },
  { x: 0.7, y: 0.3 },
  { x: 0.7, y: 0.7 },
  { x: 0.3, y: 0.7 },
];

const path = [
  { at: 0, points: square },
  { at: 1, points: square.map((point) => ({ x: point.x + 0.05, y: point.y })) },
  { at: 2, points: square.map((point) => ({ x: point.x + 0.1, y: point.y })) },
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
    name: 'subject.set stores the record and the outline path',
    ops: [
      {
        op: 'subject.set',
        args: { clipId: 'clp_a', seed: { x: 0.5, y: 0.5 }, tolerance: 0.2, feather: 0.03, edgeSnap: 0.7, mode: 'hide', coverage: 0.16, path },
      },
    ],
    expect: (p) => {
      const clip = p.tracks[0]!.clips[0]!;
      expect(clip.subject).not.toBeNull();
      expect(clip.subject!.seed).toEqual({ x: 0.5, y: 0.5 });
      expect(clip.subject!.tolerance).toBe(0.2);
      expect(clip.subject!.feather).toBe(0.03);
      expect(clip.subject!.edgeSnap).toBe(0.7);
      expect(clip.subject!.mode).toBe('hide');
      expect(clip.subject!.points).toBe(4);
      expect(clip.subject!.sampleCount).toBe(3);
      expect(clip.subject!.coverage).toBe(0.16);
      expect(clip.subject!.maskId).toBe('subject');
      expect(clip.subject!.path).toHaveLength(3);
      expect(clip.subject!.path[2]!.points[0]!.x).toBeCloseTo(0.4, 6);
      expect(clip.mask).toHaveLength(0);
    },
  },
  {
    name: 'subject.set fills defaults for omitted settings',
    ops: [{ op: 'subject.set', args: { clipId: 'clp_a', path } }],
    expect: (p) => {
      const subject = p.tracks[0]!.clips[0]!.subject!;
      expect(subject.seed).toBeNull();
      expect(subject.tolerance).toBe(0.15);
      expect(subject.feather).toBe(0.02);
      expect(subject.edgeSnap).toBe(0.5);
      expect(subject.mode).toBe('show');
      expect(subject.coverage).toBe(0);
      expect(subject.points).toBe(4);
      expect(subject.sampleCount).toBe(3);
    },
  },
  {
    name: 'subject.set replaces an earlier isolation',
    project: fixture({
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
              subject: { seed: null, tolerance: 0.15, feather: 0.02, edgeSnap: 0.5, mode: 'show', points: 4, sampleCount: 1, coverage: 0.1, maskId: 'subject', path: [{ at: 0, points: square }] },
            },
          ],
        },
      ],
    }),
    ops: [{ op: 'subject.set', args: { clipId: 'clp_a', mode: 'hide', path } }],
    expect: (p) => {
      const subject = p.tracks[0]!.clips[0]!.subject!;
      expect(subject.mode).toBe('hide');
      expect(subject.path).toHaveLength(3);
      expect(subject.sampleCount).toBe(3);
    },
  },
  {
    name: 'subject.set refuses an audio-track clip',
    ops: [{ op: 'subject.set', args: { clipId: 'clp_snd', path } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'subject.set refuses an adjustment layer',
    ops: [{ op: 'subject.set', args: { clipId: 'clp_adj', path } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'subject.set refuses a text clip',
    ops: [{ op: 'subject.set', args: { clipId: 'clp_t', path } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'subject.set refuses a shape clip',
    ops: [{ op: 'subject.set', args: { clipId: 'clp_shape', path } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'subject.set refuses a particle clip',
    ops: [{ op: 'subject.set', args: { clipId: 'clp_p', path } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'subject.set refuses a null object',
    project: fixture({ tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_null', assetId: null, start: 0, duration: 2, nullObject: true }] }] }),
    ops: [{ op: 'subject.set', args: { clipId: 'clp_null', path } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'subject.set refuses a composition clip',
    project: fixture({
      tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_comp', assetId: null, compId: 'cmp_1', start: 0, duration: 2 }] }],
      compositions: [{ id: 'cmp_1', name: 'Comp', tracks: [] }],
    }),
    ops: [{ op: 'subject.set', args: { clipId: 'clp_comp', path } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'subject.set refuses a sample past the clip end',
    ops: [{ op: 'subject.set', args: { clipId: 'clp_a', path: [{ at: 9, points: square }] } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'subject.set refuses descending samples',
    ops: [{ op: 'subject.set', args: { clipId: 'clp_a', path: [{ at: 1, points: square }, { at: 1, points: square }] } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'subject.set refuses samples with different vertex counts',
    ops: [{ op: 'subject.set', args: { clipId: 'clp_a', path: [{ at: 0, points: square }, { at: 1, points: square.slice(0, 3) }] } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'subject.set refuses an unknown clip',
    ops: [{ op: 'subject.set', args: { clipId: 'clp_none', path } }],
    error: 'CLIP_NOT_FOUND',
  },
  {
    name: 'subject.remove clears the record',
    project: fixture({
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
              subject: { seed: null, tolerance: 0.15, feather: 0.02, edgeSnap: 0.5, mode: 'show', points: 4, sampleCount: 1, coverage: 0.1, maskId: 'subject', path: [{ at: 0, points: square }] },
            },
          ],
        },
      ],
    }),
    ops: [{ op: 'subject.remove', args: { clipId: 'clp_a' } }],
    expect: (p) => {
      expect(p.tracks[0]!.clips[0]!.subject).toBeNull();
    },
  },
  {
    name: 'subject.remove refuses a clip that is not isolated',
    ops: [{ op: 'subject.remove', args: { clipId: 'clp_a' } }],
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

describe('subject merge (A38)', () => {
  const isolated = (mode: 'show' | 'hide'): Project =>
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
              subject: { seed: null, tolerance: 0.15, feather: 0.02, edgeSnap: 0.5, mode, points: 4, sampleCount: 1, coverage: 0.1, maskId: 'subject', path: [{ at: 0, points: square }] },
            },
          ],
        },
      ],
    });

  it('takes their subject when ours did not change it', () => {
    const base = fixture();
    const ours = fixture();
    const theirs = isolated('hide');
    const { project, conflicts } = mergeProjects(base, ours, theirs);
    expect(project.tracks[0]!.clips[0]!.subject?.mode).toBe('hide');
    expect(conflicts).toEqual([]);
  });

  it('reports a conflict when both sides isolate the same clip differently', () => {
    const base = fixture();
    const ours = isolated('show');
    const theirs = isolated('hide');
    const { project, conflicts } = mergeProjects(base, ours, theirs);
    expect(project.tracks[0]!.clips[0]!.subject?.mode).toBe('show');
    expect(conflicts.some((conflict) => conflict.path === 'tracks/trk_v1/clips/clp_a/subject')).toBe(true);
  });
});
