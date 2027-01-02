import { z } from 'zod';
import { HexColourSchema, parseHex } from './selective.js';

/**
 * Particle layers (A35): a procedural picture layer drawn from a deterministic seeded particle
 * system — dust, sparks, snow, confetti, smoke, trails, crowds, bokeh orbs, light leaks or anamorphic streaks — with an emitter, direction,
 * spread, speed, gravity, wind, turbulence, lifetime, size, colours, shape, blend, fade, trail and
 * loop. Geometry and the pure-JS rasteriser live here so the Studio stage and the renderer draw
 * the same pixels; the renderer feeds the rasterised frames to ffmpeg as an image sequence (like
 * shape and model layers) and the stage paints the same raster on a canvas.
 *
 * Positions are in height units: y 0..1 down the canvas, x 0..aspect across it, so physics is
 * uniform on any aspect. A layer names a preset and may override any field; omitted fields fall
 * back to the preset's value.
 */
export const PARTICLE_PRESETS = ['dust', 'sparks', 'snow', 'confetti', 'smoke', 'trail', 'crowd', 'bokeh', 'light-leak', 'streak'] as const;

export type ParticlePreset = (typeof PARTICLE_PRESETS)[number];

export const PARTICLE_SHAPES = ['circle', 'square', 'spark', 'snowflake', 'confetti', 'smoke', 'bokeh', 'streak'] as const;

export type ParticleShape = (typeof PARTICLE_SHAPES)[number];

export const PARTICLE_BLENDS = ['normal', 'add', 'screen'] as const;

export type ParticleBlend = (typeof PARTICLE_BLENDS)[number];

export const PARTICLE_FADES = ['none', 'in', 'out', 'both'] as const;

export type ParticleFade = (typeof PARTICLE_FADES)[number];

/** At most this many particles in one system. */
export const PARTICLE_COUNT_MAX = 400;

export const ParticleEmitterSchema = z
  .object({
    x: z.number().finite().min(0).max(1).describe('Emitter centre across the canvas, 0 (left) to 1 (right).'),
    y: z.number().finite().min(0).max(1).describe('Emitter centre down the canvas, 0 (top) to 1 (bottom).'),
    width: z.number().finite().min(0).max(1).describe('Emitter width as a fraction of the canvas width.'),
    height: z.number().finite().min(0).max(1).describe('Emitter height as a fraction of the canvas height.'),
  })
  .strict();

export type ParticleEmitter = z.infer<typeof ParticleEmitterSchema>;

export const ParticleLayerSchema = z
  .object({
    preset: z.enum(PARTICLE_PRESETS).default('dust').describe('Built-in look; any field left out falls back to the preset.'),
    count: z.number().int().min(1).max(PARTICLE_COUNT_MAX).optional().describe('Particles in the system (1..400).'),
    seed: z.number().int().min(0).max(999999).default(1).describe('Random seed; the same seed draws the same particles every time.'),
    emitter: ParticleEmitterSchema.optional().describe('Where particles are born, in canvas fractions.'),
    direction: z.number().finite().min(-180).max(180).optional().describe('Emission direction in degrees: 0 right, 90 down, -90 up.'),
    spread: z.number().finite().min(0).max(360).optional().describe('Cone width around the direction in degrees.'),
    speed: z.number().finite().min(0).max(4).optional().describe('Initial speed in canvas heights per second.'),
    gravity: z
      .number()
      .finite()
      .min(-4)
      .max(4)
      .optional()
      .describe('Downward acceleration in canvas heights per second squared (negative floats up).'),
    wind: z.number().finite().min(-4).max(4).optional().describe('Horizontal acceleration in canvas heights per second squared.'),
    turbulence: z.number().finite().min(0).max(2).optional().describe('Wander strength in canvas heights.'),
    lifetime: z.number().finite().min(0.1).max(30).optional().describe('Seconds each particle lives.'),
    size: z.number().finite().min(0.001).max(0.3).optional().describe('Particle radius as a fraction of the canvas height.'),
    sizeVariance: z.number().finite().min(0).max(1).optional().describe('Random size spread 0..1 around size.'),
    color: HexColourSchema.optional().describe('First colour as #rrggbb.'),
    color2: HexColourSchema.optional().describe('Second colour as #rrggbb; each particle picks a blend of the two.'),
    opacity: z.number().finite().min(0).max(1).optional().describe('Overall opacity 0..1.'),
    shape: z.enum(PARTICLE_SHAPES).optional().describe('Particle shape: circle, square, spark, snowflake, confetti, smoke, bokeh or streak.'),
    sprite: z
      .string()
      .min(1)
      .nullable()
      .optional()
      .describe('Project image asset id whose artwork each particle draws instead of the built-in shape; null uses the shape.'),
    blend: z.enum(PARTICLE_BLENDS).optional().describe('How particles mix: normal, add or screen.'),
    fade: z.enum(PARTICLE_FADES).optional().describe('Fade in, out, both or none over the particle lifetime.'),
    trail: z.number().finite().min(0).max(1).optional().describe('Trail length as a fraction of the lifetime (0 = no trail).'),
    loop: z.boolean().optional().describe('Respawn particles forever (true) or emit one burst (false).'),
  })
  .strict();

