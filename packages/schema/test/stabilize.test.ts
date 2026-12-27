import { describe, expect, it } from 'vitest';
import {
  STABILIZE_SAMPLES_MAX,
  StabilizeSchema,
  parseProject,
  solveStabilize,
  stabilizeAt,
  stabilizeInverse,
  stabilizeProblem,
  type CameraSample,
  type Project,
  type Stabilize,
} from '../src/index.js';

const base = {
  schemaVersion: 4,
  id: 'prj_a37',
  name: 'A37',
  width: 320,
  height: 180,
  fps: 30,
  background: '#000000',
  revision: 0,
  updatedAt: '2026-01-01T00:00:00.000Z',
  assets: [],
};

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
    assets: [{ id: 'ast_v', kind: 'video', path: 'assets/v.mp4', duration: 4, width: 320, height: 180 }],
    ...extra,
  });
}

function camera(samples: CameraSample[]): CameraSample[] {
  return samples;
}

function shake(seconds = 2, fps = 10): CameraSample[] {
  const out: CameraSample[] = [];
  for (let i = 0; i <= seconds * fps; i += 1) {
    const t = i / fps;
    out.push({ at: t, x: 0.04 * Math.sin(t * Math.PI * 2), y: 0.02 * Math.cos(t * Math.PI * 2), scale: 1, rotation: 0 });
  }
  return out;
}

function forward(value: { x: number; y: number; scale: number; rotation: number; shear: number }, width: number, height: number, px: number, py: number) {
  const fx = width / 2;
  const fy = height / 2;
  const ux = px - fx;
  const uy = py - fy;
  const sx = ux + value.shear * uy;
  const theta = (value.rotation * Math.PI) / 180;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  return {
    x: fx + value.scale * (cos * sx - sin * uy) + value.scale * value.x * width,
    y: fy + value.scale * (sin * sx + cos * uy) + value.scale * value.y * height,
  };
}

function stabilize(overrides: Partial<Stabilize> = {}): Stabilize {
  return {
    smoothness: 0.5,
    crop: 0.05,
    method: 'position',
    rollingShutter: 0,
    path: [
      { at: 0, x: 0.01, y: 0, scale: 1.111111, rotation: 0, shear: 0 },
      { at: 2, x: -0.01, y: 0, scale: 1.111111, rotation: 0, shear: 0 },
    ],
    ...overrides,
  };
}

