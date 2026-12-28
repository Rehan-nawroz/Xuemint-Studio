import { expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { applyBatch, getOp, type Author, type OpInvocation } from '../src/index.js';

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
  {
    name: 'overlaps a neighbour',
    ops: [{ op: 'clip.move', args: { clipId: 'clp_b', start: 2 } }],
    expect: (p) => {
      expect(p.tracks[0]!.clips.map((c) => [c.id, c.start, c.duration])).toEqual([
        ['clp_a', 0, 4],
        ['clp_b', 2, 4],
      ]);
    },
  },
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

it('sets the source in point through clip.update and refuses reading past the source', () => {
  const input = fixture();
  const out = applyBatch(input, { author: A, ops: [{ op: 'clip.update', args: { clipId: 'clp_a', in: 2.5 } }] });
  expect(out.project.tracks[0]!.clips[0]!.in).toBe(2.5);
  expect(() =>
    applyBatch(input, { author: A, ops: [{ op: 'clip.update', args: { clipId: 'clp_a', in: 7 } }] }),
  ).toThrowError(expect.objectContaining({ code: 'INVALID_DURATION' }));
  /* The in point and a new speed in one call are judged together: 4 s at 2x reads 8 s of source. */
  expect(() =>
    applyBatch(input, { author: A, ops: [{ op: 'clip.update', args: { clipId: 'clp_a', in: 3, speed: 2 } }] }),
  ).toThrowError(expect.objectContaining({ code: 'INVALID_DURATION' }));
  const fast = applyBatch(input, { author: A, ops: [{ op: 'clip.update', args: { clipId: 'clp_a', in: 2, speed: 2 } }] });
  expect(fast.project.tracks[0]!.clips[0]).toMatchObject({ in: 2, speed: 2 });
  /* A still has no source time to move. */
  const still = parseProject({
    ...input,
    assets: [...input.assets, { id: 'ast_img', kind: 'image', path: 'assets/ast_img.png', duration: null, width: 320, height: 180 }],
    tracks: [
      { id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_img', assetId: 'ast_img', start: 0, duration: 4, in: 0 }] },
    ],
  });
  expect(applyBatch(still, { author: A, ops: [{ op: 'clip.update', args: { clipId: 'clp_img', in: 1 } }] }).project.tracks[0]!.clips[0]!.in).toBe(1);
});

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

it('names the background and its black default in the project.update description', () => {
  const description = getOp('project.update').description;
  expect(description).toContain('background');
  expect(description).toContain('#000000');
});

it('toggles the transparent background through project.update', () => {
  const out = applyBatch(fixture(), { author: A, ops: [{ op: 'project.update', args: { transparentBackground: true } }] });
  expect(out.project.transparentBackground).toBe(true);
  const back = applyBatch(out.project, { author: A, ops: [{ op: 'project.update', args: { transparentBackground: false } }] });
  expect(back.project.transparentBackground).toBe(false);
});

it('toggles proxy media through project.update', () => {
  const out = applyBatch(fixture(), { author: A, ops: [{ op: 'project.update', args: { proxies: true } }] });
  expect(out.project.proxies).toBe(true);
  const back = applyBatch(out.project, { author: A, ops: [{ op: 'project.update', args: { proxies: false } }] });
  expect(back.project.proxies).toBe(false);
});

it('sets and clears plugin effects through clip.update and clip.add', () => {
  const ref = { plugin: 'acme.fx', effect: 'glow', strength: 0.5, params: { sigma: 8, tint: true } };
  const out = applyBatch(fixture(), { author: A, ops: [{ op: 'clip.update', args: { clipId: 'clp_a', pluginEffects: [ref] } }] });
  expect(out.project.tracks[0]!.clips[0]!.pluginEffects).toEqual([ref]);
  const cleared = applyBatch(out.project, { author: A, ops: [{ op: 'clip.update', args: { clipId: 'clp_a', pluginEffects: [] } }] });
  expect(cleared.project.tracks[0]!.clips[0]!.pluginEffects).toEqual([]);
  const added = applyBatch(fixture(), {
    author: A,
    ops: [{ op: 'clip.add', args: { id: 'clp_p', trackId: 'trk_v2', assetId: 'ast_1', start: 0, duration: 2, pluginEffects: [ref] } }],
  });
  expect(added.project.tracks[1]!.clips[0]!.pluginEffects).toEqual([ref]);
  expect(() =>
    applyBatch(fixture(), {
      author: A,
      ops: [{ op: 'clip.update', args: { clipId: 'clp_a', pluginEffects: [{ plugin: 'Bad Id', effect: 'glow' }] } }],
    }),
  ).toThrowError(expect.objectContaining({ code: 'INVALID_ARGS' }));
});

it('updates managed colour through project.update, merging partial fields', () => {
  const out = applyBatch(fixture(), { author: A, ops: [{ op: 'project.update', args: { color: { workingSpace: 'acescg', output: 'hdr10', float: true } } }] });
  expect(out.project.color).toMatchObject({ workingSpace: 'acescg', output: 'hdr10', float: true });
  expect(out.project.color.hdr).toMatchObject({ maxCll: 1000, maxFall: 400 });
  const next = applyBatch(out.project, { author: A, ops: [{ op: 'project.update', args: { color: { hdr: { maxCll: 4000, maxFall: 800 } } } }] });
  expect(next.project.color).toMatchObject({ workingSpace: 'acescg', output: 'hdr10', float: true });
  expect(next.project.color.hdr).toMatchObject({ maxCll: 4000, maxFall: 800 });
  expect(() => applyBatch(fixture(), { author: A, ops: [{ op: 'project.update', args: { color: { output: 'dolby' } } }] })).toThrowError(
    expect.objectContaining({ code: 'INVALID_ARGS' }),
  );
  expect(() => applyBatch(fixture(), { author: A, ops: [{ op: 'project.update', args: { color: { hdr: { maxCll: 20000 } } } }] })).toThrowError(
    expect.objectContaining({ code: 'INVALID_ARGS' }),
  );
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
it('applies a full text look, free position and animation', () => {
  const out = applyBatch(fixture(), {
    author: A,
    ops: [
      { op: 'track.add', args: { id: 'trk_c1', kind: 'caption' } },
      { op: 'clip.add', args: { id: 'clp_t', trackId: 'trk_c1', start: 0, duration: 2, text: { value: 'Hello' } } },
      {
        op: 'clip.setText',
        args: {
          clipId: 'clp_t',
          value: 'Styled',
          fontFamily: 'Georgia',
          fontSize: 72,
          color: '#FF0000',
          bold: true,
          italic: true,
          underline: true,
          letterSpacing: 2,
          outlineColor: '#00FF00',
          outlineWidth: 4,
          shadow: 3,
          shadowColor: '#0000FF',
          box: true,
          boxColor: '#111111',
          boxOpacity: 0.5,
          align: 'left',
          x: 0.25,
          y: 0.8,
          animation: 'pop',
        },
      },
    ],
  });
  const clip = out.project.tracks.find((track) => track.id === 'trk_c1')!.clips[0]!;
  expect(clip.text).toMatchObject({
    value: 'Styled',
    fontFamily: 'Georgia',
    fontSize: 72,
    color: '#FF0000',
    bold: true,
    letterSpacing: 2,
    outlineWidth: 4,
    boxOpacity: 0.5,
    align: 'left',
    x: 0.25,
    y: 0.8,
    animation: 'pop',
  });
});

it('resets a text look without losing the words', () => {
  const styled = applyBatch(fixture(), {
    author: A,
    ops: [
      { op: 'track.add', args: { id: 'trk_c1', kind: 'caption' } },
      { op: 'clip.add', args: { id: 'clp_t', trackId: 'trk_c1', start: 0, duration: 2, text: { value: 'Hello' } } },
      { op: 'clip.setText', args: { clipId: 'clp_t', value: 'Keep me', bold: true, x: 0.2, y: 0.3, animation: 'rise' } },
    ],
  });
  const reset = applyBatch(styled.project, {
    author: A,
    ops: [{ op: 'clip.setText', args: { clipId: 'clp_t', value: 'Keep me', resetStyle: true } }],
  });
  const text = reset.project.tracks.find((track) => track.id === 'trk_c1')!.clips[0]!.text!;
  expect(text).toMatchObject({ value: 'Keep me', align: 'center', fontSize: 48, color: '#FFFFFF' });
  expect(text).not.toHaveProperty('bold');
  expect(text).not.toHaveProperty('x');
  expect(text).not.toHaveProperty('animation');
});

it('refuses a free text position outside the frame', () => {
  expect(() =>
    applyBatch(fixture(), {
      author: A,
      ops: [
        { op: 'track.add', args: { id: 'trk_c1', kind: 'caption' } },
        { op: 'clip.add', args: { id: 'clp_t', trackId: 'trk_c1', start: 0, duration: 2, text: { value: 'Hello' } } },
        { op: 'clip.setText', args: { clipId: 'clp_t', value: 'Hello', x: 1.2 } },
      ],
    }),
  ).toThrowError(expect.objectContaining({ code: 'INVALID_ARGS' }));
});

it('refuses text longer than the 1500 character limit', () => {
  expect(() =>
    applyBatch(fixture(), {
      author: A,
      ops: [
        { op: 'track.add', args: { id: 'trk_c1', kind: 'caption' } },
        { op: 'clip.add', args: { id: 'clp_t', trackId: 'trk_c1', start: 0, duration: 2, text: { value: 'Hello' } } },
        { op: 'clip.setText', args: { clipId: 'clp_t', value: 'x'.repeat(1501) } },
      ],
    }),
  ).toThrowError(expect.objectContaining({ code: 'INVALID_ARGS' }));
});

it('moves picture clips and refuses motion on text layers', () => {
  const out = applyBatch(fixture(), {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', motion: 'zoom-in', motionStrength: 1.4, audioFadeIn: 0.4 } }],
  });
  expect(out.project.tracks[0]!.clips[0]).toMatchObject({ motion: 'zoom-in', motionStrength: 1.4, audioFadeIn: 0.4 });

  expect(() =>
    applyBatch(fixture(), {
      author: A,
      ops: [
        { op: 'track.add', args: { id: 'trk_c1', kind: 'caption' } },
        {
          op: 'clip.add',
          args: { id: 'clp_t', trackId: 'trk_c1', start: 0, duration: 2, text: { value: 'Hi' }, motion: 'shake' },
        },
      ],
    }),
  ).toThrowError(/Text layers move through their animation/);
});

it('sets and clears the motion edge fill on picture clips only', () => {
  const added = applyBatch(fixture(), {
    author: A,
    ops: [
      {
        op: 'clip.add',
        args: { id: 'clp_c', trackId: 'trk_v2', assetId: 'ast_1', start: 0, duration: 2, in: 0, motion: 'shake', motionEdge: 'tile' },
      },
    ],
  });
  expect(added.project.tracks[1]!.clips[0]).toMatchObject({ motion: 'shake', motionEdge: 'tile' });

  const updated = applyBatch(added.project, {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', motionEdge: 'stretch' } }],
  });
  expect(updated.project.tracks[0]!.clips[0]).toMatchObject({ motionEdge: 'stretch' });
  const cleared = applyBatch(updated.project, {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', motionEdge: 'none' } }],
  });
  expect(cleared.project.tracks[0]!.clips[0]).toMatchObject({ motionEdge: 'none' });

  expect(() =>
    applyBatch(fixture(), {
      author: A,
      ops: [
        { op: 'track.add', args: { id: 'trk_c1', kind: 'caption' } },
        {
          op: 'clip.add',
          args: { id: 'clp_t', trackId: 'trk_c1', start: 0, duration: 2, text: { value: 'Hi' }, motionEdge: 'mirror' },
        },
      ],
    }),
  ).toThrowError(/Text layers move through their animation/);

  expect(() =>
    applyBatch(fixture(), {
      author: A,
      ops: [{ op: 'clip.update', args: { clipId: 'clp_a', motionEdge: 'reflect' } }],
    }),
  ).toThrowError(expect.objectContaining({ code: 'INVALID_ARGS' }));
});

it('sets and clears shutter-angle motion blur on picture clips only', () => {
  const added = applyBatch(fixture(), {
    author: A,
    ops: [
      {
        op: 'clip.add',
        args: { id: 'clp_s', trackId: 'trk_v2', assetId: 'ast_1', start: 0, duration: 2, in: 0, shutterAngle: 180, shutterSamples: 12, shutterPhase: 0 },
      },
    ],
  });
  expect(added.project.tracks[1]!.clips[0]).toMatchObject({ shutterAngle: 180, shutterSamples: 12, shutterPhase: 0 });

  const updated = applyBatch(added.project, {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', shutterAngle: 90 } }],
  });
  expect(updated.project.tracks[0]!.clips[0]).toMatchObject({ shutterAngle: 90, shutterSamples: 8, shutterPhase: -90 });
  const cleared = applyBatch(updated.project, {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', shutterAngle: 0 } }],
  });
  expect(cleared.project.tracks[0]!.clips[0]).toMatchObject({ shutterAngle: 0 });

  expect(() =>
    applyBatch(fixture(), {
      author: A,
      ops: [
        { op: 'track.add', args: { id: 'trk_c2', kind: 'caption' } },
        {
          op: 'clip.add',
          args: { id: 'clp_t2', trackId: 'trk_c2', start: 0, duration: 2, text: { value: 'Hi' }, shutterAngle: 180 },
        },
      ],
    }),
  ).toThrowError(/Text layers use their own motion blur/);

  expect(() =>
    applyBatch(fixture(), {
      author: A,
      ops: [{ op: 'clip.update', args: { clipId: 'clp_a', shutterAngle: 400 } }],
    }),
  ).toThrowError(expect.objectContaining({ code: 'INVALID_ARGS' }));
});

it('updates placement and fades in one batch', () => {
  const out = applyBatch(fixture(), {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', x: 0.25, scale: 0.5, fadeIn: 0.2 } }],
  });
  expect(out.project.tracks[0]!.clips[0]).toMatchObject({ x: 0.25, scale: 0.5, fadeIn: 0.2, opacity: 1 });
});

it('refuses fades that outlast the clip', () => {
  expect(() =>
    applyBatch(fixture(), { author: A, ops: [{ op: 'clip.update', args: { clipId: 'clp_a', fadeIn: 3, fadeOut: 2 } }] }),
  ).toThrowError(
    expect.objectContaining({ code: 'INVALID_ARGS', details: expect.objectContaining({ fadeIn: 3, fadeOut: 2, duration: 4 }) }),
  );
});

it('refuses an update with no fields', () => {
  expect(() => applyBatch(fixture(), { author: A, ops: [{ op: 'clip.update', args: { clipId: 'clp_a' } }] })).toThrowError(
    expect.objectContaining({ code: 'INVALID_ARGS' }),
  );
});

it('clamps both fades when a trim shortens the clip', () => {
  const long = applyBatch(fixture(), {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', fadeIn: 2, fadeOut: 2 } }],
  }).project;
  const short = applyBatch(long, { author: A, ops: [{ op: 'clip.trim', args: { clipId: 'clp_a', duration: 2 } }] }).project;
  expect(short.tracks[0]!.clips[0]).toMatchObject({ duration: 2, fadeIn: 2, fadeOut: 0 });
});

it('keeps fades on the clip edges when a split cuts through them', () => {
  const long = applyBatch(fixture(), {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', fadeIn: 2, fadeOut: 2 } }],
  }).project;
  const split = applyBatch(long, { author: A, ops: [{ op: 'clip.split', args: { clipId: 'clp_a', at: 1 } }] }).project;
  const [first, second] = split.tracks[0]!.clips;
  /* The fade-in stays where the clip began, the fade-out where it ends: the seam is a clean cut. */
  expect(first).toMatchObject({ duration: 1, fadeIn: 1, fadeOut: 0 });
  expect(second).toMatchObject({ duration: 3, fadeIn: 0, fadeOut: 2 });
});

it('duplicates a clip after itself under a new id', () => {
  const out = applyBatch(fixture(), { author: A, ops: [{ op: 'clip.duplicate', args: { clipId: 'clp_b' } }] });
  const clips = out.project.tracks[0]!.clips;
  expect(clips).toHaveLength(3);
  expect(clips[2]!.id).not.toBe('clp_b');
  expect(clips[2]).toMatchObject({ start: 8, duration: 4, assetId: 'ast_1', x: 0.5, opacity: 1 });
});

it('allows a duplicate placed on top of another clip', () => {
  const out = applyBatch(fixture(), { author: A, ops: [{ op: 'clip.duplicate', args: { clipId: 'clp_b', start: 2 } }] });
  const clips = out.project.tracks[0]!.clips;
  expect(clips).toHaveLength(3);
  expect(clips.map((clip) => clip.start)).toEqual([0, 2, 4]);
  expect(clips[1]).toMatchObject({ start: 2, duration: 4, assetId: 'ast_1' });
  expect(clips[1]!.id).not.toBe('clp_b');
});

it('refuses every clip edit on a locked track', () => {
  const locked = applyBatch(fixture(), {
    author: A,
    ops: [{ op: 'track.update', args: { trackId: 'trk_v1', locked: true } }],
  }).project;
  const edits: OpInvocation[] = [
    { op: 'clip.add', args: { trackId: 'trk_v1', assetId: 'ast_1', start: 9, duration: 1 } },
    { op: 'clip.move', args: { clipId: 'clp_a', start: 1 } },
    { op: 'clip.trim', args: { clipId: 'clp_a', duration: 2 } },
    { op: 'clip.split', args: { clipId: 'clp_a', at: 2 } },
    { op: 'clip.setText', args: { clipId: 'clp_a', value: 'x' } },
    { op: 'clip.update', args: { clipId: 'clp_a', opacity: 0.5 } },
    { op: 'clip.remove', args: { clipId: 'clp_a' } },
    { op: 'clip.duplicate', args: { clipId: 'clp_a' } },
  ];
  for (const op of edits) {
    expect(() => applyBatch(locked, { author: A, ops: [op] })).toThrowError(
      expect.objectContaining({ code: 'TRACK_LOCKED', details: expect.objectContaining({ trackId: 'trk_v1' }) }),
    );
  }
});

it('refuses moving a clip onto a locked track', () => {
  const locked = applyBatch(fixture(), {
    author: A,
    ops: [{ op: 'track.update', args: { trackId: 'trk_v2', locked: true } }],
  }).project;
  expect(() =>
    applyBatch(locked, { author: A, ops: [{ op: 'clip.move', args: { clipId: 'clp_a', toTrackId: 'trk_v2', start: 0 } }] }),
  ).toThrowError(expect.objectContaining({ code: 'TRACK_LOCKED', details: expect.objectContaining({ trackId: 'trk_v2' }) }));
});
