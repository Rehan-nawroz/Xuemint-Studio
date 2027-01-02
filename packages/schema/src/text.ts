import { z } from 'zod';

const COLOR = /^#[0-9A-Fa-f]{6}$/;
const FONT_FAMILY = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[^,]+$/, 'a font family cannot contain a comma');

/** How the fill colour is drawn: flat `color` or a linear gradient from `color` to `fillColor2`. */
export const FillSchema = z.enum(['solid', 'gradient']);
export type Fill = z.infer<typeof FillSchema>;

/** Per-word / per-letter entrance timing for a text layer. */
export const RevealSchema = z.enum(['none', 'words', 'letters']);
export type Reveal = z.infer<typeof RevealSchema>;

/** Decorative frame drawn around a text layer's estimated box. */
export const TextFrameSchema = z.enum(['none', 'solid', 'dashed', 'double']);
export type TextFrame = z.infer<typeof TextFrameSchema>;

/** Per-character grain / distress treatment. */
export const TextTextureSchema = z.enum(['none', 'grunge', 'distress', 'speckle', 'scanline', 'weathered']);
export type TextTexture = z.infer<typeof TextTextureSchema>;

/** One point in normalized clip space (0..1 across and down the frame). */
export const TextPathPointSchema = z
  .object({
    x: z.number().finite().min(0).max(1),
    y: z.number().finite().min(0).max(1),
  })
  .strict();
export type TextPathPoint = z.infer<typeof TextPathPointSchema>;

/**
 * One anchor on a text path. `out` leaves this anchor toward the next one and `in` arrives from
 * the previous one; a segment with neither is a straight line, so an array of plain points is a
 * polyline. Coordinates are normalized 0..1 clip space and shared by export and preview.
 */
export const TextPathNodeSchema = z
  .object({
    x: z.number().finite().min(0).max(1),
    y: z.number().finite().min(0).max(1),
    in: TextPathPointSchema.optional(),
    out: TextPathPointSchema.optional(),
  })
  .strict();
export type TextPathNode = z.infer<typeof TextPathNodeSchema>;

/** Two to 64 anchors describing the baseline a text layer follows. */
export const TextPathSchema = z.array(TextPathNodeSchema).min(2).max(64);
export type TextPath = z.infer<typeof TextPathSchema>;

/**
 * A gentle arch across the frame, used when the path editor is first switched on. It leaves the
 * old `curve` untouched, so clearing the path restores exactly the previous look.
 */
export const DEFAULT_TEXT_PATH: TextPath = [
  { x: 0.08, y: 0.74, out: { x: 0.26, y: 0.26 } },
  { x: 0.5, y: 0.26, in: { x: 0.38, y: 0.26 }, out: { x: 0.62, y: 0.26 } },
  { x: 0.92, y: 0.74, in: { x: 0.74, y: 0.26 } },
];

/** Blend mode applied to the text layer against the picture behind it (CSS names). */
export const TextBlendSchema = z.enum([
  'normal',
  'screen',
  'multiply',
  'overlay',
  'soft-light',
  'hard-light',
  'difference',
  'exclusion',
  'lighten',
  'darken',
  'color-dodge',
]);
export type TextBlend = z.infer<typeof TextBlendSchema>;

/** Timing curve for a text entrance motion. */
export const TextEasingSchema = z.enum(['linear', 'ease-in', 'ease-out', 'ease-in-out', 'back']);
export type TextEasing = z.infer<typeof TextEasingSchema>;

/** How a text line leaves at the end of its clip. */
export const TextExitSchema = z.enum([
  'none',
  'fade',
  'blur',
  'drop',
  'rise',
  'zoom-out',
  'slide-left',
  'slide-right',
  'glitch',
  'flicker',
  'spin',
]);
export type TextExit = z.infer<typeof TextExitSchema>;

/** Mask-reveal animations: the line uncovers through a growing shape. */
export const MASK_ANIMATIONS: ReadonlySet<string> = new Set([
  'iris',
  'diagonal',
  'blinds',
  'clock',
  'split',
  'curtain',
]);

/** How many quantised steps a mask reveal takes; shared so preview and export show the same frame. */
export const MASK_STEPS = 10;

/**
 * Animations that `easing` shapes. Positional `\\move` entrances and the token-only or stepped
 * looks keep their built-in timing; everything here is driven by `\\t` scale/rotation/blur ramps.
 */
export const EASED_ANIMATIONS: ReadonlySet<string> = new Set([
  'pop',
  'zoom',
  'stamp',
  'blur',
  'flip',
  'spin',
  'swing',
  'bounce',
  'elastic',
  'wave',
  'focus',
  'sway',
]);

/**
 * Progress curve for a text entrance. The ASS renderer reproduces these with `\\t` accelerators:
 * `p^2` (accel 2), `p^0.6` (accel 0.6), two-piece in-out and a two-segment linear overshoot.
 */
export function easeText(easing: TextEasing, progress: number): number {
  const p = Math.max(0, Math.min(1, progress));
  if (easing === 'ease-in') return p * p;
  if (easing === 'ease-out') return Math.pow(p, 0.6);
  if (easing === 'ease-in-out') {
    return p < 0.5 ? 0.5 * Math.pow(2 * p, 2) : 0.5 + 0.5 * Math.pow(2 * p - 1, 0.6);
  }
  if (easing === 'back') return p <= 0.7 ? (p / 0.7) * 1.1 : 1.1 - 0.1 * ((p - 0.7) / 0.3);
  return p;
}

/** The neutral values of every text-effect field, for resets and tests. */
export const TEXT_EFFECT_DEFAULTS = {
  glow: 0,
  glowColor: '#FFFFFF',
  glowStrength: 0.85,
  outline2Width: 0,
  outline2Color: '#FFFFFF',
  frame: 'none',
  frameColor: '#FFFFFF',
  frameWidth: 3,
  framePadding: 12,
  extrude: 0,
  extrudeAngle: 45,
  extrudeColor: '#111111',
  bevel: 0,
  bevelColor: '#000000',
  bevelHighlight: '#FFFFFF',
  rgbSplit: 0,
  rgbAngle: 0,
  texture: 'none',
  textureStrength: 0.5,
  motionBlur: 0,
  motionBlurAngle: 0,
  textBlend: 'normal',
  shadowLayers: 0,
  shadowBlur: 0,
  easing: 'linear',
  exitAnimation: 'none',
  exitDuration: 0.35,
} as const;

