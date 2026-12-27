import { describe, expect, it } from 'vitest';
import {
  SUBJECT_MASK_ID,
  SUBJECT_POINTS_DEFAULT,
  SubjectSchema,
  isNeutralSubject,
  parseProject,
  subjectMaskFromSamples,
  subjectMaskOf,
  subjectProblem,
  subjectRotoMask,
  type Project,
  type Subject,
} from '../src/index.js';

const base = {
  schemaVersion: 4,
  id: 'prj_a38',
  name: 'A38',
  width: 320,
  height: 180,
  fps: 30,
  background: '#000000',
  revision: 0,
  updatedAt: '2026-01-01T00:00:00.000Z',
  assets: [{ id: 'ast_v', kind: 'video', path: 'assets/v.mp4', duration: 4, width: 320, height: 180 }],
};

const square = [
  { x: 0.3, y: 0.3 },
  { x: 0.7, y: 0.3 },
  { x: 0.7, y: 0.7 },
  { x: 0.3, y: 0.7 },
];

const path = [
  { at: 0, points: square },
  { at: 1, points: square.map((point) => ({ x: point.x + 0.05, y: point.y })) },
];

function subject(overrides: Record<string, unknown> = {}): Subject {
  return SubjectSchema.parse({
    seed: { x: 0.5, y: 0.5 },
    tolerance: 0.15,
    feather: 0.02,
    edgeSnap: 0.5,
    mode: 'show',
    points: 4,
    sampleCount: 2,
    coverage: 0.16,
    maskId: SUBJECT_MASK_ID,
    path,
    ...overrides,
  });
}

function projectWith(clip: Record<string, unknown>, extra: Record<string, unknown> = {}): Project {
  return parseProject({
    ...base,
    tracks: [
      {
        id: 'trk_v',
        kind: 'video',
        clips: [{ id: 'clp_a', assetId: 'ast_v', start: 0, duration: 4, in: 0, ...clip }],
      },
    ],
    ...extra,
  });
}

