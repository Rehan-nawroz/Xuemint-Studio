import { describe, expect, it } from 'vitest';
import { parseProject } from '@xuemint/schema';
import { compile, defaultTrackRegion, detectFaceRegion, isSkinPixel, trackRegion, type GrayFrames, type RgbFrame } from '../src/index.js';

const W = 160;
const H = 90;

function greyFrames(count: number, draw: (frame: number, set: (x: number, y: number, value: number) => void) => void): GrayFrames {
  const frames: Uint8Array[] = [];
  for (let f = 0; f < count; f += 1) {
    const data = new Uint8Array(W * H);
    draw(f, (x, y, value) => {
      const px = Math.round(x);
      const py = Math.round(y);
      if (px >= 0 && px < W && py >= 0 && py < H) data[py * W + px] = value;
    });
    frames.push(data);
  }
  return { width: W, height: H, fps: 10, start: 0, frames };
}

function fillRect(set: (x: number, y: number, value: number) => void, x0: number, y0: number, w: number, h: number, value: number): void {
  for (let y = y0; y < y0 + h; y += 1) {
    for (let x = x0; x < x0 + w; x += 1) set(x, y, value);
  }
}

function noise(u: number, v: number): number {
  const value = 128 + 50 * Math.sin(u * 0.55 + 0.3) + 40 * Math.sin(v * 0.7 + 1.1) + 30 * Math.sin((u + v) * 0.35 + 2.2);
  return Math.max(0, Math.min(255, Math.round(value)));
}

function fillRotatedRect(
  set: (x: number, y: number, value: number) => void,
  cx: number,
  cy: number,
  halfW: number,
  halfH: number,
  angleDeg: number,
  value: number,
): void {
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const reach = Math.ceil(Math.hypot(halfW, halfH)) + 1;
  for (let y = Math.floor(cy - reach); y <= cy + reach; y += 1) {
    for (let x = Math.floor(cx - reach); x <= cx + reach; x += 1) {
      const dx = x - cx;
      const dy = y - cy;
      const u = dx * cos + dy * sin;
      const v = -dx * sin + dy * cos;
      if (Math.abs(u) <= halfW && Math.abs(v) <= halfH) set(x, y, value);
    }
  }
}

describe('face detection (A36)', () => {
  it('recognises skin tones and rejects saturated colours', () => {
    expect(isSkinPixel(224, 172, 105)).toBe(true);
    expect(isSkinPixel(198, 134, 66)).toBe(true);
    expect(isSkinPixel(0, 0, 255)).toBe(false);
    expect(isSkinPixel(20, 200, 40)).toBe(false);
    expect(isSkinPixel(10, 10, 10)).toBe(false);
  });

  it('finds the largest skin blob as a canvas region and returns null without skin', () => {
    const data = new Uint8Array(W * H * 3);
    for (let y = 30; y < 70; y += 1) {
      for (let x = 60; x < 100; x += 1) {
        const i = (y * W + x) * 3;
        data[i] = 224;
        data[i + 1] = 172;
        data[i + 2] = 105;
      }
    }
    const region = detectFaceRegion({ width: W, height: H, data });
    expect(region).not.toBeNull();
    expect(region!.x).toBeGreaterThan(0.33);
    expect(region!.x).toBeLessThan(0.38);
    expect(region!.y).toBeGreaterThan(0.27);
    expect(region!.y).toBeLessThan(0.33);
    expect(region!.width).toBeGreaterThan(0.25);
    expect(region!.width).toBeLessThan(0.34);
    expect(region!.height).toBeGreaterThan(0.44);
    expect(region!.height).toBeLessThan(0.56);
    const blank: RgbFrame = { width: W, height: H, data: new Uint8Array(W * H * 3) };
    expect(detectFaceRegion(blank)).toBeNull();
  });
});

