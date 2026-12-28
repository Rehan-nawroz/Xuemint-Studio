import { describe, expect, it } from 'vitest';
import {
  WARP_MESH_MAX,
  WARP_PINS_MAX,
  WARP_STROKES_MAX,
  WarpSchema,
  applyWarpRgba,
  isNeutralWarp,
  liquifyAt,
  parseProject,
  regularMeshPoints,
  warpInverse,
  warpIsIdentity,
  warpMeshAt,
  warpPinAt,
  warpProblem,
  type Project,
  type Warp,
} from '../src/index.js';

const base = {
  schemaVersion: 4,
  id: 'prj_a40',
  name: 'A40',
  width: 320,
  height: 180,
  fps: 30,
  background: '#000000',
  revision: 0,
  updatedAt: '2026-01-01T00:00:00.000Z',
  assets: [{ id: 'ast_v', kind: 'video', path: 'assets/v.mp4', duration: 4, width: 320, height: 180 }],
};

function warp(overrides: Record<string, unknown> = {}): Warp {
  return WarpSchema.parse({ ...overrides });
}

function projectWith(clip: Record<string, unknown>, extra: Record<string, unknown> = {}): Project {
  return parseProject({
    ...base,
    tracks: [
      {
        id: 'trk_v',
        kind: 'video',
        clips: [{ id: 'clp_a', assetId: 'ast_v', start: 0, duration: 4, in: 0, ...clip }],
      },
    ],
    ...extra,
  });
}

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

function pixel(data: Uint8ClampedArray, width: number, x: number, y: number): [number, number, number, number] {
  const i = (y * width + x) * 4;
  return [data[i]!, data[i + 1]!, data[i + 2]!, data[i + 3]!];
}

