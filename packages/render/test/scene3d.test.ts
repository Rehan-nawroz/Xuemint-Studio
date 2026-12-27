import { describe, expect, it } from 'vitest';
import { CAMERA_DEFAULTS, layerHomography, type Camera, type CameraState, type Clip, type Light } from '@xuemint/schema';
import { warpSceneFrame } from '../src/index.js';

const W = 8;
const H = 8;

function camera(patch: Partial<CameraState> = {}): CameraState {
  return { ...CAMERA_DEFAULTS, ...patch };
}

function clip(patch: Partial<Clip> = {}): Clip {
  return {
    x: 0.5,
    y: 0.5,
    scale: 1,
    rotation: 0,
    z: 0,
    rotateX: 0,
    rotateY: 0,
    keyframes: {},
    ...patch,
  } as Clip;
}

function solid(width: number, height: number, r: number, g: number, b: number, a = 255): Buffer {
  const out = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    out[i * 4] = r;
    out[i * 4 + 1] = g;
    out[i * 4 + 2] = b;
    out[i * 4 + 3] = a;
  }
  return out;
}

function pixel(buf: Buffer, width: number, x: number, y: number): [number, number, number, number] {
  const i = (y * width + x) * 4;
  return [buf[i]!, buf[i + 1]!, buf[i + 2]!, buf[i + 3]!];
}

function warp(src: Buffer, width: number, height: number, c: Clip, cam: CameraState, lights: Light[] = []): Buffer {
  const h = layerHomography(c, 0, cam, width / height, width, height);
  if (h === null) throw new Error('degenerate homography');
  return warpSceneFrame(src, width, height, h, cam, lights);
}

describe('warpSceneFrame', () => {
  it('copies a flat layer seen by the default camera unchanged', () => {
    const src = solid(W, H, 200, 100, 50);
    const out = warp(src, W, H, clip(), camera());
    expect(out.equals(src)).toBe(true);
  });

  it('keeps transparent pixels transparent', () => {
    const src = Buffer.alloc(W * H * 4);
    const out = warp(src, W, H, clip(), camera());
    expect(out.equals(src)).toBe(true);
  });

  it('shrinks a layer moved away from the camera around the canvas centre', () => {
    const src = solid(W, H, 255, 255, 255);
    const out = warp(src, W, H, clip({ z: -0.5 }), camera());
    /* The layer now covers canvas pixels 1..6: the corners fall outside it. */
    expect(pixel(out, W, 0, 0)[3]).toBe(0);
    expect(pixel(out, W, 7, 7)[3]).toBe(0);
    expect(pixel(out, W, 1, 1)[3]).toBe(255);
    expect(pixel(out, W, 6, 6)[3]).toBe(255);
    expect(pixel(out, W, 3, 3).slice(0, 3)).toEqual([255, 255, 255]);
  });

  it('magnifies a layer moved toward the camera', () => {
    const src = solid(W, H, 255, 255, 255);
    const out = warp(src, W, H, clip({ z: 0.5 }), camera());
    /* A 2× layer covers the whole canvas. */
    for (const [x, y] of [[0, 0], [7, 0], [0, 7], [7, 7]] as const) {
      expect(pixel(out, W, x, y)[3]).toBe(255);
    }
  });

  it('foreshortens a layer tilted around its vertical axis', () => {
    const src = solid(W, H, 255, 255, 255);
    const out = warp(src, W, H, clip({ rotateY: 30 }), camera());
    /* The right edge turns away from the camera: it pulls inward and leaves the right column empty. */
    expect(pixel(out, W, 7, 3)[3]).toBe(0);
    expect(pixel(out, W, 5, 3)[3]).toBe(255);
    /* The left edge comes closer: it still covers the left column. */
    expect(pixel(out, W, 0, 3)[3]).toBe(255);
  });

  it('tips the top edge away with rotateX', () => {
    const src = solid(W, H, 255, 255, 255);
    const out = warp(src, W, H, clip({ rotateX: 30 }), camera());
    expect(pixel(out, W, 3, 0)[3]).toBe(0);
    expect(pixel(out, W, 3, 2)[3]).toBe(255);
    expect(pixel(out, W, 3, 7)[3]).toBe(255);
  });

  it('pans a nearer layer further than a far one', () => {
    const src = solid(W, H, 255, 255, 255);
    const cam = camera({ x: 0.4 });
    const near = warp(src, W, H, clip({ z: 0 }), cam);
    const far = warp(src, W, H, clip({ z: -0.5 }), cam);
    /* Camera moved left: the picture shifts right, and the nearer layer shifts further. */
    const leftEdge = (buf: Buffer): number => {
      for (let x = 0; x < W; x += 1) if (pixel(buf, W, x, 3)[3]! > 0) return x;
      return W;
    };
    expect(leftEdge(near)).toBeLessThan(leftEdge(far));
    expect(leftEdge(far)).toBeGreaterThan(0);
    expect(pixel(near, W, 7, 3)[3]).toBe(255);
    expect(pixel(far, W, 7, 3)[3]).toBe(0);
  });

  it('blurs a layer away from the focus plane with depth of field', () => {
    const size = 32;
    const src = Buffer.alloc(size * size * 4);
    const c = ((size / 2) * size + size / 2) * 4;
    src[c] = 255;
    src[c + 1] = 255;
    src[c + 2] = 255;
    src[c + 3] = 255;
    const sharp = warp(src, size, size, clip({ z: -0.5 }), camera({ aperture: 0 }));
    const blurred = warp(src, size, size, clip({ z: -0.5 }), camera({ aperture: 1, focus: 1 }));
    const at = (buf: Buffer, x: number, y: number): number => buf[(y * size + x) * 4 + 3]!;
    expect(at(sharp, 15, 16)).toBe(0);
    expect(at(blurred, 15, 16)).toBeGreaterThan(0);
    expect(at(blurred, 16, 16)).toBeLessThan(255);
    expect(at(blurred, 16, 16)).toBeGreaterThan(0);
  });

  it('shades a layer with point lights and leaves the far side at ambient', () => {
    const src = solid(W, H, 128, 128, 128);
    const front: Light = { id: 'key', x: 0.5, y: 0.5, z: 1, color: '#FFFFFF', intensity: 1, radius: 4 };
    const back: Light = { ...front, z: -1 };
    const lit = warp(src, W, H, clip(), camera(), [front]);
    const dark = warp(src, W, H, clip(), camera(), [back]);
    expect(pixel(lit, W, 4, 4)[0]).toBeGreaterThan(128);
    expect(pixel(dark, W, 4, 4)[0]).toBeLessThan(128);
    expect(pixel(dark, W, 4, 4)[0]).toBe(Math.round(128 * 0.8));
  });

  it('tints with a coloured light', () => {
    const src = solid(W, H, 100, 100, 100);
    const red: Light = { id: 'key', x: 0.5, y: 0.5, z: 1, color: '#FF0000', intensity: 1, radius: 4 };
    const out = warp(src, W, H, clip(), camera(), [red]);
    const [r, g, b] = pixel(out, W, 4, 4);
    expect(r).toBeGreaterThan(g);
    expect(g).toBe(b);
  });

  it('reports no homography when the layer plane crosses the camera', () => {
    expect(layerHomography(clip({ z: 0.9, rotateY: 90 }), 0, camera(), 1, W, H)).toBeNull();
  });
});
