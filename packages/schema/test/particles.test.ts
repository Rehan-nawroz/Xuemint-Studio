import { describe, expect, it } from 'vitest';
import {
  PARTICLE_BLENDS,
  PARTICLE_COUNT_MAX,
  PARTICLE_FADES,
  PARTICLE_PRESETS,
  PARTICLE_SHAPES,
  ParticleLayerSchema,
  SCHEMA_VERSION,
  parseProject,
  particleAge,
  particleFade,
  particleLayerIsStatic,
  particlePosition,
  particleSeeds,
  particleSpriteProblem,
  rasterizeParticleLayer,
  resolveParticleLayer,
  type ParticleLayer,
  type ParticleRaster,
  type ParticleSprite,
} from '../src/index.js';

function baseDoc(extra: Record<string, unknown> = {}) {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: 'prj_abc12345',
    name: 'Demo',
    width: 640,
    height: 360,
    fps: 30,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [],
    tracks: [],
    ...extra,
  };
}

function clipDoc(clip: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  return baseDoc({
    ...extra,
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [{ id: 'clp_a', assetId: null, start: 0, duration: 4, particles: {}, ...clip }],
      },
    ],
  });
}

function layer(patch: Partial<ParticleLayer> = {}): ParticleLayer {
  return { ...ParticleLayerSchema.parse({}), ...patch };
}

function countOpaque(raster: ParticleRaster): number {
  let n = 0;
  for (let i = 3; i < raster.data.length; i += 4) if (raster.data[i]! > 0) n += 1;
  return n;
}

function pixel(raster: ParticleRaster, x: number, y: number): number[] {
  const o = (y * raster.width + x) * 4;
  return [raster.data[o]!, raster.data[o + 1]!, raster.data[o + 2]!, raster.data[o + 3]!];
}