describe('subject schema (A38)', () => {
  it('fills the defaults and parses a subject record', () => {
    const parsed = SubjectSchema.parse({ sampleCount: 2, coverage: 0.16, points: 4, path });
    expect(parsed.seed).toBeNull();
    expect(parsed.tolerance).toBe(0.15);
    expect(parsed.feather).toBe(0.02);
    expect(parsed.edgeSnap).toBe(0.5);
    expect(parsed.mode).toBe('show');
    expect(parsed.points).toBe(4);
    expect(parsed.maskId).toBe(SUBJECT_MASK_ID);
    expect(parsed.path).toHaveLength(2);
    expect(isNeutralSubject(null)).toBe(true);
    expect(isNeutralSubject(parsed)).toBe(false);
  });

  it('refuses out-of-range subject values', () => {
    expect(() => SubjectSchema.parse({ sampleCount: 0, coverage: 0.1, path })).toThrow();
    expect(() => SubjectSchema.parse({ sampleCount: 121, coverage: 0.1, path })).toThrow();
    expect(() => SubjectSchema.parse({ sampleCount: 2, coverage: 1.2, path })).toThrow();
    expect(() => SubjectSchema.parse({ sampleCount: 2, coverage: 0.1, points: 2, path })).toThrow();
    expect(() => SubjectSchema.parse({ sampleCount: 2, coverage: 0.1, points: 65, path })).toThrow();
    expect(() => SubjectSchema.parse({ sampleCount: 2, coverage: 0.1, tolerance: 1.5, path })).toThrow();
    expect(() => SubjectSchema.parse({ sampleCount: 2, coverage: 0.1, mode: 'blur', path })).toThrow();
    expect(() => SubjectSchema.parse({ sampleCount: 2, coverage: 0.1, seed: { x: 2, y: 0.5 }, path })).toThrow();
    expect(() => SubjectSchema.parse({ sampleCount: 2, coverage: 0.1, path: [] })).toThrow();
    expect(() => SubjectSchema.parse({ sampleCount: 2, coverage: 0.1, path: [{ at: 0, points: square.slice(0, 2) }] })).toThrow();
  });

  it('reports subject problems', () => {
    expect(subjectProblem(subject())).toBeNull();
    expect(subjectProblem({ ...subject(), maskId: '' })).toContain('mask id');
    expect(subjectProblem({ ...subject(), maskId: 'x'.repeat(65) })).toContain('64 characters');
    expect(subjectProblem({ ...subject(), coverage: 2 })).toContain('coverage');
    expect(subjectProblem({ ...subject(), seed: { x: Number.NaN, y: 0.5 } })).toContain('finite');
    expect(subjectProblem({ ...subject(), sampleCount: 3 })).toContain('does not match');
    expect(subjectProblem({ ...subject(), points: 5 })).toContain('does not match');
    expect(subjectProblem({ ...subject(), path: [{ at: 1, points: square }, { at: 1, points: square }] })).toContain('strictly ascending');
    expect(subjectProblem({ ...subject(), path: [{ at: 0, points: square }, { at: 1, points: square.slice(0, 3) }] })).toContain('every sample needs 4');
    expect(subjectProblem(subject(), 0.5)).toContain('falls outside the clip');
  });

  it('builds a keyframed polygon roto mask from the solved samples', () => {
    const mask = subjectMaskFromSamples(path, { mode: 'hide', feather: 0.05 });
    expect(mask.id).toBe(SUBJECT_MASK_ID);
    expect(mask.shape).toBe('polygon');
    expect(mask.mode).toBe('hide');
    expect(mask.feather).toBe(0.05);
    expect(mask.invert).toBe(false);
    expect(mask.opacity).toBe(1);
    expect(mask.points).toEqual(square);
    expect(mask.keyframes).toHaveLength(2);
    expect(mask.keyframes[0]!.at).toBe(0);
    expect(mask.keyframes[1]!.at).toBe(1);
    expect(mask.keyframes[1]!.points[0]!.x).toBeCloseTo(0.35, 6);
    expect(mask.keyframes.every((key) => key.points.length === 4)).toBe(true);
    expect(() => subjectMaskFromSamples([])).toThrow();
  });

  it('builds the preview roto mask for a subject record', () => {
    const record = subject({ mode: 'hide', feather: 0.03 });
    const mask = subjectRotoMask(record);
    expect(mask.id).toBe(SUBJECT_MASK_ID);
    expect(mask.shape).toBe('polygon');
    expect(mask.mode).toBe('hide');
    expect(mask.feather).toBe(0.03);
    expect(mask.points).toEqual(square);
    expect(mask.keyframes).toHaveLength(2);
    expect(subjectMaskOf({ subject: record })).toEqual(mask);
    expect(subjectMaskOf({ subject: null })).toBeUndefined();
  });

  it('accepts a clip with a subject record', () => {
    const project = projectWith({ subject: subject() });
    const clip = project.tracks[0]!.clips[0]!;
    expect(clip.subject?.maskId).toBe(SUBJECT_MASK_ID);
    expect(clip.subject?.path).toHaveLength(2);
    expect(clip.mask).toHaveLength(0);
    expect(subjectMaskOf(clip)).toBeDefined();
  });

  it('refuses a subject on clips without source media', () => {
    expect(() => projectWith({ assetId: null, text: { value: 'hi' }, subject: subject() })).toThrow(/text layers keep their own animation/);
    expect(() => projectWith({ assetId: null, adjustment: true, subject: subject() })).toThrow(/adjustment layer has no picture/);
    expect(() => projectWith({ assetId: null, nullObject: true, subject: subject() })).toThrow(/null object has no picture/);
    expect(() =>
      projectWith({ assetId: null, shape: { shapes: [{ kind: 'rect', center: { x: 0.5, y: 0.5 }, size: { w: 0.5, h: 0.5 } }] }, subject: subject() }),
    ).toThrow(/shape layer draws its own paths/);
    expect(() => projectWith({ assetId: null, particles: { preset: 'dust' }, subject: subject() })).toThrow(/particle layer draws its own particles/);
    expect(() =>
      projectWith({ assetId: null, compId: 'cmp_1', subject: subject() }, { compositions: [{ id: 'cmp_1', name: 'Comp', tracks: [] }] }),
    ).toThrow(/composition clip has no source media/);
  });

  it('refuses a subject with a bad mask id, missing asset or bad path', () => {
    expect(() => projectWith({ subject: subject({ maskId: '' }) })).toThrow();
    expect(() => projectWith({ assetId: null, subject: subject() })).toThrow(/needs a media asset/);
    expect(() => projectWith({ subject: subject({ path: [{ at: 0, points: square }, { at: 9, points: square }] }) })).toThrow(/falls outside the clip/);
  });
});