describe('A37 stabilize schema', () => {
  it('defaults the clip stabilize field to null and accepts a valid stabilisation', () => {
    const plain = projectWith({});
    expect(plain.tracks[0]!.clips[0]!.stabilize).toBeNull();
    const film = projectWith({ stabilize: stabilize() });
    expect(film.tracks[0]!.clips[0]!.stabilize?.path).toHaveLength(2);
    expect(film.tracks[0]!.clips[0]!.stabilize?.method).toBe('position');
  });

  it('refuses a stabilisation on clips without source media', () => {
    expect(() => projectWith({ stabilize: stabilize(), adjustment: true, assetId: null })).toThrow(/adjustment layer has no media to stabilise/);
    expect(() => projectWith({ stabilize: stabilize(), nullObject: true, assetId: null })).toThrow(/null object has no picture/);
    expect(() => projectWith({ stabilize: stabilize(), assetId: null, text: { value: 'hi' } })).toThrow(/text layers keep their own animation/);
    expect(() => projectWith({ stabilize: stabilize(), assetId: null, shape: { shapes: [{ kind: 'rect' }] } })).toThrow(/shape layer draws its own paths/);
    expect(() => projectWith({ stabilize: stabilize(), assetId: null, particles: { preset: 'dust' } })).toThrow(/particle layer draws its own particles/);
    expect(() => projectWith({ stabilize: stabilize(), assetId: null, compId: 'cmp_1' }, { compositions: [{ id: 'cmp_1', name: 'C', tracks: [] }] })).toThrow(/composition clip has no source media/);
  });

  it('refuses a stabilisation without an asset and a bad path', () => {
    expect(() => projectWith({ stabilize: stabilize(), assetId: null })).toThrow(/needs a media asset/);
    expect(() => projectWith({ stabilize: stabilize({ path: [] }) })).toThrow();
    expect(() => projectWith({ stabilize: stabilize({ path: [{ at: 1, x: 0, y: 0, scale: 1, rotation: 0, shear: 0 }, { at: 1, x: 0, y: 0, scale: 1, rotation: 0, shear: 0 }] }) })).toThrow(/strictly ascending/);
    expect(() => projectWith({ stabilize: stabilize({ path: [{ at: 9, x: 0, y: 0, scale: 1, rotation: 0, shear: 0 }] }) })).toThrow(/outside the clip/);
  });

  it('validates the stabilize problem directly', () => {
    expect(stabilizeProblem(stabilize())).toBeNull();
    expect(stabilizeProblem(stabilize({ path: [] }))).toMatch(/at least one sample/);
    const many = Array.from({ length: STABILIZE_SAMPLES_MAX + 1 }, (_, index) => ({ at: index / 100, x: 0, y: 0, scale: 1, rotation: 0, shear: 0 }));
    expect(stabilizeProblem(stabilize({ path: many }))).toMatch(/at most 1200 samples/);
    expect(stabilizeProblem(stabilize(), 1)).toMatch(/outside the clip/);
  });

  it('interpolates the correction path and clamps the ends', () => {
    const value = stabilizeAt(stabilize(), 1);
    expect(value.x).toBeCloseTo(0, 6);
    expect(value.scale).toBeCloseTo(1.111111, 6);
    expect(stabilizeAt(stabilize(), -1).x).toBeCloseTo(0.01, 6);
    expect(stabilizeAt(stabilize(), 5).x).toBeCloseTo(-0.01, 6);
    expect(stabilizeAt(stabilize({ path: [{ at: 0, x: 0.02, y: 0.01, scale: 1.1, rotation: 2, shear: 0.01 }] }), 3)).toEqual({
      x: 0.02,
      y: 0.01,
      scale: 1.1,
      rotation: 2,
      shear: 0.01,
    });
  });

  it('inverts the forward correction transform exactly', () => {
    const value = { x: 0.03, y: -0.02, scale: 1.12, rotation: 2.5, shear: 0.04 };
    for (const [px, py] of [
      [0, 0],
      [320, 0],
      [320, 180],
      [0, 180],
      [123, 77],
    ] as const) {
      const q = forward(value, 320, 180, px, py);
      const p = stabilizeInverse(value, 320, 180, q.x, q.y);
      expect(p.x).toBeCloseTo(px, 6);
      expect(p.y).toBeCloseTo(py, 6);
    }
  });
});

