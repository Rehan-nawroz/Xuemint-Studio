import { describe, expect, it } from 'vitest';
import {
  borderClusters,
  resampleLoop,
  segmentSubjectFrame,
  snapContour,
  sobelGradient,
  traceContour,
  traceMaskLoop,
  type SubjectFrame,
} from '../src/index.js';

const W = 80;
const H = 45;
const GREY: [number, number, number] = [32, 32, 32];
const RED: [number, number, number] = [220, 40, 40];
const BLUE: [number, number, number] = [40, 80, 220];
const SKIN: [number, number, number] = [210, 160, 130];
const LIGHT: [number, number, number] = [200, 200, 200];

function makeFrame(paint: (x: number, y: number) => [number, number, number] | null, bg: [number, number, number] = GREY): SubjectFrame {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const colour = paint(x, y) ?? bg;
      const i = (y * W + x) * 4;
      data[i] = colour[0];
      data[i + 1] = colour[1];
      data[i + 2] = colour[2];
      data[i + 3] = 255;
    }
  }
  return { width: W, height: H, data };
}

function circle(cx: number, cy: number, r: number, colour: [number, number, number]) {
  return (x: number, y: number): [number, number, number] | null => ((x - cx) ** 2 + (y - cy) ** 2 <= r * r ? colour : null);
}

function count(mask: Uint8Array): number {
  let n = 0;
  for (let i = 0; i < mask.length; i += 1) if (mask[i] === 1) n += 1;
  return n;
}

function centroid(mask: Uint8Array): { x: number; y: number } {
  let sx = 0;
  let sy = 0;
  let n = 0;
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      if (mask[y * W + x] === 1) {
        sx += x;
        sy += y;
        n += 1;
      }
    }
  }
  return { x: sx / n, y: sy / n };
}

