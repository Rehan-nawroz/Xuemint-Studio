import { expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { applyBatch, type Author } from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };

function fixture(): Project {
  return parseProject({
    schemaVersion: 1,
    id: 'prj_abc12345',
    name: 'Demo',
    width: 320,
    height: 180,
    fps: 30,
    background: '#0F1F1B',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      { id: 'ast_1', kind: 'video', path: 'assets/ast_1.mp4', duration: 10, width: 320, height: 180 },
      { id: 'ast_a', kind: 'audio', path: 'assets/ast_a.m4a', duration: 10, width: null, height: null },
    ],
    tracks: [{ id: 'trk_v1', kind: 'video', clips: [] }],
  });
}

function captionFixture(): Project {
  const project = fixture();
  return { ...project, tracks: [{ id: 'trk_c1', kind: 'caption', clips: [] }] };
}

it('adds a text clip with a 3 s default and no asset', () => {
  const out = applyBatch(captionFixture(), {
    author: A,
    ops: [{ op: 'clip.add', args: { trackId: 'trk_c1', start: 1, duration: 3, text: { value: 'Hello' } } }],
  });
  const clip = out.project.tracks.find((t) => t.id === 'trk_c1')!.clips[0]!;
  expect(clip).toMatchObject({
    assetId: null,
    start: 1,
    duration: 3,
    text: { value: 'Hello', align: 'center', fontSize: 48, color: '#FFFFFF' },
  });
  expect(clip.id).toMatch(/^clp_/);
});

it('adds a text clip with a complete look', () => {
  const out = applyBatch(captionFixture(), {
    author: A,
    ops: [{
      op: 'clip.add',
      args: {
        trackId: 'trk_c1', start: 0, duration: 3,
        text: {
          value: 'Look', fontFamily: 'Georgia', fontSize: 72, bold: true, italic: true,
          underline: true, letterSpacing: 2, color: '#FFE066', outlineColor: '#112233',
          outlineWidth: 4, shadow: 3, shadowColor: '#445566', box: true,
          boxColor: '#101010', boxOpacity: 0.5, align: 'left', x: 0.2, y: 0.7, animation: 'pop',
        },
      },
    }],
  });
  expect(out.project.tracks[0]!.clips[0]!.text).toMatchObject({
    value: 'Look', fontFamily: 'Georgia', fontSize: 72, bold: true, italic: true,
    underline: true, letterSpacing: 2, color: '#FFE066', outlineColor: '#112233',
    outlineWidth: 4, shadow: 3, shadowColor: '#445566', box: true,
    boxColor: '#101010', boxOpacity: 0.5, align: 'left', x: 0.2, y: 0.7, animation: 'pop',
  });
});

it('adds a clip at a non-default speed', () => {
  const out = applyBatch(fixture(), {
    author: A,
    ops: [{ op: 'clip.add', args: { trackId: 'trk_v1', start: 0, duration: 2, speed: 1.5 } }],
  });
  expect(out.project.tracks[0]!.clips[0]!.speed).toBe(1.5);
});

it('refuses a clip on an unknown track', () => {
  expect(() =>
    applyBatch(fixture(), { author: A, ops: [{ op: 'clip.add', args: { trackId: 'trk_x', start: 0, duration: 1 } }] }),
  ).toThrowError(expect.objectContaining({ code: 'TRACK_NOT_FOUND', details: expect.objectContaining({ op: 'clip.add' }) }));
});

it('allows a clip that overlaps an existing one on the same track', () => {
  const once = applyBatch(fixture(), {
    author: A,
    ops: [{ op: 'clip.add', args: { id: 'clp_a', trackId: 'trk_v1', start: 1, duration: 2 } }],
  });
  const twice = applyBatch(once.project, {
    author: A,
    ops: [{ op: 'clip.add', args: { id: 'clp_b', trackId: 'trk_v1', start: 2, duration: 2 } }],
  });
  expect(twice.project.tracks[0]!.clips.map((c) => c.id)).toEqual(['clp_a', 'clp_b']);
  expect(twice.project.tracks[0]!.clips[1]).toMatchObject({ start: 2, duration: 2 });
});

it('allows a clip that starts exactly where the previous one ends', () => {
  const once = applyBatch(fixture(), {
    author: A,
    ops: [{ op: 'clip.add', args: { id: 'clp_a', trackId: 'trk_v1', start: 0, duration: 2 } }],
  });
  const twice = applyBatch(once.project, {
    author: A,
    ops: [{ op: 'clip.add', args: { id: 'clp_b', trackId: 'trk_v1', start: 2, duration: 2 } }],
  });
  expect(twice.project.tracks[0]!.clips.map((c) => c.id)).toEqual(['clp_a', 'clp_b']);
});

