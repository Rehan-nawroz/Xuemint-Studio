import { expect, it } from 'vitest';
import { parseProject, type Project } from '@mintdit/schema';
import { applyBatch, type Author, type OpInvocation } from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };

/** clp_a 0-4 s and clp_b 4-8 s on trk_v1, plus an empty trk_v2 to move onto. */
function fixture(): Project {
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
      { id: 'ast_a', kind: 'audio', path: 'assets/ast_a.m4a', duration: 10, width: null, height: null },
    ],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [
          { id: 'clp_a', assetId: 'ast_1', start: 0, duration: 4, in: 0 },
          { id: 'clp_b', assetId: 'ast_1', start: 4, duration: 4, in: 0 },
        ],
      },
      { id: 'trk_v2', kind: 'video', clips: [] },
    ],
  });
}

type Row = {
  name: string;
  ops: OpInvocation[];
  expect?: (project: Project) => void;
  error?: string;
};

const rows: Row[] = [
  {
    name: 'moves a clip to another track',
    ops: [{ op: 'clip.move', args: { clipId: 'clp_a', toTrackId: 'trk_v2', start: 6 } }],
    expect: (p) => {
      expect(p.tracks[1]!.clips[0]).toMatchObject({ id: 'clp_a', start: 6, duration: 4 });
      expect(p.tracks[0]!.clips.map((c) => c.id)).toEqual(['clp_b']);
    },
  },
  { name: 'overlaps a neighbour', ops: [{ op: 'clip.move', args: { clipId: 'clp_b', start: 2 } }], error: 'OVERLAP' },
  {
    name: 'splits at 3 s into 3 s + 1 s',
    ops: [{ op: 'clip.split', args: { clipId: 'clp_a', at: 3 } }],
    expect: (p) => {
      const [a, b] = p.tracks[0]!.clips;
      expect([a!.duration, b!.start, b!.duration, b!.in]).toEqual([3, 3, 1, 3]);
    },
  },
  { name: 'refuses a split at the clip start', ops: [{ op: 'clip.split', args: { clipId: 'clp_a', at: 0 } }], error: 'SPLIT_OUTSIDE_CLIP' },
  {
    name: 'trims the head and keeps sync',
    ops: [{ op: 'clip.trim', args: { clipId: 'clp_a', start: 2 } }],
    expect: (p) => {
      expect(p.tracks[0]!.clips[0]).toMatchObject({ start: 2, duration: 2, in: 2 });
    },
  },
  { name: 'refuses a zero-length trim', ops: [{ op: 'clip.trim', args: { clipId: 'clp_a', duration: 0 } }], error: 'INVALID_DURATION' },
  { name: 'refuses text on a video clip', ops: [{ op: 'clip.setText', args: { clipId: 'clp_a', value: 'x' } }], error: 'NOT_TEXT_CLIP' },
  { name: 'refuses removing a track with clips', ops: [{ op: 'track.remove', args: { trackId: 'trk_v1' } }], error: 'TRACK_NOT_EMPTY' },
];

for (const row of rows) {
  it(row.name, () => {
    const input = fixture();
    const before = structuredClone(input);
    if (row.error) {
      expect(() => applyBatch(input, { author: A, ops: row.ops })).toThrowError(
        expect.objectContaining({ code: row.error }),
      );
      expect(input).toEqual(before);
      return;
    }
    const out = applyBatch(input, { author: A, ops: row.ops });
    row.expect!(out.project);
  });
}

it('trims the tail without moving the head', () => {
  const out = applyBatch(fixture(), { author: A, ops: [{ op: 'clip.trim', args: { clipId: 'clp_a', duration: 2 } }] });
  expect(out.project.tracks[0]!.clips[0]).toMatchObject({ start: 0, duration: 2, in: 0 });
});

it('extends the head when the source has material before the in point', () => {
  const input = parseProject({
    schemaVersion: 1, id: 'prj_abc12345', name: 'Demo', width: 320, height: 180, fps: 10,
    background: '#0F1F1B', revision: 0, updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [{ id: 'ast_1', kind: 'video', path: 'assets/ast_1.mp4', duration: 10, width: 320, height: 180 }],
    tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_c', assetId: 'ast_1', start: 5, duration: 2, in: 2 }] }],
  });
  const out = applyBatch(input, { author: A, ops: [{ op: 'clip.trim', args: { clipId: 'clp_c', start: 3 } }] });
  expect(out.project.tracks[0]!.clips[0]).toMatchObject({ start: 3, duration: 4, in: 0 });
});

