import { z } from 'zod';
import { HexColourSchema, parseHex } from './selective.js';
import { audioSourceValue, type LinkProjectLike } from './links.js';

/**
 * Audio-reactive waveform layers (BP8): a procedural picture layer drawn from the stored energy
 * envelope of a root-film audio clip. One layer can draw vertical bars, dots, slanted dashes or
 * a continuous line, centred vertically across the canvas and modulated by the audio energy at
 * the current film time. Geometry and the pure-JS rasteriser live here so the Studio stage and
 * the renderer draw the same pixels; the renderer feeds the rasterised frames to ffmpeg as an
 * image sequence like shape and particle layers.
 */
export const WAVEFORM_STYLES = ['bars', 'dots', 'dashes', 'line'] as const;

export type WaveformStyle = (typeof WAVEFORM_STYLES)[number];

export const WAVEFORM_BLENDS = ['normal', 'add', 'screen'] as const;

export type WaveformBlend = (typeof WAVEFORM_BLENDS)[number];

/** At most this many bars in one visualizer. */
export const WAVEFORM_BAR_MAX = 240;

export const WaveformLayerSchema = z
  .object({
    sourceClipId: z
      .string()
      .min(1)
      .describe('Root-film audio clip id whose stored audio analysis energy drives the waveform.'),
    style: z.enum(WAVEFORM_STYLES).default('bars').describe('Visualizer style: bars, dots, dashes or line.'),
    bars: z.number().int().min(2).max(WAVEFORM_BAR_MAX).default(64).describe('Number of bars, dots or dash slots across the canvas width.'),
    gap: z.number().finite().min(0).max(0.9).default(0.35).describe('Gap between slots as a fraction of the slot width.'),
    height: z.number().finite().min(0.01).max(1).default(0.22).describe('Maximum amplitude height as a fraction of the canvas height.'),
    minHeight: z.number().finite().min(0).max(1).default(0.04).describe('Resting height at silence as a fraction of the maximum height.'),
    slant: z.number().finite().min(-80).max(80).default(-30).describe('Slant of dash strokes in degrees.'),
    variation: z.number().finite().min(0).max(1).default(0.35).describe('Per-slot height variation 0..1.'),
    pulse: z.number().finite().min(0).max(10).default(1.2).describe('Per-slot wobble speed in Hz.'),
    seed: z.number().int().min(0).max(999999).default(1).describe('Random seed; the same seed draws the same variation every time.'),
    centerGap: z.number().finite().min(0).max(0.9).default(0).describe('Fraction of the canvas width left empty around the centre (for text behind it).'),
    color: HexColourSchema.default('#FFFFFF').describe('Colour at the left edge as #rrggbb.'),
    color2: HexColourSchema.default('#FFFFFF').describe('Colour at the right edge as #rrggbb.'),
    opacity: z.number().finite().min(0).max(1).default(1).describe('Overall opacity 0..1.'),
    blend: z.enum(WAVEFORM_BLENDS).default('normal').describe('How the waveform mixes: normal, add or screen.'),
    glow: z.number().finite().min(0).max(1).default(0).describe('Soft halo strength 0..1; 0 draws crisp shapes.'),
  })
  .strict();

export type WaveformLayer = z.infer<typeof WaveformLayerSchema>;

export type WaveformRaster = { data: Uint8ClampedArray; width: number; height: number };

/** Check a waveform layer's audio source against the film; null when valid. */
export function waveformLayerProblem(project: LinkProjectLike, layer: { sourceClipId: string }): string | null {
  let source: LinkProjectLike['tracks'][number]['clips'][number] | undefined;
  for (const track of project.tracks) {
    const found = track.clips.find((clip) => clip.id === layer.sourceClipId);
    if (found !== undefined) {
      source = found;
      break;
    }
  }
  if (source === undefined) {
    return `Waveform source clip ${layer.sourceClipId} was not found on the film timeline.`;
  }
  const assetId = source.assetId ?? null;
  if (assetId === null) return `Waveform source clip ${layer.sourceClipId} has no media asset to analyse.`;
  const asset = project.assets?.find((candidate) => candidate.id === assetId);
  if (asset === undefined) return `Waveform source clip ${layer.sourceClipId} has no media asset to analyse.`;
  if (
    asset.kind === 'image' ||
    asset.kind === 'model' ||
    asset.kind === 'html' ||
    (asset.kind === 'video' && asset.hasAudio !== true)
  ) {
    return `Waveform source clip ${layer.sourceClipId} has no sound to analyse.`;
  }
  return null;
}

/** Deterministic pseudo-random value for one slot and seed. */
function slotRandom(index: number, seed: number, salt: number): number {
  const value = Math.sin((index + 1) * (seed + 1) * 12.9898 + salt * 78.233) * 43758.5453;
  return value - Math.floor(value);
}

/**
 * Rasterise one frame of a waveform layer to straight-alpha RGBA at `width` x `height`, reading
 * the source clip's stored energy envelope at film time `at`.
 */