describe('A37 stabilize solver', () => {
  it('returns identity with no smoothing and no crop', () => {
    const path = solveStabilize(shake(), { smoothness: 0, crop: 0, method: 'position' });
    expect(path.length).toBe(21);
    for (const sample of path) {
      expect(sample.x).toBe(0);
      expect(sample.y).toBe(0);
      expect(sample.scale).toBe(1);
      expect(sample.rotation).toBe(0);
      expect(sample.shear).toBe(0);
    }
  });

  it('applies the crop zoom even without smoothing', () => {
    const path = solveStabilize(shake(), { smoothness: 0, crop: 0.05, method: 'position' });
    const zoom = 1 / (1 - 2 * 0.05);
    for (const sample of path) {
      expect(sample.scale).toBeCloseTo(zoom, 5);
      expect(sample.x).toBe(0);
      expect(sample.y).toBe(0);
    }
  });

  it('smooths a shake path: the correction cancels the spike and shifts the start', () => {
    const samples: CameraSample[] = [];
    for (let i = 0; i <= 20; i += 1) samples.push({ at: i / 10, x: i === 10 ? 0.05 : 0, y: 0, scale: 1, rotation: 0 });
    const path = solveStabilize(samples, { smoothness: 0.5, crop: 0.2, method: 'position' });
    expect(path[10]!.x).toBeLessThan(0);
    expect(Math.abs(path[10]!.x)).toBeLessThan(0.05);
    expect(path[0]!.x).toBeGreaterThan(0);
    expect(path[0]!.x).toBeCloseTo(0.05 / 13, 4);
    expect(path[10]!.scale).toBeCloseTo(1 / (1 - 0.4), 4);
  });

  it('clamps the correction to identity when crop is 0 (edge cover)', () => {
    const path = solveStabilize(shake(), { smoothness: 0.5, crop: 0, method: 'similarity' });
    for (const sample of path) {
      expect(sample.x).toBe(0);
      expect(sample.y).toBe(0);
      expect(sample.scale).toBe(1);
      expect(sample.rotation).toBe(0);
    }
  });

  it('keeps every output corner inside the source frame with crop', () => {
    const aspect = 16 / 9;
    const width = 1000;
    const height = width / aspect;
    const path = solveStabilize(shake(), { smoothness: 0.5, crop: 0.08, method: 'similarity', aspect });
    expect(path.some((sample) => Math.abs(sample.x) > 1e-4 || Math.abs(sample.y) > 1e-4)).toBe(true);
    for (const sample of path) {
      for (const [qx, qy] of [
        [0, 0],
        [width, 0],
        [width, height],
        [0, height],
      ] as const) {
        const p = stabilizeInverse(sample, width, height, qx, qy);
        expect(p.x).toBeGreaterThanOrEqual(-1e-6);
        expect(p.y).toBeGreaterThanOrEqual(-1e-6);
        expect(p.x).toBeLessThanOrEqual(width + 1e-6);
        expect(p.y).toBeLessThanOrEqual(height + 1e-6);
      }
    }
  });

  it('position ignores rotation and scale; similarity follows them', () => {
    const samples: CameraSample[] = [];
    for (let i = 0; i <= 20; i += 1) {
      const t = i / 10;
      samples.push({ at: t, x: 0, y: 0, scale: 1 + 0.05 * Math.sin(t * Math.PI), rotation: 3 * Math.sin(t * Math.PI) });
    }
    const position = solveStabilize(samples, { smoothness: 0.5, crop: 0.1, method: 'position' });
    const similarity = solveStabilize(samples, { smoothness: 0.5, crop: 0.1, method: 'similarity' });
    for (const sample of position) {
      expect(sample.rotation).toBe(0);
      expect(sample.scale).toBeCloseTo(1 / (1 - 0.2), 5);
    }
    expect(similarity.some((sample) => Math.abs(sample.rotation) > 0.05)).toBe(true);
    expect(similarity.some((sample) => Math.abs(sample.scale - 1 / (1 - 0.2)) > 0.001)).toBe(true);
  });

  it('adds a rolling-shutter shear from the smoothed horizontal velocity', () => {
    const samples: CameraSample[] = [];
    for (let i = 0; i <= 20; i += 1) samples.push({ at: i / 10, x: 0.2 * (i / 10), y: 0, scale: 1, rotation: 0 });
    const path = solveStabilize(samples, { smoothness: 0.1, crop: 0.2, method: 'position', rollingShutter: 1 });
    const mid = path[10]!;
    expect(mid.shear).toBeLessThan(0);
    expect(Math.abs(mid.shear)).toBeLessThanOrEqual(0.2 * 0.05 + 1e-6);
    const off = solveStabilize(samples, { smoothness: 0.1, crop: 0.2, method: 'position', rollingShutter: 0 });
    expect(off.every((sample) => sample.shear === 0)).toBe(true);
  });

  it('returns an empty path for no camera samples and handles a single sample', () => {
    expect(solveStabilize([])).toEqual([]);
    const single = solveStabilize([{ at: 0, x: 0.1, y: 0.1, scale: 1, rotation: 0 }], { smoothness: 0.5, crop: 0.1 });
    expect(single).toHaveLength(1);
    expect(single[0]!.x).toBe(0);
    expect(single[0]!.scale).toBeCloseTo(1 / (1 - 0.2), 5);
  });

  it('parses a solved path through the schema', () => {
    const path = solveStabilize(shake(), { smoothness: 0.5, crop: 0.1, method: 'similarity', rollingShutter: 0.5 });
    const parsed = StabilizeSchema.safeParse({ smoothness: 0.5, crop: 0.1, method: 'similarity', rollingShutter: 0.5, path });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(stabilizeProblem(parsed.data, 2)).toBeNull();
  });
});