export type TextureGlyph = {
  /** Offset in em from the glyph's plain spot. */
  dxEm: number;
  dyEm: number;
  /** Extra rotation in degrees. */
  rotation: number;
  /** Scale multiplier around the glyph centre. */
  scale: number;
  /** Extra horizontal/vertical scale on top of `scale`; condenses or stretches the glyph. */
  scaleX: number;
  scaleY: number;
  /** Multiplier on the glyph's opacity, 0..1. */
  alpha: number;
};

/** A deterministic erosion grid over a glyph's box; false cells are cut away. */
export type TextureErosion = { cols: number; rows: number; kept: boolean[] };

/**
 * Deterministic per-character grain for a texture. `index` is the character's position in the
 * line; the ASS renderer and the DOM preview both call this so jitter matches.
 */
export function textureGlyph(texture: TextTexture, index: number, strength: number): TextureGlyph {
  const s = Math.max(0, Math.min(1, strength));
  if (texture === 'none' || s <= 0) return { dxEm: 0, dyEm: 0, rotation: 0, scale: 1, scaleX: 1, scaleY: 1, alpha: 1 };
  const a = scatterSeed(index);
  const b = scatterSeed(index + 31);
  const c = scatterSeed(index + 67);
  const d = scatterSeed(index + 101);
  const signed = (value: number): number => value * 2 - 1;
  if (texture === 'grunge') {
    return {
      dxEm: signed(a) * 0.035 * s,
      dyEm: signed(b) * 0.07 * s,
      rotation: signed(c) * 8 * s,
      scale: 1 + signed(d) * 0.04 * s,
      scaleX: 1 - 0.18 * s * (0.3 + 0.7 * d),
      scaleY: 1,
      alpha: 1 - 0.35 * s * a,
    };
  }
  if (texture === 'distress') {
    return {
      dxEm: signed(a) * 0.07 * s,
      dyEm: signed(b) * 0.1 * s,
      rotation: signed(c) * 9 * s,
      scale: 1,
      scaleX: 1 - 0.32 * s * (0.35 + 0.65 * d),
      scaleY: 1 + signed(b) * 0.03 * s,
      alpha: 1 - 0.5 * s * (0.4 + 0.6 * a),
    };
  }
  if (texture === 'speckle') {
    return {
      dxEm: 0,
      dyEm: signed(b) * 0.04 * s,
      rotation: signed(c) * 4 * s,
      scale: 1 - 0.2 * s * d,
      scaleX: 1 - 0.22 * s * d,
      scaleY: 1,
      alpha: 1 - 0.45 * s * a,
    };
  }
  if (texture === 'scanline') {
    /* Alternating brightness bands so the line reads as scanned rows. */
    const band = index % 2 === 0 ? 1 : 1 - 0.4 * s;
    return { dxEm: 0, dyEm: 0, rotation: 0, scale: 1, scaleX: 1 - 0.08 * s, scaleY: 1, alpha: band * (1 - 0.2 * s * a) };
  }
  /* weathered: letters sag, tilt and condense unevenly. */
  return {
    dxEm: signed(a) * 0.06 * s,
    dyEm: (b - 0.35) * 0.14 * s,
    rotation: signed(c) * 10 * s,
    scale: 1 + signed(d) * 0.03 * s,
    scaleX: 1 - 0.22 * s * (0.4 + 0.6 * d),
    scaleY: 1,
    alpha: 1 - 0.3 * s * b,
  };
}

const TEXTURE_EROSION: Record<Exclude<TextTexture, 'none'>, { cols: number; rows: number; holes: number }> = {
  grunge: { cols: 6, rows: 10, holes: 0.22 },
  distress: { cols: 7, rows: 12, holes: 0.32 },
  speckle: { cols: 8, rows: 14, holes: 0.4 },
  scanline: { cols: 1, rows: 12, holes: 0 },
  weathered: { cols: 6, rows: 10, holes: 0.26 },
};

/**
 * Deterministic broken-fill grid for a texture: cells marked false are clipped out of the main
 * glyph layer so the fill looks eroded/speckled instead of merely jittered. Scanline keeps
 * alternating horizontal bands and drops most of the odd rows as strength rises.
 */
export function textureErosion(texture: TextTexture, index: number, strength: number): TextureErosion | null {
  const s = Math.max(0, Math.min(1, strength));
  if (texture === 'none' || s <= 0) return null;
  const spec = TEXTURE_EROSION[texture];
  const kept: boolean[] = [];
  for (let row = 0; row < spec.rows; row += 1) {
    for (let col = 0; col < spec.cols; col += 1) {
      const noise = scatterSeed(index * 131 + row * 19 + col * 7 + 3);
      let keep: boolean;
      if (texture === 'scanline') {
        keep = row % 2 === 0 || noise > 0.8 * s;
      } else {
        const edge = col === 0 || col === spec.cols - 1 || row === 0 || row === spec.rows - 1 ? 1.35 : 1;
        keep = noise > spec.holes * s * edge;
      }
      kept.push(keep);
    }
  }
  if (!kept.some(Boolean)) kept[Math.floor(spec.rows / 2) * spec.cols + Math.floor(spec.cols / 2)] = true;
  return { cols: spec.cols, rows: spec.rows, kept };
}

export type FrameRect = { x: number; y: number; w: number; h: number };

/**
 * Filled bar rectangles that draw a decorative frame around `box` (absolute canvas coordinates),
 * expanded by `padding`. The ASS renderer fills these as vector shapes; the DOM mirrors them
 * with CSS borders in the same colour and thickness.
 */
