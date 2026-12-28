import { describe, expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { compile } from '../src/index.js';

function project(clip: Record<string, unknown>): Project {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_kf16',
    name: 'Keyframes',
    width: 1920,
    height: 1080,
    fps: 30,
    background: '#101010',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [{ id: 'ast_v', kind: 'video', path: 'assets/ast_v.mp4', duration: 10, width: 1920, height: 1080 }],
    tracks: [{ id: 'trk_v', kind: 'video', clips: [{ id: 'clp_v', assetId: 'ast_v', start: 0, duration: 2, ...clip }] }],
  });
}

describe('BM16 renderer keyframe semantics', () => {
  it('compiles a spatial Bezier motion path into sampled x and y curves', () => {
    const straight = compile(
      project({
        keyframes: {
          x: [{ at: 0, value: 0.2 }, { at: 2, value: 0.8 }],
          y: [{ at: 0, value: 0.5 }, { at: 2, value: 0.5 }],
        },
      }),
      { projectDir: 'C:/p' },
    );
    const curved = compile(
      project({
        keyframes: {
          x: [{ at: 0, value: 0.2, spatialOut: { x: 0.3, y: 0.3 } }, { at: 2, value: 0.8, spatialIn: { x: -0.3, y: 0.3 } }],
          y: [{ at: 0, value: 0.5 }, { at: 2, value: 0.5 }],
        },
      }),
      { projectDir: 'C:/p' },
    );
    expect(curved.filterComplex).not.toBe(straight.filterComplex);
    expect(curved.filterComplex).toContain('max(0,');
    expect(curved.filterComplex).toContain('overlay=');
    const again = compile(
      project({
        keyframes: {
          x: [{ at: 0, value: 0.2, spatialOut: { x: 0.3, y: 0.3 } }, { at: 2, value: 0.8, spatialIn: { x: -0.3, y: 0.3 } }],
          y: [{ at: 0, value: 0.5 }, { at: 2, value: 0.5 }],
        },
      }),
      { projectDir: 'C:/p' },
    );
    expect(again.filterComplex).toBe(curved.filterComplex);
  });

  it('re-times roving keys before compiling the curve', () => {
    const graph = compile(
      project({
        keyframes: {
          x: [
            { at: 0, value: 0.2 },
            { at: 1, value: 0.4, roving: true },
            { at: 2, value: 0.8 },
          ],
        },
      }),
      { projectDir: 'C:/p' },
    );
    expect(graph.filterComplex).toContain('0.666667');
  });
});
