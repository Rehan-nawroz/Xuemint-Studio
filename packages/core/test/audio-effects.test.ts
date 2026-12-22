import { expect, it } from 'vitest';
import { XuemintError, parseProject, type Project } from '@xuemint/schema';
import { applyBatch, mergeProjects, type Author } from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };

function fixture(): Project {
  return parseProject({
    schemaVersion: 3,
    id: 'prj_abc12345',
    name: 'Demo',
    width: 320,
    height: 180,
    fps: 10,
    background: '#0F1F1B',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      { id: 'ast_v', kind: 'video', path: 'assets/ast_v.mp4', duration: 10, width: 320, height: 180, hasAudio: true },
      { id: 'ast_mute', kind: 'video', path: 'assets/ast_mute.mp4', duration: 10, width: 320, height: 180, hasAudio: false },
      { id: 'ast_music', kind: 'audio', path: 'assets/ast_music.wav', duration: 10, width: null, height: null },
      { id: 'ast_voice', kind: 'audio', path: 'assets/ast_voice.wav', duration: 10, width: null, height: null },
    ],
    tracks: [
      { id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_v', assetId: 'ast_v', start: 0, duration: 2, in: 0 }] },
      { id: 'trk_v2', kind: 'video', clips: [{ id: 'clp_mute', assetId: 'ast_mute', start: 0, duration: 2, in: 0 }] },
      { id: 'trk_music', kind: 'audio', clips: [{ id: 'clp_music', assetId: 'ast_music', start: 0, duration: 2, in: 0 }] },
      { id: 'trk_voice', kind: 'audio', clips: [{ id: 'clp_voice', assetId: 'ast_voice', start: 0, duration: 2, in: 0 }] },
      { id: 'trk_cap', kind: 'caption', clips: [{ id: 'clp_t', assetId: null, start: 0, duration: 2, in: 0, text: { value: 'Hi' } }] },
    ],
  });
}

function apply(project: Project, op: string, args: Record<string, unknown>): Project {
  return applyBatch(project, { author: A, ops: [{ op, args }] }).project;
}

function failure(project: Project, op: string, args: Record<string, unknown>): XuemintError {
  try {
    apply(project, op, args);
  } catch (error) {
    expect(error).toBeInstanceOf(XuemintError);
    return error as XuemintError;
  }
  throw new Error('expected the operation to fail');
}

it('takes EQ, pitch, ducking and boosted volume on clip.add', () => {
  const project = apply(fixture(), 'clip.add', {
    id: 'clp_bed',
    trackId: 'trk_music',
    assetId: 'ast_music',
    start: 2,
    duration: 2,
    volume: 1.8,
    eq: { low: -12, mid: 3, high: 6, lowHz: 80, midHz: 1200, highHz: 8000 },
    pitch: -5,
    duck: { by: 'trk_voice', amount: 9, attack: 40, release: 400, threshold: -28 },
  });
  const clip = project.tracks[2]!.clips.find((candidate) => candidate.id === 'clp_bed')!;
  expect(clip.volume).toBe(1.8);
  expect(clip.eq).toEqual({ low: -12, mid: 3, high: 6, lowHz: 80, midHz: 1200, highHz: 8000 });
  expect(clip.pitch).toBe(-5);
  expect(clip.duck).toEqual({ by: 'trk_voice', amount: 9, attack: 40, release: 400, threshold: -28 });
});

it('updates EQ, pitch, ducking and volume keyframes through clip.update and clears duck with null', () => {
  const on = apply(fixture(), 'clip.update', {
    clipId: 'clp_music',
    eq: { low: 4 },
    pitch: 7,
    volume: 2,
    duck: { by: 'trk_voice' },
    keyframes: { volume: [{ at: 0, value: 0.2 }, { at: 2, value: 2 }] },
  });
  const clip = on.tracks[2]!.clips[0]!;
  expect(clip.eq).toMatchObject({ low: 4, mid: 0, high: 0, lowHz: 120, midHz: 1000, highHz: 6000 });
  expect(clip.pitch).toBe(7);
  expect(clip.volume).toBe(2);
  expect(clip.duck).toEqual({ by: 'trk_voice', amount: 12, attack: 15, release: 250, threshold: -30 });
  expect(clip.keyframes.volume).toHaveLength(2);

  const off = apply(on, 'clip.update', { clipId: 'clp_music', duck: null });
  expect(off.tracks[2]!.clips[0]!.duck).toBeNull();
});