describe('block-matching tracker (A36)', () => {
  it('follows a moving square with a point track', () => {
    const frames = greyFrames(10, (f, set) => {
      for (let y = 30; y < 50; y += 1) {
        for (let x = 40 + f * 2; x < 60 + f * 2; x += 1) set(x, y, noise(x - 40 - f * 2, y - 30));
      }
    });
    const region = { x: 40 / W, y: 30 / H, width: 20 / W, height: 20 / H };
    const samples = trackRegion(frames, region, { kind: 'point' });
    expect(samples).toHaveLength(10);
    expect(samples[0]!.x).toBeCloseTo(50 / W, 3);
    expect(samples[0]!.y).toBeCloseTo(40 / H, 3);
    expect(samples[5]!.x).toBeCloseTo(60 / W, 2);
    expect(samples[9]!.x).toBeCloseTo(68 / W, 2);
    expect(samples[9]!.y).toBeCloseTo(40 / H, 2);
    expect(samples[9]!.confidence).toBeGreaterThan(0.9);
    expect(samples[9]!.scale).toBe(1);
    expect(samples[9]!.rotation).toBe(0);
    expect(samples[9]!.at).toBeCloseTo(0.9, 5);
  });

  it('tracks scale growth and rotation with a planar track', () => {
    const growing = greyFrames(8, (f, set) => {
      const factor = Math.pow(1.03, f);
      for (let y = 20; y < 70; y += 1) {
        for (let x = 55; x < 105; x += 1) {
          const u = (x - 80) / factor;
          const v = (y - 45) / factor;
          if (Math.abs(u) <= 10 && Math.abs(v) <= 10) set(x, y, noise(u, v));
        }
      }
    });
    const region = { x: 70 / W, y: 35 / H, width: 20 / W, height: 20 / H };
    const scaled = trackRegion(growing, region, { kind: 'planar' });
    expect(scaled).toHaveLength(8);
    expect(scaled[7]!.scale).toBeGreaterThan(1.1);
    expect(scaled[7]!.scale).toBeLessThan(1.35);
    expect(scaled[7]!.x).toBeCloseTo(80 / W, 2);
    expect(scaled[7]!.y).toBeCloseTo(45 / H, 2);

    const turning = greyFrames(6, (f, set) => {
      const rad = (f * 3 * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      for (let y = 25; y < 65; y += 1) {
        for (let x = 55; x < 105; x += 1) {
          const dx = x - 80;
          const dy = y - 45;
          const u = dx * cos + dy * sin;
          const v = -dx * sin + dy * cos;
          if (Math.abs(u) <= 14 && Math.abs(v) <= 6) set(x, y, noise(u, v));
        }
      }
    });
    const rotRegion = { x: 66 / W, y: 39 / H, width: 28 / W, height: 12 / H };
    const rotated = trackRegion(turning, rotRegion, { kind: 'planar' });
    expect(rotated).toHaveLength(6);
    expect(rotated[5]!.rotation).toBeGreaterThan(9);
    expect(rotated[5]!.rotation).toBeLessThan(20);
  });

  it('reports whole-frame camera motion relative to the first sample', () => {
    const frames = greyFrames(8, (f, set) => {
      for (let y = 0; y < H; y += 1) {
        for (let x = 0; x < W; x += 1) set(x, y, noise(x - f * 3, y - f * 2));
      }
    });
    const samples = trackRegion(frames, defaultTrackRegion('camera'), { kind: 'camera' });
    expect(samples).toHaveLength(8);
    expect(samples[0]!.x).toBe(0);
    expect(samples[0]!.y).toBe(0);
    expect(samples[7]!.x).toBeCloseTo(21 / W, 2);
    expect(samples[7]!.y).toBeCloseTo(14 / H, 2);
    expect(samples[7]!.confidence).toBeGreaterThan(0.7);
  });

  it('returns one sample for a single frame and defaults regions by kind', () => {
    const frames = greyFrames(1, (_f, set) => fillRect(set, 60, 30, 20, 20, 255));
    const samples = trackRegion(frames, { x: 0.4, y: 0.3, width: 0.1, height: 0.2 }, { kind: 'face' });
    expect(samples).toEqual([{ at: 0, x: 0.45, y: 0.4, scale: 1, rotation: 0, confidence: 1 }]);
    expect(defaultTrackRegion('camera')).toEqual({ x: 0, y: 0, width: 1, height: 1 });
    expect(defaultTrackRegion('point')).toEqual({ x: 0.4, y: 0.4, width: 0.2, height: 0.2 });
  });
});

describe('track link expression (A36)', () => {
  it('compiles a piecewise-linear hinge expression over the simplified samples', () => {
    const project = parseProject({
      schemaVersion: 4,
      id: 'prj_track_expr',
      name: 'Track expr',
      width: 320,
      height: 180,
      fps: 10,
      background: '#000000',
      revision: 0,
      updatedAt: '2026-01-01T00:00:00.000Z',
      assets: [{ id: 'ast_v', kind: 'video', path: 'assets/v.mp4', duration: 2, width: 320, height: 180 }],
      tracks: [{ id: 'trk_v', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_v', start: 0, duration: 2, in: 0 }] }],
      motionTracks: [
        {
          id: 'mtr_1',
          name: 'Point 1',
          kind: 'point',
          assetId: 'ast_v',
          start: 0,
          duration: 2,
          region: { x: 0.1, y: 0.1, width: 0.1, height: 0.1 },
          samples: [
            { at: 0, x: 0.2, y: 0.5, scale: 1, rotation: 0, confidence: 1 },
            { at: 0.5, x: 0.4, y: 0.5, scale: 1, rotation: 0, confidence: 1 },
            { at: 1, x: 0.6, y: 0.5, scale: 1, rotation: 0, confidence: 1 },
            { at: 2, x: 0.6, y: 0.5, scale: 1, rotation: 0, confidence: 1 },
          ],
        },
      ],
      links: [
        {
          id: 'lnk_x',
          target: { kind: 'clip', clipId: 'clp_a', property: 'x' },
          source: { kind: 'track', trackId: 'mtr_1', property: 'x' },
        },
      ],
    });
    const graph = compile(project, { projectDir: '/tmp/xuemint-track-expr', fps: 10 });
    expect(graph.filterComplex).toContain('0.4*min(max(');
    expect(graph.filterComplex).toContain('0.2+');
    expect(graph.filterComplex).not.toContain('NaN');
  });
});
