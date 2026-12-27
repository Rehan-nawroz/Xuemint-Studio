import { deflateSync } from 'node:zlib';

/**
 * The sticker library is drawn, not shipped: each sticker is a signed-distance scene rendered
 * into a small RGBA PNG at request time. Pure Node, deterministic, and nothing to download.
 */

const SIZE = 512;
const SUPER = 2; // 2×2 supersampling keeps the curves clean at thumbnail size.

type Rgb = [number, number, number];
type Pt = [number, number];
type Scene = (x: number, y: number) => number; // signed distance in normalized units; negative inside
/** A sticker is one filled silhouette plus an optional detail layer painted in its own colour. */
type SceneDef = { shape: Scene; detail?: Scene };

/* A tight palette; the art colors are content, the app chrome keeps its own tokens. */
const ROSE: Rgb = [214, 51, 108];
const ROSE_DEEP: Rgb = [176, 30, 82];
const GOLD: Rgb = [255, 209, 102];
const GOLD_DEEP: Rgb = [224, 158, 40];
const MINT: Rgb = [87, 204, 153];
const MINT_DEEP: Rgb = [40, 150, 110];
const FLAME: Rgb = [255, 163, 92];
const FLAME_DEEP: Rgb = [216, 92, 32];
const INK: Rgb = [20, 22, 24];
const PAPER: Rgb = [250, 249, 247];

/* ---- distance kit (normalized coordinates, y down) ---- */

function circle(x: number, y: number, cx: number, cy: number, r: number): number {
  return Math.hypot(x - cx, y - cy) - r;
}

function roundBox(x: number, y: number, cx: number, cy: number, hw: number, hh: number, r: number): number {
  const qx = Math.abs(x - cx) - (hw - r);
  const qy = Math.abs(y - cy) - (hh - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function segment(x: number, y: number, ax: number, ay: number, bx: number, by: number, w: number): number {
  const pax = x - ax;
  const pay = y - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = Math.min(1, Math.max(0, (pax * bax + pay * bay) / (bax * bax + bay * bay)));
  return Math.hypot(pax - bax * h, pay - bay * h) - w;
}

function polygon(x: number, y: number, pts: Pt[]): number {
  let distance = Infinity;
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i, i += 1) {
    const pi = pts[i]!;
    const pj = pts[j]!;
    const xi = pi[0];
    const yi = pi[1];
    const xj = pj[0];
    const yj = pj[1];
    distance = Math.min(distance, segment(x, y, xi, yi, xj, yj, 0));
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside ? -distance : distance;
}

function union(a: number, b: number): number {
  return Math.min(a, b);
}
function subtract(a: number, b: number): number {
  return Math.max(a, -b);
}
function ring(d: number, w: number): number {
  return Math.abs(d) - w;
}

/** Smooth union so joined primitives meet without a notch. */
function smin(a: number, b: number, k: number): number {
  const h = Math.min(1, Math.max(0, 0.5 + (0.5 * (b - a)) / k));
  return b * (1 - h) + a * h - k * h * (1 - h);
}

function heartShape(x: number, y: number): number {
  const left = circle(x, y, -0.24, -0.18, 0.28);
  const right = circle(x, y, 0.24, -0.18, 0.28);
  const tip = polygon(x, y, [
    [-0.46, -0.12],
    [0.46, -0.12],
    [0, 0.56],
  ]);
  return smin(smin(left, right, 0.06), tip, 0.1);
}

function flameShape(x: number, y: number): number {
  return smin(
    polygon(x, y, [
      [0, -0.55],
      [0.34, -0.1],
      [0.36, 0.22],
      [0, 0.52],
      [-0.36, 0.22],
      [-0.34, -0.1],
    ]),
    circle(x, y, 0, 0.18, 0.34),
    0.12,
  );
}

function starPoints(cx: number, cy: number, outer: number, inner: number, count: number, twist = -Math.PI / 2): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i < count * 2; i += 1) {
    const angle = twist + (i * Math.PI) / count;
    const r = i % 2 === 0 ? outer : inner;
    pts.push([cx + Math.cos(angle) * r, cy + Math.sin(angle) * r]);
  }
  return pts;
}

