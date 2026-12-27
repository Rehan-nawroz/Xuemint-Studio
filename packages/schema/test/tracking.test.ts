import { describe, expect, it } from 'vitest';
import {
  LinkSourceSchema,
  MotionTrackSchema,
  TRACKS_MAX,
  TRACK_SAMPLES_MAX,
  TrackSampleSchema,
  describeLink,
  linkTableProblem,
  linkValueAt,
  parseProject,
  simplifyTrackSamples,
  trackProblem,
  trackSampleAt,
  trackTableProblem,
  trackValueAt,
  type MotionTrack,
  type Project,
} from '../src/index.js';

const base = {
  schemaVersion: 4,
  id: 'prj_a36',
  name: 'A36',
  width: 320,
  height: 180,
  fps: 30,
  background: '#000000',
  revision: 0,
  updatedAt: '2026-01-01T00:00:00.000Z',
  assets: [],
};

function projectWith(extra: Record<string, unknown>): Project {
  return parseProject({
    ...base,
    tracks: [
      {
        id: 'trk_v',
        kind: 'video',
        clips: [{ id: 'clp_a', assetId: 'ast_v', start: 0, duration: 4, in: 0 }],
      },
    ],
    assets: [{ id: 'ast_v', kind: 'video', path: 'assets/v.mp4', duration: 4, width: 320, height: 180 }],
    ...extra,
  });
}

function track(overrides: Partial<MotionTrack> = {}): MotionTrack {
  return {
    id: 'mtr_1',
    name: 'Point 1',
    kind: 'point',
    assetId: 'ast_v',
    start: 0,
    duration: 2,
    region: { x: 0.2, y: 0.3, width: 0.1, height: 0.1 },
    samples: [
      { at: 0, x: 0.25, y: 0.35, scale: 1, rotation: 0, confidence: 1 },
      { at: 1, x: 0.5, y: 0.45, scale: 1.1, rotation: 4, confidence: 0.9 },
      { at: 2, x: 0.75, y: 0.55, scale: 1.2, rotation: 8, confidence: 0.8 },
    ],
    ...overrides,
  };
}

describe('track schema', () => {
  it('defaults sample fields and refuses out-of-range values', () => {
    expect(TrackSampleSchema.parse({ at: 0.5, x: 0.2, y: 0.4 })).toEqual({
      at: 0.5,
      x: 0.2,
      y: 0.4,
      scale: 1,
      rotation: 0,
      confidence: 1,
    });
    expect(TrackSampleSchema.safeParse({ at: 0.5, x: 0.2, y: 0.4, confidence: 2 }).success).toBe(false);
    expect(TrackSampleSchema.safeParse({ at: 0.5, x: 0.2, y: 0.4, scale: 0 }).success).toBe(false);
    expect(TrackSampleSchema.safeParse({ at: 0.5, x: 0.2, y: 0.4, extra: 1 }).success).toBe(false);
  });

  it('parses a motion track and refuses unknown kinds', () => {
    const parsed = MotionTrackSchema.parse(track());
    expect(parsed.kind).toBe('point');
    expect(MotionTrackSchema.safeParse({ ...track(), kind: 'mesh' }).success).toBe(false);
    expect(MotionTrackSchema.safeParse({ ...track(), samples: [] }).success).toBe(false);
    expect(MotionTrackSchema.safeParse({ ...track(), name: '' }).success).toBe(false);
  });

  it('reports track problems: order, span, region and sample count', () => {
    expect(trackProblem(track())).toBeNull();
    expect(
      trackProblem(
        track({
          samples: [
            { at: 1, x: 0.5, y: 0.5, scale: 1, rotation: 0, confidence: 1 },
            { at: 0.5, x: 0.5, y: 0.5, scale: 1, rotation: 0, confidence: 1 },
          ],
        }),
      ),
    ).toMatch(/strictly ascending/);
    expect(
      trackProblem(
        track({
          samples: [
            { at: 0, x: 0.5, y: 0.5, scale: 1, rotation: 0, confidence: 1 },
            { at: 3, x: 0.5, y: 0.5, scale: 1, rotation: 0, confidence: 1 },
          ],
        }),
      ),
    ).toMatch(/outside its span/);
    expect(trackProblem(track({ region: { x: 0.95, y: 0.1, width: 0.1, height: 0.1 } }))).toMatch(/inside the canvas/);
    const many = Array.from({ length: TRACK_SAMPLES_MAX + 1 }, (_, index) => ({
      at: index * 0.001,
      x: 0.5,
      y: 0.5,
      scale: 1,
      rotation: 0,
      confidence: 1,
    }));
    expect(trackProblem(track({ duration: 2, samples: many }))).toMatch(/at most 1200/);
  });

  it('reports table problems: duplicate ids and too many tracks', () => {
    expect(trackTableProblem({ motionTracks: [track()] })).toBeNull();
    expect(trackTableProblem({ motionTracks: [track(), track()] })).toMatch(/more than once/);
    const many = Array.from({ length: TRACKS_MAX + 1 }, (_, index) => track({ id: `mtr_${index}` }));
    expect(trackTableProblem({ motionTracks: many })).toMatch(/at most 32/);
  });

  it('defaults motionTracks to [] and validates stored tracks on the project', () => {
    const plain = parseProject({ ...base, tracks: [] });
    expect(plain.motionTracks).toEqual([]);
    const project = projectWith({ motionTracks: [track()] });
    expect(project.motionTracks).toHaveLength(1);
    expect(project.motionTracks[0]!.name).toBe('Point 1');
    expect(() => parseProject({ ...base, tracks: [], motionTracks: [track({ id: 'mtr_bad', samples: [] })] })).toThrow();
  });
});