export function rasterizeWaveformLayer(
  project: LinkProjectLike,
  layer: WaveformLayer,
  at: number,
  width: number,
  height: number,
): WaveformRaster {
  const out = new Uint8ClampedArray(width * height * 4);
  if (width <= 0 || height <= 0) return { data: out, width, height };
  const acc = new Float32Array(width * height * 4);
  const blend = layer.blend;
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

  const drawRect = (x: number, y: number, w: number, h: number, cr: number, cg: number, cb: number, alpha: number): void => {
    const x0 = Math.max(0, Math.floor(x));
    const x1 = Math.min(width - 1, Math.ceil(x + w));
    const y0 = Math.max(0, Math.floor(y));
    const y1 = Math.min(height - 1, Math.ceil(y + h));
    for (let py = y0; py <= y1; py += 1) {
      const overlapY = Math.max(0, Math.min(py + 1, y + h) - Math.max(py, y));
      if (overlapY <= 0) continue;
      for (let px = x0; px <= x1; px += 1) {
        const overlapX = Math.max(0, Math.min(px + 1, x + w) - Math.max(px, x));
        if (overlapX > 0) blendPixel(py * width + px, cr, cg, cb, alpha * overlapX * overlapY);
      }
    }
  };

  const drawDisc = (px: number, py: number, radius: number, cr: number, cg: number, cb: number, alpha: number): void => {
    const x0 = Math.max(0, Math.floor(px - radius - 1));
    const x1 = Math.min(width - 1, Math.ceil(px + radius + 1));
    const y0 = Math.max(0, Math.floor(py - radius - 1));
    const y1 = Math.min(height - 1, Math.ceil(py + radius + 1));
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        const d = Math.hypot(x + 0.5 - px, y + 0.5 - py);
        const coverage = Math.max(0, Math.min(1, radius + 0.5 - d));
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

  const raw = audioSourceValue(
    project,
    { kind: 'audio', clipId: layer.sourceClipId, feature: 'energy', attack: 0, decay: 0.2, delay: 0 },
    at,
  );
  const energy = Math.max(0, Math.min(1, raw));
  const [r1, g1, b1] = parseHex(layer.color);
  const [r2, g2, b2] = parseHex(layer.color2);
  const maxHeight = layer.height * height;
  const slot = width / layer.bars;
  const cy = height / 2;
  const glowPx = layer.glow > 0 ? Math.max(1, Math.round(Math.min(width, height) * 0.006 * layer.glow)) : 0;

  const slots: Array<{ index: number; cx: number; level: number; cr: number; cg: number; cb: number }> = [];
  for (let index = 0; index < layer.bars; index += 1) {
    const cx = (index + 0.5) * slot;
    if (layer.centerGap > 0 && Math.abs(cx / width - 0.5) < layer.centerGap / 2) continue;
    const phase = slotRandom(index, layer.seed, 0) * Math.PI * 2;
    const staticJitter = 0.75 + 0.25 * slotRandom(index, layer.seed, 1);
    const wobble = 0.5 + 0.5 * Math.sin(at * Math.PI * 2 * layer.pulse + phase);
    const factor = (1 - layer.variation) + layer.variation * wobble * staticJitter;
    const level = Math.max(0, Math.min(1, energy * factor));
    const mix = layer.bars <= 1 ? 0 : index / (layer.bars - 1);
    slots.push({
      index,
      cx,
      level,
      cr: r1 + (r2 - r1) * mix,
      cg: g1 + (g2 - g1) * mix,
      cb: b1 + (b2 - b1) * mix,
    });
  }

  const paint = (glowPass: boolean): void => {
    const expand = glowPass ? glowPx : 0;
    const alphaScale = glowPass ? layer.opacity * layer.glow * 0.35 : layer.opacity;
    if (alphaScale <= 0) return;
    const angle = (layer.slant * Math.PI) / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    if (layer.style === 'line') {
      const thickness = Math.max(1, slot * (1 - layer.gap) * 0.28) + expand * 2;
      let previous: (typeof slots)[number] | undefined;
      for (const point of slots) {
        const y = cy + (0.5 - point.level) * maxHeight;
        if (previous !== undefined && point.index === previous.index + 1) {
          const prevY = cy + (0.5 - previous.level) * maxHeight;
          drawCapsule(previous.cx, prevY, point.cx, y, thickness / 2, point.cr, point.cg, point.cb, alphaScale * (0.55 + 0.45 * energy));
        }
        previous = point;
      }
      return;
    }
    for (const point of slots) {
      if (layer.style === 'bars') {
        const w = Math.max(1, slot * (1 - layer.gap)) + expand * 2;
        const h = Math.max(1, maxHeight * (layer.minHeight + (1 - layer.minHeight) * point.level)) + expand * 2;
        drawRect(point.cx - w / 2, cy - h / 2, w, h, point.cr, point.cg, point.cb, alphaScale);
      } else if (layer.style === 'dots') {
        const radius = Math.max(0.75, slot * (1 - layer.gap) * 0.5 * (0.75 + 0.25 * energy)) + expand;
        drawDisc(point.cx, cy, radius, point.cr, point.cg, point.cb, alphaScale * (0.55 + 0.45 * energy));
      } else {
        const thickness = Math.max(1, slot * (1 - layer.gap) * 0.32) + expand * 2;
        const length = Math.max(thickness, slot * (1 - layer.gap) * (0.55 + 0.85 * point.level)) + expand * 2;
        const dx = cos * length * 0.5;
        const dy = sin * length * 0.5;
        drawCapsule(
          point.cx - dx,
          cy - dy,
          point.cx + dx,
          cy + dy,
          thickness / 2,
          point.cr,
          point.cg,
          point.cb,
          alphaScale * (0.6 + 0.4 * energy),
        );
      }
    }
  };

  if (glowPx > 0) paint(true);
  paint(false);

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
