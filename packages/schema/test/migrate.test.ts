import { expect, it } from 'vitest';
import { CaptionStyleSchema, MintditError, parseProject, serializeProject } from '../src/index.js';

/* A document exactly as the core plan (version 1) wrote it. */
const v1 = {
  schemaVersion: 1,
  id: 'prj_v1',
  name: 'Old',
  width: 320,
  height: 180,
  fps: 10,
  background: '#0F1F1B',
  tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_a', start: 0, duration: 2 }] }],
  assets: [{ id: 'ast_a', kind: 'video', path: 'assets/a.mp4', duration: 2, width: 320, height: 180 }],
  revision: 4,
  updatedAt: '2026-01-01T00:00:00.000Z',
};

it('reads a version-1 document as version 3 with every new field at its default', () => {
  const project = parseProject(v1);
  expect(project.schemaVersion).toBe(3);
  expect(project.revision).toBe(4);
  expect(project.tracks[0]!.clips[0]).toMatchObject({
    x: 0.5,
    y: 0.5,
    scale: 1,
    rotation: 0,
    opacity: 1,
    fadeIn: 0,
    fadeOut: 0,
  });
  expect(project.tracks[0]).toMatchObject({ name: '', locked: false, hidden: false, muted: false, caption: null });
  expect(project.assets[0]!.hasAudio).toBe(false);
  expect(serializeProject(project)).toContain('"schemaVersion": 3');
});

it('reads a version-2 document as version 3 without changing its data', () => {
  const project = parseProject({ ...v1, schemaVersion: 2 });
  expect(project.schemaVersion).toBe(3);
  expect(project.tracks[0]!.clips[0]!.duration).toBe(2);
  expect(project.assets[0]).not.toHaveProperty('origin');
});

it('carries optional asset provenance through a round trip', () => {
  const project = parseProject({
    ...v1,
    assets: [
      {
        ...v1.assets[0],
        origin: 'library',
        sourceUrl: 'https://example.test/clip.mp4',
        license: 'CC0-1.0',
        credit: 'Example Studio',
        sha256: 'a'.repeat(64),
      },
    ],
  });
  expect(project.assets[0]).toMatchObject({ origin: 'library', license: 'CC0-1.0' });
  const again = parseProject(JSON.parse(serializeProject(project)));
  expect(again.assets[0]).toEqual(project.assets[0]);
});

it('keeps refusing a version it does not know', () => {
  expect(() => parseProject({ ...v1, schemaVersion: 4 })).toThrow(/version 4/);
  try {
    parseProject({ ...v1, schemaVersion: 4 });
  } catch (error) {
    expect((error as MintditError).code).toBe('UNSUPPORTED_SCHEMA');
  }
});

it('round-trips a placed clip and a filled caption style', () => {
  const project = parseProject(v1);
  const clip = project.tracks[0]!.clips[0]!;
  Object.assign(clip, { x: 0.25, y: 0.75, scale: 0.5, rotation: 45, opacity: 0.6, fadeIn: 0.2, fadeOut: 0.3 });
  project.tracks.push({
    id: 'trk_c1',
    kind: 'caption',
    clips: [],
    name: 'Words',
    locked: false,
    hidden: false,
    muted: false,
    caption: CaptionStyleSchema.parse({ fontSize: 64, position: 'top', box: true }),
  });
  const again = parseProject(JSON.parse(serializeProject(project)));
  expect(again).toEqual(project);
});

it('refuses a negative fade', () => {
  const doc = structuredClone(v1) as { tracks: Array<{ clips: Array<Record<string, unknown>> }> };
  doc.tracks[0]!.clips[0]!.fadeIn = -1;
  expect(() => parseProject(doc)).toThrowError(expect.objectContaining({ code: 'INVALID_PROJECT' }));
});