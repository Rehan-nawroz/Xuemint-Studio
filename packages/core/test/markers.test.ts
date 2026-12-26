import { expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { applyBatch, type Author, type OpInvocation } from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };

/** An empty film whose markers are the beat grid 0.5, 1.0, 1.5, 2.0 s. */
function fixture(markers: Project['markers'] = []): Project {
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
    markers,
    tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_1', start: 0, duration: 4, in: 0 }] }],
  });
}

type Row = {
  name: string;
  project?: Project;
  ops: OpInvocation[];
  expect?: (project: Project) => void;
  error?: string;
};

const beatGrid: Project['markers'] = [
  { id: 'mrk_1', time: 0.5, name: 'Beat 1', color: '#F9AB00', beat: 1 },
  { id: 'mrk_2', time: 1, name: 'Beat 2', color: '#F9AB00', beat: 2 },
  { id: 'mrk_3', time: 1.5, name: 'Beat 3', color: '#F9AB00', beat: 3 },
  { id: 'mrk_4', time: 2, name: 'snare', color: '#FF0044', beat: null },
];

const rows: Row[] = [
  {
    name: 'adds a hand-placed marker with defaults',
    ops: [{ op: 'marker.add', args: { time: 2.5, name: 'drop' } }],
    expect: (p) => {
      expect(p.markers).toEqual([{ id: p.markers[0]!.id, time: 2.5, name: 'drop', color: '#F9AB00', beat: null }]);
    },
  },
  {
    name: 'keeps markers sorted by time',
    project: fixture(beatGrid),
    ops: [{ op: 'marker.add', args: { id: 'mrk_0', time: 0.25 } }, { op: 'marker.add', args: { id: 'mrk_9', time: 0.25 } }],
    expect: (p) => {
      expect(p.markers.map((m) => m.id)).toEqual(['mrk_0', 'mrk_9', 'mrk_1', 'mrk_2', 'mrk_3', 'mrk_4']);
    },
  },
  {
    name: 'refuses a duplicate marker id',
    project: fixture(beatGrid),
    ops: [{ op: 'marker.add', args: { id: 'mrk_1', time: 9 } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'moves and recolours a marker, clearing its beat with null',
    project: fixture(beatGrid),
    ops: [{ op: 'marker.update', args: { markerId: 'mrk_1', time: 0.75, color: '#00FFAA', beat: null } }],
    expect: (p) => {
      expect(p.markers[0]).toMatchObject({ id: 'mrk_1', time: 0.75, color: '#00FFAA', beat: null });
    },
  },
  { name: 'refuses an unknown marker id', project: fixture(beatGrid), ops: [{ op: 'marker.update', args: { markerId: 'mrk_x', time: 1 } }], error: 'MARKER_NOT_FOUND' },
  { name: 'removes one marker', project: fixture(beatGrid), ops: [{ op: 'marker.remove', args: { markerId: 'mrk_2' } }], expect: (p) => expect(p.markers.map((m) => m.id)).toEqual(['mrk_1', 'mrk_3', 'mrk_4']) },
  { name: 'refuses removing an unknown marker', project: fixture(beatGrid), ops: [{ op: 'marker.remove', args: { markerId: 'mrk_x' } }], error: 'MARKER_NOT_FOUND' },
  { name: 'clears every marker', project: fixture(beatGrid), ops: [{ op: 'marker.clear', args: {} }], expect: (p) => expect(p.markers).toEqual([]) },
  {
    name: 'derives one marker per beat with 1-based numbers',
    ops: [{ op: 'marker.fromBeats', args: { beats: [1, 0.5, 1.5] } }],
    expect: (p) => {
      expect(p.markers.map((m) => [m.time, m.name, m.beat])).toEqual([
        [0.5, 'Beat 1', 1],
        [1, 'Beat 2', 2],
        [1.5, 'Beat 3', 3],
      ]);
    },
  },
  {
    name: 're-deriving replaces the old grid unless replace is false',
    project: fixture(beatGrid),
    ops: [{ op: 'marker.fromBeats', args: { beats: [0.5, 1] } }, { op: 'marker.fromBeats', args: { beats: [2], replace: false } }],
    expect: (p) => {
      expect(p.markers.map((m) => [m.time, m.beat])).toEqual([
        [0.5, 1],
        [1, 2],
        [2, 1],
      ]);
    },
  },
  { name: 'refuses an empty beat list', ops: [{ op: 'marker.fromBeats', args: { beats: [] } }], error: 'INVALID_ARGS' },
  {
    name: 'clip.add snaps its start to the nearest marker',
    project: fixture(beatGrid),
    ops: [{ op: 'clip.add', args: { id: 'clp_s', trackId: 'trk_v1', assetId: 'ast_1', start: 1.3, duration: 1, snap: 'marker' } }],
    expect: (p) => {
      expect(p.tracks[0]!.clips.find((c) => c.id === 'clp_s')).toMatchObject({ start: 1.5 });
    },
  },
  {
    name: 'clip.add snap beat ignores the closer hand-placed marker',
    project: fixture(beatGrid),
    ops: [{ op: 'clip.add', args: { id: 'clp_s', trackId: 'trk_v1', assetId: 'ast_1', start: 1.85, duration: 1, snap: 'beat' } }],
    expect: (p) => {
      /* mrk_4 sits at 2 s but carries no beat number, so 1.5 s wins. */
      expect(p.tracks[0]!.clips.find((c) => c.id === 'clp_s')).toMatchObject({ start: 1.5 });
    },
  },
  {
    name: 'clip.add without snap keeps the raw time',
    project: fixture(beatGrid),
    ops: [{ op: 'clip.add', args: { id: 'clp_s', trackId: 'trk_v1', assetId: 'ast_1', start: 1.3, duration: 1 } }],
    expect: (p) => {
      expect(p.tracks[0]!.clips.find((c) => c.id === 'clp_s')).toMatchObject({ start: 1.3 });
    },
  },
  {
    name: 'clip.move snaps to beats',
    project: fixture(beatGrid),
    ops: [{ op: 'clip.move', args: { clipId: 'clp_a', start: 0.6, snap: 'beat' } }],
    expect: (p) => {
      expect(p.tracks[0]!.clips[0]).toMatchObject({ start: 0.5, duration: 4 });
    },
  },
  {
    name: 'clip.trim snaps the head and the tail to markers',
    project: fixture(beatGrid),
    ops: [{ op: 'clip.trim', args: { clipId: 'clp_a', start: 0.55, duration: 1.4, snap: 'marker' } }],
    expect: (p) => {
      expect(p.tracks[0]!.clips[0]).toMatchObject({ start: 0.5, duration: 1.5, in: 0.5 });
    },
  },
  {
    name: 'clip.trim without snap keeps raw numbers',
    project: fixture(beatGrid),
    ops: [{ op: 'clip.trim', args: { clipId: 'clp_a', start: 0.55, duration: 1.4 } }],
    expect: (p) => {
      expect(p.tracks[0]!.clips[0]).toMatchObject({ start: 0.55, duration: 1.4, in: 0.55 });
    },
  },
  {
    name: 'snapping with no markers fails loudly',
    ops: [{ op: 'clip.add', args: { id: 'clp_s', trackId: 'trk_v1', assetId: 'ast_1', start: 1, duration: 1, snap: 'marker' } }],
    error: 'INVALID_ARGS',
  },
  {
    name: 'beat snapping with only hand-placed markers fails loudly',
    project: fixture([{ id: 'mrk_1', time: 1, name: 'cue', color: '#F9AB00', beat: null }]),
    ops: [{ op: 'clip.move', args: { clipId: 'clp_a', start: 1, snap: 'beat' } }],
    error: 'INVALID_ARGS',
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
