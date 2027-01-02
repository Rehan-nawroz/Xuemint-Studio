import { describe, expect, it } from 'vitest';
import { parseProject } from '@xuemint/schema';
import { compile, stabilizeIsIdentity, warpStabilizeFrame } from '../src/index.js';

function solid(width: number, height: number, value: number): Buffer {
  const out = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    out[i * 4] = value;
    out[i * 4 + 1] = value;
    out[i * 4 + 2] = value;
    out[i * 4 + 3] = 255;
  }
  return out;
}

function dot(width: number, height: number, x: number, y: number): Buffer {
  const out = solid(width, height, 0);
  const i = (y * width + x) * 4;
  out[i] = 255;
  out[i + 1] = 255;
  out[i + 2] = 255;
  return out;
}

function red(buffer: Buffer, width: number, x: number, y: number): number {
  return buffer[(y * width + x) * 4]!;
}

describe('A37 stabilize warp', () => {
  it('recognises the identity correction', () => {
    expect(stabilizeIsIdentity({ x: 0, y: 0, scale: 1, rotation: 0, shear: 0 })).toBe(true);
    expect(stabilizeIsIdentity({ x: 0.001, y: 0, scale: 1, rotation: 0, shear: 0 })).toBe(false);
    expect(stabilizeIsIdentity({ x: 0, y: 0, scale: 1.01, rotation: 0, shear: 0 })).toBe(false);
    expect(stabilizeIsIdentity({ x: 0, y: 0, scale: 1, rotation: 0.5, shear: 0 })).toBe(false);
    expect(stabilizeIsIdentity({ x: 0, y: 0, scale: 1, rotation: 0, shear: 0.01 })).toBe(false);
  });

  it('returns the source unchanged for the identity correction', () => {
    const src = dot(4, 4, 1, 1);
    const out = warpStabilizeFrame(src, 4, 4, { x: 0, y: 0, scale: 1, rotation: 0, shear: 0 });
    expect(out.equals(src)).toBe(true);
    expect(out).not.toBe(src);
  });

  it('shifts the picture by the correction translation', () => {
    const src = dot(4, 4, 1, 1);
    const out = warpStabilizeFrame(src, 4, 4, { x: 0.25, y: 0, scale: 1, rotation: 0, shear: 0 });
    expect(red(out, 4, 2, 1)).toBe(255);
    expect(red(out, 4, 1, 1)).toBe(0);
  });

  it('scales the picture around the frame centre', () => {
    const src = solid(4, 4, 0);
    for (let y = 0; y < 4; y += 1) {
      for (let x = 0; x < 2; x += 1) {
        const i = (y * 4 + x) * 4;
        src[i] = 255;
        src[i + 1] = 255;
        src[i + 2] = 255;
      }
    }
    const out = warpStabilizeFrame(src, 4, 4, { x: 0, y: 0, scale: 2, rotation: 0, shear: 0 });
    expect(red(out, 4, 0, 0)).toBe(255);
    expect(red(out, 4, 3, 0)).toBe(0);
  });

  it('rotates the picture around the frame centre', () => {
    const src = dot(4, 4, 1, 1);
    const out = warpStabilizeFrame(src, 4, 4, { x: 0, y: 0, scale: 1, rotation: 90, shear: 0 });
    expect(red(out, 4, 2, 1)).toBe(255);
    expect(red(out, 4, 1, 1)).toBe(0);
  });

  it('shears the picture for rolling-shutter correction', () => {
    const src = dot(8, 8, 3, 1);
    const out = warpStabilizeFrame(src, 8, 8, { x: 0, y: 0, scale: 1, rotation: 0, shear: 0.25 });
    expect(red(out, 8, 2, 1)).toBeGreaterThan(120);
    expect(red(out, 8, 3, 1)).toBeLessThan(120);
    expect(red(src, 8, 3, 1)).toBe(255);
  });

  it('leaves pixels transparent when the correction uncovers the frame', () => {
    const src = solid(4, 4, 200);
    const out = warpStabilizeFrame(src, 4, 4, { x: 0.5, y: 0, scale: 1, rotation: 0, shear: 0 });
    expect(out[(0 * 4 + 0) * 4 + 3]).toBe(0);
    expect(out[(0 * 4 + 3) * 4 + 3]).toBe(255);
  });
});

describe('A37 stabilize filtergraph', () => {
  const project = parseProject({
    schemaVersion: 4,
    id: 'prj_stab',
    name: 'Stabilize',
    width: 320,
    height: 180,
    fps: 10,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [{ id: 'ast_v', kind: 'video', path: 'assets/v.mp4', duration: 4, width: 320, height: 180 }],
    tracks: [
      {
        id: 'trk_v',
        kind: 'video',
        clips: [
          {
            id: 'clp_a',
            assetId: 'ast_v',
            start: 0,
            duration: 2,
            in: 1,
            speed: 2,
            x: 0.4,
            y: 0.6,
            scale: 0.5,
            stabilize: {
              smoothness: 0.5,
              crop: 0.05,
              method: 'position',
              rollingShutter: 0,
              path: [
                { at: 0, x: 0.02, y: 0, scale: 1.111111, rotation: 0, shear: 0 },
                { at: 2, x: -0.02, y: 0, scale: 1.111111, rotation: 0, shear: 0 },
              ],
            },
          },
        ],
      },
    ],
  });

  it('reads the stabilised sequence as a synthetic asset and keeps placement', () => {
    const graph = compile(project, {
      projectDir: '/tmp/xuemint-stabilize-test',
      fps: 10,
      stabilizeFiles: { clp_a: { file: '/tmp/xuemint-stabilize-test/.xuemint/stabilize/clp_a/frame-%06d.png', width: 320, height: 180, duration: 2 } },
    });
    expect(graph.inputs.join(' ')).toContain('-framerate 10 -start_number 1 -i');
    expect(graph.inputs.join(' ')).toContain('stabilize/clp_a/frame-%06d.png');
    expect(graph.filterComplex).toContain('trim=start=0:duration=2');
    expect(graph.filterComplex).not.toContain('trim=start=1');
    expect(graph.filterComplex).toContain('scale=160:90');
  });

  it('reads the clip asset directly when it is not stabilised', () => {
    const plain = parseProject({ ...project, tracks: [{ id: 'trk_v', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_v', start: 0, duration: 2, in: 1, speed: 2 }] }] });
    const graph = compile(plain, { projectDir: '/tmp/xuemint-stabilize-test', fps: 10 });
    expect(graph.inputs.join(' ')).not.toContain('stabilize/');
    expect(graph.inputs.join(' ')).toContain('-ss 0.999');
    expect(graph.filterComplex).toContain('trim=start=0:duration=4');
  });
});