it('refuses a head trim that needs material before the file starts', () => {
  const input = parseProject({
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
    tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_c', assetId: 'ast_1', start: 2, duration: 2, in: 0 }] }],
  });
  expect(() =>
    applyBatch(input, { author: A, ops: [{ op: 'clip.trim', args: { clipId: 'clp_c', start: 0 } }] }),
  ).toThrowError(expect.objectContaining({ code: 'INVALID_DURATION', details: expect.objectContaining({ clipId: 'clp_c' }) }));
});

it('removes a clip', () => {
  const out = applyBatch(fixture(), { author: A, ops: [{ op: 'clip.remove', args: { clipId: 'clp_b' } }] });
  expect(out.project.tracks[0]!.clips.map((c) => c.id)).toEqual(['clp_a']);
});

it('refuses removing a clip that is not there', () => {
  expect(() => applyBatch(fixture(), { author: A, ops: [{ op: 'clip.remove', args: { clipId: 'clp_x' } }] })).toThrowError(
    expect.objectContaining({ code: 'CLIP_NOT_FOUND' }),
  );
});

it('adds a track at an index', () => {
  const out = applyBatch(fixture(), { author: A, ops: [{ op: 'track.add', args: { id: 'trk_a1', kind: 'audio', index: 0 } }] });
  expect(out.project.tracks.map((t) => t.id)).toEqual(['trk_a1', 'trk_v1', 'trk_v2']);
});

it('refuses a track index past the end', () => {
  expect(() => applyBatch(fixture(), { author: A, ops: [{ op: 'track.add', args: { kind: 'video', index: 5 } }] })).toThrowError(
    // `index` is the op's place in the batch (applyBatch adds it); the requested slot is its own key.
    expect.objectContaining({ code: 'INVALID_ARGS', details: expect.objectContaining({ requestedIndex: 5, index: 0 }) }),
  );
});

it('removes a track when forced', () => {
  const out = applyBatch(fixture(), { author: A, ops: [{ op: 'track.remove', args: { trackId: 'trk_v1', force: true } }] });
  expect(out.project.tracks.map((t) => t.id)).toEqual(['trk_v2']);
});

it('refuses moving a video clip onto an audio track', () => {
  expect(() =>
    applyBatch(fixture(), {
      author: A,
      ops: [
        { op: 'track.add', args: { id: 'trk_a1', kind: 'audio' } },
        { op: 'clip.move', args: { clipId: 'clp_a', toTrackId: 'trk_a1', start: 0 } },
      ],
    }),
  ).toThrowError(expect.objectContaining({ code: 'INVALID_ARGS', details: expect.objectContaining({ trackId: 'trk_a1' }) }));
});

it('updates the canvas', () => {
  const out = applyBatch(fixture(), {
    author: A,
    ops: [{ op: 'project.update', args: { width: 640, height: 360, background: '#D6336C' } }],
  });
  expect(out.project).toMatchObject({ width: 640, height: 360, background: '#D6336C', fps: 10 });
});

it('refuses an update with no fields', () => {
  expect(() => applyBatch(fixture(), { author: A, ops: [{ op: 'project.update', args: {} }] })).toThrowError(
    expect.objectContaining({ code: 'INVALID_ARGS' }),
  );
});

it('composes a caption track, a text clip and a text edit in one batch', () => {
  const out = applyBatch(fixture(), {
    author: A,
    ops: [
      { op: 'track.add', args: { id: 'trk_c1', kind: 'caption' } },
      { op: 'clip.add', args: { id: 'clp_t', trackId: 'trk_c1', start: 0, duration: 2, text: { value: 'Hello' } } },
      { op: 'clip.setText', args: { clipId: 'clp_t', value: 'مرحبا 100%' } },
    ],
  });
  const clip = out.project.tracks.find((t) => t.id === 'trk_c1')!.clips[0]!;
  expect(clip.text).toMatchObject({ value: 'مرحبا 100%', align: 'center', fontSize: 48, color: '#FFFFFF' });
});