describe('warp schema (A40)', () => {
  it('fills the defaults and builds a regular mesh grid', () => {
    const parsed = WarpSchema.parse({});
    expect(parsed.pins).toEqual([]);
    expect(parsed.mesh).toBeNull();
    expect(parsed.liquify).toEqual([]);
    expect(isNeutralWarp(null)).toBe(true);
    expect(isNeutralWarp(parsed)).toBe(true);
    expect(isNeutralWarp(warp({ pins: [{ x: 0.5, y: 0.5, keyframes: [] }] }))).toBe(false);
    const grid = regularMeshPoints(3, 3);
    expect(grid).toHaveLength(9);
    expect(grid[0]).toEqual({ x: 0, y: 0 });
    expect(grid[2]).toEqual({ x: 1, y: 0 });
    expect(grid[4]).toEqual({ x: 0.5, y: 0.5 });
    expect(grid[8]).toEqual({ x: 1, y: 1 });
    const stroke = WarpSchema.parse({ liquify: [{ mode: 'push', x: 0.5, y: 0.5 }] }).liquify[0]!;
    expect(stroke.radius).toBe(0.2);
    expect(stroke.strength).toBe(0.5);
    expect(stroke.dx).toBe(0);
    expect(stroke.dy).toBe(0);
    expect(stroke.keyframes).toEqual([]);
  });

  it('refuses out-of-range warp values', () => {
    expect(() => WarpSchema.parse({ pins: Array.from({ length: WARP_PINS_MAX + 1 }, () => ({ x: 0.5, y: 0.5 })) })).toThrow();
    expect(() => WarpSchema.parse({ pins: [{ x: 0.5, y: 0.5, keyframes: [{ at: 0, x: 0.5, y: 0.5 }] }] })).not.toThrow();
    expect(() => WarpSchema.parse({ pins: [{ x: 9, y: 0.5 }] })).toThrow();
    expect(() => WarpSchema.parse({ mesh: { cols: 1, rows: 3, points: regularMeshPoints(3, 3) } })).toThrow();
    expect(() => WarpSchema.parse({ mesh: { cols: 9, rows: 3, points: regularMeshPoints(3, 3) } })).toThrow();
    expect(() => WarpSchema.parse({ mesh: { cols: 3, rows: 3, points: regularMeshPoints(3, 3) } })).not.toThrow();
    expect(() => WarpSchema.parse({ liquify: [{ mode: 'erase', x: 0.5, y: 0.5 }] })).toThrow();
    expect(() => WarpSchema.parse({ liquify: [{ mode: 'push', x: 0.5, y: 0.5, radius: 0 }] })).toThrow();
    expect(() => WarpSchema.parse({ liquify: [{ mode: 'push', x: 0.5, y: 0.5, radius: 1.5 }] })).toThrow();
    expect(() => WarpSchema.parse({ liquify: [{ mode: 'push', x: 0.5, y: 0.5, strength: 1.5 }] })).toThrow();
    expect(() => WarpSchema.parse({ liquify: [{ mode: 'push', x: 0.5, y: 0.5, dx: 2 }] })).toThrow();
    expect(() => WarpSchema.parse({ liquify: Array.from({ length: WARP_STROKES_MAX + 1 }, () => ({ mode: 'push', x: 0.5, y: 0.5 })) })).toThrow();
  });

  it('reports warp problems', () => {
    expect(warpProblem(warp())).toBeNull();
    expect(warpProblem(warp({ pins: [{ x: 0.5, y: 0.5, keyframes: [{ at: 0, x: 0.5, y: 0.5 }, { at: 1, x: 0.6, y: 0.5 }] }] }))).toBeNull();
    expect(warpProblem(warp({ pins: [{ x: 0.5, y: 0.5, keyframes: [{ at: 1, x: 0.5, y: 0.5 }, { at: 1, x: 0.6, y: 0.5 }] }] }))).toContain('strictly ascending');
    expect(warpProblem(warp({ pins: [{ x: 0.5, y: 0.5, keyframes: [{ at: 9, x: 0.5, y: 0.5 }] }] }), 4)).toContain('falls outside the clip');
    expect(warpProblem(warp({ mesh: { cols: 3, rows: 3, points: regularMeshPoints(3, 3).slice(0, 8) } }))).toContain('needs 9 rest points');
    expect(
      warpProblem(warp({ mesh: { cols: 3, rows: 3, points: regularMeshPoints(3, 3), keyframes: [{ at: 0, points: regularMeshPoints(3, 3).slice(0, 4) }] } })),
    ).toContain('needs 9');
    expect(warpProblem(warp({ mesh: { cols: 2, rows: 2, points: regularMeshPoints(2, 2), keyframes: [{ at: 2, points: regularMeshPoints(2, 2) }, { at: 1, points: regularMeshPoints(2, 2) }] } }))).toContain('strictly ascending');
    expect(warpProblem({ ...warp(), liquify: [{ mode: 'push', x: 0.5, y: 0.5, radius: 0.005, strength: 0.5, dx: 0, dy: 0, keyframes: [] }] })).toContain('radius');
    expect(warpProblem(warp({ liquify: [{ mode: 'push', x: 0.5, y: 0.5, keyframes: [{ at: 0, x: 0.5, y: 0.5, strength: 0.5 }, { at: 0, x: 0.5, y: 0.5, strength: 0.5 }] }] }))).toContain('strictly ascending');
    expect(warpProblem(warp({ liquify: [{ mode: 'push', x: 0.5, y: 0.5, keyframes: [{ at: 5, x: 0.5, y: 0.5, strength: 0.5 }] }] }), 4)).toContain('falls outside the clip');
  });

  it('interpolates pins, mesh points and liquify strokes on the clip clock', () => {
    const pin = { x: 0.5, y: 0.5, keyframes: [{ at: 0, x: 0.5, y: 0.5 }, { at: 2, x: 0.7, y: 0.3 }] };
    expect(warpPinAt(pin, -1)).toEqual({ x: 0.5, y: 0.5 });
    expect(warpPinAt(pin, 1)).toEqual({ x: 0.6, y: 0.4 });
    expect(warpPinAt(pin, 5)).toEqual({ x: 0.7, y: 0.3 });
    expect(warpPinAt({ x: 0.4, y: 0.6, keyframes: [] }, 1)).toEqual({ x: 0.4, y: 0.6 });
    const rest = regularMeshPoints(2, 2);
    const moved = rest.map((point) => ({ x: point.x + 0.1, y: point.y }));
    const mesh = { cols: 2, rows: 2, points: rest, keyframes: [{ at: 0, points: rest }, { at: 2, points: moved }] };
    expect(warpMeshAt(mesh, 1)[0]!.x).toBeCloseTo(0.05, 6);
    expect(warpMeshAt(mesh, 3)[0]!.x).toBeCloseTo(0.1, 6);
    expect(warpMeshAt({ cols: 2, rows: 2, points: rest, keyframes: [] }, 1)).toEqual(rest);
    const stroke = { x: 0.5, y: 0.5, strength: 0.2, keyframes: [{ at: 0, x: 0.5, y: 0.5, strength: 0.2 }, { at: 2, x: 0.7, y: 0.5, strength: 0.8 }] };
    expect(liquifyAt(stroke, 1)).toEqual({ x: 0.6, y: 0.5, strength: 0.5 });
    expect(liquifyAt({ x: 0.3, y: 0.4, strength: 0.6, keyframes: [] }, 1)).toEqual({ x: 0.3, y: 0.4, strength: 0.6 });
  });

  it('accepts liquify keyframes that only animate strength and keeps the stroke position', () => {
    const parsed = warp({
      liquify: [
        {
          mode: 'push',
          x: 0.4,
          y: 0.6,
          radius: 0.2,
          strength: 0.2,
          dx: 0.1,
          dy: 0,
          keyframes: [{ at: 0, strength: 0.2 }, { at: 2, strength: 0.8 }],
        },
      ],
    });
    const stroke = parsed.liquify[0]!;
    expect(stroke.keyframes[0]!.x).toBeUndefined();
    expect(stroke.keyframes[0]!.y).toBeUndefined();
    expect(liquifyAt(stroke, 1)).toEqual({ x: 0.4, y: 0.6, strength: 0.5 });
    /* A key that moves only x keeps the stroke's y. */
    const partial = warp({ liquify: [{ mode: 'push', x: 0.4, y: 0.6, strength: 0.5, keyframes: [{ at: 0, x: 0.4, strength: 0.5 }, { at: 2, x: 0.8, strength: 0.5 }] }] }).liquify[0]!;
    const mid = liquifyAt(partial, 1);
    expect(mid.x).toBeCloseTo(0.6, 6);
    expect(mid.y).toBe(0.6);
    expect(mid.strength).toBe(0.5);
    expect(() => warp({ liquify: [{ mode: 'push', x: 0.4, y: 0.6, strength: 0.5, keyframes: [{ at: 0, x: 9, strength: 0.5 }] }] })).toThrow();
    expect(() => warp({ liquify: [{ mode: 'push', x: 0.4, y: 0.6, strength: 0.5, keyframes: [{ at: 0, y: -3, strength: 0.5 }] }] })).toThrow();
  });

  it('maps puppet pins through a moving-least-squares similarity', () => {
    const W = 640;
    const H = 360;
    const identity = warp({ pins: [{ x: 0.5, y: 0.5, keyframes: [{ at: 0, x: 0.5, y: 0.5 }] }] });
    expect(warpIsIdentity(identity, 0)).toBe(true);
    expect(warpInverse(identity, 0, W, H, 200, 100)).toEqual({ x: 200, y: 100 });
    const single = warp({ pins: [{ x: 0.5, y: 0.5, keyframes: [{ at: 0, x: 0.6, y: 0.5 }] }] });
    expect(warpIsIdentity(single, 0)).toBe(false);
    const back = warpInverse(single, 0, W, H, 0.6 * W, 0.5 * H)!;
    expect(back.x).toBeCloseTo(0.5 * W, 3);
    expect(back.y).toBeCloseTo(0.5 * H, 3);
    const two = warp({
      pins: [
        { x: 0.2, y: 0.5, keyframes: [] },
        { x: 0.5, y: 0.5, keyframes: [{ at: 0, x: 0.6, y: 0.5 }] },
      ],
    });
    const anchor = warpInverse(two, 0, W, H, 0.2 * W, 0.5 * H)!;
    expect(anchor.x).toBeCloseTo(0.2 * W, 2);
    expect(anchor.y).toBeCloseTo(0.5 * H, 2);
    const moved = warpInverse(two, 0, W, H, 0.6 * W, 0.5 * H)!;
    expect(moved.x).toBeCloseTo(0.5 * W, 2);
    expect(moved.y).toBeCloseTo(0.5 * H, 2);
  });

  it('maps a control mesh through its deformed triangles', () => {
    const W = 640;
    const H = 360;
    const rest = regularMeshPoints(3, 3);
    const identity = warp({ mesh: { cols: 3, rows: 3, points: rest, keyframes: [] } });
    expect(warpIsIdentity(identity, 0)).toBe(true);
    const same = warpInverse(identity, 0, W, H, 0.3 * W, 0.7 * H)!;
    expect(same.x).toBeCloseTo(0.3 * W, 4);
    expect(same.y).toBeCloseTo(0.7 * H, 4);
    expect(warpInverse(identity, 0, W, H, -10, 100)).toBeNull();
    const moved = rest.map((point, index) => (index === 4 ? { x: 0.6, y: 0.5 } : point));
    const bent = warp({ mesh: { cols: 3, rows: 3, points: rest, keyframes: [{ at: 0, points: moved }] } });
    expect(warpIsIdentity(bent, 0)).toBe(false);
    const centroidX = ((0 + 0.5 + 0.6) / 3) * W;
    const centroidY = ((0 + 0 + 0.5) / 3) * H;
    const back = warpInverse(bent, 0, W, H, centroidX, centroidY)!;
    expect(back.x).toBeCloseTo((1 / 3) * W, 2);
    expect(back.y).toBeCloseTo((1 / 6) * H, 2);
    expect(warpInverse(bent, 0, W, H, -10, 100)).toBeNull();
  });

  it('maps liquify push, pinch, bulge and twirl strokes', () => {
    const W = 640;
    const H = 360;
    const push = warp({ liquify: [{ mode: 'push', x: 0.5, y: 0.5, radius: 0.2, strength: 1, dx: 0.1, dy: 0 }] });
    expect(warpIsIdentity(push, 0)).toBe(false);
    const pushed = warpInverse(push, 0, W, H, 320, 180)!;
    expect(pushed.x).toBeCloseTo(320 - 0.1 * W, 4);
    expect(pushed.y).toBeCloseTo(180, 4);
    const outside = warpInverse(push, 0, W, H, 320 + 100, 180)!;
    expect(outside.x).toBeCloseTo(420, 4);
    const pinch = warp({ liquify: [{ mode: 'pinch', x: 0.5, y: 0.5, radius: 0.2, strength: 0.5 }] });
    const pinched = warpInverse(pinch, 0, W, H, 330, 180)!;
    expect(pinched.x).toBeGreaterThan(330);
    expect(pinched.y).toBeCloseTo(180, 4);
    const bulge = warp({ liquify: [{ mode: 'bulge', x: 0.5, y: 0.5, radius: 0.2, strength: 0.5 }] });
    const bulged = warpInverse(bulge, 0, W, H, 330, 180)!;
    expect(bulged.x).toBeLessThan(330);
    expect(bulged.x).toBeGreaterThan(320);
    const twirl = warp({ liquify: [{ mode: 'twirl', x: 0.5, y: 0.5, radius: 0.2, strength: 0.5 }] });
    const twirled = warpInverse(twirl, 0, W, H, 340, 180)!;
    expect(twirled.x).toBeGreaterThan(320);
    expect(twirled.y).toBeLessThan(180);
    const off = warp({ liquify: [{ mode: 'twirl', x: 0.5, y: 0.5, radius: 0.2, strength: 0 }] });
    expect(warpIsIdentity(off, 0)).toBe(true);
    expect(warpInverse(off, 0, W, H, 340, 180)).toEqual({ x: 340, y: 180 });
  });

  it('warps an RGBA frame through a push stroke and leaves an identity warp alone', () => {
    const W = 64;
    const H = 36;
    const data = frame(W, H, (x, y) => (x >= 28 && x <= 35 && y >= 14 && y <= 21 ? [220, 30, 30] : [128, 128, 128]));
    const original = new Uint8ClampedArray(data);
    applyWarpRgba(data, W, H, warp({ pins: [{ x: 0.5, y: 0.5, keyframes: [{ at: 0, x: 0.5, y: 0.5 }] }] }), 0);
    expect(Array.from(data)).toEqual(Array.from(original));
    applyWarpRgba(data, W, H, warp({ liquify: [{ mode: 'push', x: 0.5, y: 0.5, radius: 0.4, strength: 1, dx: 0.25, dy: 0 }] }), 0);
    const oldCentre = pixel(data, W, 32, 18);
    expect(Math.abs(oldCentre[0] - 128)).toBeLessThan(10);
    const movedCentre = pixel(data, W, 40, 18);
    expect(movedCentre[0]).toBeGreaterThan(180);
    expect(movedCentre[1]).toBeLessThan(80);
  });

  it('makes pixels outside a deformed mesh transparent', () => {
    const W = 32;
    const H = 32;
    const data = frame(W, H, () => [200, 200, 200]);
    const rest = regularMeshPoints(2, 2);
    const moved = [
      { x: 0.25, y: 0.25 },
      { x: 0.75, y: 0.25 },
      { x: 0.25, y: 0.75 },
      { x: 0.75, y: 0.75 },
    ];
    applyWarpRgba(data, W, H, warp({ mesh: { cols: 2, rows: 2, points: rest, keyframes: [{ at: 0, points: moved }] } }), 0);
    expect(pixel(data, W, 2, 2)[3]).toBe(0);
    expect(pixel(data, W, 16, 16)).toEqual([200, 200, 200, 255]);
  });

  it('accepts a clip with a warp and refuses it on clips without source media', () => {
    const record = warp({
      pins: [{ x: 0.5, y: 0.5, keyframes: [{ at: 0, x: 0.6, y: 0.5 }] }],
      mesh: { cols: 3, rows: 3, points: regularMeshPoints(3, 3), keyframes: [] },
      liquify: [{ mode: 'push', x: 0.5, y: 0.5, dx: 0.1 }],
    });
    const project = projectWith({ warp: record });
    const clip = project.tracks[0]!.clips[0]!;
    expect(clip.warp?.pins).toHaveLength(1);
    expect(clip.warp?.mesh?.cols).toBe(3);
    expect(clip.warp?.liquify).toHaveLength(1);
    expect(() => projectWith({ assetId: null, text: { value: 'hi' }, warp: record })).toThrow(/text layers keep their own animation/);
    expect(() => projectWith({ assetId: null, adjustment: true, warp: record })).toThrow(/adjustment layer has no picture to warp/);
    expect(() => projectWith({ assetId: null, nullObject: true, warp: record })).toThrow(/null object has no picture/);
    expect(() =>
      projectWith({ assetId: null, shape: { shapes: [{ kind: 'rect', center: { x: 0.5, y: 0.5 }, size: { w: 0.5, h: 0.5 } }] }, warp: record }),
    ).toThrow(/shape layer draws its own paths/);
    expect(() => projectWith({ assetId: null, particles: { preset: 'dust' }, warp: record })).toThrow(/particle layer draws its own particles/);
    expect(() =>
      projectWith({ assetId: null, compId: 'cmp_1', warp: record }, { compositions: [{ id: 'cmp_1', name: 'Comp', tracks: [] }] }),
    ).toThrow(/composition clip has no source media to warp/);
    expect(() => projectWith({ assetId: null, warp: record })).toThrow(/needs a media asset/);
    expect(() => projectWith({ warp: warp({ pins: [{ x: 0.5, y: 0.5, keyframes: [{ at: 9, x: 0.6, y: 0.5 }] }] }) })).toThrow(/falls outside the clip/);
    expect(() => projectWith({ warp: warp({ mesh: { cols: 3, rows: 3, points: regularMeshPoints(3, 3).slice(0, 4) } }) })).toThrow(/needs 9 rest points/);
    expect(WARP_MESH_MAX).toBe(8);
  });
});