export function frameRects(
  kind: TextFrame,
  box: { x0: number; y0: number; x1: number; y1: number },
  width: number,
  padding: number,
): FrameRect[] {
  if (kind === 'none') return [];
  const x0 = box.x0 - padding;
  const y0 = box.y0 - padding;
  const x1 = box.x1 + padding;
  const y1 = box.y1 + padding;
  const w = Math.max(1, x1 - x0);
  const h = Math.max(1, y1 - y0);
  const t = Math.max(1, width);
  const rect = (x: number, y: number, rw: number, rh: number): FrameRect => ({ x, y, w: Math.max(1, rw), h: Math.max(1, rh) });
  const solidFrame = (left: number, top: number, rw: number, rh: number, thickness: number): FrameRect[] => [
    rect(left, top, rw, thickness),
    rect(left, top + rh - thickness, rw, thickness),
    rect(left, top, thickness, rh),
    rect(left + rw - thickness, top, thickness, rh),
  ];
  if (kind === 'solid') return solidFrame(x0, y0, w, h, t);
  if (kind === 'double') {
    const outer = Math.max(1, t * 0.35);
    const gap = Math.max(1, t * 0.5);
    const inner = Math.max(1, t * 0.35);
    return [
      ...solidFrame(x0, y0, w, h, outer),
      ...solidFrame(x0 + outer + gap, y0 + outer + gap, w - 2 * (outer + gap), h - 2 * (outer + gap), inner),
    ];
  }
  /* dashed: equal dash and gap along each edge, drawn as bars of thickness t. */
  const dash = Math.max(2, t * 3);
  const gap = Math.max(2, t * 2);
  const rects: FrameRect[] = [];
  const horizontal = (yPos: number): void => {
    for (let x = x0; x < x1; x += dash + gap) {
      rects.push(rect(x, yPos, Math.min(dash, x1 - x), t));
    }
  };
  horizontal(y0);
  horizontal(y1 - t);
  for (let y = y0 + t + gap; y < y1 - t - gap; y += dash + gap) {
    const hh = Math.min(dash, y1 - t - y - gap);
    if (hh <= 0) break;
    rects.push(rect(x0, y, t, hh));
    rects.push(rect(x1 - t, y, t, hh));
  }
  return rects;
}

/** One closed polygon in normalised box coordinates (0..1 across the box). */
export type MaskRegion = [number, number][];

/** Quantised progress of a mask reveal: steps from 0 to 1, holding at 1 afterwards. */
export function maskStep(elapsed: number, duration: number): number {
  if (duration <= 0) return MASK_STEPS;
  const raw = Math.max(0, Math.min(1, elapsed / duration));
  return Math.min(MASK_STEPS, Math.floor(raw * MASK_STEPS));
}

function circlePolygon(cx: number, cy: number, rx: number, ry: number, points = 24): MaskRegion {
  const region: MaskRegion = [];
  for (let i = 0; i < points; i++) {
    const angle = (i / points) * Math.PI * 2;
    region.push([cx + Math.cos(angle) * rx, cy + Math.sin(angle) * ry]);
  }
  return region;
}

/**
 * Visible regions for a mask reveal at progress 0..1, in coordinates from 0 to 1 across the text
 * box. The ASS renderer clips to these polygons and the DOM builds the same shape with clip-path.
 */
export function maskRegions(animation: string, progress: number): MaskRegion[] {
  const p = Math.max(0, Math.min(1, progress));
  if (p <= 0) return [];
  if (p >= 1) return [[[0, 0], [1, 0], [1, 1], [0, 1]]];
  if (animation === 'iris') {
    /* Ellipse centred on the box growing until it covers the corners. */
    const radius = Math.sqrt(0.5 * 0.5 + 0.5 * 0.5) * p;
    return [circlePolygon(0.5, 0.5, radius, radius)];
  }
  if (animation === 'diagonal') {
    const c = p * 2;
    if (c <= 1) return [[[0, 0], [c, 0], [0, c]]];
    return [[[0, 0], [1, 0], [1, c - 1], [c - 1, 1], [0, 1]]];
  }
  if (animation === 'clock') {
    /* Pie wedge sweeping clockwise from twelve o'clock. */
    const sweep = p * Math.PI * 2;
    const region: MaskRegion = [[0.5, 0.5]];
    const steps = Math.max(2, Math.ceil((p * 24)));
    for (let i = 0; i <= steps; i++) {
      const angle = -Math.PI / 2 + (sweep * i) / steps;
      region.push([0.5 + Math.cos(angle) * 0.85, 0.5 + Math.sin(angle) * 0.85]);
    }
    return [region];
  }
  if (animation === 'blinds') {
    const slats = 6;
    const regions: MaskRegion[] = [];
    const open = p;
    for (let i = 0; i < slats; i++) {
      const top = i / slats;
      const height = 1 / slats;
      const half = (height * open) / 2;
      const mid = top + height / 2;
      regions.push([[0, mid - half], [1, mid - half], [1, mid + half], [0, mid + half]]);
    }
    return regions;
  }
  if (animation === 'split') {
    return [[[0.5 - p / 2, 0], [0.5 + p / 2, 0], [0.5 + p / 2, 1], [0.5 - p / 2, 1]]];
  }
  /* curtain: opens vertically from the middle. */
  return [[[0, 0.5 - p / 2], [1, 0.5 - p / 2], [1, 0.5 + p / 2], [0, 0.5 + p / 2]]];
}

/** How long one revealed word or letter takes to fade in. */
export const REVEAL_FADE_SECONDS = 0.1;

export const DEFAULT_REVEAL_INTERVAL = 0.16;

/** The karaoke word highlight when a text style does not name one. */
export const DEFAULT_HIGHLIGHT_COLOR = '#FFD166';

/**
 * A styled span inside a text layer's value. Offsets are character indexes in JavaScript string
 * units, `start` inclusive and `end` exclusive, matching `selectionStart`/`selectionEnd`.
 */
export const TextRunSchema = z
  .object({
    start: z.number().int().nonnegative(),
    end: z.number().int().positive(),
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    underline: z.boolean().optional(),
    fontFamily: FONT_FAMILY.optional(),
    fontSize: z.number().finite().positive().max(400).optional(),
    color: z.string().regex(COLOR).optional(),
  })
  .strict();

export type TextRun = z.infer<typeof TextRunSchema>;

/**
 * Why a run list cannot apply to `value`, or null when it fits: sorted, non-overlapping, whole
 * character offsets inside the text.
 */