/* ---- the twelve scenes ---- */

const SCENES: Record<string, SceneDef> = {
  'sticker-star': { shape: (x, y) => polygon(x, y, starPoints(0, 0.02, 0.52, 0.22, 5)) },
  'sticker-heart': { shape: heartShape },
  'sticker-bolt': {
    shape: (x, y) =>
      polygon(x, y, [
        [0.1, -0.52],
        [-0.3, 0.05],
        [-0.02, 0.05],
        [-0.12, 0.52],
        [0.32, -0.08],
        [0.02, -0.08],
      ]),
  },
  'sticker-spark': { shape: (x, y) => polygon(x, y, starPoints(0, 0, 0.55, 0.13, 4)) },
  'sticker-flame': {
    shape: flameShape,
    detail: (x, y) => flameShape(x / 0.52, y / 0.52 + 0.12),
  },
  'sticker-check': {
    shape: (x, y) => circle(x, y, 0, 0, 0.5),
    detail: (x, y) =>
      union(
        segment(x, y, -0.22, 0.02, -0.05, 0.2, 0.085),
        segment(x, y, -0.05, 0.2, 0.25, -0.18, 0.085),
      ),
  },
  'sticker-cross': {
    shape: (x, y) => circle(x, y, 0, 0, 0.5),
    detail: (x, y) =>
      union(
        segment(x, y, -0.2, -0.2, 0.2, 0.2, 0.085),
        segment(x, y, -0.2, 0.2, 0.2, -0.2, 0.085),
      ),
  },
  'sticker-crown': {
    shape: (x, y) =>
      polygon(x, y, [
        [-0.5, 0.32],
        [-0.5, -0.2],
        [-0.25, 0.02],
        [0, -0.38],
        [0.25, 0.02],
        [0.5, -0.2],
        [0.5, 0.32],
        [0.28, 0.22],
        [-0.28, 0.22],
      ]),
  },
  'sticker-arrow': {
    shape: (x, y) =>
      union(
        roundBox(x, y, -0.1, 0, 0.3, 0.09, 0.05),
        polygon(x, y, [
          [0.12, -0.26],
          [0.52, 0],
          [0.12, 0.26],
        ]),
      ),
  },
  'sticker-bubble': {
    shape: (x, y) =>
      union(
        roundBox(x, y, 0, -0.06, 0.5, 0.34, 0.16),
        polygon(x, y, [
          [-0.22, 0.24],
          [-0.02, 0.52],
          [0.1, 0.24],
        ]),
      ),
  },
  'sticker-note': {
    shape: (x, y) =>
      union(
        union(
          union(circle(x, y, -0.16, 0.3, 0.17), segment(x, y, 0.0, 0.3, 0.0, -0.42, 0.055)),
          polygon(x, y, [
            [0.0, -0.42],
            [0.34, -0.3],
            [0.34, -0.12],
            [0.18, -0.24],
            [0.0, -0.26],
          ]),
        ),
        circle(x, y, 0.3, -0.2, 0.13),
      ),
  },
  'sticker-smile': {
    shape: (x, y) => circle(x, y, 0, 0, 0.48),
    detail: (x, y) =>
      union(
        union(circle(x, y, -0.17, -0.12, 0.06), circle(x, y, 0.17, -0.12, 0.06)),
        subtract(ring(circle(x, y, 0, 0.02, 0.24), 0.05), roundBox(x, y, 0, -0.16, 0.42, 0.14, 0)),
      ),
  },
};

/* ---- palette per sticker: a top/bottom gradient pair, an edge colour, and a detail colour ---- */

type Palette = { top: Rgb; bottom: Rgb; edge: Rgb; detail: Rgb };