export type ParticleLayer = z.infer<typeof ParticleLayerSchema>;

export type ResolvedParticleLayer = {
  preset: ParticlePreset;
  count: number;
  seed: number;
  emitter: ParticleEmitter;
  direction: number;
  spread: number;
  speed: number;
  gravity: number;
  wind: number;
  turbulence: number;
  lifetime: number;
  size: number;
  sizeVariance: number;
  color: string;
  color2: string;
  opacity: number;
  shape: ParticleShape;
  sprite: string | null;
  blend: ParticleBlend;
  fade: ParticleFade;
  trail: number;
  loop: boolean;
};

type PresetValues = Omit<ResolvedParticleLayer, 'preset' | 'seed' | 'sprite'>;

const PRESET_DEFAULTS: Record<ParticlePreset, PresetValues> = {
  dust: {
    count: 60,
    emitter: { x: 0.5, y: 0.5, width: 1, height: 1 },
    direction: -90,
    spread: 180,
    speed: 0.04,
    gravity: -0.01,
    wind: 0,
    turbulence: 0.3,
    lifetime: 6,
    size: 0.006,
    sizeVariance: 0.5,
    color: '#fff4d6',
    color2: '#ffffff',
    opacity: 0.8,
    shape: 'circle',
    blend: 'screen',
    fade: 'both',
    trail: 0,
    loop: true,
  },
  sparks: {
    count: 120,
    emitter: { x: 0.5, y: 0.95, width: 0.1, height: 0.05 },
    direction: -90,
    spread: 60,
    speed: 0.9,
    gravity: 0.8,
    wind: 0,
    turbulence: 0.1,
    lifetime: 1.2,
    size: 0.006,
    sizeVariance: 0.5,
    color: '#ffd27a',
    color2: '#ff7a2a',
    opacity: 1,
    shape: 'spark',
    blend: 'add',
    fade: 'out',
    trail: 0.3,
    loop: true,
  },
  snow: {
    count: 140,
    emitter: { x: 0.5, y: 0.02, width: 1, height: 0.02 },
    direction: 90,
    spread: 30,
    speed: 0.12,
    gravity: 0.02,
    wind: 0.03,
    turbulence: 0.15,
    lifetime: 8,
    size: 0.008,
    sizeVariance: 0.5,
    color: '#ffffff',
    color2: '#e8f4ff',
    opacity: 0.95,
    shape: 'snowflake',
    blend: 'normal',
    fade: 'both',
    trail: 0,
    loop: true,
  },
  confetti: {
    count: 160,
    emitter: { x: 0.5, y: 0.05, width: 0.8, height: 0.05 },
    direction: 90,
    spread: 70,
    speed: 0.5,
    gravity: 0.45,
    wind: 0,
    turbulence: 0.2,
    lifetime: 3,
    size: 0.012,
    sizeVariance: 0.5,
    color: '#ff4d6d',
    color2: '#4da3ff',
    opacity: 1,
    shape: 'confetti',
    blend: 'normal',
    fade: 'out',
    trail: 0,
    loop: false,
  },
  smoke: {
    count: 50,
    emitter: { x: 0.5, y: 0.9, width: 0.15, height: 0.05 },
    direction: -90,
    spread: 40,
    speed: 0.18,
    gravity: -0.03,
    wind: 0.02,
    turbulence: 0.25,
    lifetime: 5,
    size: 0.05,
    sizeVariance: 0.5,
    color: '#c8c8c8',
    color2: '#ffffff',
    opacity: 0.6,
    shape: 'smoke',
    blend: 'screen',
    fade: 'both',
    trail: 0,
    loop: true,
  },
  trail: {
    count: 80,
    emitter: { x: 0.5, y: 0.5, width: 0.05, height: 0.05 },
    direction: 0,
    spread: 360,
    speed: 0.35,
    gravity: 0,
    wind: 0,
    turbulence: 0.2,
    lifetime: 2.5,
    size: 0.008,
    sizeVariance: 0.5,
    color: '#7af0ff',
    color2: '#ffffff',
    opacity: 1,
    shape: 'circle',
    blend: 'add',
    fade: 'out',
    trail: 0.6,
    loop: true,
  },
  crowd: {
    count: 200,
    emitter: { x: 0.5, y: 0.95, width: 1, height: 0.05 },
    direction: -90,
    spread: 20,
    speed: 0.06,
    gravity: 0,
    wind: 0,
    turbulence: 0.05,
    lifetime: 4,
    size: 0.02,
    sizeVariance: 0.5,
    color: '#303030',
    color2: '#606060',
    opacity: 1,
    shape: 'circle',
    blend: 'normal',
    fade: 'both',
    trail: 0,
    loop: true,
  },
  bokeh: {
    count: 28,
    emitter: { x: 0.5, y: 0.5, width: 1, height: 1 },
    direction: -20,
    spread: 360,
    speed: 0.035,
    gravity: -0.006,
    wind: 0,
    turbulence: 0.25,
    lifetime: 7,
    size: 0.075,
    sizeVariance: 0.55,
    color: '#ffe6bf',
    color2: '#fff8e8',
    opacity: 0.55,
    shape: 'bokeh',
    blend: 'add',
    fade: 'both',
    trail: 0,
    loop: true,
  },
  'light-leak': {
    count: 16,
    emitter: { x: 0.03, y: 0.5, width: 0.06, height: 1 },
    direction: 0,
    spread: 24,
    speed: 0.035,
    gravity: -0.008,
    wind: 0,
    turbulence: 0.06,
    lifetime: 8,
    size: 0.32,
    sizeVariance: 0.4,
    color: '#ffb36b',
    color2: '#ffe2b0',
    opacity: 0.3,
    shape: 'smoke',
    blend: 'screen',
    fade: 'both',
    trail: 0,
    loop: true,
  },
  streak: {
    count: 1,
    emitter: { x: 0.5, y: 0.5, width: 0, height: 0 },
    direction: 0,
    spread: 0,
    speed: 0,
    gravity: 0,
    wind: 0,
    turbulence: 0,
    lifetime: 4,
    size: 0.2,
    sizeVariance: 0,
    color: '#ffffff',
    color2: '#ffffff',
    opacity: 1,
    shape: 'streak',
    blend: 'add',
    fade: 'none',
    trail: 0,
    loop: true,
  },
};