describe('track interpolation', () => {
  it('clamps outside the span and interpolates linearly between samples', () => {
    const t = track();
    expect(trackSampleAt(t, -5)).toMatchObject({ x: 0.25, y: 0.35, scale: 1, rotation: 0 });
    expect(trackSampleAt(t, 99)).toMatchObject({ x: 0.75, y: 0.55, scale: 1.2, rotation: 8 });
    const mid = trackSampleAt(t, 0.5);
    expect(mid.x).toBeCloseTo(0.375, 6);
    expect(mid.y).toBeCloseTo(0.4, 6);
    expect(mid.scale).toBeCloseTo(1.05, 6);
    expect(mid.rotation).toBeCloseTo(2, 6);
    expect(mid.confidence).toBeCloseTo(0.95, 6);
    expect(trackValueAt(t, 'rotation', 1.5)).toBeCloseTo(6, 6);
  });

  it('handles a single sample and a long sample list', () => {
    const single = track({ samples: [{ at: 0.5, x: 0.1, y: 0.2, scale: 2, rotation: -3, confidence: 0.5 }] });
    expect(trackSampleAt(single, 10)).toEqual({ x: 0.1, y: 0.2, scale: 2, rotation: -3, confidence: 0.5 });
    const samples = Array.from({ length: 100 }, (_, index) => ({
      at: index * 0.1,
      x: index / 100,
      y: 1 - index / 100,
      scale: 1,
      rotation: 0,
      confidence: 1,
    }));
    const value = trackSampleAt(track({ duration: 10, samples }), 5.05);
    expect(value.x).toBeCloseTo(0.505, 6);
    expect(value.y).toBeCloseTo(0.495, 6);
  });
});

