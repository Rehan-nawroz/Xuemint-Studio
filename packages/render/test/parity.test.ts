import { describe, expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { compile } from '../src/index.js';

/**
 * Parity harness (BM15): a fixture corpus covering the main composition families runs through
 * the same gates a release uses — schema round-trip, deterministic filtergraph compilation and
 * windowed compilation — so a change that breaks one family shows up as a corpus failure.
 */

const ASSETS = [
  { id: 'ast_v', kind: 'video', path: 'assets/ast_v.mp4', duration: 10, width: 1920, height: 1080, hasAudio: true },
  { id: 'ast_a', kind: 'audio', path: 'assets/ast_a.wav', duration: 10, width: null, height: null, hasAudio: true },
];

function project(overrides: Record<string, unknown>): Project {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_parity01',
    name: 'Parity fixture',
    width: 1920,
    height: 1080,
    fps: 30,
    background: '#101010',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: ASSETS,
    ...overrides,
  });
}

type ArtFile = { file: string; animated: boolean; width: number; height: number; duration: number; firstFrame: number };
type CompFile = { file: string; duration: number; width: number; height: number; hasAudio: boolean };

const CORPUS: Array<{
  name: string;
  project: Project;
  compFiles?: Record<string, CompFile>;
  shapeFiles?: Record<string, ArtFile>;
  particleFiles?: Record<string, ArtFile>;
}> = [
  {
    name: 'title with keyframed text',
    project: project({
      tracks: [
        { id: 'trk_v', kind: 'video', clips: [{ id: 'clp_v', assetId: 'ast_v', start: 0, duration: 4 }] },
        {
          id: 'trk_cap',
          kind: 'caption',
          clips: [
            {
              id: 'clp_title',
              start: 0.5,
              duration: 3,
              text: { value: 'Hello parity', fontSize: 72, color: '#FFFFFF', animation: 'rise', box: true },
            },
          ],
        },
      ],
    }),
  },
  {
    name: 'shape and particles layers',
    project: project({
      tracks: [
        {
          id: 'trk_v',
          kind: 'video',
          clips: [
            { id: 'clp_shape', start: 0, duration: 3, shape: { shapes: [{ kind: 'rect', center: { x: 0.5, y: 0.5 }, size: { w: 0.4, h: 0.2 }, fill: { enabled: true, color: '#FF8800', opacity: 1, gradient: null } }] } },
            { id: 'clp_particles', start: 0, duration: 3, particles: { preset: 'dust' } },
          ],
        },
      ],
    }),
    shapeFiles: { clp_shape: { file: 'C:/p/shape.png', animated: false, width: 1920, height: 1080, duration: 3, firstFrame: 0 } },
    particleFiles: { clp_particles: { file: 'C:/p/particles.png', animated: false, width: 1920, height: 1080, duration: 3, firstFrame: 0 } },
  },
  {
    name: 'effects, grade and transition',
    project: project({
      tracks: [
        {
          id: 'trk_v',
          kind: 'video',
          clips: [
            { id: 'clp_a', assetId: 'ast_v', start: 0, duration: 2, effects: [{ id: 'bloom', strength: 1 }], look: 'cinematic', transition: { kind: 'fade', duration: 0.5 }, keyframes: { scale: [{ at: 0, value: 1 }, { at: 2, value: 1.1 }] } },
            { id: 'clp_b', assetId: 'ast_v', start: 2, duration: 2, effects: [{ id: 'box-blur', strength: 0.5 }], brightness: 0.1, contrast: 0.2 },
          ],
        },
      ],
    }),
  },
  {
    name: 'audio mix with eq, compressor and fades',
    project: project({
      tracks: [
        { id: 'trk_v', kind: 'video', clips: [{ id: 'clp_v', assetId: 'ast_v', start: 0, duration: 4 }] },
        {
          id: 'trk_a',
          kind: 'audio',
          clips: [
            {
              id: 'clp_a',
              assetId: 'ast_a',
              start: 0,
              duration: 4,
              volume: 0.8,
              fadeIn: 0.5,
              fadeOut: 1,
              eq: { low: -2, mid: 1, high: 1.5, lowHz: 120, midHz: 1000, highHz: 6000 },
              compressor: { threshold: -18, ratio: 3, attack: 10, release: 150, makeup: 2 },
            },
          ],
        },
      ],
    }),
  },
  {
    name: 'composition clip',
    project: project({
      tracks: [{ id: 'trk_v', kind: 'video', clips: [{ id: 'clp_comp', compId: 'cmp_1', start: 0, duration: 2 }] }],
      compositions: [
        { id: 'cmp_1', name: 'Intro', tracks: [{ id: 'trk_c', kind: 'video', clips: [{ id: 'clp_c', assetId: 'ast_v', start: 0, duration: 2 }] }] },
      ],
    }),
    compFiles: { cmp_1: { file: 'C:/p/comp.mp4', duration: 2, width: 1920, height: 1080, hasAudio: false } },
  },
  {
    name: 'adjustment, null parent and group',
    project: project({
      tracks: [
        {
          id: 'trk_v',
          kind: 'video',
          clips: [
            { id: 'clp_null', start: 0, duration: 4, nullObject: true, x: 0.5, y: 0.5 },
            { id: 'clp_v', assetId: 'ast_v', start: 0, duration: 4, parentId: 'clp_null', groupId: 'grp_1' },
            { id: 'clp_adj', start: 0, duration: 4, adjustment: true, brightness: 0.1 },
          ],
        },
      ],
      groups: [{ id: 'grp_1', name: 'Hero', x: 0.5, y: 0.5, scale: 1, rotation: 0, opacity: 1 }],
    }),
  },
];

describe('BM15 parity harness', () => {
  for (const fixture of CORPUS) {
    it(`round-trips and compiles deterministically: ${fixture.name}`, () => {
      const roundTrip = parseProject(JSON.parse(JSON.stringify(fixture.project)));
      expect(roundTrip).toEqual(fixture.project);

      const options = {
        projectDir: 'C:/p',
        includeAudio: true,
        ...(fixture.compFiles === undefined ? {} : { compFiles: fixture.compFiles }),
        ...(fixture.shapeFiles === undefined ? {} : { shapeFiles: fixture.shapeFiles }),
        ...(fixture.particleFiles === undefined ? {} : { particleFiles: fixture.particleFiles }),
      };
      const first = compile(fixture.project, options);
      const second = compile(roundTrip, options);
      expect(second.filterComplex).toBe(first.filterComplex);
      expect(second.inputs).toEqual(first.inputs);
      expect(second.maps).toEqual(first.maps);
      expect(second.duration).toBeCloseTo(first.duration, 9);
      expect(first.filterComplex.length).toBeGreaterThan(0);
      expect(first.maps.length).toBeGreaterThan(0);

      const windowed = compile(fixture.project, { ...options, window: { start: 0, duration: 1 } });
      expect(windowed.windowStart).toBe(0);
      expect(windowed.duration).toBeCloseTo(1, 6);
    });
  }
});