/** Fill every omitted field from the layer's preset. */
export function resolveParticleLayer(layer: ParticleLayer): ResolvedParticleLayer {
  const base = PRESET_DEFAULTS[layer.preset];
  return {
    preset: layer.preset,
    seed: layer.seed,
    count: layer.count ?? base.count,
    emitter: layer.emitter ?? base.emitter,
    direction: layer.direction ?? base.direction,
    spread: layer.spread ?? base.spread,
    speed: layer.speed ?? base.speed,
    gravity: layer.gravity ?? base.gravity,
    wind: layer.wind ?? base.wind,
    turbulence: layer.turbulence ?? base.turbulence,
    lifetime: layer.lifetime ?? base.lifetime,
    size: layer.size ?? base.size,
    sizeVariance: layer.sizeVariance ?? base.sizeVariance,
    color: (layer.color ?? base.color).toLowerCase(),
    color2: (layer.color2 ?? base.color2).toLowerCase(),
    opacity: layer.opacity ?? base.opacity,
    shape: layer.shape ?? base.shape,
    sprite: layer.sprite ?? null,
    blend: layer.blend ?? base.blend,
    fade: layer.fade ?? base.fade,
    trail: layer.trail ?? base.trail,
    loop: layer.loop ?? base.loop,
  };
}