export function runsProblem(value: string, runs: readonly TextRun[]): string | null {
  let previousEnd = 0;
  for (let index = 0; index < runs.length; index++) {
    const run = runs[index]!;
    if (run.start < 0 || run.end <= run.start) {
      return `Inline run ${index + 1} must end after it starts.`;
    }
    if (run.end > value.length) {
      return `Inline run ${index + 1} ends at ${run.end}, past the ${value.length} characters of the text.`;
    }
    if (run.start < previousEnd) {
      return `Inline run ${index + 1} overlaps the run before it; runs must be sorted and must not overlap.`;
    }
    previousEnd = run.end;
  }
  return null;
}

/**
 * Shift runs when the words are edited. Characters before the changed span keep their offsets,
 * characters after it move by the length change, and a run wholly inside the replaced span is
 * dropped.
 */
export function remapRuns(value: string, runs: readonly TextRun[], next: string): TextRun[] {
  if (runs.length === 0 || next === value) return runs.map((run) => ({ ...run }));
  let prefix = 0;
  const limit = Math.min(value.length, next.length);
  while (prefix < limit && value[prefix] === next[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < limit - prefix &&
    value[value.length - 1 - suffix] === next[next.length - 1 - suffix]
  ) {
    suffix++;
  }
  const oldTail = value.length - suffix;
  const delta = next.length - value.length;
  const mapped: TextRun[] = [];
  for (const run of runs) {
    if (run.end <= prefix) {
      mapped.push({ ...run });
      continue;
    }
    if (run.start >= oldTail) {
      mapped.push({ ...run, start: run.start + delta, end: run.end + delta });
      continue;
    }
    /* The run touched the changed span: keep the part before it and/or after it. */
    const left = run.start < prefix ? [run.start, Math.min(run.end, prefix)] : null;
    const rightStart = Math.max(run.start, oldTail);
    const right = run.end > oldTail && run.end > rightStart ? [rightStart + delta, run.end + delta] : null;
    if (left && right) {
      mapped.push({ ...run, start: left[0]!, end: right[1]! });
    } else if (left) {
      if (left[1]! > left[0]!) mapped.push({ ...run, start: left[0]!, end: left[1]! });
    } else if (right && right[1]! > right[0]!) {
      mapped.push({ ...run, start: right[0]!, end: right[1]! });
    }
  }
  return mapped;
}

/** One slice of the value that shares a run and a reveal token. */
export type TextChunk = {
  text: string;
  start: number;
  end: number;
  /** Reveal token index; 0 when reveal is `none` or the slice is before any token. */
  token: number;
  run: TextRun | null;
};

type RevealToken = { start: number; end: number; index: number };

function revealTokens(value: string, reveal: Reveal): RevealToken[] {
  if (value.length === 0) return [];
  const pattern = reveal === 'words' ? /\S+\s*/g : reveal === 'letters' ? /\S\s*/g : null;
  if (pattern === null) return [{ start: 0, end: value.length, index: 0 }];
  const tokens: RevealToken[] = [];
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(value)) !== null) {
    if (match[0].length === 0) {
      pattern.lastIndex += 1;
      continue;
    }
    tokens.push({ start: match.index, end: match.index + match[0].length, index: tokens.length });
  }
  if (tokens.length === 0) return [{ start: 0, end: value.length, index: 0 }];
  /* Leading whitespace waits with the first word instead of showing alone. */
  const first = tokens[0]!;
  if (first.start > 0) tokens[0] = { ...first, start: 0 };
  return tokens;
}

/** How many words or letters a reveal steps through; 0 for an empty value. */
export function revealCount(value: string, reveal: Reveal): number {
  return revealTokens(value, reveal).length;
}

/**
 * Split a text layer into chunks that each share one inline run and one reveal token. The
 * renderer and the preview both walk these, so ASS tags and DOM spans stay in step.
 */
export function textChunks(value: string, runs: readonly TextRun[], reveal: Reveal = 'none'): TextChunk[] {
  if (value.length === 0) return [];
  const tokens = revealTokens(value, reveal);
  const bounds = new Set<number>([0, value.length]);
  for (const run of runs) {
    const start = Math.max(0, Math.min(value.length, run.start));
    const end = Math.max(0, Math.min(value.length, run.end));
    if (end > start) {
      bounds.add(start);
      bounds.add(end);
    }
  }
  for (const token of tokens) {
    bounds.add(token.start);
    bounds.add(token.end);
  }
  const points = [...bounds].sort((a, b) => a - b);
  const chunks: TextChunk[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const start = points[i]!;
    const end = points[i + 1]!;
    if (end <= start) continue;
    const run = runs.find((candidate) => candidate.start <= start && candidate.end >= end) ?? null;
    const token = tokens.find((candidate) => candidate.start <= start && candidate.end > start);
    chunks.push({ text: value.slice(start, end), start, end, token: token?.index ?? 0, run });
  }
  return chunks;
}

/** A run is only worth keeping when it changes something; the text layer carries the rest. */
export function hasRunStyle(run: TextRun): boolean {
  return (
    run.bold !== undefined ||
    run.italic !== undefined ||
    run.underline !== undefined ||
    run.fontFamily !== undefined ||
    run.fontSize !== undefined ||
    run.color !== undefined
  );
}

export type Rgb = { r: number; g: number; b: number };

export function hexToRgb(hex: string): Rgb {
  return {
    r: Number.parseInt(hex.slice(1, 3), 16),
    g: Number.parseInt(hex.slice(3, 5), 16),
    b: Number.parseInt(hex.slice(5, 7), 16),
  };
}

export function rgbToHex(rgb: Rgb): string {
  const channel = (value: number): string =>
    Math.max(0, Math.min(255, Math.round(value)))
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  return `#${channel(rgb.r)}${channel(rgb.g)}${channel(rgb.b)}`;
}

/** A colour partway from `from` to `to`; `t` is clamped to 0..1. */
export function mixHex(from: string, to: string, t: number): string {
  const amount = Math.max(0, Math.min(1, t));
  const a = hexToRgb(from);
  const b = hexToRgb(to);
  return rgbToHex({
    r: a.r + (b.r - a.r) * amount,
    g: a.g + (b.g - a.g) * amount,
    b: a.b + (b.b - a.b) * amount,
  });
}