describe('subject segmentation (A38)', () => {
  it('models the background from the border ring', () => {
    const frame = makeFrame(circle(40, 22, 10, RED));
    const clusters = borderClusters(frame);
    expect(clusters.length).toBeGreaterThan(0);
    for (const centre of clusters) {
      expect(Math.hypot(centre[0] - GREY[0], centre[1] - GREY[1], centre[2] - GREY[2])).toBeLessThan(1);
    }
  });

  it('segments a red circle on a grey background without a seed', () => {
    const frame = makeFrame(circle(40, 22, 10, RED));
    const result = segmentSubjectFrame(frame, { seed: null, tolerance: 0.15, previous: null });
    expect(result.found).toBe(true);
    const area = count(result.mask);
    expect(area).toBeGreaterThan(Math.PI * 100 * 0.85);
    expect(area).toBeLessThan(Math.PI * 100 * 1.15);
    expect(result.coverage).toBeCloseTo(area / (W * H), 6);
    const centre = centroid(result.mask);
    expect(Math.abs(centre.x - 40)).toBeLessThan(1);
    expect(Math.abs(centre.y - 22)).toBeLessThan(1);
  });

  it('selects the component containing the seed', () => {
    const frame = makeFrame((x, y) => {
      if ((x - 20) ** 2 + (y - 22) ** 2 <= 36) return RED;
      if ((x - 58) ** 2 + (y - 22) ** 2 <= 64) return BLUE;
      return null;
    });
    const seeded = segmentSubjectFrame(frame, { seed: { x: 20 / W, y: 22 / H }, tolerance: 0.15, previous: null });
    const centre = centroid(seeded.mask);
    expect(Math.abs(centre.x - 20)).toBeLessThan(1.5);
    expect(count(seeded.mask)).toBeLessThan(160);
    const auto = segmentSubjectFrame(frame, { seed: null, tolerance: 0.15, previous: null });
    expect(Math.abs(centroid(auto.mask).x - 58)).toBeLessThan(1.5);
  });

  it('captures a multi-coloured figure on a light background', () => {
    const frame = makeFrame(
      (x, y) => {
        if ((x - 40) ** 2 + (y - 14) ** 2 <= 36) return SKIN;
        if (x >= 30 && x <= 50 && y >= 20 && y <= 38) return BLUE;
        return null;
      },
      LIGHT,
    );
    const result = segmentSubjectFrame(frame, { seed: null, tolerance: 0.15, previous: null });
    const area = count(result.mask);
    expect(area).toBeGreaterThan(Math.PI * 36 + 21 * 19 - 60);
    expect(area).toBeLessThan(Math.PI * 36 + 21 * 19 + 60);
    const centre = centroid(result.mask);
    expect(centre.y).toBeGreaterThan(20);
  });

  it('follows a moving subject with the previous mask as a prior', () => {
    const first = makeFrame(circle(30, 22, 8, RED));
    const second = makeFrame((x, y) => {
      if ((x - 42) ** 2 + (y - 22) ** 2 <= 64) return RED;
      if (x >= 60 && x <= 76 && y >= 8 && y <= 36) return RED;
      return null;
    });
    const one = segmentSubjectFrame(first, { seed: null, tolerance: 0.15, previous: null });
    const two = segmentSubjectFrame(second, { seed: null, tolerance: 0.15, previous: one.mask });
    const centre = centroid(two.mask);
    expect(Math.abs(centre.x - 42)).toBeLessThan(1.5);
    expect(count(two.mask)).toBeLessThan(260);
    const auto = segmentSubjectFrame(second, { seed: null, tolerance: 0.15, previous: null });
    expect(centroid(auto.mask).x).toBeGreaterThan(55);
  });

  it('holds the previous mask when a frame has no foreground', () => {
    const first = makeFrame(circle(30, 22, 8, RED));
    const blank = makeFrame(() => null);
    const one = segmentSubjectFrame(first, { seed: null, tolerance: 0.15, previous: null });
    const two = segmentSubjectFrame(blank, { seed: null, tolerance: 0.15, previous: one.mask });
    expect(two.found).toBe(false);
    expect(count(two.mask)).toBe(count(one.mask));
  });

  it('falls back to colour similarity around the seed when the background model is noisy', () => {
    const frame = makeFrame((x, y) => {
      if (x >= 30 && x <= 50 && y >= 12 && y <= 32) return [220, 40, 40];
      if (x < 4) return [220, 40, 40];
      return null;
    });
    const result = segmentSubjectFrame(frame, { seed: { x: 40 / W, y: 22 / H }, tolerance: 0.15, previous: null });
    expect(result.found).toBe(true);
    const centre = centroid(result.mask);
    expect(Math.abs(centre.x - 40)).toBeLessThan(1.5);
    expect(count(result.mask)).toBeGreaterThan(380);
    expect(count(result.mask)).toBeLessThan(480);
  });

  it('ignores a seed on the background and picks the subject instead', () => {
    const frame = makeFrame(circle(40, 22, 10, RED));
    const result = segmentSubjectFrame(frame, { seed: { x: 4 / W, y: 4 / H }, tolerance: 0.15, previous: null });
    expect(result.found).toBe(true);
    const centre = centroid(result.mask);
    expect(Math.abs(centre.x - 40)).toBeLessThan(1.5);
    expect(Math.abs(centre.y - 22)).toBeLessThan(1.5);
    expect(count(result.mask)).toBeGreaterThan(250);
    expect(count(result.mask)).toBeLessThan(360);
  });

  it('keeps a dark-shirted person whole on a letterboxed frame', () => {
    const ROOM: [number, number, number] = [90, 96, 87];
    const SHIRT: [number, number, number] = [22, 21, 22];
    const frame = makeFrame((x, y) => {
      if (y >= 36) return [0, 0, 0];
      if ((x - 40) ** 2 + (y - 14) ** 2 <= 36) return SKIN;
      if (x >= 22 && x <= 58 && y >= 22 && y <= 35) return SHIRT;
      return null;
    }, ROOM);
    const result = segmentSubjectFrame(frame, { seed: { x: 0.5, y: 0.3 }, tolerance: 0.15, previous: null });
    expect(result.found).toBe(true);
    /* Face and shirt are one component: the whole person, not a face-only blob. */
    expect(count(result.mask)).toBeGreaterThan(500);
    expect(result.mask[14 * W + 40]).toBe(1);
    expect(result.mask[30 * W + 40]).toBe(1);
    /* The letterbox bar is never part of the mask. */
    for (let y = 36; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) expect(result.mask[y * W + x]).toBe(0);
    }
    /* Without a seed the whole person is still the largest component. */
    const auto = segmentSubjectFrame(frame, { seed: null, tolerance: 0.15, previous: null });
    expect(count(auto.mask)).toBeGreaterThan(500);
    /* A seed on the dark shirt still finds the person, not just the shirt. */
    const shirtSeed = segmentSubjectFrame(frame, { seed: { x: 0.5, y: 0.7 }, tolerance: 0.15, previous: null });
    expect(count(shirtSeed.mask)).toBeGreaterThan(500);
  });

  it('reports no subject on an empty frame without a previous mask', () => {
    const blank = makeFrame(() => null);
    const result = segmentSubjectFrame(blank, { seed: null, tolerance: 0.15, previous: null });
    expect(result.found).toBe(false);
    expect(count(result.mask)).toBe(0);
  });
});