describe('particle layer schema (A35)', () => {
  it('defaults a particle layer to dust with seed 1 and refuses out-of-range fields', () => {
    expect(ParticleLayerSchema.parse({})).toEqual({ preset: 'dust', seed: 1 });
    expect(PARTICLE_PRESETS).toEqual(['dust', 'sparks', 'snow', 'confetti', 'smoke', 'trail', 'crowd', 'bokeh', 'light-leak', 'streak']);
    expect(PARTICLE_SHAPES).toEqual(['circle', 'square', 'spark', 'snowflake', 'confetti', 'smoke', 'bokeh', 'streak']);
    expect(PARTICLE_BLENDS).toEqual(['normal', 'add', 'screen']);
    expect(PARTICLE_FADES).toEqual(['none', 'in', 'out', 'both']);
    expect(ParticleLayerSchema.safeParse({ preset: 'fire' }).success).toBe(false);
    expect(ParticleLayerSchema.safeParse({ count: 0 }).success).toBe(false);
    expect(ParticleLayerSchema.safeParse({ count: PARTICLE_COUNT_MAX + 1 }).success).toBe(false);
    expect(ParticleLayerSchema.safeParse({ count: 2.5 }).success).toBe(false);
    expect(ParticleLayerSchema.safeParse({ seed: -1 }).success).toBe(false);
    expect(ParticleLayerSchema.safeParse({ seed: 1000000 }).success).toBe(false);
    expect(ParticleLayerSchema.safeParse({ direction: 200 }).success).toBe(false);
    expect(ParticleLayerSchema.safeParse({ spread: 400 }).success).toBe(false);
    expect(ParticleLayerSchema.safeParse({ speed: 5 }).success).toBe(false);
    expect(ParticleLayerSchema.safeParse({ gravity: -5 }).success).toBe(false);
    expect(ParticleLayerSchema.safeParse({ wind: 5 }).success).toBe(false);
    expect(ParticleLayerSchema.safeParse({ turbulence: 3 }).success).toBe(false);
    expect(ParticleLayerSchema.safeParse({ lifetime: 0.05 }).success).toBe(false);
    expect(ParticleLayerSchema.safeParse({ lifetime: 31 }).success).toBe(false);
    expect(ParticleLayerSchema.safeParse({ size: 0.0005 }).success).toBe(false);
    expect(ParticleLayerSchema.safeParse({ size: 0.5 }).success).toBe(false);
    expect(ParticleLayerSchema.safeParse({ sizeVariance: 2 }).success).toBe(false);
    expect(ParticleLayerSchema.safeParse({ opacity: 2 }).success).toBe(false);
    expect(ParticleLayerSchema.safeParse({ color: 'red' }).success).toBe(false);
    expect(ParticleLayerSchema.safeParse({ color2: '#12345' }).success).toBe(false);
    expect(ParticleLayerSchema.safeParse({ shape: 'star' }).success).toBe(false);
    expect(ParticleLayerSchema.safeParse({ blend: 'multiply' }).success).toBe(false);
    expect(ParticleLayerSchema.safeParse({ fade: 'left' }).success).toBe(false);
    expect(ParticleLayerSchema.safeParse({ trail: 2 }).success).toBe(false);
    expect(ParticleLayerSchema.safeParse({ emitter: { x: 2, y: 0.5, width: 0.1, height: 0.1 } }).success).toBe(false);
    expect(ParticleLayerSchema.safeParse({ emitter: { x: 0.5, y: 0.5, width: 0.1 } }).success).toBe(false);
    expect(ParticleLayerSchema.safeParse({ loop: 'yes' }).success).toBe(false);
    expect(ParticleLayerSchema.safeParse({ sprite: '' }).success).toBe(false);
    expect(ParticleLayerSchema.safeParse({ sprite: 4 }).success).toBe(false);
    expect(ParticleLayerSchema.safeParse({ unknown: 1 }).success).toBe(false);
  });

  it('resolves every preset to a complete layer and lets overrides win', () => {
    for (const preset of PARTICLE_PRESETS) {
      const resolved = resolveParticleLayer({ preset, seed: 7 });
      expect(resolved.preset).toBe(preset);
      expect(resolved.seed).toBe(7);
      expect(resolved.count).toBeGreaterThanOrEqual(1);
      expect(resolved.count).toBeLessThanOrEqual(PARTICLE_COUNT_MAX);
      expect(PARTICLE_SHAPES).toContain(resolved.shape);
      expect(PARTICLE_BLENDS).toContain(resolved.blend);
      expect(PARTICLE_FADES).toContain(resolved.fade);
      expect(resolved.color).toMatch(/^#[0-9a-f]{6}$/);
      expect(resolved.color2).toMatch(/^#[0-9a-f]{6}$/);
      expect(resolved.lifetime).toBeGreaterThan(0);
    }
    const snow = resolveParticleLayer({ preset: 'snow', seed: 3 });
    expect(snow.count).toBe(140);
    expect(snow.shape).toBe('snowflake');
    expect(snow.direction).toBe(90);
    expect(snow.loop).toBe(true);
    expect(snow.color).toBe('#ffffff');
    const custom = resolveParticleLayer({ preset: 'snow', seed: 3, count: 10, color: '#FF0000', loop: false, shape: 'square' });
    expect(custom.count).toBe(10);
    expect(custom.color).toBe('#ff0000');
    expect(custom.loop).toBe(false);
    expect(custom.shape).toBe('square');
    expect(custom.direction).toBe(90);
    const confetti = resolveParticleLayer({ preset: 'confetti', seed: 1 });
    expect(confetti.loop).toBe(false);
    expect(confetti.shape).toBe('confetti');
    const sparks = resolveParticleLayer({ preset: 'sparks', seed: 1 });
    expect(sparks.blend).toBe('add');
    expect(sparks.trail).toBeGreaterThan(0);
    expect(resolveParticleLayer({ preset: 'confetti', seed: 1 }).sprite).toBeNull();
    expect(resolveParticleLayer({ preset: 'confetti', seed: 1, sprite: 'ast_bill' }).sprite).toBe('ast_bill');
  });

  it('validates sprite references against the project assets', () => {
    const assets = [
      { id: 'ast_bill', kind: 'image', width: 1200, height: 505 },
      { id: 'ast_video', kind: 'video', width: 320, height: 180 },
      { id: 'ast_nodims', kind: 'image', width: null, height: null },
    ];
    expect(particleSpriteProblem({ sprite: null }, assets)).toBeNull();
    expect(particleSpriteProblem({}, assets)).toBeNull();
    expect(particleSpriteProblem({ sprite: 'ast_bill' }, assets)).toBeNull();
    expect(particleSpriteProblem({ sprite: 'ast_missing' }, assets)).toContain('not in this project');
    expect(particleSpriteProblem({ sprite: 'ast_video' }, assets)).toContain('image asset');
    expect(particleSpriteProblem({ sprite: 'ast_nodims' }, assets)).toContain('no picture dimensions');
  });

  it('knows when a particle layer is static', () => {
    const still = layer({ speed: 0, gravity: 0, wind: 0, turbulence: 0, fade: 'none' });
    expect(particleLayerIsStatic(still)).toBe(true);
    expect(particleLayerIsStatic(layer())).toBe(false);
    expect(particleLayerIsStatic(layer({ speed: 0, gravity: 0, wind: 0, turbulence: 0 }))).toBe(false);
    expect(particleLayerIsStatic(layer({ fade: 'none' }))).toBe(false);
  });
});

describe('particle simulation (A35)', () => {
  it('seeds the same particles for the same seed and different ones for another seed', () => {
    const r = resolveParticleLayer({ preset: 'sparks', seed: 11 });
    const a = particleSeeds(r, 16 / 9);
    const b = particleSeeds(r, 16 / 9);
    const c = particleSeeds(resolveParticleLayer({ preset: 'sparks', seed: 12 }), 16 / 9);
    expect(a).toHaveLength(r.count);
    expect(a).toEqual(b);
    expect(a[0]).not.toEqual(c[0]);
    for (const seed of a) {
      expect(seed.ox).toBeGreaterThanOrEqual((r.emitter.x - r.emitter.width / 2) * (16 / 9) - 1e-9);
      expect(seed.ox).toBeLessThanOrEqual((r.emitter.x + r.emitter.width / 2) * (16 / 9) + 1e-9);
      expect(seed.oy).toBeGreaterThanOrEqual(r.emitter.y - r.emitter.height / 2 - 1e-9);
      expect(seed.oy).toBeLessThanOrEqual(r.emitter.y + r.emitter.height / 2 + 1e-9);
      expect(seed.size).toBeGreaterThan(0);
      expect(seed.vy).toBeLessThan(0);
    }
  });

  it('wraps ages for looping layers and drops them outside the lifetime for one-shot layers', () => {
    const loop = resolveParticleLayer({ preset: 'dust', seed: 1, lifetime: 4 });
    const seed = particleSeeds(loop, 16 / 9)[0]!;
    expect(particleAge(seed, loop, 0)).toBe(0);
    expect(particleAge(seed, loop, 5)).toBeCloseTo(1, 9);
    expect(particleAge(seed, loop, 9)).toBeCloseTo(1, 9);
    const once = resolveParticleLayer({ preset: 'confetti', seed: 1, lifetime: 4, loop: false });
    const burst = particleSeeds(once, 16 / 9);
    expect(particleAge(burst[0]!, once, 0)).toBe(0);
    expect(particleAge(burst[0]!, once, 4)).toBeNull();
    expect(particleAge(burst[0]!, once, -0.1)).toBeNull();
    expect(particleAge(burst[burst.length - 1]!, once, 0)).toBeNull();
  });

  it('moves particles ballistically with gravity, wind and turbulence', () => {
    const r = resolveParticleLayer({
      preset: 'dust',
      seed: 1,
      speed: 0,
      gravity: 1,
      wind: 0,
      turbulence: 0,
      emitter: { x: 0.5, y: 0.5, width: 0, height: 0 },
    });
    const seed = particleSeeds(r, 16 / 9)[0]!;
    expect(seed.ox).toBeCloseTo(0.5 * (16 / 9), 9);
    expect(seed.oy).toBeCloseTo(0.5, 9);
    const at2 = particlePosition(seed, r, 2);
    expect(at2.x).toBeCloseTo(seed.ox, 9);
    expect(at2.y).toBeCloseTo(0.5 + 2, 9);
    const windy = resolveParticleLayer({ ...r, gravity: 0, wind: 2 });
    const drifted = particlePosition(seed, windy, 2);
    expect(drifted.x).toBeCloseTo(seed.ox + 4, 9);
    expect(drifted.y).toBeCloseTo(0.5, 9);
    const turbulent = resolveParticleLayer({ ...r, gravity: 0, turbulence: 0.5 });
    const wandered = particlePosition(seed, turbulent, 1);
    expect(Math.abs(wandered.x - seed.ox)).toBeLessThanOrEqual(0.5 + 1e-9);
    expect(Math.abs(wandered.y - 0.5)).toBeLessThanOrEqual(0.5 + 1e-9);
  });

  it('fades in, out, both or not at all over the lifetime', () => {
    const none = resolveParticleLayer({ preset: 'dust', seed: 1, fade: 'none' });
    expect(particleFade(none, 0)).toBe(1);
    expect(particleFade(none, 0.5)).toBe(1);
    expect(particleFade(none, 1)).toBe(1);
    const both = resolveParticleLayer({ preset: 'dust', seed: 1, fade: 'both' });
    expect(particleFade(both, 0)).toBe(0);
    expect(particleFade(both, 0.1)).toBeCloseTo(0.5, 9);
    expect(particleFade(both, 0.5)).toBe(1);
    expect(particleFade(both, 0.9)).toBeCloseTo(0.5, 9);
    expect(particleFade(both, 1)).toBe(0);
    const fadeIn = resolveParticleLayer({ preset: 'dust', seed: 1, fade: 'in' });
    expect(particleFade(fadeIn, 0)).toBe(0);
    expect(particleFade(fadeIn, 0.5)).toBe(1);
    expect(particleFade(fadeIn, 1)).toBe(1);
    const fadeOut = resolveParticleLayer({ preset: 'dust', seed: 1, fade: 'out' });
    expect(particleFade(fadeOut, 0)).toBe(1);
    expect(particleFade(fadeOut, 0.5)).toBe(1);
    expect(particleFade(fadeOut, 1)).toBe(0);
  });
});

describe('particle rasteriser (A35)', () => {
  const W = 160;
  const H = 90;

  it('draws the same pixels for the same seed and different pixels for another seed', () => {
    const a = rasterizeParticleLayer({ preset: 'sparks', seed: 4 }, 0.4, W, H);
    const b = rasterizeParticleLayer({ preset: 'sparks', seed: 4 }, 0.4, W, H);
    const c = rasterizeParticleLayer({ preset: 'sparks', seed: 5 }, 0.4, W, H);
    expect(a.data).toEqual(b.data);
    expect(countOpaque(a)).toBeGreaterThan(0);
    expect(a.data).not.toEqual(c.data);
    expect(a.width).toBe(W);
    expect(a.height).toBe(H);
  });

  it('emits a single burst for one-shot layers and loops forever for looping ones', () => {
    const burst = { preset: 'confetti' as const, seed: 2, count: 30, lifetime: 1, loop: false };
    expect(countOpaque(rasterizeParticleLayer(burst, 0.3, W, H))).toBeGreaterThan(0);
    expect(countOpaque(rasterizeParticleLayer(burst, 5, W, H))).toBe(0);
    const loop = { preset: 'sparks' as const, seed: 2, count: 30, lifetime: 1, loop: true };
    const first = rasterizeParticleLayer(loop, 0.3, W, H);
    const later = rasterizeParticleLayer(loop, 1.3, W, H);
    expect(first.data).toEqual(later.data);
  });

  it('draws a static layer identically at any time', () => {
    const still = layer({
      preset: 'dust',
      seed: 9,
      count: 12,
      speed: 0,
      gravity: 0,
      wind: 0,
      turbulence: 0,
      fade: 'none',
      lifetime: 4,
      loop: true,
    });
    expect(particleLayerIsStatic(still)).toBe(true);
    const t0 = rasterizeParticleLayer(still, 0, W, H);
    const t2 = rasterizeParticleLayer(still, 2, W, H);
    expect(countOpaque(t0)).toBeGreaterThan(0);
    expect(t0.data).toEqual(t2.data);
  });

  it('draws every shape and softens smoke', () => {
    for (const shape of PARTICLE_SHAPES) {
      const raster = rasterizeParticleLayer(
        {
          preset: 'dust',
          seed: 1,
          count: 6,
          shape,
          speed: 0,
          gravity: 0,
          wind: 0,
          turbulence: 0,
          fade: 'none',
          size: 0.05,
          color: '#ffffff',
          color2: '#ffffff',
          opacity: 1,
          blend: 'normal',
          emitter: { x: 0.5, y: 0.5, width: 0.3, height: 0.3 },
        },
        0,
        W,
        H,
      );
      expect(countOpaque(raster), shape).toBeGreaterThan(0);
      if (shape === 'smoke') {
        let partial = 0;
        for (let i = 3; i < raster.data.length; i += 4) if (raster.data[i]! > 0 && raster.data[i]! < 255) partial += 1;
        expect(partial).toBeGreaterThan(0);
      }
    }
  });

  it('draws custom sprite artwork with its own colours and alpha', () => {
    const data = new Uint8ClampedArray(4 * 4 * 4);
    for (let y = 1; y <= 2; y += 1) {
      for (let x = 1; x <= 2; x += 1) {
        const o = (y * 4 + x) * 4;
        data[o] = 255;
        data[o + 1] = 0;
        data[o + 2] = 0;
        data[o + 3] = 255;
      }
    }
    const sprite: ParticleSprite = { width: 4, height: 4, data };
    const layer: ParticleLayer = {
      preset: 'dust',
      seed: 1,
      count: 1,
      sprite: 'ast_bill',
      speed: 0,
      gravity: 0,
      wind: 0,
      turbulence: 0,
      fade: 'none',
      size: 0.2,
      opacity: 1,
      blend: 'normal',
      color: '#00ff00',
      color2: '#00ff00',
      emitter: { x: 0.5, y: 0.5, width: 0, height: 0 },
      lifetime: 4,
      loop: true,
    };
    const raster = rasterizeParticleLayer(layer, 0, 100, 100, sprite);
    expect(pixel(raster, 50, 50)).toEqual([255, 0, 0, 255]);
    const fallback = rasterizeParticleLayer(layer, 0, 100, 100);
    expect(pixel(fallback, 50, 50)).toEqual([0, 255, 0, 255]);
  });

  it('mixes overlapping particles differently for normal, add and screen', () => {
    const base = {
      preset: 'dust' as const,
      seed: 1,
      count: 2,
      shape: 'circle' as const,
      speed: 0,
      gravity: 0,
      wind: 0,
      turbulence: 0,
      fade: 'none' as const,
      size: 0.08,
      color: '#808080',
      color2: '#808080',
      opacity: 0.5,
      lifetime: 10,
      loop: true,
      emitter: { x: 0.5, y: 0.5, width: 0, height: 0 },
    };
    const normal = rasterizeParticleLayer({ ...base, blend: 'normal' }, 0, W, H);
    const add = rasterizeParticleLayer({ ...base, blend: 'add' }, 0, W, H);
    const screen = rasterizeParticleLayer({ ...base, blend: 'screen' }, 0, W, H);
    const centre = pixel(normal, W / 2, H / 2);
    expect(centre[3]).toBeGreaterThan(150);
    expect(centre[3]).toBeLessThan(230);
    expect(pixel(add, W / 2, H / 2)[3]).toBe(255);
    expect(pixel(screen, W / 2, H / 2)[3]).toBe(centre[3]);
    expect(pixel(screen, W / 2, H / 2)[0]).toBeGreaterThan(centre[0]!);
    expect(pixel(screen, W / 2, H / 2)[3]).toBeLessThan(255);
  });

  it('draws fading trail ghosts behind moving particles', () => {
    const moving = {
      preset: 'trail' as const,
      seed: 3,
      count: 10,
      lifetime: 2,
      speed: 0.6,
      gravity: 0,
      wind: 0,
      turbulence: 0,
      fade: 'none' as const,
      size: 0.02,
      opacity: 1,
      blend: 'normal' as const,
      loop: true,
    };
    const plain = rasterizeParticleLayer({ ...moving, trail: 0 }, 1, W, H);
    const trailed = rasterizeParticleLayer({ ...moving, trail: 0.8 }, 1, W, H);
    expect(countOpaque(plain)).toBeGreaterThan(0);
    expect(countOpaque(trailed)).toBeGreaterThan(countOpaque(plain));
  });

  it('returns an empty raster for a zero canvas', () => {
    const zero = rasterizeParticleLayer({ preset: 'dust' }, 1, 0, 0);
    expect(zero.data.length).toBe(0);
    expect(zero.width).toBe(0);
  });
});

describe('particle clip schema (A35)', () => {
  it('accepts a particle clip with no asset and defaults the layer', () => {
    const project = parseProject(clipDoc());
    const clip = project.tracks[0]!.clips[0]!;
    expect(clip.particles).not.toBeNull();
    expect(clip.particles!.preset).toBe('dust');
    expect(clip.particles!.seed).toBe(1);
    expect(clip.assetId).toBeNull();
    expect(clip.model).toBeNull();
    expect(clip.shape).toBeNull();
  });

  it('accepts a preset with overrides', () => {
    const project = parseProject(clipDoc({ particles: { preset: 'snow', count: 40, seed: 12, color: '#AABBCC' } }));
    const clip = project.tracks[0]!.clips[0]!;
    expect(clip.particles).toEqual({ preset: 'snow', count: 40, seed: 12, color: '#aabbcc' });
  });

  it('accepts a sprite image asset and refuses a missing or non-image sprite asset', () => {
    const image = { id: 'ast_bill', kind: 'image', path: 'assets/bill.png', duration: null, width: 1200, height: 505 };
    const project = parseProject(clipDoc({ particles: { preset: 'confetti', sprite: 'ast_bill' } }, { assets: [image] }));
    expect(project.tracks[0]!.clips[0]!.particles).toEqual({ preset: 'confetti', seed: 1, sprite: 'ast_bill' });
    expect(() => parseProject(clipDoc({ particles: { preset: 'confetti', sprite: 'ast_missing' } }))).toThrow(/not in this project/i);
    const video = { id: 'ast_v', kind: 'video', path: 'assets/v.mp4', duration: 4, width: 640, height: 360 };
    expect(() =>
      parseProject(clipDoc({ particles: { preset: 'confetti', sprite: 'ast_v' } }, { assets: [video] })),
    ).toThrow(/image asset/i);
  });

  it('refuses a particle layer with an asset, composition, text, shape or model, or on an audio track', () => {
    expect(() =>
      parseProject(
        baseDoc({
          assets: [{ id: 'ast_v1', kind: 'video', path: 'assets/ast_v1.mp4', duration: 4, width: 640, height: 360 }],
          tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_v1', start: 0, duration: 4, particles: {} }] }],
        }),
      ),
    ).toThrow(/particle layer draws its own particles; it has no media asset/i);
    expect(() =>
      parseProject(
        baseDoc({
          compositions: [{ id: 'cmp_1', name: 'Comp', tracks: [] }],
          tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_a', compId: 'cmp_1', start: 0, duration: 2, particles: {} }] }],
        }),
      ),
    ).toThrow(/composition clip has no particle layer/i);
    expect(() => parseProject(clipDoc({ text: { value: 'hi' } }))).toThrow(/either a text layer or a particle layer/i);
    expect(() =>
      parseProject(clipDoc({ shape: { shapes: [{ kind: 'rect', center: { x: 0.5, y: 0.5 }, size: { w: 0.2, h: 0.2 } }] } })),
    ).toThrow(/either a shape layer or a particle layer/i);
    expect(() =>
      parseProject(
        baseDoc({
          assets: [{ id: 'ast_m1', kind: 'model', path: 'assets/ast_m1.obj', duration: null, width: null, height: null }],
          tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_m1', start: 0, duration: 4, model: {}, particles: {} }] }],
        }),
      ),
    ).toThrow(/either a model layer or a particle layer/i);
    expect(() =>
      parseProject(
        baseDoc({
          tracks: [{ id: 'trk_a1', kind: 'audio', clips: [{ id: 'clp_a', assetId: null, start: 0, duration: 4, particles: {} }] }],
        }),
      ),
    ).toThrow(/particle layer and can only sit on a video track/i);
  });

  it('refuses particle layers on adjustment layers, null objects and composition clips', () => {
    expect(() => parseProject(clipDoc({ adjustment: true }))).toThrow(/adjustment layer has no particles/i);
    expect(() => parseProject(clipDoc({ nullObject: true }))).toThrow(/null object has no particles/i);
    expect(() =>
      parseProject(
        baseDoc({
          compositions: [{ id: 'cmp_1', name: 'Comp', tracks: [] }],
          tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_a', compId: 'cmp_1', start: 0, duration: 2, particles: {} }] }],
        }),
      ),
    ).toThrow(/composition clip has no particle layer/i);
  });

  it('refuses media-only fields on a particle layer', () => {
    expect(() => parseProject(clipDoc({ in: 1 }))).toThrow(/in stays 0/i);
    expect(() => parseProject(clipDoc({ speed: 2 }))).toThrow(/speed stays 1/i);
    expect(() => parseProject(clipDoc({ volume: 0.5 }))).toThrow(/sound controls are for media clips/i);
    expect(() => parseProject(clipDoc({ pitch: 2 }))).toThrow(/sound controls are for media clips/i);
    expect(() => parseProject(clipDoc({ duck: { by: 'trk_a1' } }))).toThrow(/sound controls are for media clips/i);
    expect(() => parseProject(clipDoc({ audioFadeIn: 1 }))).toThrow(/sound fades are for media clips/i);
    expect(() => parseProject(clipDoc({ eq: { low: 3 } }))).toThrow(/sound controls are for media clips/i);
  });
});

describe('bokeh, light-leak and streak particle presets (BP9)', () => {
  const W = 200;
  const H = 100;

  it('resolves the bokeh preset to soft, animated additive orbs', () => {
    const resolved = resolveParticleLayer({ preset: 'bokeh', seed: 2 });
    expect(resolved.shape).toBe('bokeh');
    expect(resolved.blend).toBe('add');
    expect(resolved.count).toBeGreaterThanOrEqual(20);
    expect(resolved.size).toBeGreaterThan(0.04);
    const a = rasterizeParticleLayer({ preset: 'bokeh', seed: 2 }, 0.5, W, H);
    const b = rasterizeParticleLayer({ preset: 'bokeh', seed: 2 }, 2.5, W, H);
    expect(countOpaque(a)).toBeGreaterThan(0);
    expect(a.data).not.toEqual(b.data);
    let partial = 0;
    for (let i = 3; i < a.data.length; i += 4) if (a.data[i]! > 0 && a.data[i]! < 255) partial += 1;
    expect(partial).toBeGreaterThan(100);
    expect(particleLayerIsStatic({ preset: 'bokeh', seed: 2 })).toBe(false);
  });

  it('resolves the light-leak preset to a warm glow hugging the left edge', () => {
    const resolved = resolveParticleLayer({ preset: 'light-leak', seed: 3 });
    expect(resolved.shape).toBe('smoke');
    expect(resolved.blend).toBe('screen');
    expect(resolved.emitter.x).toBeLessThan(0.1);
    const raster = rasterizeParticleLayer({ preset: 'light-leak', seed: 3 }, 1, W, H);
    const left = countOpaque({ ...raster, data: cropColumns(raster, 0, 66) });
    const right = countOpaque({ ...raster, data: cropColumns(raster, 134, 200) });
    expect(left).toBeGreaterThan(0);
    expect(left).toBeGreaterThan(right * 2);
    let warm = 0;
    let maxR = 0;
    for (let i = 0; i < raster.data.length; i += 4) {
      if (raster.data[i + 3]! === 0) continue;
      if (raster.data[i]! > raster.data[i + 1]! && raster.data[i + 1]! > raster.data[i + 2]!) warm += 1;
      maxR = Math.max(maxR, raster.data[i]!);
    }
    expect(warm).toBeGreaterThan(0);
    expect(maxR).toBeGreaterThan(120);
    const later = rasterizeParticleLayer({ preset: 'light-leak', seed: 3 }, 2, W, H);
    expect(raster.data).not.toEqual(later.data);
  });

  it('resolves the streak preset to a static horizontal anamorphic streak', () => {
    const resolved = resolveParticleLayer({ preset: 'streak', seed: 1 });
    expect(resolved.shape).toBe('streak');
    expect(resolved.blend).toBe('add');
    expect(resolved.count).toBe(1);
    expect(particleLayerIsStatic({ preset: 'streak', seed: 1 })).toBe(true);
    const raster = rasterizeParticleLayer({ preset: 'streak', seed: 1 }, 0, W, H);
    const later = rasterizeParticleLayer({ preset: 'streak', seed: 1 }, 2, W, H);
    expect(raster.data).toEqual(later.data);
    expect(pixel(raster, 100, 50)).toEqual([255, 255, 255, 255]);
    expect(pixel(raster, 100, 0)[3]).toBe(0);
    expect(pixel(raster, 2, 50)[3]).toBe(0);
    let row = 0;
    for (let x = 0; x < W; x += 1) if (pixel(raster, x, 50)[3]! > 8) row += 1;
    let column = 0;
    for (let y = 0; y < H; y += 1) if (pixel(raster, 100, y)[3]! > 8) column += 1;
    expect(row).toBeGreaterThan(W * 0.5);
    expect(row).toBeGreaterThan(column * 5);
  });
});

function cropColumns(raster: ParticleRaster, from: number, to: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray((to - from) * raster.height * 4);
  for (let y = 0; y < raster.height; y += 1) {
    const src = (y * raster.width + from) * 4;
    out.set(raster.data.subarray(src, src + (to - from) * 4), y * (to - from) * 4);
  }
  return out;
}