/** CSS gradient angle → a unit vector pointing toward the end colour (CSS: 0° up, 90° right). */
export function gradientDirection(angle: number): { x: number; y: number } {
  const radians = (angle * Math.PI) / 180;
  return { x: Math.sin(radians), y: -Math.cos(radians) };
}

/**
 * Deterministic pseudo-random value in [0, 1) for token `index`. The ASS renderer and the DOM
 * preview both call this, so a scatter reveal lands every letter in the same spot.
 */
export function scatterSeed(index: number): number {
  const raw = Math.sin((index + 1) * 12.9898) * 43758.5453;
  return raw - Math.floor(raw);
}

export type GlitchStep = { at: number; dx: number; dy: number; alpha: number };

/**
 * Stepped jitter for the glitch entrance. `at` is a fraction of the entrance time, `dx`/`dy` are
 * offsets in em, `alpha` scales the line's own opacity. The last step settles on the true place.
 */
export const GLITCH_STEPS: readonly GlitchStep[] = [
  { at: 0, dx: -0.22, dy: 0.04, alpha: 0.3 },
  { at: 0.1, dx: 0.24, dy: -0.05, alpha: 0.85 },
  { at: 0.2, dx: -0.14, dy: 0.03, alpha: 0.45 },
  { at: 0.3, dx: 0.16, dy: -0.02, alpha: 1 },
  { at: 0.42, dx: -0.07, dy: 0.02, alpha: 0.65 },
  { at: 0.55, dx: 0.04, dy: -0.01, alpha: 1 },
  { at: 0.75, dx: 0, dy: 0, alpha: 1 },
];

/** The letter advance estimate the gradient box and curve layout share, in em. */
export const TEXT_ADVANCE_EM = 0.58;

export type CurveChar = {
  char: string;
  line: number;
  index: number;
  /** Offset from the block's centre anchor, in unscaled canvas pixels. */
  x: number;
  y: number;
  /** Clockwise rotation in degrees at the char's place on the arc. */
  rotation: number;
};

export type CurveLayout = {
  chars: CurveChar[];
  /** Widest line width; the anchor box the DOM uses for placement. */
  width: number;
  height: number;
  lineHeight: number;
};

/**
 * Lay a text block out along an arc for curved text. `curve` is the arc angle in degrees: positive
 * arches upward (ends drop), negative dips into a smile. Characters are evenly spaced by the same
 * em advance the renderer uses to guess a text box, and each turns to follow the tangent. Lines
 * are stacked on top of each other, each with its own centred arc. A straight (`0`) curve lays
 * the characters out on a line so the same consumer handles both cases.
 */
export type TextAdvance = (char: string, index: number, line: string) => number;

function lineAdvances(line: string, fontSize: number, letterSpacing: number, advanceOf?: TextAdvance): number[] {
  return Array.from(line, (char, index) => {
    const glyph = advanceOf === undefined ? fontSize * TEXT_ADVANCE_EM : advanceOf(char, index, line);
    return glyph + letterSpacing;
  });
}

export function curveLayout(
  value: string,
  curve: number,
  fontSize: number,
  letterSpacing: number,
  lineHeightFactor = 1.18,
  advanceOf?: TextAdvance,
): CurveLayout {
  const lines = value.split('\n');
  const lineHeight = fontSize * lineHeightFactor;
  const sign = curve >= 0 ? 1 : -1;
  const radians = (Math.min(180, Math.abs(curve)) * Math.PI) / 180;
  const chars: CurveChar[] = [];
  let widest = 1;
  lines.forEach((line, lineIndex) => {
    if (line.length === 0) return;
    const advances = lineAdvances(line, fontSize, letterSpacing, advanceOf);
    const width = advances.reduce((total, entry) => total + entry, 0);
    widest = Math.max(widest, width);
    const radius = radians > 1e-6 && line.length > 1 ? width / radians : 0;
    const rowY = (lineIndex - (lines.length - 1) / 2) * lineHeight;
    let cursor = 0;
    for (let i = 0; i < line.length; i++) {
      const advance = advances[i]!;
      const s = cursor + advance / 2 - width / 2;
      cursor += advance;
      const theta = radius > 0 ? s / radius : 0;
      const x = radius > 0 ? radius * Math.sin(theta) : s;
      const localY = radius > 0 ? sign * radius * (1 - Math.cos(theta)) : 0;
      const rotation = radius > 0 ? (sign * theta * 180) / Math.PI : 0;
      chars.push({ char: line[i]!, line: lineIndex, index: i, x, y: rowY + localY, rotation });
    }
  });
  return { chars, width: widest, height: Math.max(1, lines.length) * lineHeight, lineHeight };
}

/** A flattened point on a text path, in canvas pixels, with its distance from the start. */
type PathSample = { x: number; y: number; len: number };

function flattenTextPath(path: TextPath, width: number, height: number): PathSample[] {
  const samples: PathSample[] = [];
  const toPx = (point: { x: number; y: number }) => ({ x: point.x * width, y: point.y * height });
  const push = (x: number, y: number): void => {
    const last = samples[samples.length - 1];
    const len = last === undefined ? 0 : last.len + Math.hypot(x - last.x, y - last.y);
    samples.push({ x, y, len });
  };
  const first = toPx(path[0]!);
  push(first.x, first.y);
  for (let i = 1; i < path.length; i++) {
    const from = path[i - 1]!;
    const to = path[i]!;
    const p0 = toPx(from);
    const p3 = toPx(to);
    const outHandle = from.out === undefined ? null : toPx(from.out);
    const inHandle = to.in === undefined ? null : toPx(to.in);
    if (outHandle !== null || inHandle !== null) {
      /* A single handle is a quadratic: raise it to an equivalent cubic with both controls equal. */
      const aOut = outHandle ?? inHandle!;
      const bIn = inHandle ?? outHandle!;
      const steps = 28;
      for (let k = 1; k <= steps; k++) {
        const t = k / steps;
        const mt = 1 - t;
        push(
          mt * mt * mt * p0.x + 3 * mt * mt * t * aOut.x + 3 * mt * t * t * bIn.x + t * t * t * p3.x,
          mt * mt * mt * p0.y + 3 * mt * mt * t * aOut.y + 3 * mt * t * t * bIn.y + t * t * t * p3.y,
        );
      }
    } else {
      push(p3.x, p3.y);
    }
  }
  return samples;
}

