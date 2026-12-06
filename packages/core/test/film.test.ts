import { describe, expect, it } from 'vitest';
import { parseProject } from '@xuemint/schema';
import { describeFilm, filmClock } from '../src/film.js';

const project = parseProject({
  schemaVersion: 3,
  id: 'prj_film1',
  name: 'Film',
  width: 1920,
  height: 1080,
  fps: 24,
  background: '#000000',
  revision: 0,
  updatedAt: '2026-01-01T00:00:00.000Z',
  assets: [{ id: 'ast_a', kind: 'video', path: 'assets/a.mp4', duration: 10, width: 1920, height: 1080, hasAudio: true }],
  tracks: [
    {
      id: 'trk_v',
      kind: 'video',
      clips: [{ id: 'clp_a', assetId: 'ast_a', start: 0, duration: 4, transition: { kind: 'dissolve', duration: 0.5 } }],
    },
    {
      id: 'trk_c',
      kind: 'caption',
      clips: [{ id: 'clp_b', assetId: null, start: 1, duration: 2, text: { value: 'Hello' } }],
    },
  ],
});

it('formats a frame-accurate clock', () => {
  expect(filmClock(65.5, 24)).toEqual({ frames: 1572, timecode: '00:01:05:12' });
  expect(filmClock(-1, 24).timecode).toBe('00:00:00:00');
});

it('summarizes the film from the document', () => {
  const summary = describeFilm(project);
  expect(summary).toMatchObject({
    width: 1920,
    height: 1080,
    fps: 24,
    duration: 4,
    frames: 96,
    timecode: '00:00:04:00',
    tracks: 2,
    clips: 2,
    assets: 1,
    captions: 1,
    transitions: 1,
  });
});

it('reports clips that point at missing assets', () => {
  const broken = structuredClone(project);
  broken.tracks[0]!.clips[0]!.assetId = 'ast_missing';
  const summary = describeFilm(broken);
  expect(summary.missingAssets).toEqual(['ast_missing']);
  expect(summary.issues[0]).toMatchObject({ kind: 'missing-asset', clipId: 'clp_a' });
});