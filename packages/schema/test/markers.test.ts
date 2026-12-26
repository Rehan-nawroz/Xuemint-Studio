import { expect, it } from 'vitest';
import { MARKER_DEFAULT_COLOR, MarkerSchema, SCHEMA_VERSION, parseProject, sortMarkers } from '../src/index.js';

const doc = {
  schemaVersion: SCHEMA_VERSION,
  id: 'prj_abc12345',
  name: 'Demo',
  width: 1920,
  height: 1080,
  fps: 30,
  background: '#0F1F1B',
  revision: 0,
  updatedAt: '2026-01-01T00:00:00.000Z',
  assets: [],
  tracks: [],
};

it('defaults a marker to the accent colour, an empty name and no beat', () => {
  expect(MarkerSchema.parse({ id: 'mrk_a', time: 3.2 })).toEqual({
    id: 'mrk_a',
    time: 3.2,
    name: '',
    color: MARKER_DEFAULT_COLOR,
    beat: null,
  });
});

it('keeps a beat number, a name and a colour on a derived marker', () => {
  expect(MarkerSchema.parse({ id: 'mrk_b', time: 0, name: 'drop', color: '#FF0044', beat: 12 })).toMatchObject({
    beat: 12,
    name: 'drop',
    color: '#FF0044',
  });
});

it('refuses a negative time, a bad colour, a zero beat and extra fields', () => {
  expect(MarkerSchema.safeParse({ id: 'mrk_c', time: -1 }).success).toBe(false);
  expect(MarkerSchema.safeParse({ id: 'mrk_c', time: 0, color: 'red' }).success).toBe(false);
  expect(MarkerSchema.safeParse({ id: 'mrk_c', time: 0, beat: 0 }).success).toBe(false);
  expect(MarkerSchema.safeParse({ id: 'mrk_c', time: 0, beat: 1.5 }).success).toBe(false);
  expect(MarkerSchema.safeParse({ id: 'mrk_c', time: 0, label: 'x' }).success).toBe(false);
});

it('fills markers with an empty list on documents from before markers existed', () => {
  const project = parseProject(doc);
  expect(project.markers).toEqual([]);
});

it('parses a project that carries markers', () => {
  const project = parseProject({
    ...doc,
    markers: [
      { id: 'mrk_b', time: 4, beat: 2 },
      { id: 'mrk_a', time: 1.5, name: 'snare', color: '#00FFAA' },
    ],
  });
  expect(project.markers).toHaveLength(2);
  expect(project.markers[0]).toMatchObject({ id: 'mrk_b', time: 4, beat: 2, color: MARKER_DEFAULT_COLOR });
  expect(project.markers[1]).toMatchObject({ id: 'mrk_a', time: 1.5, name: 'snare' });
});

it('sorts markers by time, breaking ties by id', () => {
  expect(sortMarkers([
    { id: 'mrk_c', time: 3, name: '', color: '#000000', beat: null },
    { id: 'mrk_a', time: 1, name: '', color: '#000000', beat: null },
    { id: 'mrk_b', time: 3, name: '', color: '#000000', beat: null },
  ]).map((marker) => marker.id)).toEqual(['mrk_a', 'mrk_b', 'mrk_c']);
});