/** Check a particle layer's sprite reference against the project's assets; null when valid. */
export function particleSpriteProblem(
  layer: { sprite?: string | null },
  assets: ReadonlyArray<{ id: string; kind: string; width: number | null; height: number | null }>,
): string | null {
  const sprite = layer.sprite ?? null;
  if (sprite === null) return null;
  const asset = assets.find((candidate) => candidate.id === sprite);
  if (asset === undefined) return `Particle sprite asset ${sprite} is not in this project.`;
  if (asset.kind !== 'image') return `Particle sprite must reference an image asset; ${sprite} is ${asset.kind}.`;
  if (asset.width === null || asset.height === null || asset.width <= 0 || asset.height <= 0) {
    return `Particle sprite asset ${sprite} has no picture dimensions.`;
  }
  return null;
}

/** True when the layer draws the same pixels for the whole clip: no motion and no fade. */
export function particleLayerIsStatic(layer: ParticleLayer): boolean {
  const r = resolveParticleLayer(layer);
  return r.speed === 0 && r.gravity === 0 && r.wind === 0 && r.turbulence === 0 && r.fade === 'none';
}

/* --------------------------------------------------------------- simulation */

/** Mulberry32: a small deterministic PRNG so the same seed draws the same particles. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type ParticleSeed = {
  /** Origin in height units (x across the aspect, y down). */
  ox: number;
  oy: number;
  vx: number;
  vy: number;
  /** Radius in height units. */
  size: number;
  color: [number, number, number];
  spin: number;
  angle: number;
  phase: number;
  /** Birth offset within one lifetime, in seconds. */
  birth: number;
};

/** The deterministic per-particle constants for a resolved layer at a given aspect. */
export function particleSeeds(r: ResolvedParticleLayer, aspect: number): ParticleSeed[] {
  const rand = prng(r.seed * 7919 + 17);
  const [r1, g1, b1] = parseHex(r.color);
  const [r2, g2, b2] = parseHex(r.color2);
  const seeds: ParticleSeed[] = [];
  for (let i = 0; i < r.count; i += 1) {
    const ox = (r.emitter.x + (rand() - 0.5) * r.emitter.width) * aspect;
    const oy = r.emitter.y + (rand() - 0.5) * r.emitter.height;
    const angle = ((r.direction + (rand() - 0.5) * r.spread) * Math.PI) / 180;
    const speed = r.speed * (0.5 + rand());
    const size = r.size * (1 + r.sizeVariance * (rand() * 2 - 1));
    const mix = rand();
    const spin = (rand() * 2 - 1) * 6;
    const initial = rand() * Math.PI * 2;
    const phase = rand() * Math.PI * 2;
    const birth = (i / r.count) * r.lifetime;
    seeds.push({
      ox,
      oy,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      size,
      color: [r1 + (r2 - r1) * mix, g1 + (g2 - g1) * mix, b1 + (b2 - b1) * mix],
      spin,
      angle: initial,
      phase,
      birth,
    });
  }
  return seeds;
}

