import { expect, it } from 'vitest';
import { MintditError, SCHEMA_VERSION, durationOf, newId, parseProject, serializeProject } from '../src/index.js';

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
  tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_1', start: 0, duration: 4, in: 0 }] }],
};

it('rejects another schema version with UNSUPPORTED_SCHEMA', () => {
  expect(() => parseProject({ ...doc, schemaVersion: 3 })).toThrowError(MintditError);
  try {
    parseProject({ ...doc, schemaVersion: 3 });
  } catch (error) {
    expect((error as MintditError).code).toBe('UNSUPPORTED_SCHEMA');
  }
});

it('fills defaults for speed, volume, text, placement and fades', () => {
  const project = parseProject(doc);
  expect(project.tracks[0]!.clips[0]).toMatchObject({
    speed: 1,
    volume: 1,
    text: null,
    x: 0.5,
    y: 0.5,
    scale: 1,
    rotation: 0,
    opacity: 1,
    fadeIn: 0,
    fadeOut: 0,
  });
  expect(project.tracks[0]).toMatchObject({ name: '', locked: false, hidden: false, muted: false, caption: null });
});

it('round-trips through serialize and parse', () => {
  expect(parseProject(JSON.parse(serializeProject(parseProject(doc))))).toEqual(parseProject(doc));
});

it('reports the film length as the furthest clip end', () => {
  const project = parseProject(doc);
  project.tracks[0]!.clips.push({
    id: 'clp_b', assetId: null, start: 5, duration: 1.5, in: 0, speed: 1, volume: 1, text: null,
    x: 0.5, y: 0.5, scale: 1, rotation: 0, opacity: 1, fadeIn: 0, fadeOut: 0,
  });
  expect(durationOf(project)).toBe(6.5);
});

it('makes collision-free ids with the right shape', () => {
  const ids = new Set(Array.from({ length: 1000 }, () => newId('clp')));
  expect(ids.size).toBe(1000);
  for (const id of ids) expect(id).toMatch(/^clp_[0-9a-z]{8}$/);
});