function sampleAtPath(samples: PathSample[], total: number, at: number): { x: number; y: number; rotation: number } {
  const first = samples[0]!;
  if (total <= 1e-9 || samples.length < 2) return { x: first.x, y: first.y, rotation: 0 };
  const s = Math.max(0, Math.min(total, at));
  let low = 0;
  let high = samples.length - 1;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (samples[mid]!.len <= s) low = mid;
    else high = mid;
  }
  const a = samples[low]!;
  const b = samples[high]!;
  const span = b.len - a.len;
  const t = span > 1e-9 ? (s - a.len) / span : 0;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const rotation = dx === 0 && dy === 0 ? 0 : (Math.atan2(dy, dx) * 180) / Math.PI;
  return { x: a.x + dx * t, y: a.y + dy * t, rotation };
}

/** A path layout measured in canvas pixels, with the anchor being the path's bounding-box centre. */
export type PathLayout = CurveLayout & {
  anchorX: number;
  anchorY: number;
};

/**
 * Lay a text block along an arbitrary path (a polyline, or cubic/quadratic beziers through each
 * node's `in`/`out` handles). Nodes arrive in normalized 0..1 canvas space and are scaled by the
 * canvas size, so the export and the preview produce the same baseline. The text is centred on
 * the path's arc length with the same em advance `curveLayout` uses; every glyph turns to the
 * clockwise tangent at its place. Multi-line blocks stack along the path's local normal. Returned
 * `x`/`y` are offsets from `anchorX`/`anchorY` (the path's bounding-box centre) in canvas pixels.
 */
export function pathLayout(
  value: string,
  path: TextPath,
  fontSize: number,
  letterSpacing: number,
  canvasW: number,
  canvasH: number,
  lineHeightFactor = 1.18,
  advanceOf?: TextAdvance,
): PathLayout {
  const lines = value.split('\n');
  const defaultAdvance = fontSize * TEXT_ADVANCE_EM + letterSpacing;
  let maxAdvance = defaultAdvance;
  const lineHeight = fontSize * lineHeightFactor;
  const samples = flattenTextPath(path, canvasW, canvasH);
  const total = samples[samples.length - 1]?.len ?? 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const sample of samples) {
    minX = Math.min(minX, sample.x);
    maxX = Math.max(maxX, sample.x);
    minY = Math.min(minY, sample.y);
    maxY = Math.max(maxY, sample.y);
  }
  const anchorX = (minX + maxX) / 2;
  const anchorY = (minY + maxY) / 2;
  const chars: CurveChar[] = [];
  let glyphMinX = Infinity;
  let glyphMaxX = -Infinity;
  let glyphMinY = Infinity;
  let glyphMaxY = -Infinity;
  lines.forEach((line, lineIndex) => {
    if (line.length === 0) return;
    const advances = lineAdvances(line, fontSize, letterSpacing, advanceOf);
    const width = advances.reduce((sum, entry) => sum + entry, 0);
    if (advances.length > 0) maxAdvance = Math.max(maxAdvance, ...advances);
    const rowY = (lineIndex - (lines.length - 1) / 2) * lineHeight;
    let cursor = 0;
    for (let i = 0; i < line.length; i++) {
      const advance = advances[i]!;
      const at = total / 2 + cursor + advance / 2 - width / 2;
      cursor += advance;
      const sample = sampleAtPath(samples, total, at);
      const radians = (sample.rotation * Math.PI) / 180;
      /* Local normal points down for a left-to-right path; `+rowY` stacks lines downward. */
      const x = sample.x - Math.sin(radians) * rowY;
      const y = sample.y + Math.cos(radians) * rowY;
      glyphMinX = Math.min(glyphMinX, x);
      glyphMaxX = Math.max(glyphMaxX, x);
      glyphMinY = Math.min(glyphMinY, y);
      glyphMaxY = Math.max(glyphMaxY, y);
      chars.push({ char: line[i]!, line: lineIndex, index: i, x: x - anchorX, y: y - anchorY, rotation: sample.rotation });
    }
  });
  const width = chars.length === 0 ? 1 : Math.max(1, glyphMaxX - glyphMinX + Math.abs(maxAdvance));
  const height = chars.length === 0 ? 1 : Math.max(1, glyphMaxY - glyphMinY + lineHeight);
  return { chars, width, height, lineHeight, anchorX, anchorY };
}

/** True when a text layer follows a path; an absent or cleared path falls back to `curve`/straight. */
export function hasTextPath(path: TextPath | null | undefined): path is TextPath {
  return path !== null && path !== undefined && path.length >= 2;
}

function formatPathNumber(value: number): string {
  return String(Number(value.toFixed(4)));
}

/**
 * Serialise a text path as a compact SVG-style path in normalized 0..1 space: `M` starts at the
 * first anchor, `L` adds a straight segment, `C` uses both anchors' cubic handles and `Q` uses a
 * single handle. The TextPanel edits this string and `parseTextPathData` reads it back.
 */
export function formatTextPathData(path: TextPath): string {
  if (path.length === 0) return '';
  const parts: string[] = [`M ${formatPathNumber(path[0]!.x)} ${formatPathNumber(path[0]!.y)}`];
  for (let index = 1; index < path.length; index++) {
    const from = path[index - 1]!;
    const to = path[index]!;
    const end = `${formatPathNumber(to.x)} ${formatPathNumber(to.y)}`;
    if (from.out !== undefined && to.in !== undefined) {
      parts.push(
        `C ${formatPathNumber(from.out.x)} ${formatPathNumber(from.out.y)} ${formatPathNumber(to.in.x)} ${formatPathNumber(to.in.y)} ${end}`,
      );
    } else if (from.out !== undefined) {
      parts.push(`Q ${formatPathNumber(from.out.x)} ${formatPathNumber(from.out.y)} ${end}`);
    } else if (to.in !== undefined) {
      parts.push(`Q ${formatPathNumber(to.in.x)} ${formatPathNumber(to.in.y)} ${end}`);
    } else {
      parts.push(`L ${end}`);
    }
  }
  return parts.join(' ');
}