it('refuses bad duck references with clear errors', () => {
  const project = fixture();
  expect(failure(project, 'clip.update', { clipId: 'clp_music', duck: { by: 'trk_nope' } }).code).toBe('TRACK_NOT_FOUND');
  expect(failure(project, 'clip.update', { clipId: 'clp_music', duck: { by: 'trk_music' } }).message).toMatch(/own track/);
  expect(failure(project, 'clip.update', { clipId: 'clp_music', duck: { by: 'trk_cap' } }).message).toMatch(/caption track/);
  expect(failure(project, 'clip.update', { clipId: 'clp_mute', duck: { by: 'trk_voice' } }).message).toMatch(/no sound/);
  expect(
    failure(project, 'clip.add', { trackId: 'trk_music', assetId: 'ast_music', start: 3, duration: 1, duck: { by: 'trk_music' } })
      .message,
  ).toMatch(/own track/);
  /* Moving the bed onto its own trigger track also refuses. */
  const ducked = apply(project, 'clip.update', { clipId: 'clp_music', duck: { by: 'trk_voice' } });
  expect(failure(ducked, 'clip.move', { clipId: 'clp_music', start: 2, toTrackId: 'trk_voice' }).message).toMatch(/own track/);
  expect(
    failure(ducked, 'clip.move', { clipId: 'clp_music', start: 2, toTrackId: 'trk_cap' }).message,
  ).toMatch(/cannot go on caption track|caption track/);
});

it('refuses sound-only fields on text clips and out-of-range values', () => {
  expect(failure(fixture(), 'clip.update', { clipId: 'clp_t', eq: { low: 3 } }).message).toMatch(/Audio EQ is for sound clips/);
  expect(failure(fixture(), 'clip.update', { clipId: 'clp_t', pitch: 2 }).message).toMatch(/Pitch is for sound clips/);
  expect(failure(fixture(), 'clip.update', { clipId: 'clp_t', duck: { by: 'trk_voice' } }).message).toMatch(
    /Ducking is for sound clips/,
  );
  expect(failure(fixture(), 'clip.update', { clipId: 'clp_music', volume: 5 }).message).toMatch(/invalid arguments.*volume/);
  expect(failure(fixture(), 'clip.update', { clipId: 'clp_music', pitch: 13 }).message).toMatch(/invalid arguments.*pitch/);
  expect(failure(fixture(), 'clip.update', { clipId: 'clp_music', eq: { low: 30 } }).message).toMatch(/invalid arguments/);
});

it('clears ducks aimed at a track when that track is removed', () => {
  const ducked = apply(fixture(), 'clip.update', { clipId: 'clp_music', duck: { by: 'trk_voice' } });
  const removed = apply(ducked, 'track.remove', { trackId: 'trk_voice', force: true });
  expect(removed.tracks.some((track) => track.id === 'trk_voice')).toBe(false);
  expect(removed.tracks[2]!.clips[0]!.duck).toBeNull();
});

it('merges concurrent edits to EQ, pitch and duck without losing either side', () => {
  const base = fixture();
  const ours = apply(base, 'clip.update', { clipId: 'clp_music', eq: { low: 5 } });
  const theirs = apply(base, 'clip.update', { clipId: 'clp_music', pitch: 4, duck: { by: 'trk_voice' } });
  const { project, conflicts } = mergeProjects(base, ours, theirs);
  expect(conflicts).toEqual([]);
  const clip = project.tracks[2]!.clips[0]!;
  expect(clip.eq.low).toBe(5);
  expect(clip.pitch).toBe(4);
  expect(clip.duck?.by).toBe('trk_voice');
});
