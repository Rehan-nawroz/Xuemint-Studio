import { parseProject, type Project } from '@xuemint/schema';
import { describe, expect, it } from 'vitest';
import {
  applyBatch,
  controlCommandOps,
  describeControlCommand,
  findControlCommand,
  mergeProjects,
  waveformPlacementOps,
  type Author,
  type OpInvocation,
} from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };

function fixture(extra: Record<string, unknown> = {}): Project {
  return parseProject({
    schemaVersion: 1,
    id: 'prj_waveform1',
    name: 'Waveform',
    width: 320,
    height: 180,
    fps: 10,
    background: '#0F1F1B',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      { id: 'ast_v', kind: 'video', path: 'assets/v.mp4', duration: 10, width: 320, height: 180, hasAudio: true },
      { id: 'ast_a', kind: 'audio', path: 'assets/a.wav', duration: 10, width: null, height: null, hasAudio: true },
      { id: 'ast_s', kind: 'video', path: 'assets/s.mp4', duration: 10, width: 320, height: 180, hasAudio: false },
      { id: 'ast_i', kind: 'image', path: 'assets/i.png', duration: null, width: 320, height: 180, hasAudio: false },
    ],
    audio: [{ assetId: 'ast_a', energy: { start: 0, hop: 0.5, values: [0, 0.5, 1, 0.5, 0, 0.5, 1, 0.5] } }],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [
          { id: 'clp_a', assetId: 'ast_v', start: 0, duration: 4, in: 0 },
          { id: 'clp_i', assetId: 'ast_i', start: 4, duration: 4 },
          { id: 'clp_s', assetId: 'ast_s', start: 8, duration: 4 },
        ],
      },
      {
        id: 'trk_v2',
        kind: 'video',
        clips: [{ id: 'clp_w', assetId: null, start: 0, duration: 4, waveform: { sourceClipId: 'clp_audio' } }],
      },
      { id: 'trk_a1', kind: 'audio', clips: [{ id: 'clp_audio', assetId: 'ast_a', start: 0, duration: 8 }] },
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
    name: 'clip.add creates a waveform clip with settings and overrides',
    ops: [
      {
        op: 'clip.add',
        args: {
          id: 'clp_b',
          trackId: 'trk_v1',
          start: 12,
          duration: 3,
          waveform: { sourceClipId: 'clp_audio', style: 'dots', bars: 24, color: '#FF0000', color2: '#0000FF', blend: 'add', glow: 0.4 },
        },
      },
    ],
    expect: (p) => {
      const clip = p.tracks[0]!.clips.find((candidate) => candidate.id === 'clp_b')!;
      expect(clip.waveform).toEqual({
        sourceClipId: 'clp_audio',
        style: 'dots',
        bars: 24,
        gap: 0.35,
        height: 0.22,
        minHeight: 0.04,
        slant: -30,
        variation: 0.35,
        pulse: 1.2,
        seed: 1,
        centerGap: 0,
        color: '#ff0000',
        color2: '#0000ff',
        opacity: 1,
        blend: 'add',
        glow: 0.4,
      });
      expect(clip.assetId).toBeNull();
      expect(clip.particles).toBeNull();
      expect(clip.shape).toBeNull();
    },
  },
  {
    name: 'clip.add defaults a waveform layer and accepts a video source with sound',
    ops: [{ op: 'clip.add', args: { id: 'clp_b', trackId: 'trk_v1', start: 12, duration: 3, waveform: { sourceClipId: 'clp_a' } } }],
    expect: (p) => {
      const clip = p.tracks[0]!.clips.find((candidate) => candidate.id === 'clp_b')!;
      expect(clip.waveform!.style).toBe('bars');
      expect(clip.waveform!.bars).toBe(64);
      expect(clip.waveform!.sourceClipId).toBe('clp_a');
    },
  },
  {
    name: 'clip.add refuses a waveform layer combined with an asset',
    ops: [{ op: 'clip.add', args: { id: 'clp_b', trackId: 'trk_v1', assetId: 'ast_v', start: 12, duration: 3, waveform: { sourceClipId: 'clp_audio' } } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'clip.add refuses a waveform layer combined with text',
    ops: [{ op: 'clip.add', args: { id: 'clp_b', trackId: 'trk_v1', start: 12, duration: 3, text: { value: 'hi' }, waveform: { sourceClipId: 'clp_audio' } } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'clip.add refuses a waveform layer combined with particles',
    ops: [{ op: 'clip.add', args: { id: 'clp_b', trackId: 'trk_v1', start: 12, duration: 3, particles: {}, waveform: { sourceClipId: 'clp_audio' } } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'clip.add refuses a waveform layer on an audio track',
    ops: [{ op: 'clip.add', args: { id: 'clp_b', trackId: 'trk_a1', start: 8, duration: 3, waveform: { sourceClipId: 'clp_audio' } } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'clip.add refuses a waveform source clip that is missing',
    ops: [{ op: 'clip.add', args: { id: 'clp_b', trackId: 'trk_v1', start: 12, duration: 3, waveform: { sourceClipId: 'clp_nope' } } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'clip.add refuses a silent video source',
    ops: [{ op: 'clip.add', args: { id: 'clp_b', trackId: 'trk_v1', start: 12, duration: 3, waveform: { sourceClipId: 'clp_s' } } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'clip.add refuses an image source',
    ops: [{ op: 'clip.add', args: { id: 'clp_b', trackId: 'trk_v1', start: 12, duration: 3, waveform: { sourceClipId: 'clp_i' } } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'clip.add refuses an out-of-range bar count',
    ops: [{ op: 'clip.add', args: { id: 'clp_b', trackId: 'trk_v1', start: 12, duration: 3, waveform: { sourceClipId: 'clp_audio', bars: 999 } } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'clip.setWaveform replaces the layer and keeps timing and transform',
    ops: [
      {
        op: 'clip.setWaveform',
        args: { clipId: 'clp_w', waveform: { sourceClipId: 'clp_audio', style: 'line', bars: 40, height: 0.5, color: '#00FF00', glow: 0.2 } },
      },
    ],
    expect: (p) => {
      const clip = p.tracks[1]!.clips[0]!;
      expect(clip.waveform).toEqual({
        sourceClipId: 'clp_audio',
        style: 'line',
        bars: 40,
        gap: 0.35,
        height: 0.5,
        minHeight: 0.04,
        slant: -30,
        variation: 0.35,
        pulse: 1.2,
        seed: 1,
        centerGap: 0,
        color: '#00ff00',
        color2: '#ffffff',
        opacity: 1,
        blend: 'normal',
        glow: 0.2,
      });
      expect(clip.start).toBe(0);
      expect(clip.duration).toBe(4);
      expect(clip.x).toBe(0.5);
      expect(clip.assetId).toBeNull();
    },
  },
  {
    name: 'clip.setWaveform can switch the source to a video clip with sound',
    ops: [{ op: 'clip.setWaveform', args: { clipId: 'clp_w', waveform: { sourceClipId: 'clp_a', style: 'dashes' } } }],
    expect: (p) => {
      expect(p.tracks[1]!.clips[0]!.waveform!.sourceClipId).toBe('clp_a');
      expect(p.tracks[1]!.clips[0]!.waveform!.style).toBe('dashes');
    },
  },
  { name: 'clip.setWaveform refuses a clip that is not a waveform layer', ops: [{ op: 'clip.setWaveform', args: { clipId: 'clp_a', waveform: { sourceClipId: 'clp_audio' } } }], error: 'NOT_WAVEFORM_CLIP' },
  { name: 'clip.setWaveform refuses an unknown clip', ops: [{ op: 'clip.setWaveform', args: { clipId: 'nope', waveform: { sourceClipId: 'clp_audio' } } }], error: 'CLIP_NOT_FOUND' },
  { name: 'clip.setWaveform refuses out-of-range bars', ops: [{ op: 'clip.setWaveform', args: { clipId: 'clp_w', waveform: { sourceClipId: 'clp_audio', bars: 1 } } }], error: 'INVALID_ARGS' },
  { name: 'clip.setWaveform refuses out-of-range gap', ops: [{ op: 'clip.setWaveform', args: { clipId: 'clp_w', waveform: { sourceClipId: 'clp_audio', gap: 0.95 } } }], error: 'INVALID_ARGS' },
  { name: 'clip.setWaveform refuses an unknown field', ops: [{ op: 'clip.setWaveform', args: { clipId: 'clp_w', waveform: { sourceClipId: 'clp_audio', bogus: 1 } } }], error: 'INVALID_ARGS' },
  { name: 'clip.setWaveform refuses a missing source clip', ops: [{ op: 'clip.setWaveform', args: { clipId: 'clp_w', waveform: { sourceClipId: 'clp_nope' } } }], error: 'INVALID_ARGS' },
  { name: 'clip.setWaveform refuses a silent video source', ops: [{ op: 'clip.setWaveform', args: { clipId: 'clp_w', waveform: { sourceClipId: 'clp_s' } } }], error: 'INVALID_ARGS' },
  {
    name: 'clip.setWaveform refuses a locked track',
    project: fixture({
      tracks: [
        { id: 'trk_a1', kind: 'audio', clips: [{ id: 'clp_audio', assetId: 'ast_a', start: 0, duration: 8 }] },
        { id: 'trk_v2', kind: 'video', locked: true, clips: [{ id: 'clp_w', assetId: null, start: 0, duration: 4, waveform: { sourceClipId: 'clp_audio' } }] },
      ],
    }),
    ops: [{ op: 'clip.setWaveform', args: { clipId: 'clp_w', waveform: { sourceClipId: 'clp_audio', style: 'dots' } } }],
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

describe('waveform placement (BP8)', () => {
  it('creates a video track and a waveform clip when the project has no video track', () => {
    const empty = fixture({ tracks: [{ id: 'trk_a1', kind: 'audio', clips: [{ id: 'clp_audio', assetId: 'ast_a', start: 0, duration: 8 }] }] });
    const placement = waveformPlacementOps(empty, 2, { sourceClipId: 'clp_audio', style: 'dashes', bars: 32 }, 3);
    expect(placement.start).toBe(2);
    expect(placement.ops.map((op) => op.op)).toEqual(['track.add', 'clip.add']);
    const out = applyBatch(empty, { author: A, ops: placement.ops }).project;
    expect(out.tracks).toHaveLength(2);
    expect(out.tracks[1]!.kind).toBe('video');
    const clip = out.tracks[1]!.clips[0]!;
    expect(clip.id).toBe(placement.clipId);
    expect(clip.waveform).toMatchObject({ sourceClipId: 'clp_audio', style: 'dashes', bars: 32, seed: 1 });
    expect(clip.start).toBe(2);
    expect(clip.duration).toBe(3);
  });

  it('reuses the first unlocked video track and lands after a clip that is in the way', () => {
    const base = fixture();
    const placement = waveformPlacementOps(base, 0, { sourceClipId: 'clp_audio', style: 'bars' }, 4);
    expect(placement.trackId).toBe('trk_v1');
    expect(placement.start).toBe(12);
    expect(placement.ops.map((op) => op.op)).toEqual(['clip.add']);
    const out = applyBatch(base, { author: A, ops: placement.ops }).project;
    expect(out.tracks[0]!.clips.map((clip) => clip.id)).toEqual(['clp_a', 'clp_i', 'clp_s', placement.clipId]);
    expect(out.tracks[0]!.clips[3]!.waveform!.style).toBe('bars');
  });

  it('honours an explicit track and refuses an audio or unknown track', () => {
    const base = fixture();
    const placement = waveformPlacementOps(base, 1, { sourceClipId: 'clp_audio' }, 2, 'trk_v2');
    expect(placement.trackId).toBe('trk_v2');
    expect(placement.start).toBe(4);
    expect(() => waveformPlacementOps(base, 0, { sourceClipId: 'clp_audio' }, 2, 'trk_a1')).toThrow(/video track/i);
    expect(() => waveformPlacementOps(base, 0, { sourceClipId: 'clp_audio' }, 2, 'trk_nope')).toThrow(/No track/i);
  });

  it('expands the waveform.add control command into a placed waveform clip', () => {
    expect(findControlCommand('waveform.add')).toBeDefined();
    const described = describeControlCommand('waveform.add');
    expect(described?.schema).toMatchObject({ type: 'object', required: ['sourceClipId'] });
    const base = fixture();
    const ops = controlCommandOps(base, 'waveform.add', { sourceClipId: 'clp_audio', style: 'dots', at: 1, duration: 2 });
    expect(ops.map((op) => op.op)).toEqual(['clip.add']);
    const out = applyBatch(base, { author: A, ops }).project;
    const clip = out.tracks[0]!.clips.find((candidate) => candidate.id !== 'clp_a' && candidate.waveform !== null)!;
    expect(clip.waveform).toMatchObject({ sourceClipId: 'clp_audio', style: 'dots' });
    expect(clip.start).toBe(12);
    expect(clip.duration).toBe(2);
  });
});

describe('waveform merge (BP8)', () => {
  it('merges a waveform edit from one side with other edits from the other', () => {
    const base = fixture();
    const ours = applyBatch(base, { author: A, ops: [{ op: 'clip.setWaveform', args: { clipId: 'clp_w', waveform: { sourceClipId: 'clp_audio', style: 'dots', bars: 20 } } }] }).project;
    const theirs = applyBatch(base, { author: A, ops: [{ op: 'clip.update', args: { clipId: 'clp_a', opacity: 0.5 } }] }).project;
    const merged = mergeProjects(base, ours, theirs);
    expect(merged.conflicts).toEqual([]);
    expect(merged.project.tracks[1]!.clips[0]!.waveform).toMatchObject({ sourceClipId: 'clp_audio', style: 'dots', bars: 20 });
    expect(merged.project.tracks[0]!.clips[0]!.opacity).toBe(0.5);
  });

  it('reports a waveform layer both sides changed', () => {
    const base = fixture();
    const ours = applyBatch(base, { author: A, ops: [{ op: 'clip.setWaveform', args: { clipId: 'clp_w', waveform: { sourceClipId: 'clp_audio', style: 'dots' } } }] }).project;
    const theirs = applyBatch(base, { author: A, ops: [{ op: 'clip.setWaveform', args: { clipId: 'clp_w', waveform: { sourceClipId: 'clp_audio', style: 'line' } } }] }).project;
    const merged = mergeProjects(base, ours, theirs);
    expect(merged.conflicts).toEqual([{ path: 'tracks/trk_v2/clips/clp_w/waveform', kind: 'both-modified', winner: 'ours' }]);
    expect(merged.project.tracks[1]!.clips[0]!.waveform!.style).toBe('dots');
  });
});