/**
 * Parse a path string from the TextPanel into normalized anchors, or null when it cannot be read.
 * Accepts an SVG-style subset (`M`/`m`, `L`/`l`, `C`/`c`, `Q`/`q`; repeated coordinate groups
 * continue the command) or a plain list of `x,y` pairs for a polyline. Every number must be in
 * 0..1 and the result must hold 2..64 anchors, the same limits the schema enforces.
 */
export function parseTextPathData(value: string): TextPath | null {
  const source = value.trim();
  if (source.length === 0) return null;
  if (!/^[MLCQmlcq0-9eE+\-.,\s]+$/.test(source)) return null;
  const tokens = source.match(/[MLCQmlcq]|-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g);
  if (tokens === null || tokens.join('').replace(/[\s,]/g, '').length !== source.replace(/[\s,]/g, '').length) {
    return null;
  }
  const numbersOnly = !/[MLCQmlcq]/.test(source);
  const nodes: TextPathNode[] = [];
  const addNode = (x: number, y: number): TextPathNode => {
    const node: TextPathNode = { x, y };
    nodes.push(node);
    return node;
  };
  let index = 0;
  const number = (): number | null => {
    const token = tokens[index];
    if (token === undefined || /^[MLCQmlcq]$/.test(token)) return null;
    index += 1;
    const parsed = Number(token);
    return Number.isFinite(parsed) ? parsed : null;
  };
  if (numbersOnly) {
    while (index < tokens.length) {
      const x = number();
      const y = number();
      if (x === null || y === null) return null;
      addNode(x, y);
    }
  } else {
    let command: string | null = null;
    let curX = 0;
    let curY = 0;
    while (index < tokens.length) {
      const token = tokens[index]!;
      if (/^[MLCQmlcq]$/.test(token)) {
        command = token;
        index += 1;
        if (index >= tokens.length) return null;
      }
      if (command === null) return null;
      const current: string = command;
      if (current === 'M' || current === 'm') {
        /* One continuous baseline only: a second M after anchors exist begins another subpath. */
        if (nodes.length > 0) return null;
        const x = number();
        const y = number();
        if (x === null || y === null) return null;
        curX = x;
        curY = y;
        addNode(curX, curY);
        /* Following pairs after M/m are treated as implicit L/l, as SVG does. */
        command = current === 'M' ? 'L' : 'l';
        continue;
      }
      if (current === 'L' || current === 'l') {
        const x = number();
        const y = number();
        if (x === null || y === null) return null;
        const clean = (number: number): number => Number(number.toPrecision(12));
        curX = current === 'l' ? clean(curX + x) : x;
        curY = current === 'l' ? clean(curY + y) : y;
        addNode(curX, curY);
        continue;
      }
      if (current === 'C' || current === 'c') {
        if (nodes.length === 0) return null;
        const c1x = number();
        const c1y = number();
        const c2x = number();
        const c2y = number();
        const x = number();
        const y = number();
        if (c1x === null || c1y === null || c2x === null || c2y === null || x === null || y === null) return null;
        const rel = current === 'c';
        const clean = (number: number): number => Number(number.toPrecision(12));
        const out = { x: rel ? clean(curX + c1x) : c1x, y: rel ? clean(curY + c1y) : c1y };
        const incoming = { x: rel ? clean(curX + c2x) : c2x, y: rel ? clean(curY + c2y) : c2y };
        const endX = rel ? clean(curX + x) : x;
        const endY = rel ? clean(curY + y) : y;
        const previous = nodes[nodes.length - 1]!;
        previous.out = out;
        curX = endX;
        curY = endY;
        addNode(endX, endY).in = incoming;
        continue;
      }
      /* Q / q: one quadratic control stored as the segment's outgoing handle. */
      if (nodes.length === 0) return null;
      const cx = number();
      const cy = number();
      const x = number();
      const y = number();
      if (cx === null || cy === null || x === null || y === null) return null;
      const rel = current === 'q';
      const clean = (number: number): number => Number(number.toPrecision(12));
      const control = { x: rel ? clean(curX + cx) : cx, y: rel ? clean(curY + cy) : cy };
      nodes[nodes.length - 1]!.out = control;
      curX = rel ? clean(curX + x) : x;
      curY = rel ? clean(curY + y) : y;
      addNode(curX, curY);
    }
  }
  const parsed = TextPathSchema.safeParse(nodes);
  return parsed.success ? parsed.data : null;
}

/* ------------------------------------------------------------------------------------------------
   A29 — composable text animators with range selectors
   Each animator drives one numeric text property from `from` (weight 0) to `to` (weight 1) over a
   selector window; several animators stack on the same characters (opacity and scale multiply,
   rotation/x/y/blur/tracking add). The renderer and the preview read the same evaluator.
   ------------------------------------------------------------------------------------------------ */

export const TEXT_ANIMATOR_PROPERTIES = ['opacity', 'scale', 'rotation', 'x', 'y', 'blur', 'tracking'] as const;
export type TextAnimatorProperty = (typeof TEXT_ANIMATOR_PROPERTIES)[number];
export const TextAnimatorPropertySchema = z.enum(TEXT_ANIMATOR_PROPERTIES);

export const TEXT_SELECTOR_TYPES = ['range', 'chars', 'words', 'lines'] as const;
export type TextSelectorType = (typeof TEXT_SELECTOR_TYPES)[number];
export const TextSelectorTypeSchema = z.enum(TEXT_SELECTOR_TYPES);

export const TEXT_ANIMATORS_MAX = 16;

/** Valid `from`/`to` range per animator property. */
export const TEXT_ANIMATOR_RANGES: Record<TextAnimatorProperty, { min: number; max: number }> = {
  opacity: { min: 0, max: 1 },
  scale: { min: 0, max: 4 },
  rotation: { min: -360, max: 360 },
  x: { min: -2000, max: 2000 },
  y: { min: -2000, max: 2000 },
  blur: { min: 0, max: 40 },
  tracking: { min: -20, max: 100 },
};