it('treats clips that touch on a decimal boundary as touching, and allows a hair of overlap', () => {
  // 5.4 + 0.82 lands one ulp past 6.22 in binary floating point.
  const once = applyBatch(fixture(), {
    author: A,
    ops: [{ op: 'clip.add', args: { id: 'clp_a', trackId: 'trk_v1', start: 5.4, duration: 0.82 } }],
  });
  const twice = applyBatch(once.project, {
    author: A,
    ops: [{ op: 'clip.add', args: { id: 'clp_b', trackId: 'trk_v1', start: 6.22, duration: 1.8 } }],
  });
  expect(twice.project.tracks[0]!.clips.map((c) => c.id)).toEqual(['clp_a', 'clp_b']);
  // A clip that starts a hair early simply overlaps; the track keeps both clips in start order.
  const three = applyBatch(twice.project, {
    author: A,
    ops: [{ op: 'clip.add', args: { id: 'clp_c', trackId: 'trk_v1', start: 6.219999, duration: 0.5 } }],
  });
  expect(three.project.tracks[0]!.clips.map((c) => c.id)).toEqual(['clp_a', 'clp_c', 'clp_b']);
});

it('refuses a clip id that is already in the project', () => {
  const once = applyBatch(fixture(), {
    author: A,
    ops: [{ op: 'clip.add', args: { id: 'clp_a', trackId: 'trk_v1', start: 0, duration: 1 } }],
  });
  expect(() =>
    applyBatch(once.project, {
      author: A,
      ops: [{ op: 'clip.add', args: { id: 'clp_a', trackId: 'trk_v1', start: 5, duration: 1 } }],
    }),
  ).toThrowError(expect.objectContaining({ code: 'INVALID_ARGS', details: expect.objectContaining({ clipId: 'clp_a' }) }));
});

it('accepts a grade, crop, flip and blend mode on clip.add and keeps them', () => {
  const once = applyBatch(fixture(), {
    author: A,
    ops: [
      {
        op: 'clip.add',
        args: {
          id: 'clp_g',
          trackId: 'trk_v1',
          start: 0,
          duration: 2,
          blend: 'screen',
          look: 'mono',
          lookStrength: 0.6,
          brightness: -0.1,
          contrast: 0.2,
          saturation: 0.3,
          temperature: 0.25,
          crop: { left: 0.1, top: 0.05, right: 0.1, bottom: 0.05 },
          flipH: true,
        },
      },
    ],
  });
  const clip = once.project.tracks[0]!.clips[0]!;
  expect(clip).toMatchObject({
    blend: 'screen',
    look: 'mono',
    lookStrength: 0.6,
    brightness: -0.1,
    contrast: 0.2,
    saturation: 0.3,
    temperature: 0.25,
    crop: { left: 0.1, top: 0.05, right: 0.1, bottom: 0.05 },
    flipH: true,
  });
  const updated = applyBatch(once.project, {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_g', blend: 'multiply' } }],
  });
  expect(updated.project.tracks[0]!.clips[0]!.blend).toBe('multiply');
});

it('refuses an audio asset on a video track', () => {
  expect(() =>
    applyBatch(fixture(), {
      author: A,
      ops: [{ op: 'clip.add', args: { trackId: 'trk_v1', assetId: 'ast_a', start: 0, duration: 1 } }],
    }),
  ).toThrowError(expect.objectContaining({ code: 'INVALID_ARGS', details: expect.objectContaining({ assetId: 'ast_a' }) }));
});

it('defaults video clips on picture tracks to silent source audio, keeps audio tracks and explicit volume', () => {
  const project = parseProject({
    schemaVersion: 4,
    id: 'prj_vol12345',
    name: 'Volume demo',
    width: 320,
    height: 180,
    fps: 30,
    background: '#0F1F1B',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      { id: 'ast_v', kind: 'video', path: 'assets/ast_v.mp4', duration: 10, width: 320, height: 180, hasAudio: true },
      { id: 'ast_a', kind: 'audio', path: 'assets/ast_a.wav', duration: 10, width: null, height: null, hasAudio: true },
    ],
    tracks: [
      { id: 'trk_v1', kind: 'video', clips: [] },
      { id: 'trk_a1', kind: 'audio', clips: [] },
    ],
  });
  const out = applyBatch(project, {
    author: A,
    ops: [
      { op: 'clip.add', args: { id: 'clp_muted', trackId: 'trk_v1', assetId: 'ast_v', start: 0, duration: 2 } },
      { op: 'clip.add', args: { id: 'clp_loud', trackId: 'trk_v1', assetId: 'ast_v', start: 2, duration: 2, volume: 1 } },
      { op: 'clip.add', args: { id: 'clp_audio', trackId: 'trk_a1', assetId: 'ast_a', start: 0, duration: 2 } },
    ],
  });
  const clips = new Map(out.project.tracks.flatMap((track) => track.clips.map((clip) => [clip.id, clip] as const)));
  expect(clips.get('clp_muted')!.volume).toBe(0);
  expect(clips.get('clp_loud')!.volume).toBe(1);
  expect(clips.get('clp_audio')!.volume).toBe(1);
});