describe('track simplification', () => {
  it('collapses a straight ramp to its endpoints and keeps a spike', () => {
    const ramp = Array.from({ length: 11 }, (_, index) => ({
      at: index * 0.1,
      x: 0.1 + index * 0.05,
      y: 0.5,
      scale: 1,
      rotation: 0,
      confidence: 1,
    }));
    expect(simplifyTrackSamples(ramp)).toHaveLength(2);
    const flat = ramp.map((sample) => ({ ...sample, x: 0.5 }));
    const spike = flat.map((sample, index) => (index === 5 ? { ...sample, y: 0.9 } : sample));
    const kept = simplifyTrackSamples(spike);
    expect(kept.map((sample) => Number(sample.at.toFixed(2)))).toEqual([0, 0.4, 0.5, 0.6, 1]);
    expect(simplifyTrackSamples(ramp.slice(0, 2))).toHaveLength(2);
  });

  it('respects per-property tolerances and the numeric shorthand', () => {
    const samples = [
      { at: 0, x: 0.5, y: 0.5, scale: 1, rotation: 0, confidence: 1 },
      { at: 1, x: 0.5, y: 0.5, scale: 1, rotation: 0.2, confidence: 1 },
      { at: 2, x: 0.5, y: 0.5, scale: 1, rotation: 0, confidence: 1 },
    ];
    expect(simplifyTrackSamples(samples)).toHaveLength(2);
    expect(simplifyTrackSamples(samples, { rotation: 0.05 })).toHaveLength(3);
    expect(simplifyTrackSamples(samples, 0.0001)).toHaveLength(3);
  });
});

describe('track link source', () => {
  it('defaults property and delay and refuses unknown properties', () => {
    expect(LinkSourceSchema.parse({ kind: 'track', trackId: 'mtr_1' })).toEqual({
      kind: 'track',
      trackId: 'mtr_1',
      property: 'x',
      delay: 0,
    });
    expect(LinkSourceSchema.safeParse({ kind: 'track', trackId: 'mtr_1', property: 'opacity' }).success).toBe(false);
    expect(LinkSourceSchema.safeParse({ kind: 'track', trackId: '' }).success).toBe(false);
  });

  it('requires the track to exist and reads its value with a delay', () => {
    expect(() =>
      projectWith({
        links: [{ id: 'lnk_1', target: { kind: 'clip', clipId: 'clp_a', property: 'x' }, source: { kind: 'track', trackId: 'mtr_none', property: 'x' } }],
      }),
    ).toThrow(/mtr_none was not found/);
    const plain = projectWith({});
    const missing = {
      ...plain,
      links: [{ id: 'lnk_1', target: { kind: 'clip', clipId: 'clp_a', property: 'x' }, source: { kind: 'track', trackId: 'mtr_none', property: 'x' }, map: { scale: 1, offset: 0, clamp: true }, enabled: true }],
    };
    expect(linkTableProblem(missing)).toMatch(/mtr_none was not found/);
    const project = projectWith({
      motionTracks: [track()],
      links: [
        { id: 'lnk_1', target: { kind: 'clip', clipId: 'clp_a', property: 'x' }, source: { kind: 'track', trackId: 'mtr_1', property: 'x' } },
        { id: 'lnk_2', target: { kind: 'clip', clipId: 'clp_a', property: 'rotation' }, source: { kind: 'track', trackId: 'mtr_1', property: 'rotation', delay: 0.5 } },
      ],
    });
    expect(linkTableProblem(project)).toBeNull();
    expect(linkValueAt(project, { kind: 'clip', clipId: 'clp_a', property: 'x' }, 0.5)).toBeCloseTo(0.375, 6);
    expect(linkValueAt(project, { kind: 'clip', clipId: 'clp_a', property: 'rotation' }, 1)).toBeCloseTo(2, 6);
  });

  it('describes a track link with the track name when the project is given', () => {
    const link = {
      id: 'lnk_1',
      target: { kind: 'clip' as const, clipId: 'clp_a', property: 'x' as const },
      source: { kind: 'track' as const, trackId: 'mtr_1', property: 'x' as const, delay: 0 },
      map: { scale: 1, offset: 0, clamp: true },
      enabled: true,
    };
    expect(describeLink(link)).toBe('clp_a.x ← track mtr_1 x');
    expect(describeLink(link, projectWith({ motionTracks: [track()] }))).toBe('clp_a.x ← track Point 1 x');
    const delayed = { ...link, source: { ...link.source, delay: 0.25 } };
    expect(describeLink(delayed, projectWith({ motionTracks: [track()] }))).toBe('clp_a.x ← track Point 1 x delay 0.25s');
  });
});