/** A particle's age at clip-local time `t`, or null when it is not alive then. */
export function particleAge(seed: ParticleSeed, r: ResolvedParticleLayer, t: number): number | null {
  const raw = t - seed.birth;
  if (r.loop) return ((raw % r.lifetime) + r.lifetime) % r.lifetime;
  if (raw < 0 || raw >= r.lifetime) return null;
  return raw;
}

/** Position (height units) of a particle at a given age. */
export function particlePosition(seed: ParticleSeed, r: ResolvedParticleLayer, age: number): { x: number; y: number } {
  return {
    x: seed.ox + seed.vx * age + 0.5 * r.wind * age * age + r.turbulence * Math.sin(seed.phase + age * 1.7),
    y: seed.oy + seed.vy * age + 0.5 * r.gravity * age * age + r.turbulence * Math.cos(seed.phase * 1.3 + age * 1.3),
  };
}

/** Opacity multiplier from the fade mode at normalised age u (0..1). */
export function particleFade(r: ResolvedParticleLayer, u: number): number {
  const fadeIn = Math.min(1, u / 0.2);
  const fadeOut = Math.min(1, (1 - u) / 0.2);
  if (r.fade === 'in') return fadeIn;
  if (r.fade === 'out') return fadeOut;
  if (r.fade === 'both') return Math.min(fadeIn, fadeOut);
  return 1;
}

/* --------------------------------------------------------------- rasteriser */

export type ParticleRaster = { data: Uint8ClampedArray; width: number; height: number };

/** Decoded straight-alpha RGBA artwork a particle layer draws when `sprite` names an image asset. */
export type ParticleSprite = { width: number; height: number; data: Uint8ClampedArray };

const TRAIL_GHOSTS = 4;

/**
 * Rasterise one frame of a particle layer to straight-alpha RGBA at `width` x `height`: every
 * particle is born at its staggered birth time, moves ballistically with gravity, wind and
 * turbulence, fades over its lifetime and is drawn as its shape (circle, square, spark,
 * snowflake, confetti, smoke, bokeh or streak) or its decoded sprite artwork with normal, add or screen
 * blending; `trail` adds fading ghosts along the path.
 */
