import { describe, expect, it } from 'vitest';
import { RotoMaskSchema, applyRotoRgba, inpaintRgba } from '../src/index.js';

function frame(width: number, height: number, paint: (x: number, y: number) => [number, number, number]): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = paint(x, y);
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  }
  return data;
}

function coverageRect(width: number, height: number, x0: number, y0: number, x1: number, y1: number): Float32Array {
  const coverage = new Float32Array(width * height);
  for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) coverage[y * width + x] = 1;
  return coverage;
}

function pixel(data: Uint8ClampedArray, width: number, x: number, y: number): [number, number, number] {
  const i = (y * width + x) * 4;
  return [data[i]!, data[i + 1]!, data[i + 2]!];
}

describe('content-aware fill (A39)', () => {
  it('fills a flat hole from the surrounding colour', () => {
    const W = 48;
    const H = 32;
    const data = frame(W, H, (x, y) => (x >= 18 && x <= 29 && y >= 10 && y <= 21 ? [220, 30, 30] : [128, 128, 128]));
    const coverage = coverageRect(W, H, 18, 10, 29, 21);
    inpaintRgba(data, W, H, coverage);
    for (let y = 10; y <= 21; y += 1) {
      for (let x = 18; x <= 29; x += 1) {
        const [r, g, b] = pixel(data, W, x, y);
        expect(Math.abs(r - 128)).toBeLessThan(12);
        expect(Math.abs(g - 128)).toBeLessThan(12);
        expect(Math.abs(b - 128)).toBeLessThan(12);
      }
    }
  });

  it('reproduces a striped texture inside the hole instead of blurring it flat', () => {
    const W = 64;
    const H = 40;
    const stripe = (x: number): [number, number, number] => (x % 8 < 4 ? [40, 40, 40] : [210, 210, 210]);
    const data = frame(W, H, (x, y) => (x >= 24 && x <= 39 && y >= 12 && y <= 27 ? [220, 30, 30] : stripe(x)));
    const coverage = coverageRect(W, H, 24, 12, 39, 27);
    inpaintRgba(data, W, H, coverage, { radius: 0.25 });
    let dark = 0;
    let light = 0;
    let red = 0;
    for (let y = 12; y <= 27; y += 1) {
      for (let x = 24; x <= 39; x += 1) {
        const [r, g, b] = pixel(data, W, x, y);
        if (r > 160 && g < 90) red += 1;
        if (r < 110) dark += 1;
        if (r > 150) light += 1;
        expect(Math.abs(r - g)).toBeLessThan(20);
        expect(Math.abs(g - b)).toBeLessThan(20);
      }
    }
    expect(red).toBe(0);
    expect(dark).toBeGreaterThan(40);
    expect(light).toBeGreaterThan(40);
  });

  it('diffuses from the border when the hole covers nearly the whole frame', () => {
    const W = 24;
    const H = 24;
    const data = frame(W, H, (x, y) => (x < 2 || y < 2 || x >= W - 2 || y >= H - 2 ? [90, 140, 200] : [220, 30, 30]));
    const coverage = new Float32Array(W * H);
    for (let y = 2; y < H - 2; y += 1) for (let x = 2; x < W - 2; x += 1) coverage[y * W + x] = 1;
    inpaintRgba(data, W, H, coverage, { radius: 0.05 });
    for (let y = 2; y < H - 2; y += 1) {
      for (let x = 2; x < W - 2; x += 1) {
        const [r, g, b] = pixel(data, W, x, y);
        expect(r).toBeLessThan(140);
        expect(g).toBeGreaterThan(90);
        expect(b).toBeGreaterThan(150);
      }
    }
  });

  it('leaves pixels with zero coverage untouched and blends feathered coverage', () => {
    const W = 32;
    const H = 24;
    const data = frame(W, H, (x, y) => (x >= 12 && x <= 19 && y >= 8 && y <= 15 ? [220, 30, 30] : [100, 100, 100]));
    const coverage = new Float32Array(W * H);
    for (let y = 8; y <= 15; y += 1) for (let x = 12; x <= 19; x += 1) coverage[y * W + x] = 0.5;
    inpaintRgba(data, W, H, coverage);
    const [r, g] = pixel(data, W, 15, 11);
    expect(r).toBeGreaterThan(120);
    expect(r).toBeLessThan(200);
    expect(g).toBeGreaterThan(50);
    expect(g).toBeLessThan(110);
    expect(pixel(data, W, 2, 2)).toEqual([100, 100, 100]);
    expect(pixel(data, W, 0, 0)).toEqual([100, 100, 100]);
  });

  it('fills an inpaint roto mask through applyRotoRgba and keeps other masks working', () => {
    const W = 48;
    const H = 32;
    const data = frame(W, H, (x, y) => (x >= 16 && x <= 31 && y >= 8 && y <= 23 ? [220, 30, 30] : [120, 120, 120]));
    const inpaint = RotoMaskSchema.parse({
      shape: 'rect',
      points: [{ x: 14 / W, y: 6 / H }, { x: 34 / W, y: 26 / H }],
      feather: 0,
      mode: 'inpaint',
      inpaintRadius: 0.2,
    });
    const hide = RotoMaskSchema.parse({
      shape: 'rect',
      points: [{ x: 0, y: 0 }, { x: 0.1, y: 0.2 }],
      feather: 0,
      mode: 'hide',
    });
    applyRotoRgba(data, W, H, [inpaint, hide], 0);
    const centre = pixel(data, W, 24, 16);
    expect(Math.abs(centre[0] - 120)).toBeLessThan(12);
    expect(Math.abs(centre[1] - 120)).toBeLessThan(12);
    expect(data[(1 * W + 1) * 4 + 3]).toBe(0);
    expect(pixel(data, W, 40, 28)).toEqual([120, 120, 120]);
  });
});