describe('subject contour tracing (A38)', () => {
  it('traces the outer loop of a square mask on the pixel grid', () => {
    const mask = new Uint8Array(W * H);
    for (let y = 10; y < 20; y += 1) for (let x = 20; x < 30; x += 1) mask[y * W + x] = 1;
    const loop = traceMaskLoop(mask, W, H);
    expect(loop).toHaveLength(40);
    const points = resampleLoop(loop, W, H, 4);
    expect(points).toHaveLength(4);
    const corners = points.map((point) => `${point.x.toFixed(3)},${point.y.toFixed(3)}`).sort();
    expect(corners).toEqual(['0.250,0.222', '0.250,0.444', '0.375,0.222', '0.375,0.444'].sort());
  });

  it('resamples a circle contour to the requested vertex count near the circle edge', () => {
    const mask = new Uint8Array(W * H);
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) if ((x - 40) ** 2 + (y - 22) ** 2 <= 100) mask[y * W + x] = 1;
    const points = traceContour(mask, W, H, 24);
    expect(points).toHaveLength(24);
    for (const point of points) {
      const radius = Math.hypot(point.x * W - 40, point.y * H - 22);
      expect(radius).toBeGreaterThan(8.5);
      expect(radius).toBeLessThan(11.5);
    }
  });

  it('returns no points for an empty mask', () => {
    const mask = new Uint8Array(W * H);
    expect(traceMaskLoop(mask, W, H)).toEqual([]);
    expect(traceContour(mask, W, H, 12)).toEqual([]);
  });

  it('snaps contour points onto the strongest nearby gradient', () => {
    const frame = makeFrame((x, y) => (x >= 20 && x < 60 && y >= 10 && y < 35 ? [255, 255, 255] : [0, 0, 0]), [0, 0, 0]);
    const gradient = sobelGradient(frame);
    const inside = [
      { x: 22 / W, y: 12 / H },
      { x: 58 / W, y: 12 / H },
      { x: 58 / W, y: 33 / H },
      { x: 22 / W, y: 33 / H },
    ];
    const snapped = snapContour(inside, gradient, W, H, 2);
    expect(snapped[0]!.x).toBeLessThan(inside[0]!.x);
    expect(snapped[0]!.y).toBeLessThan(inside[0]!.y);
    expect(snapped[1]!.x).toBeGreaterThan(inside[1]!.x);
    expect(snapped[2]!.y).toBeGreaterThan(inside[2]!.y);
    expect(snapped[3]!.x).toBeLessThan(inside[3]!.x);
    const unsnapped = snapContour(inside, gradient, W, H, 0);
    expect(unsnapped).toEqual(inside);
  });
});