export function rasterizeParticleLayer(
  layer: ParticleLayer,
  at: number,
  width: number,
  height: number,
  sprite: ParticleSprite | null = null,
): ParticleRaster {
  const out = new Uint8ClampedArray(width * height * 4);
  if (width <= 0 || height <= 0) return { data: out, width, height };
  const r = resolveParticleLayer(layer);
  const aspect = width / height;
  const seeds = particleSeeds(r, aspect);
  const acc = new Float32Array(width * height * 4);
  const blend = r.blend;

  const blendPixel = (index: number, cr: number, cg: number, cb: number, alpha: number): void => {
    if (alpha <= 0) return;
    const a = Math.min(1, alpha);
    const sr = (cr / 255) * a;
    const sg = (cg / 255) * a;
    const sb = (cb / 255) * a;
    const o = index * 4;
    if (blend === 'add') {
      acc[o] = Math.min(1, acc[o]! + sr);
      acc[o + 1] = Math.min(1, acc[o + 1]! + sg);
      acc[o + 2] = Math.min(1, acc[o + 2]! + sb);
      acc[o + 3] = Math.min(1, acc[o + 3]! + a);
    } else if (blend === 'screen') {
      acc[o] = acc[o]! + sr - acc[o]! * sr;
      acc[o + 1] = acc[o + 1]! + sg - acc[o + 1]! * sg;
      acc[o + 2] = acc[o + 2]! + sb - acc[o + 2]! * sb;
      acc[o + 3] = acc[o + 3]! + a - acc[o + 3]! * a;
    } else {
      const inv = 1 - a;
      acc[o] = sr + acc[o]! * inv;
      acc[o + 1] = sg + acc[o + 1]! * inv;
      acc[o + 2] = sb + acc[o + 2]! * inv;
      acc[o + 3] = a + acc[o + 3]! * inv;
    }
  };

  const drawDisc = (px: number, py: number, radius: number, cr: number, cg: number, cb: number, alpha: number, soft: boolean): void => {
    const x0 = Math.max(0, Math.floor(px - radius - 1));
    const x1 = Math.min(width - 1, Math.ceil(px + radius + 1));
    const y0 = Math.max(0, Math.floor(py - radius - 1));
    const y1 = Math.min(height - 1, Math.ceil(py + radius + 1));
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        const d = Math.hypot(x + 0.5 - px, y + 0.5 - py);
        let coverage: number;
        if (soft) {
          const t = Math.max(0, Math.min(1, 1 - d / radius));
          coverage = t * t * (3 - 2 * t);
        } else {
          coverage = Math.max(0, Math.min(1, radius + 0.5 - d));
        }
        if (coverage > 0) blendPixel(y * width + x, cr, cg, cb, alpha * coverage);
      }
    }
  };

  const drawCapsule = (
    ax: number,
    ay: number,
    bx: number,
    by: number,
    radius: number,
    cr: number,
    cg: number,
    cb: number,
    alpha: number,
  ): void => {
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - radius - 1));
    const x1 = Math.min(width - 1, Math.ceil(Math.max(ax, bx) + radius + 1));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by) - radius - 1));
    const y1 = Math.min(height - 1, Math.ceil(Math.max(ay, by) + radius + 1));
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        const px = x + 0.5 - ax;
        const py = y + 0.5 - ay;
        const t = len2 <= 0 ? 0 : Math.max(0, Math.min(1, (px * dx + py * dy) / len2));
        const d = Math.hypot(px - dx * t, py - dy * t);
        const coverage = Math.max(0, Math.min(1, radius + 0.5 - d));
        if (coverage > 0) blendPixel(y * width + x, cr, cg, cb, alpha * coverage);
      }
    }
  };

  const drawSprite = (
    spriteData: ParticleSprite,
    px: number,
    py: number,
    halfW: number,
    halfH: number,
    angle: number,
    alpha: number,
  ): void => {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const reach = Math.hypot(halfW, halfH) + 1;
    const x0 = Math.max(0, Math.floor(px - reach));
    const x1 = Math.min(width - 1, Math.ceil(px + reach));
    const y0 = Math.max(0, Math.floor(py - reach));
    const y1 = Math.min(height - 1, Math.ceil(py + reach));
    const sw = spriteData.width;
    const sh = spriteData.height;
    const data = spriteData.data;
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        const dx = x + 0.5 - px;
        const dy = y + 0.5 - py;
        const lx = dx * cos + dy * sin;
        const ly = -dx * sin + dy * cos;
        if (Math.abs(lx) > halfW || Math.abs(ly) > halfH) continue;
        const sx = (lx / halfW + 0.5) * sw - 0.5;
        const sy = (ly / halfH + 0.5) * sh - 0.5;
        if (sx < -0.5 || sy < -0.5 || sx > sw - 0.5 || sy > sh - 0.5) continue;
        const ix = Math.floor(sx);
        const iy = Math.floor(sy);
        const fx = sx - ix;
        const fy = sy - iy;
        let pr = 0;
        let pg = 0;
        let pb = 0;
        let pa = 0;
        for (let oy = 0; oy < 2; oy += 1) {
          const yy = iy + oy;
          if (yy < 0 || yy >= sh) continue;
          const wy = oy === 0 ? 1 - fy : fy;
          if (wy <= 0) continue;
          for (let ox = 0; ox < 2; ox += 1) {
            const xx = ix + ox;
            if (xx < 0 || xx >= sw) continue;
            const wx = ox === 0 ? 1 - fx : fx;
            if (wx <= 0) continue;
            const si = (yy * sw + xx) * 4;
            const sa = data[si + 3]! / 255;
            if (sa <= 0) continue;
            const weight = wx * wy * sa;
            pr += data[si]! * weight;
            pg += data[si + 1]! * weight;
            pb += data[si + 2]! * weight;
            pa += weight;
          }
        }
        if (pa <= 0.001) continue;
        blendPixel(y * width + x, pr / pa, pg / pa, pb / pa, alpha * pa);
      }
    }
  };

  const drawParticle = (seed: ParticleSeed, age: number, alpha: number): void => {
    const pos = particlePosition(seed, r, age);
    const px = pos.x * height;
    const py = pos.y * height;
    const radius = Math.max(0.5, seed.size * height);
    const [cr, cg, cb] = seed.color;
    if (r.sprite !== null && sprite !== null && sprite.width > 0 && sprite.height > 0) {
      const halfW = radius * (sprite.width / sprite.height);
      drawSprite(sprite, px, py, halfW, radius, seed.angle + seed.spin * age, alpha);
      return;
    }
    if (r.shape === 'circle') {
      drawDisc(px, py, radius, cr, cg, cb, alpha, false);
      return;
    }
    if (r.shape === 'smoke') {
      drawDisc(px, py, radius * 1.5, cr, cg, cb, alpha, true);
      return;
    }
    if (r.shape === 'square') {
      const x0 = Math.max(0, Math.floor(px - radius - 1));
      const x1 = Math.min(width - 1, Math.ceil(px + radius + 1));
      const y0 = Math.max(0, Math.floor(py - radius - 1));
      const y1 = Math.min(height - 1, Math.ceil(py + radius + 1));
      for (let y = y0; y <= y1; y += 1) {
        for (let x = x0; x <= x1; x += 1) {
          const coverage = Math.max(0, Math.min(1, radius + 0.5 - Math.max(Math.abs(x + 0.5 - px), Math.abs(y + 0.5 - py))));
          if (coverage > 0) blendPixel(y * width + x, cr, cg, cb, alpha * coverage);
        }
      }
      return;
    }
    if (r.shape === 'spark') {
      const vx = seed.vx + r.wind * age;
      const vy = seed.vy + r.gravity * age;
      const len = Math.hypot(vx, vy);
      const ux = len > 1e-6 ? vx / len : 1;
      const uy = len > 1e-6 ? vy / len : 0;
      const reach = radius * 3;
      drawCapsule(px - ux * reach, py - uy * reach, px + ux * reach, py + uy * reach, Math.max(0.5, radius * 0.6), cr, cg, cb, alpha);
      return;
    }
    if (r.shape === 'snowflake') {
      drawDisc(px, py, radius * 0.6, cr, cg, cb, alpha, false);
      for (let arm = 0; arm < 3; arm += 1) {
        const a = (arm * Math.PI) / 3;
        const ux = Math.cos(a) * radius * 1.6;
        const uy = Math.sin(a) * radius * 1.6;
        drawCapsule(px - ux, py - uy, px + ux, py + uy, Math.max(0.4, radius * 0.22), cr, cg, cb, alpha);
      }
      return;
    }
    if (r.shape === 'bokeh') {
      /* Soft out-of-focus orb: a smooth body with a brighter rim and a gentle centre glow. */
      const x0 = Math.max(0, Math.floor(px - radius - 1));
      const x1 = Math.min(width - 1, Math.ceil(px + radius + 1));
      const y0 = Math.max(0, Math.floor(py - radius - 1));
      const y1 = Math.min(height - 1, Math.ceil(py + radius + 1));
      const rimWidth = 0.1 + 0.08 * (1 - r.sizeVariance);
      for (let y = y0; y <= y1; y += 1) {
        for (let x = x0; x <= x1; x += 1) {
          const d = Math.hypot(x + 0.5 - px, y + 0.5 - py);
          const q = d / radius;
          if (q >= 1) continue;
          const edge = 1 - q;
          const body = edge * edge * (3 - 2 * edge) * (0.55 + 0.45 * edge);
          const rim = Math.exp(-Math.pow((q - 0.82) / rimWidth, 2)) * 0.32 * edge;
          const coverage = Math.min(1, body + rim);
          if (coverage > 0) blendPixel(y * width + x, cr, cg, cb, alpha * coverage);
        }
      }
      return;
    }
    if (r.shape === 'streak') {
      /* Anamorphic horizontal streak: a long tapered core with a soft vertical halo. */
      const halfLen = radius * (width / height) * 2.4;
      const halfThick = Math.max(0.75, radius * 0.1);
      const glowHalf = Math.max(1.2, radius * 0.24);
      const x0 = Math.max(0, Math.floor(px - halfLen));
      const x1 = Math.min(width - 1, Math.ceil(px + halfLen));
      const y0 = Math.max(0, Math.floor(py - glowHalf * 3));
      const y1 = Math.min(height - 1, Math.ceil(py + glowHalf * 3));
      for (let y = y0; y <= y1; y += 1) {
        for (let x = x0; x <= x1; x += 1) {
          const dx = x + 0.5 - px;
          const dy = y + 0.5 - py;
          const u = Math.abs(dx) / halfLen;
          if (u >= 1) continue;
          const taper = Math.pow(1 - u * u, 0.55);
          const core = Math.exp(-0.5 * Math.pow(dy / halfThick, 2));
          const halo = Math.exp(-0.5 * Math.pow(dy / glowHalf, 2));
          const hot = Math.exp(-Math.pow(dx / (halfLen * 0.35), 2) - Math.pow(dy / (halfThick * 1.4), 2)) * 0.55;
          const coverage = Math.min(1, taper * (core * 0.9 + halo * 0.18) + hot * (1 - u * 0.5));
          if (coverage > 0) blendPixel(y * width + x, cr, cg, cb, alpha * coverage);
        }
      }
      return;
    }
    /* confetti: a spinning rectangle */
    const angle = seed.angle + seed.spin * age;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const hw = radius * 1.2;
    const hh = radius * 0.6;
    const reach = Math.hypot(hw, hh) + 1;
    const x0 = Math.max(0, Math.floor(px - reach));
    const x1 = Math.min(width - 1, Math.ceil(px + reach));
    const y0 = Math.max(0, Math.floor(py - reach));
    const y1 = Math.min(height - 1, Math.ceil(py + reach));
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        const dx = x + 0.5 - px;
        const dy = y + 0.5 - py;
        const lx = dx * cos + dy * sin;
        const ly = -dx * sin + dy * cos;
        const coverage = Math.max(0, Math.min(1, Math.min(hw - Math.abs(lx), hh - Math.abs(ly)) + 0.5));
        if (coverage > 0) blendPixel(y * width + x, cr, cg, cb, alpha * coverage);
      }
    }
  };

  for (const seed of seeds) {
    const age = particleAge(seed, r, at);
    if (age === null) continue;
    const u = age / r.lifetime;
    const alpha = r.opacity * particleFade(r, u);
    if (alpha <= 0) continue;
    if (r.trail > 0) {
      for (let ghost = TRAIL_GHOSTS; ghost >= 1; ghost -= 1) {
        const past = age - (ghost / TRAIL_GHOSTS) * r.trail * r.lifetime;
        if (past < 0) continue;
        const ghostAlpha = alpha * (1 - ghost / (TRAIL_GHOSTS + 1));
        if (ghostAlpha > 0) drawParticle(seed, past, ghostAlpha);
      }
    }
    drawParticle(seed, age, alpha);
  }

  for (let i = 0; i < width * height; i += 1) {
    const o = i * 4;
    const a = acc[o + 3]!;
    if (a <= 0.001) continue;
    out[o] = Math.max(0, Math.min(255, Math.round((acc[o]! / a) * 255)));
    out[o + 1] = Math.max(0, Math.min(255, Math.round((acc[o + 1]! / a) * 255)));
    out[o + 2] = Math.max(0, Math.min(255, Math.round((acc[o + 2]! / a) * 255)));
    out[o + 3] = Math.max(0, Math.min(255, Math.round(Math.min(1, a) * 255)));
  }
  return { data: out, width, height };
}
