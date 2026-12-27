import { describe, expect, it } from 'vitest';
import { parseProject } from '@xuemint/schema';
import { compile, hasWarp, warpFrame } from '../src/index.js';

function projectWith(warp: unknown): ReturnType<typeof parseProject> {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_warp',
    name: 'Warp',
    width: 320,
    height: 180,
    fps: 10,
    background: '#0000ff',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [{ id: 'ast_v', kind: 'video', path: 'assets/v.mp4', duration: 2, width: 320, height: 180 }],
    tracks: [{ id: 'trk_v', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_v', start: 0, duration: 2, in: 0, warp }] }],
  });
}

const PINS = [{ x: 0.5, y: 0.5, keyframes: [{ at: 0, x: 0.6, y: 0.5 }] }];
const STROKE = { mode: 'push', x: 0.5, y: 0.5, radius: 0.3, strength: 1, dx: 0.1, dy: 0 };

describe('A40 control-point warp wiring', () => {
  it('detects a clip that carries a non-neutral warp', () => {
    expect(hasWarp(projectWith({ pins: PINS, mesh: null, liquify: [] }).tracks[0]!.clips[0]!)).toBe(true);
    expect(hasWarp(projectWith({ pins: [], mesh: null, liquify: [STROKE] }).tracks[0]!.clips[0]!)).toBe(true);
    expect(hasWarp(projectWith(null).tracks[0]!.clips[0]!)).toBe(false);
    expect(hasWarp(projectWith({ pins: [], mesh: null, liquify: [] }).tracks[0]!.clips[0]!)).toBe(false);
  });

  it('reads the warp sequence as the clip picture', () => {
    const project = projectWith({ pins: PINS, mesh: null, liquify: [] });
    const graph = compile(project, {
      projectDir: '/tmp/xuemint-warp-test',
      fps: 10,
      warpFiles: { clp_a: { file: '/tmp/xuemint-warp-test/.xuemint/warp/clp_a/frame-%06d.png', width: 320, height: 180, duration: 2 } },
    });
    expect(graph.inputs.join(' ')).toContain('-framerate 10 -start_number 1 -i');
    expect(graph.inputs.join(' ')).toContain('warp/clp_a/frame-%06d.png');
    expect(graph.inputs.join(' ')).not.toContain('assets/v.mp4');
  });

  it('prefers the warp sequence over an inpaint sequence', () => {
    const project = projectWith({ pins: PINS, mesh: null, liquify: [] });
    const graph = compile(project, {
      projectDir: '/tmp/xuemint-warp-test',
      fps: 10,
      inpaintFiles: { clp_a: { file: '/tmp/xuemint-warp-test/.xuemint/inpaint/clp_a/frame-%06d.png', width: 320, height: 180, duration: 2 } },
      warpFiles: { clp_a: { file: '/tmp/xuemint-warp-test/.xuemint/warp/clp_a/frame-%06d.png', width: 320, height: 180, duration: 2 } },
    });
    expect(graph.inputs.join(' ')).toContain('warp/clp_a/frame-%06d.png');
    expect(graph.inputs.join(' ')).not.toContain('inpaint/clp_a');
  });

  it('leaves a plain clip on its own asset', () => {
    const project = projectWith(null);
    const graph = compile(project, { projectDir: '/tmp/xuemint-warp-test', fps: 10 });
    expect(graph.inputs.join(' ')).not.toContain('warp/');
    expect(graph.inputs.join(' ')).toContain('assets/v.mp4');
  });

  it('warps a frame through a push stroke and leaves an identity warp alone', () => {
    const W = 64;
    const H = 36;
    const src = Buffer.alloc(W * H * 4);
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        const i = (y * W + x) * 4;
        const red = x >= 28 && x <= 35 && y >= 14 && y <= 21;
        src[i] = red ? 220 : 128;
        src[i + 1] = red ? 30 : 128;
        src[i + 2] = red ? 30 : 128;
        src[i + 3] = 255;
      }
    }
    const identity = warpFrame(src, W, H, { pins: [{ x: 0.5, y: 0.5, keyframes: [{ at: 0, x: 0.5, y: 0.5 }] }], mesh: null, liquify: [] }, 0);
    expect(identity.equals(src)).toBe(true);
    const pushed = warpFrame(src, W, H, { pins: [], mesh: null, liquify: [{ mode: 'push', x: 0.5, y: 0.5, radius: 0.4, strength: 1, dx: 0.25, dy: 0, keyframes: [] }] }, 0);
    const oldCentre = (18 * W + 32) * 4;
    expect(Math.abs(pushed[oldCentre]! - 128)).toBeLessThan(10);
    const moved = (18 * W + 40) * 4;
    expect(pushed[moved]!).toBeGreaterThan(180);
    expect(pushed[moved + 1]!).toBeLessThan(80);
  });
});
