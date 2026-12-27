import { linkValueAt, parseProject, type MotionTrack, type Project } from '@xuemint/schema';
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
          { id: 'clp_b', assetId: 'ast_1', start: 0, duration: 2, in: 1, speed: 2 },
          { id: 'clp_t', assetId: null, start: 0, duration: 2, text: { value: 'hi' } },
          { id: 'clp_adj', assetId: null, start: 0, duration: 2, adjustment: true },
        ],
      },
      { id: 'trk_a1', kind: 'audio', clips: [{ id: 'clp_snd', assetId: 'ast_2', start: 0, duration: 4, in: 0 }] },
    ],
    ...extra,
  });
}

function track(overrides: Partial<MotionTrack> = {}): MotionTrack {
  return {
    id: 'mtr_1',
    name: 'Point 1',
    kind: 'point',
    assetId: 'ast_1',
    start: 0,
    duration: 2,
    region: { x: 0.2, y: 0.3, width: 0.1, height: 0.1 },
    samples: [
      { at: 0, x: 0.2, y: 0.5, scale: 1, rotation: 0, confidence: 1 },
      { at: 1, x: 0.6, y: 0.5, scale: 1, rotation: 0, confidence: 1 },
      { at: 2, x: 0.6, y: 0.7, scale: 1, rotation: 0, confidence: 1 },
    ],
    ...overrides,
  };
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
    name: 'motionTrack.add stores a track with defaults and a generated id',
    ops: [
      {
        op: 'motionTrack.add',
        args: {
          kind: 'point',
          start: 0,
          duration: 2,
          region: { x: 0.2, y: 0.3, width: 0.1, height: 0.1 },
          samples: [
            { at: 0, x: 0.2, y: 0.3 },
            { at: 2, x: 0.8, y: 0.3 },
          ],
        },
      },
    ],
    expect: (p) => {
      expect(p.motionTracks).toHaveLength(1);
      const added = p.motionTracks[0]!;
      expect(added.id).toMatch(/^mtr_[0-9a-z]{8}$/);
      expect(added.name).toBe('Point 1');
      expect(added.assetId).toBeNull();
      expect(added.samples[0]).toEqual({ at: 0, x: 0.2, y: 0.3, scale: 1, rotation: 0, confidence: 1 });
    },
  },
  {
    name: 'motionTrack.add numbers names per kind',
    project: fixture({ motionTracks: [track()] }),
    ops: [
      {
        op: 'motionTrack.add',
        args: { kind: 'point', start: 0, duration: 2, region: { x: 0.2, y: 0.3, width: 0.1, height: 0.1 }, samples: [{ at: 0, x: 0.5, y: 0.5 }] },
      },
      {
        op: 'motionTrack.add',
        args: { kind: 'face', start: 0, duration: 2, region: { x: 0.2, y: 0.3, width: 0.1, height: 0.1 }, samples: [{ at: 0, x: 0.5, y: 0.5 }] },
      },
    ],
    expect: (p) => {
      expect(p.motionTracks.map((entry) => entry.name)).toEqual(['Point 1', 'Point 2', 'Face 1']);
    },
  },
  {
    name: 'motionTrack.add refuses a duplicate id',
    ops: [
      {
        op: 'motionTrack.add',
        args: { id: 'mtr_1', kind: 'point', start: 0, duration: 2, region: { x: 0.2, y: 0.3, width: 0.1, height: 0.1 }, samples: [{ at: 0, x: 0.5, y: 0.5 }] },
      },
      {
        op: 'motionTrack.add',
        args: { id: 'mtr_1', kind: 'point', start: 0, duration: 2, region: { x: 0.2, y: 0.3, width: 0.1, height: 0.1 }, samples: [{ at: 0, x: 0.5, y: 0.5 }] },
      },
    ],
    error: 'INVALID_ARGS',
  },
  {
    name: 'motionTrack.add refuses an audio asset',
    ops: [
      {
        op: 'motionTrack.add',
        args: { kind: 'point', assetId: 'ast_2', start: 0, duration: 2, region: { x: 0.2, y: 0.3, width: 0.1, height: 0.1 }, samples: [{ at: 0, x: 0.5, y: 0.5 }] },
      },
    ],
    error: 'INVALID_ARGS',
  },
  {
    name: 'motionTrack.add refuses samples outside the span',
    ops: [
      {
        op: 'motionTrack.add',
        args: {
          kind: 'point',
          start: 0,
          duration: 1,
          region: { x: 0.2, y: 0.3, width: 0.1, height: 0.1 },
          samples: [
            { at: 0, x: 0.5, y: 0.5 },
            { at: 2, x: 0.5, y: 0.5 },
          ],
        },
      },
    ],
    error: 'INVALID_ARGS',
  },
  {
    name: 'motionTrack.add refuses non-ascending samples',
    ops: [
      {
        op: 'motionTrack.add',
        args: {
          kind: 'point',
          start: 0,
          duration: 2,
          region: { x: 0.2, y: 0.3, width: 0.1, height: 0.1 },
          samples: [
            { at: 1, x: 0.5, y: 0.5 },
            { at: 0.5, x: 0.5, y: 0.5 },
          ],
        },
      },
    ],
    error: 'INVALID_ARGS',
  },
  {
    name: 'motionTrack.add refuses a 33rd track',
    project: fixture({ motionTracks: Array.from({ length: 32 }, (_, index) => track({ id: `mtr_${index}` })) }),
    ops: [
      {
        op: 'motionTrack.add',
        args: { kind: 'point', start: 0, duration: 2, region: { x: 0.2, y: 0.3, width: 0.1, height: 0.1 }, samples: [{ at: 0, x: 0.5, y: 0.5 }] },
      },
    ],
    error: 'INVALID_ARGS',
  },
  {
    name: 'motionTrack.update renames a track',
    project: fixture({ motionTracks: [track()] }),
    ops: [{ op: 'motionTrack.update', args: { trackId: 'mtr_1', name: 'Sign corner' } }],
    expect: (p) => {
      expect(p.motionTracks[0]!.name).toBe('Sign corner');
    },
  },
  { name: 'motionTrack.update refuses an unknown track', ops: [{ op: 'motionTrack.update', args: { trackId: 'mtr_none', name: 'x' } }], error: 'TRACK_NOT_FOUND' },
  {
    name: 'motionTrack.remove drops a track',
    project: fixture({ motionTracks: [track()] }),
    ops: [{ op: 'motionTrack.remove', args: { trackId: 'mtr_1' } }],
    expect: (p) => {
      expect(p.motionTracks).toEqual([]);
    },
  },
  { name: 'motionTrack.remove refuses an unknown track', ops: [{ op: 'motionTrack.remove', args: { trackId: 'mtr_none' } }], error: 'TRACK_NOT_FOUND' },
  {
    name: 'motionTrack.remove refuses while a link reads the track',
    project: fixture({
      motionTracks: [track()],
      links: [{ id: 'lnk_1', target: { kind: 'clip', clipId: 'clp_a', property: 'x' }, source: { kind: 'track', trackId: 'mtr_1', property: 'x' } }],
    }),
    ops: [{ op: 'motionTrack.remove', args: { trackId: 'mtr_1' } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'motionTrack.apply position writes x and y keys on the clip clock',
    project: fixture({ motionTracks: [track()] }),
    ops: [{ op: 'motionTrack.apply', args: { trackId: 'mtr_1', clipId: 'clp_a', property: 'position' } }],
    expect: (p) => {
      const clip = p.tracks[0]!.clips.find((candidate) => candidate.id === 'clp_a')!;
      expect(clip.keyframes.x).toEqual([
        { at: 0, value: 0.2, ease: 'linear' },
        { at: 1, value: 0.6, ease: 'linear' },
        { at: 2, value: 0.6, ease: 'linear' },
      ]);
      expect(clip.keyframes.y).toEqual([
        { at: 0, value: 0.5, ease: 'linear' },
        { at: 1, value: 0.5, ease: 'linear' },
        { at: 2, value: 0.7, ease: 'linear' },
      ]);
    },
  },
  {
    name: 'motionTrack.apply maps source time through in and speed',
    project: fixture({
      motionTracks: [
        track({
          start: 1,
          duration: 4,
          samples: [
            { at: 1, x: 0.1, y: 0.5, scale: 1, rotation: 0, confidence: 1 },
            { at: 2, x: 0.3, y: 0.5, scale: 1, rotation: 0, confidence: 1 },
            { at: 3, x: 0.5, y: 0.5, scale: 1, rotation: 0, confidence: 1 },
            { at: 5, x: 0.5, y: 0.5, scale: 1, rotation: 0, confidence: 1 },
          ],
        }),
      ],
    }),
    ops: [{ op: 'motionTrack.apply', args: { trackId: 'mtr_1', clipId: 'clp_b', property: 'x' } }],
    expect: (p) => {
      const clip = p.tracks[0]!.clips.find((candidate) => candidate.id === 'clp_b')!;
      expect(clip.keyframes.x).toEqual([
        { at: 0, value: 0.1, ease: 'linear' },
        { at: 1, value: 0.5, ease: 'linear' },
        { at: 2, value: 0.5, ease: 'linear' },
      ]);
      expect(clip.keyframes.y).toBeUndefined();
    },
  },
  {
    name: 'motionTrack.apply clamps values to the property ranges',
    project: fixture({
      motionTracks: [
        track({
          samples: [
            { at: 0, x: 1.5, y: -0.5, scale: 0.05, rotation: 3600, confidence: 1 },
            { at: 1, x: 0.5, y: 0.5, scale: 20, rotation: -3600, confidence: 1 },
          ],
        }),
      ],
    }),
    ops: [
      { op: 'motionTrack.apply', args: { trackId: 'mtr_1', clipId: 'clp_a', property: 'x' } },
      { op: 'motionTrack.apply', args: { trackId: 'mtr_1', clipId: 'clp_a', property: 'y' } },
      { op: 'motionTrack.apply', args: { trackId: 'mtr_1', clipId: 'clp_a', property: 'scale' } },
      { op: 'motionTrack.apply', args: { trackId: 'mtr_1', clipId: 'clp_a', property: 'rotation' } },
    ],
    expect: (p) => {
      const clip = p.tracks[0]!.clips.find((candidate) => candidate.id === 'clp_a')!;
      expect(clip.keyframes.x!.map((key) => key.value)).toEqual([1, 0.5]);
      expect(clip.keyframes.y!.map((key) => key.value)).toEqual([0, 0.5]);
      expect(clip.keyframes.scale!.map((key) => key.value)).toEqual([0.05, 10]);
      expect(clip.keyframes.rotation!.map((key) => key.value)).toEqual([3600, -3600]);
    },
  },
  {
    name: 'motionTrack.apply adds camera shifts to the clip base x and y',
    project: fixture({
      motionTracks: [
        track({
          kind: 'camera',
          samples: [
            { at: 0, x: 0, y: 0, scale: 1, rotation: 0, confidence: 1 },
            { at: 1, x: 0.1, y: -0.2, scale: 1, rotation: 0, confidence: 1 },
          ],
        }),
      ],
    }),
    ops: [{ op: 'motionTrack.apply', args: { trackId: 'mtr_1', clipId: 'clp_a', property: 'position' } }],
    expect: (p) => {
      const clip = p.tracks[0]!.clips.find((candidate) => candidate.id === 'clp_a')!;
      expect(clip.keyframes.x!.map((key) => key.value)).toEqual([0.5, 0.6]);
      expect(clip.keyframes.y!.map((key) => key.value)).toEqual([0.5, 0.3]);
    },
  },
  {
    name: 'motionTrack.apply replaces only the written property keys',
    project: fixture({
      motionTracks: [track()],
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
              in: 0,
              keyframes: { x: [{ at: 0, value: 0.9 }], opacity: [{ at: 0, value: 1 }, { at: 2, value: 0.2 }] },
            },
          ],
        },
      ],
    }),
    ops: [{ op: 'motionTrack.apply', args: { trackId: 'mtr_1', clipId: 'clp_a', property: 'x' } }],
    expect: (p) => {
      const clip = p.tracks[0]!.clips[0]!;
      expect(clip.keyframes.x!.map((key) => key.value)).toEqual([0.2, 0.6, 0.6]);
      expect(clip.keyframes.opacity).toEqual([
        { at: 0, value: 1, ease: 'linear' },
        { at: 2, value: 0.2, ease: 'linear' },
      ]);
    },
  },
  {
    name: 'motionTrack.apply interpolates the track at the clip window edges',
    project: fixture({
      motionTracks: [
        track({
          start: 0,
          duration: 10,
          samples: [
            { at: 0, x: 0, y: 0.5, scale: 1, rotation: 0, confidence: 1 },
            { at: 10, x: 1, y: 0.5, scale: 1, rotation: 0, confidence: 1 },
          ],
        }),
      ],
    }),
    ops: [{ op: 'motionTrack.apply', args: { trackId: 'mtr_1', clipId: 'clp_b', property: 'x' } }],
    expect: (p) => {
      const clip = p.tracks[0]!.clips.find((candidate) => candidate.id === 'clp_b')!;
      expect(clip.keyframes.x).toEqual([
        { at: 0, value: 0.1, ease: 'linear' },
        { at: 2, value: 0.5, ease: 'linear' },
      ]);
    },
  },
  {
    name: 'motionTrack.apply caps keys at 240 per property',
    project: fixture({
      motionTracks: [
        track({
          start: 0,
          duration: 60,
          samples: Array.from({ length: 600 }, (_, index) => ({
            at: index * 0.1,
            x: index % 2 === 0 ? 0.2 : 0.8,
            y: 0.5,
            scale: 1,
            rotation: 0,
            confidence: 1,
          })),
        }),
      ],
      tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_1', start: 0, duration: 60, in: 0 }] }],
    }),
    ops: [{ op: 'motionTrack.apply', args: { trackId: 'mtr_1', clipId: 'clp_a', property: 'x' } }],
    expect: (p) => {
      const clip = p.tracks[0]!.clips[0]!;
      expect(clip.keyframes.x!.length).toBeLessThanOrEqual(240);
      expect(clip.keyframes.x!.length).toBeGreaterThan(100);
      expect(clip.keyframes.x![0]!.at).toBe(0);
      expect(clip.keyframes.x![clip.keyframes.x!.length - 1]!.at).toBe(59.9);
    },
  },
  {
    name: 'motionTrack.apply refuses an audio clip',
    project: fixture({ motionTracks: [track()] }),
    ops: [{ op: 'motionTrack.apply', args: { trackId: 'mtr_1', clipId: 'clp_snd', property: 'x' } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'motionTrack.apply refuses an adjustment layer',
    project: fixture({ motionTracks: [track()] }),
    ops: [{ op: 'motionTrack.apply', args: { trackId: 'mtr_1', clipId: 'clp_adj', property: 'x' } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'motionTrack.apply refuses a track that does not overlap the clip',
    project: fixture({
      motionTracks: [
        track({
          start: 5,
          duration: 2,
          samples: [
            { at: 5, x: 0.2, y: 0.5, scale: 1, rotation: 0, confidence: 1 },
            { at: 7, x: 0.6, y: 0.5, scale: 1, rotation: 0, confidence: 1 },
          ],
        }),
      ],
    }),
    ops: [{ op: 'motionTrack.apply', args: { trackId: 'mtr_1', clipId: 'clp_a', property: 'x' } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'motionTrack.apply refuses an unknown track and clip',
    project: fixture({ motionTracks: [track()] }),
    ops: [{ op: 'motionTrack.apply', args: { trackId: 'mtr_none', clipId: 'clp_a', property: 'x' } }],
    error: 'TRACK_NOT_FOUND',
  },
  {
    name: 'motionTrack.apply refuses an unknown clip',
    project: fixture({ motionTracks: [track()] }),
    ops: [{ op: 'motionTrack.apply', args: { trackId: 'mtr_1', clipId: 'clp_none', property: 'x' } }],
    error: 'CLIP_NOT_FOUND',
  },
  {
    name: 'motionTrack.apply refuses a text clip',
    project: fixture({ motionTracks: [track()] }),
    ops: [{ op: 'motionTrack.apply', args: { trackId: 'mtr_1', clipId: 'clp_t', property: 'position' } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'link.add accepts a track source and linkValueAt reads it',
    project: fixture({ motionTracks: [track()] }),
    ops: [{ op: 'link.add', args: { target: { kind: 'clip', clipId: 'clp_a', property: 'x' }, source: { kind: 'track', trackId: 'mtr_1', property: 'x' } } }],
    expect: (p) => {
      expect(p.links).toHaveLength(1);
      expect(linkValueAt(p, { kind: 'clip', clipId: 'clp_a', property: 'x' }, 0.5)).toBeCloseTo(0.4, 6);
    },
  },
  {
    name: 'link.add refuses a missing track',
    ops: [{ op: 'link.add', args: { target: { kind: 'clip', clipId: 'clp_a', property: 'x' }, source: { kind: 'track', trackId: 'mtr_none', property: 'x' } } }],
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

describe('motion track merge (A36)', () => {
  it('keeps tracks added on both sides and reports a conflicting rename', () => {
    const base = fixture({ motionTracks: [track()] });
    const ours = fixture({ motionTracks: [track({ name: 'Ours' }), track({ id: 'mtr_2', name: 'Point 2' })] });
    const theirs = fixture({ motionTracks: [track({ name: 'Theirs' }), track({ id: 'mtr_3', name: 'Point 3' })] });
    const { project, conflicts } = mergeProjects(base, ours, theirs);
    expect(project.motionTracks.map((entry) => entry.id)).toEqual(['mtr_1', 'mtr_2', 'mtr_3']);
    expect(project.motionTracks[0]!.name).toBe('Ours');
    expect(conflicts.some((conflict) => conflict.path === 'motionTracks/mtr_1/name')).toBe(true);
  });

  it('takes their track when ours did not change it', () => {
    const base = fixture({ motionTracks: [track()] });
    const ours = fixture({ motionTracks: [track()] });
    const theirs = fixture({ motionTracks: [track({ name: 'Renamed' })] });
    const { project, conflicts } = mergeProjects(base, ours, theirs);
    expect(project.motionTracks[0]!.name).toBe('Renamed');
    expect(conflicts).toEqual([]);
  });
});
