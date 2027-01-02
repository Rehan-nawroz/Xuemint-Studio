import { expect, it } from 'vitest';
import {
  ClipTextSchema,
  XuemintError,
  SCHEMA_VERSION,
  autoFillCrop,
  durationOf,
  newId,
  parseProject,
  resolveTextStyle,
  serializeProject,
} from '../src/index.js';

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
  expect(() => parseProject({ ...doc, schemaVersion: 5 })).toThrowError(XuemintError);
  try {
    parseProject({ ...doc, schemaVersion: 5 });
  } catch (error) {
    expect((error as XuemintError).code).toBe('UNSUPPORTED_SCHEMA');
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

it('centres a title on a video track and keeps a caption at its row', () => {
  const project = parseProject(doc);
  const title = ClipTextSchema.parse({ value: 'Go' });
  expect(resolveTextStyle(project.tracks[0]!, { text: title }).position).toBe('center');
  const captioned = parseProject({ ...doc, tracks: [{ id: 'trk_c1', kind: 'caption', clips: [] }] });
  expect(resolveTextStyle(captioned.tracks[0]!, { text: title }).position).toBe('bottom');
  const styled = parseProject({
    ...doc,
    tracks: [{ id: 'trk_c2', kind: 'caption', caption: { position: 'top' }, clips: [] }],
  });
  expect(resolveTextStyle(styled.tracks[0]!, { text: title }).position).toBe('top');
});

it('accepts cloud provenance on an imported asset', () => {
  const project = parseProject({
    ...doc,
    assets: [
      {
        id: 'ast_cloud',
        kind: 'image',
        path: 'assets/ast_cloud.jpg',
        duration: null,
        width: 1200,
        height: 800,
        hasAudio: false,
        origin: 'cloud',
        sourceUrl: 'https://example.com/file/123',
        credit: 'Connected drive',
      },
    ],
  });
  expect(project.assets[0]).toMatchObject({ origin: 'cloud', credit: 'Connected drive' });
});

it('fills text look defaults and folds a clip over its track', () => {
  const project = parseProject({
    ...doc,
    tracks: [
      {
        id: 'trk_c1',
        kind: 'caption',
        caption: { fontFamily: 'Georgia', fontSize: 60, bold: true },
        clips: [
          { id: 'clp_c', assetId: null, start: 0, duration: 2, text: { value: 'Hello' } },
          {
            id: 'clp_d',
            assetId: null,
            start: 3,
            duration: 2,
            text: {
              value: 'Free',
              align: 'left',
              fontSize: 72,
              color: '#FF0000',
              uppercase: true,
              boxPadding: 24,
              x: 0.25,
              y: 0.8,
              animation: 'rise',
            },
          },
        ],
      },
    ],
  });
  const [plain, styled] = project.tracks[0]!.clips;
  expect(plain!.text).toMatchObject({ value: 'Hello', align: 'center', fontSize: 48, color: '#FFFFFF' });
  expect(plain!.text).not.toHaveProperty('fontFamily');
  expect(plain!.text).not.toHaveProperty('bold');
  expect(resolveTextStyle(project.tracks[0]!, plain!)).toMatchObject({
    fontFamily: 'Georgia',
    fontSize: 48,
    color: '#FFFFFF',
    bold: true,
    uppercase: false,
    boxPadding: 18,
    x: null,
    y: null,
    animation: 'none',
  });
  expect(resolveTextStyle(project.tracks[0]!, styled!)).toMatchObject({
    fontFamily: 'Georgia',
    fontSize: 72,
    color: '#FF0000',
    bold: true,
    uppercase: true,
    boxPadding: 24,
    x: 0.25,
    y: 0.8,
    animation: 'rise',
  });
});

it('round-trips through serialize and parse', () => {
  expect(parseProject(JSON.parse(serializeProject(parseProject(doc))))).toEqual(parseProject(doc));
});

it('reports the film length as the furthest clip end', () => {
  const project = parseProject(doc);
  project.tracks[0]!.clips.push({
    id: 'clp_b', assetId: null, start: 5, duration: 1.5, in: 0, speed: 1, volume: 1, text: null,
    x: 0.5, y: 0.5, scale: 1, rotation: 0, opacity: 1, fadeIn: 0, fadeOut: 0,
    look: 'none', lookStrength: 1, brightness: 0, contrast: 0, saturation: 0, temperature: 0,
    crop: { left: 0, top: 0, right: 0, bottom: 0 }, flipH: false, flipV: false, transition: null,
  });
  expect(durationOf(project)).toBe(6.5);
});

it('makes collision-free ids with the right shape', () => {
  const ids = new Set(Array.from({ length: 1000 }, () => newId('clp')));
  expect(ids.size).toBe(1000);
  for (const id of ids) expect(id).toMatch(/^clp_[0-9a-z]{8}$/);
});

it('defaults transparentBackground to false and keeps it when set', () => {
  expect(parseProject(doc).transparentBackground).toBe(false);
  expect(parseProject({ ...doc, transparentBackground: true }).transparentBackground).toBe(true);
});

it('defaults proxies to false and keeps it when set', () => {
  expect(parseProject(doc).proxies).toBe(false);
  expect(parseProject({ ...doc, proxies: true }).proxies).toBe(true);
});

it('defaults clip pluginEffects to an empty stack and keeps plugin effect references', () => {
  const base = parseProject(doc);
  const clip = base.tracks[0]!.clips[0]!;
  expect(clip.pluginEffects).toEqual([]);
  const withVfx = parseProject({
    ...doc,
    tracks: [
      {
        ...doc.tracks[0],
        clips: [
          {
            ...doc.tracks[0].clips[0],
            pluginEffects: [{ plugin: 'acme.fx', effect: 'glow', strength: 0.5, params: { sigma: 8, tint: true } }],
          },
        ],
      },
    ],
  });
  expect(withVfx.tracks[0]!.clips[0]!.pluginEffects).toEqual([
    { plugin: 'acme.fx', effect: 'glow', strength: 0.5, params: { sigma: 8, tint: true } },
  ]);
});

it('defaults color to the neutral sRGB pipeline and keeps managed colour settings', () => {
  expect(parseProject(doc).color).toEqual({
    workingSpace: 'srgb',
    output: 'srgb',
    float: false,
    hdr: { maxCll: 1000, maxFall: 400, masteringDisplay: 'G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,1)' },
  });
  const project = parseProject({ ...doc, color: { workingSpace: 'acescg', output: 'hdr10', float: true, hdr: { maxCll: 2000 } } });
  expect(project.color).toMatchObject({ workingSpace: 'acescg', output: 'hdr10', float: true });
  expect(project.color.hdr).toMatchObject({ maxCll: 2000, maxFall: 400 });
  expect(() => parseProject({ ...doc, color: { output: 'dolby' } })).toThrowError(XuemintError);
});


it('computes a centred crop whose kept region matches the target aspect', () => {
  const landscape = autoFillCrop(1920, 1080, 1440, 1600);
  expect(landscape.left).toBeCloseTo(0.246875, 4);
  expect(landscape.right).toBeCloseTo(0.246875, 4);
  expect(landscape.top).toBe(0);
  expect(landscape.bottom).toBe(0);
  const portrait = autoFillCrop(90, 160, 320, 180);
  expect(portrait.left).toBe(0);
  expect(portrait.right).toBe(0);
  expect(portrait.top).toBeCloseTo(0.3418, 4);
  expect(portrait.bottom).toBeCloseTo(0.3418, 4);
  expect(autoFillCrop(1920, 1080, 1920, 1080)).toEqual({ left: 0, top: 0, right: 0, bottom: 0 });
});

it('keeps an auto-fill crop inside the schema crop limits and respects a focus point', () => {
  const wide = autoFillCrop(4000, 1000, 1000, 1000, 0, 0.5);
  expect(wide.left).toBe(0.3);
  expect(wide.right).toBe(0.45);
  expect(wide.left + wide.right).toBeLessThanOrEqual(0.9);
  const focused = autoFillCrop(1000, 4000, 1000, 1000, 0.5, 0.9);
  expect(focused.top).toBe(0.45);
  expect(focused.bottom).toBe(0.3);
  expect(focused.top + focused.bottom).toBeLessThanOrEqual(0.9);
});
