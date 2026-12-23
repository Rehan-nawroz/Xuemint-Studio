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
export function curveLayout(
  value: string,
  curve: number,
  fontSize: number,
  letterSpacing: number,
  lineHeightFactor = 1.18,
): CurveLayout {
  const lines = value.split('\n');
  const advance = fontSize * TEXT_ADVANCE_EM + letterSpacing;
  const lineHeight = fontSize * lineHeightFactor;
  const sign = curve >= 0 ? 1 : -1;
  const radians = (Math.min(180, Math.abs(curve)) * Math.PI) / 180;
  const chars: CurveChar[] = [];
  let widest = 1;
  lines.forEach((line, lineIndex) => {
    if (line.length === 0) return;
    const width = line.length * advance;
    widest = Math.max(widest, width);
    const radius = radians > 1e-6 && line.length > 1 ? width / radians : 0;
    const rowY = (lineIndex - (lines.length - 1) / 2) * lineHeight;
    for (let i = 0; i < line.length; i++) {
      const s = (i + 0.5) * advance - width / 2;
      const theta = radius > 0 ? s / radius : 0;
      const x = radius > 0 ? radius * Math.sin(theta) : s;
      const localY = radius > 0 ? sign * radius * (1 - Math.cos(theta)) : 0;
      const rotation = radius > 0 ? (sign * theta * 180) / Math.PI : 0;
      chars.push({ char: line[i]!, line: lineIndex, index: i, x, y: rowY + localY, rotation });
    }
  });
  return { chars, width: widest, height: Math.max(1, lines.length) * lineHeight, lineHeight };
}