/**
 * Which characters an animator reaches: `range` every character, `chars` non-space characters,
 * `words` whole words, `lines` whole lines. `start`/`end` are percentages of the unit count and
 * `offset` shifts the window (wrapping around the text); `advanced` ramps the weight across the
 * window instead of switching it on.
 */
export const TextSelectorSchema = z
  .object({
    type: TextSelectorTypeSchema.default('range'),
    start: z.number().finite().min(0).max(100).default(0),
    end: z.number().finite().min(0).max(100).default(100),
    offset: z.number().finite().min(-100).max(100).default(0),
    advanced: z.boolean().default(false),
  })
  .strict()
  .refine((selector) => selector.start <= selector.end, { message: 'selector start must not be greater than end' });
export type TextSelector = z.infer<typeof TextSelectorSchema>;

export const TextAnimatorSchema = z
  .object({
    property: TextAnimatorPropertySchema,
    from: z.number().finite(),
    to: z.number().finite(),
    selector: TextSelectorSchema.default({ type: 'range', start: 0, end: 100, offset: 0, advanced: false }),
  })
  .strict()
  .superRefine((animator, ctx) => {
    const range = TEXT_ANIMATOR_RANGES[animator.property];
    for (const key of ['from', 'to'] as const) {
      if (animator[key] < range.min || animator[key] > range.max) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [key],
          message: `${animator.property} ${key} must be ${range.min}..${range.max}`,
        });
      }
    }
  });
export type TextAnimator = z.infer<typeof TextAnimatorSchema>;

export const TextAnimatorsSchema = z.array(TextAnimatorSchema).max(TEXT_ANIMATORS_MAX);
export type TextAnimators = z.infer<typeof TextAnimatorsSchema>;

export type TextAnimatorState = {
  opacity: number;
  scale: number;
  rotation: number;
  x: number;
  y: number;
  blur: number;
  tracking: number;
};

export const TEXT_ANIMATOR_IDENTITY: TextAnimatorState = { opacity: 1, scale: 1, rotation: 0, x: 0, y: 0, blur: 0, tracking: 0 };

/** One character of a text value with its inline run and reveal token, shared by ASS and DOM. */
export type TextChar = { text: string; index: number; run: TextRun | null; token: number };

export function textChars(value: string, runs: readonly TextRun[], reveal: Reveal = 'none'): TextChar[] {
  const tokens = revealTokens(value, reveal);
  const chars: TextChar[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const run = runs.find((candidate) => candidate.start <= index && candidate.end > index) ?? null;
    const token = tokens.find((candidate) => candidate.start <= index && candidate.end > index)?.index ?? 0;
    chars.push({ text: value[index]!, index, run, token });
  }
  return chars;
}

/** The selector unit (index and count) a character belongs to; null when the unit skips it. */
function selectorUnit(value: string, type: TextSelectorType, charIndex: number): { index: number; count: number } | null {
  if (type === 'lines') {
    const lines = value.split('\n');
    let cursor = 0;
    for (let line = 0; line < lines.length; line += 1) {
      const length = lines[line]!.length;
      if (charIndex <= cursor + length) return { index: line, count: lines.length };
      cursor += length + 1;
    }
    return { index: lines.length - 1, count: lines.length };
  }
  if (type === 'words') {
    const words: Array<{ start: number; end: number }> = [];
    const pattern = /\S+/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(value)) !== null) words.push({ start: match.index, end: match.index + match[0].length });
    if (words.length === 0) return null;
    for (let word = 0; word < words.length; word += 1) {
      if (charIndex >= words[word]!.start && charIndex < words[word]!.end) return { index: word, count: words.length };
    }
    /* Whitespace between words belongs to the word before it (leading space to the first word). */
    let owner = 0;
    for (let word = 0; word < words.length; word += 1) if (words[word]!.start <= charIndex) owner = word;
    return { index: owner, count: words.length };
  }
  if (type === 'chars') {
    if (/\s/.test(value[charIndex] ?? '')) return null;
    let index = 0;
    let count = 0;
    for (let i = 0; i < value.length; i += 1) {
      if (/\s/.test(value[i]!)) continue;
      if (i < charIndex) index += 1;
      count += 1;
    }
    return { index, count };
  }
  return { index: charIndex, count: value.length };
}

const wrap01 = (value: number): number => ((value % 1) + 1) % 1;

/** Selector weight 0..1 for one unit: 1 inside the window, 0 outside, or a linear ramp when advanced. */
export function textSelectorWeight(selector: TextSelector, unitIndex: number, unitCount: number): number {
  if (unitCount <= 0) return 0;
  const start = selector.start / 100;
  const end = selector.end / 100;
  const position = wrap01((unitIndex + 0.5) / unitCount - selector.offset / 100);
  if (position < start || position >= end) return 0;
  if (!selector.advanced) return 1;
  const span = end - start;
  if (span <= 1e-9) return 1;
  return Math.max(0, Math.min(1, (position - start) / span));
}

/** The composed animator state for one character: opacity and scale multiply, the rest add. */
export function textAnimatorStateAt(animators: readonly TextAnimator[], value: string, charIndex: number): TextAnimatorState {
  const state: TextAnimatorState = { ...TEXT_ANIMATOR_IDENTITY };
  if (animators.length === 0 || value.length === 0) return state;
  for (const animator of animators) {
    const unit = selectorUnit(value, animator.selector.type, charIndex);
    if (unit === null) continue;
    const weight = textSelectorWeight(animator.selector, unit.index, unit.count);
    const raw = animator.from + (animator.to - animator.from) * weight;
    switch (animator.property) {
      case 'opacity':
        state.opacity *= Math.max(0, Math.min(1, raw));
        break;
      case 'scale':
        state.scale *= Math.max(0, raw);
        break;
      case 'rotation':
        state.rotation += raw;
        break;
      case 'x':
        state.x += raw;
        break;
      case 'y':
        state.y += raw;
        break;
      case 'blur':
        state.blur += Math.max(0, raw);
        break;
      case 'tracking':
        state.tracking += raw;
        break;
    }
  }
  return state;
}

/** True when any animator moves characters horizontally or vertically (the renderer uses glyph events). */
export function hasTextAnimatorOffsets(animators: readonly TextAnimator[]): boolean {
  return animators.some((animator) => animator.property === 'x' || animator.property === 'y');
}