const PALETTE: Record<string, Palette> = {
  'sticker-star': { top: GOLD, bottom: GOLD_DEEP, edge: INK, detail: INK },
  'sticker-heart': { top: ROSE, bottom: ROSE_DEEP, edge: INK, detail: INK },
  'sticker-bolt': { top: GOLD, bottom: GOLD_DEEP, edge: INK, detail: INK },
  'sticker-spark': { top: ROSE, bottom: ROSE_DEEP, edge: INK, detail: INK },
  'sticker-flame': { top: FLAME, bottom: FLAME_DEEP, edge: INK, detail: GOLD },
  'sticker-check': { top: MINT, bottom: MINT_DEEP, edge: INK, detail: PAPER },
  'sticker-cross': { top: ROSE, bottom: ROSE_DEEP, edge: INK, detail: PAPER },
  'sticker-crown': { top: GOLD, bottom: GOLD_DEEP, edge: INK, detail: INK },
  'sticker-arrow': { top: PAPER, bottom: [214, 208, 220], edge: INK, detail: INK },
  'sticker-bubble': { top: PAPER, bottom: [232, 228, 236], edge: INK, detail: INK },
  'sticker-note': { top: ROSE, bottom: ROSE_DEEP, edge: INK, detail: INK },
  'sticker-smile': { top: GOLD, bottom: GOLD_DEEP, edge: INK, detail: INK },
};

export const STICKER_IDS = Object.keys(SCENES);

function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

/* ---- PNG writer (RGBA, no dependencies) ---- */

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buffer: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, tail]);
}

export function encodePng(width: number, height: number, rgba: Buffer): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let row = 0; row < height; row += 1) {
    raw[row * (width * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, row * (width * 4 + 1) + 1, row * width * 4, (row + 1) * width * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Render one sticker. The scene is sampled in normalized units; the PNG is SIZE×SIZE RGBA. */
const CACHE = new Map<string, Buffer>();
/* Every scene fits inside this square; samples beyond it are the transparent margin. */
const BOUND = 0.62;

export function stickerPng(id: string): Buffer | null {
  const cached = CACHE.get(id);
  if (cached !== undefined) return cached;
  const scene = SCENES[id];
  const palette = PALETTE[id];
  if (scene === undefined || palette === undefined) return null;
  const pixels = Buffer.alloc(SIZE * SIZE * 4);
  const edge = 0.028;
  for (let py = 0; py < SIZE; py += 1) {
    for (let px = 0; px < SIZE; px += 1) {
      let alpha = 0;
      let rgb: Rgb = palette.top;
      for (let sy = 0; sy < SUPER; sy += 1) {
        for (let sx = 0; sx < SUPER; sx += 1) {
          const x = ((px + (sx + 0.5) / SUPER) / SIZE) * 2 - 1;
          const y = ((py + (sy + 0.5) / SUPER) / SIZE) * 2 - 1;
          if (x > BOUND || x < -BOUND || y > BOUND || y < -BOUND) continue;
          const detail = scene.detail?.(x, y) ?? Infinity;
          if (detail <= 0) {
            rgb = palette.detail;
            alpha += 1;
            continue;
          }
          const d = scene.shape(x, y);
          if (d > edge) continue;
          const t = Math.min(1, Math.max(0, (y + 0.6) / 1.2));
          rgb = d > 0 ? palette.edge : mix(palette.top, palette.bottom, t);
          alpha += 1;
        }
      }
      if (alpha === 0) continue;
      const cover = alpha / (SUPER * SUPER);
      const at = (py * SIZE + px) * 4;
      pixels[at] = rgb[0];
      pixels[at + 1] = rgb[1];
      pixels[at + 2] = rgb[2];
      pixels[at + 3] = Math.round(255 * cover);
    }
  }
  const png = encodePng(SIZE, SIZE, pixels);
  CACHE.set(id, png);
  return png;
}