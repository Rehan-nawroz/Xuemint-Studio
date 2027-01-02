import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  EASED_ANIMATIONS,
  GLITCH_STEPS,
  MASK_ANIMATIONS,
  MASK_STEPS,
  REVEAL_FADE_SECONDS,
  TOKEN_REVEAL_ANIMATIONS,
  baseStyleFor,
  curveLayout,
  fontInstanceFamily,
  frameRects,
  gradientDirection,
  hasTextAnimatorOffsets,
  hasTextPath,
  instanceVariableFont,
  measureFontLine,
  readFontMetrics,
  pathLayout,
  maskRegions,
  mixHex,
  resolveTextStyle,
  scatterSeed,
  textAnimatorStateAt,
  textChars,
  textChunks,
  textEntranceFadeSeconds,
  textEntranceSeconds,
  textExitFadeSeconds,
  textureErosion,
  textureGlyph,
  type CaptionStyle,
  type Clip,
  type ClipText,
  type FontMetrics,
  type FontVariation,
  type Project,
  type ResolvedTextStyle,
  type TextAnimation,
  type TextAnimatorProperty,
  type TextAnimatorState,
  type TextAdvance,
  type TextBlend,
  type TextTexture,
  type TextEasing,
  type Track,
} from '@xuemint/schema';

export type AssOptions = {
  width: number;
  height: number;
  /* Only emit cues whose resolved blend mode matches; the graph builds one document per mode. */
  blend?: TextBlend;
  /* Every colour becomes white, so the document can serve as the alpha mask of a blended caption pass. */
  silhouette?: boolean;
  /* Families of the project's variable fonts; a style naming one with axis values renders as its instance. */
  variableFamilies?: ReadonlySet<string>;
  /* Where bundled fonts live, so gradient boxes can measure real glyph ink instead of estimating it. */
  projectDir?: string;
};

/* captionsToAss builds one options object per document; the cue helpers receive only that object. */
const optionProjects = new WeakMap<AssOptions, Project>();
const fontMetricsCache = new Map<string, FontMetrics | null>();

function fontMetricsFor(
  project: Project,
  family: string,
  variations: readonly FontVariation[],
  projectDir: string,
): FontMetrics | null {
  const font = project.fonts.find((entry) => entry.family.toLowerCase() === family.toLowerCase());
  if (font === undefined) return null;
  const file = join(projectDir, font.path);
  const axisKey =
    font.axes.length > 0 && variations.length > 0
      ? variations
          .map((entry) => `${entry.axis.toLowerCase()}=${entry.value}`)
          .sort()
          .join(',')
      : '';
  const key = `${file}|${axisKey}`;
  const cached = fontMetricsCache.get(key);
  if (cached !== undefined) return cached;
  let metrics: FontMetrics | null = null;
  try {
    let bytes: Uint8Array = readFileSync(file);
    if (axisKey !== '') {
      const instanced = instanceVariableFont(bytes, variations, fontInstanceFamily(font.family, variations));
      if (instanced !== null) bytes = instanced;
    }
    metrics = readFontMetrics(bytes);
  } catch {
    metrics = null;
  }
  fontMetricsCache.set(key, metrics);
  return metrics;
}

/** Real glyph advances from the bundled font, so condensed families lay out at their true width. */
function textAdvanceFor(style: ResolvedTextStyle, opts: AssOptions): TextAdvance | undefined {
  const project = optionProjects.get(opts);
  if (project === undefined || opts.projectDir === undefined) return undefined;
  const metrics = fontMetricsFor(project, style.fontFamily, style.fontVariations, opts.projectDir);
  if (metrics === null) return undefined;
  const scale = style.fontSize / (metrics.ascent + metrics.descent);
  return (char) => metrics.advanceOf(metrics.glyphId(char.codePointAt(0)!)) * scale;
}

/** The family libass should look for: the static instance when a variable font has axis values set. */
function instanceFamily(
  family: string,
  variations: readonly FontVariation[],
  variableFamilies: ReadonlySet<string> | undefined,
): string {
  if (variations.length === 0 || variableFamilies === undefined || !variableFamilies.has(family)) return family;
  return fontInstanceFamily(family, variations);
}

/* ASS alignment is a 3×3 grid numbered from the bottom left, so the row comes from the track's
   vertical position and the column from the clip's align. */
const ROW: Record<CaptionStyle['position'], number> = { bottom: 0, center: 1, top: 2 };
const COLUMN: Record<ClipText['align'], number> = { left: 0, center: 1, right: 2 };

function alignment(style: CaptionStyle, align: ClipText['align']): number {
  return ROW[style.position] * 3 + COLUMN[align] + 1;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** ASS times are `H:MM:SS.cc`, and libass truncates rather than rounds. */
export function assTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds * 100));
  const hours = Math.floor(total / 360000);
  const minutes = Math.floor(total / 6000) % 60;
  const secs = Math.floor(total / 100) % 60;
  return `${hours}:${pad2(minutes)}:${pad2(secs)}.${pad2(total % 100)}`;
}

/** `#RRGGBB` becomes ASS's `&H00BBGGRR`: the colour channels are reversed, not the digits. */
export function assColor(hex: string): string {
  const red = hex.slice(1, 3);
  const green = hex.slice(3, 5);
  const blue = hex.slice(5, 7);
  return `&H00${blue}${green}${red}`.toUpperCase();
}

/** ASS stores opacity as an inverted alpha byte ahead of the same BGR colour. */
export function assColorAlpha(hex: string, opacity: number): string {
  const alpha = Math.round((1 - Math.min(1, Math.max(0, opacity))) * 255)
    .toString(16)
    .padStart(2, '0');
  const red = hex.slice(1, 3);
  const green = hex.slice(3, 5);
  const blue = hex.slice(5, 7);
  return `&H${alpha}${blue}${green}${red}`.toUpperCase();
}

/**
 * Only braces and newlines mean something to ASS. Quotes and backslashes are literal there,
 * and a bare `%` is literal too, which is why captions are not drawn with drawtext.
 */
export function escapeAssText(value: string): string {
  return value.replace(/\{/g, '\\{').replace(/\}/g, '\\}').replace(/\r?\n/g, '\\N');
}

/**
 * One `Style:` line; a box swaps the outline for a filled backing in the box colour.
 * BorderStyle 3 paints its opaque box with OutlineColour (BackColour is only the drop shadow), so a
 * box must put its box colour in the outline column — dropping it in BackColour made libass paint the
 * box in `outlineColor` (plain black) while the preview showed `boxColor`.
 */
export function styleLine(name: string, style: CaptionStyle): string {
  const border = style.box ? 3 : 1;
  const outline = style.box ? style.boxColor : style.outlineColor;
  const back = style.shadowColor;
  return [
    `Style: ${name}`,
    style.fontFamily,
    String(style.fontSize),
    assColor(style.color),
    assColor(style.color),
    assColorAlpha(outline, style.box ? style.boxOpacity : 1),
    assColor(back),
    style.bold ? '-1' : '0',
    style.italic ? '-1' : '0',
    style.underline ? '-1' : '0',
    '0',
    '100',
    '100',
    String(style.letterSpacing),
    '0',
    String(border),
    String(style.box ? style.boxPadding : style.outlineWidth),
    String(style.shadow),
    String(alignment(style, 'center')),
    String(style.margin),
    String(style.margin),
    String(style.margin),
    '1',
  ].join(',');
}

type Cue = {
  clip: Clip & { text: ClipText };
  track: Track;
  trackIndex: number;
  base: CaptionStyle;
  resolved: ResolvedTextStyle;
  advanced: boolean;
  name: string;
};

/* Fields that need a whole style line; size, colour and alignment can be overridden per line. */
const ADVANCED_STYLE_FIELDS = [
  'fontFamily',
  'fontVariations',
  'bold',
  'italic',
  'underline',
  'letterSpacing',
  'uppercase',
  'outlineColor',
  'outlineWidth',
  'shadow',
  'shadowColor',
  'box',
  'boxColor',
  'boxOpacity',
  'boxPadding',
] as const;

function hasAdvancedStyle(text: ClipText): boolean {
  return ADVANCED_STYLE_FIELDS.some((field) => text[field] !== undefined);
}

function cuesOf(project: Project): Cue[] {
  const cues: Cue[] = [];
  project.tracks.forEach((track, trackIndex) => {
    if (track.hidden) return;
    const base = baseStyleFor(track);
    for (const clip of track.clips) {
      if (clip.text === null) continue;
      cues.push({
        clip: clip as Clip & { text: ClipText },
        track,
        trackIndex,
        base,
        resolved: resolveTextStyle(track, clip),
        advanced: hasAdvancedStyle(clip.text),
        name: '',
      });
    }
  });
  return cues.sort((a, b) => a.clip.start - b.clip.start);
}

type Point = { x: number; y: number };

/**
 * Where this line would sit with no entrance motion. Each axis is its own: a set `x` or `y`
 * places that axis, and the missing one falls back to the align column or the track's row.
 */
function pointOf(cue: Cue, opts: AssOptions): Point {
  const text = cue.clip.text;
  const style = cue.resolved;
  const x =
    text.x !== undefined
      ? text.x * opts.width
      : text.align === 'left'
        ? style.margin
        : text.align === 'right'
          ? opts.width - style.margin
          : opts.width / 2;
  const y =
    text.y !== undefined
      ? text.y * opts.height
      : style.position === 'top'
        ? style.margin
        : style.position === 'center'
          ? opts.height / 2
          : opts.height - style.margin;
  return { x, y };
}

/** A line turns on its centre when it is placed by `y`; a running row turns on its top or bottom edge. */
function rowOf(text: ClipText, style: CaptionStyle): number {
  return text.y !== undefined ? 1 : ROW[style.position];
}

function alignmentOf(text: ClipText, style: CaptionStyle): number {
  return rowOf(text, style) * 3 + COLUMN[text.align] + 1;
}

function freePosition(text: ClipText): boolean {
  return text.x !== undefined || text.y !== undefined;
}

/** ASS stores opacity as an inverted alpha byte; the line-level alpha from clip opacity. */
function lineAlpha(clip: Clip): string {
  return alphaByte(clip.opacity);
}

function alphaByte(opacity: number): string {
  return Math.round((1 - Math.max(0, Math.min(1, opacity))) * 255)
    .toString(16)
    .padStart(2, '0')
    .toUpperCase();
}

/** A per-token animation only drives tokens when reveal is on; otherwise the line animates. */
function tokenAnimationOf(animation: TextAnimation, reveal: string): TextAnimation | null {
  return reveal !== 'none' && TOKEN_REVEAL_ANIMATIONS.has(animation) ? animation : null;
}

const RUN_KEYS = ['bold', 'italic', 'underline', 'fontFamily', 'fontSize', 'color'] as const;

function runTag(key: (typeof RUN_KEYS)[number], value: string): string {
  switch (key) {
    case 'bold':
      return `\\b${value}`;
    case 'italic':
      return `\\i${value}`;
    case 'underline':
      return `\\u${value}`;
    case 'fontFamily':
      return `\\fn${value}`;
    case 'fontSize':
      return `\\fs${value}`;
    case 'color':
      return `\\c${assColor(value)}&`;
  }
}

const GRADIENT_BANDS = 32;

/**
 * The words of one line as ASS text: plain text as-is, or `{tags}chunk` pieces when inline runs
 * or reveal timing are set. Run tags override the style line and are reset on the next chunk;
 * reveal tags start each token transparent and animate it to the line's base alpha.
 */
function tokenRevealTags(
  token: number,
  animation: TextAnimation | null,
  cue: Cue,
  baseColor: string,
  baseRotation = 0,
  forceFlat = false,
): string[] {
  const style = cue.resolved;
  const fadeMs = Math.round(REVEAL_FADE_SECONDS * 1000);
  const stepMs = Math.round(style.revealInterval * 1000);
  const alpha = lineAlpha(cue.clip);
  const delay = token * stepMs;
  const rest = Math.round(baseRotation * 100) / 100;
  if (animation === 'typewriter') {
    /* Hard switch: a letter is either typed or not, no fade. */
    return [`\\alpha&HFF&`, `\\t(${delay},${delay + 10},\\alpha&H${alpha}&)`];
  }
  if (animation === 'karaoke') {
    /* The word starts in the line colour and switches to the highlight at its turn. */
    const highlight = forceFlat ? baseColor : style.highlightColor;
    return [`\\c${assColor(baseColor)}&`, `\\t(${delay},${delay + 10},\\c${assColor(highlight)}&)`];
  }
  if (animation === 'wave') {
    return [
      `\\alpha&HFF&\\frz${rest - 10}\\fscx84\\fscy84`,
      `\\t(${delay},${delay + 150},\\alpha&H${alpha}&\\frz${rest + 7}\\fscx108\\fscy108)`,
      `\\t(${delay + 150},${delay + 330},\\frz${rest - 4}\\fscx96\\fscy96)`,
      `\\t(${delay + 330},${delay + 540},\\frz${rest}\\fscx100\\fscy100)`,
    ];
  }
  if (animation === 'bounce') {
    return [
      `\\alpha&HFF&\\fscx30\\fscy30`,
      `\\t(${delay},${delay + 90},\\alpha&H${alpha}&\\fscx118\\fscy118)`,
      `\\t(${delay + 90},${delay + 190},\\fscx88\\fscy88)`,
      `\\t(${delay + 190},${delay + 310},\\fscx105\\fscy105)`,
      `\\t(${delay + 310},${delay + 430},\\fscx100\\fscy100)`,
    ];
  }
  if (animation === 'elastic') {
    return [
      `\\alpha&HFF&\\fscx40\\fscy40`,
      `\\t(${delay},${delay + 120},\\alpha&H${alpha}&\\fscx132\\fscy132)`,
      `\\t(${delay + 120},${delay + 240},\\fscx86\\fscy86)`,
      `\\t(${delay + 240},${delay + 360},\\fscx110\\fscy110)`,
      `\\t(${delay + 360},${delay + 470},\\fscx95\\fscy95)`,
      `\\t(${delay + 470},${delay + 580},\\fscx100\\fscy100)`,
    ];
  }
  if (animation === 'scatter') {
    const seedA = scatterSeed(token * 2);
    const seedB = scatterSeed(token * 2 + 1);
    const seedC = scatterSeed(token * 2 + 7);
    const angle = Math.round((seedA * 2 - 1) * 48);
    const startScale = Math.round(42 + seedB * 26);
    const settle = Math.round(320 + seedC * 160);
    return [
      `\\alpha&HFF&\\frz${rest + angle}\\fscx${startScale}\\fscy${startScale}`,
      `\\t(${delay},${delay + 130},\\alpha&H${alpha}&)`,
      `\\t(${delay},${delay + settle},\\frz${rest}\\fscx100\\fscy100)`,
    ];
  }
  return [`\\alpha&HFF&`, `\\t(${delay},${delay + fadeMs},\\alpha&H${alpha}&)`];
}

/** Per-character ASS tags for the composed animator state (A29); only animated properties are emitted. */
function animatorTags(state: TextAnimatorState, animated: ReadonlySet<TextAnimatorProperty>, clip: Clip): string[] {
  const tags: string[] = [];
  if (animated.has('opacity')) tags.push(`\\alpha&H${alphaByte(clip.opacity * state.opacity)}&`);
  if (animated.has('scale')) {
    const percent = Math.round(100 * state.scale);
    tags.push(`\\fscx${percent}\\fscy${percent}`);
  }
  if (animated.has('rotation')) tags.push(`\\frz${round2(state.rotation)}`);
  if (animated.has('blur')) tags.push(`\\blur${round2(state.blur)}`);
  if (animated.has('tracking')) tags.push(`\\fsp${round2(state.tracking)}`);
  return tags;
}

function bodyOf(cue: Cue, baseColor: string, forceFlat = false, variableFamilies?: ReadonlySet<string>): string {
  const text = cue.clip.text;
  const style = cue.resolved;
  const display = (slice: string): string => escapeAssText(style.uppercase ? slice.toUpperCase() : slice);
  const reveal = style.reveal !== 'none';
  const animators = style.animators;
  const hasAnimators = animators.length > 0;
  const animated = new Set<TextAnimatorProperty>(animators.map((animator) => animator.property));
  if (text.runs.length === 0 && !reveal && !hasAnimators) return display(text.value);
  /* Animators act per character, so the line splits into characters when any is set. */
  const pieces = hasAnimators
    ? textChars(text.value, text.runs, style.reveal).map((entry) => ({ text: entry.text, start: entry.index, run: entry.run, token: entry.token }))
    : textChunks(text.value, text.runs, style.reveal);
  const tokenAnimation = tokenAnimationOf(style.animation, style.reveal);
  const base: Record<(typeof RUN_KEYS)[number], string> = {
    bold: style.bold ? '1' : '0',
    italic: style.italic ? '1' : '0',
    underline: style.underline ? '1' : '0',
    fontFamily: style.fontFamily,
    fontSize: String(style.fontSize),
    color: baseColor,
  };
  const active = new Set<(typeof RUN_KEYS)[number]>();
  let out = '';
  for (const chunk of pieces) {
    const run = chunk.run;
    const want: Record<(typeof RUN_KEYS)[number], string | undefined> = {
      bold: run?.bold === undefined ? undefined : run.bold ? '1' : '0',
      italic: run?.italic === undefined ? undefined : run.italic ? '1' : '0',
      underline: run?.underline === undefined ? undefined : run.underline ? '1' : '0',
      fontFamily: run?.fontFamily === undefined ? undefined : instanceFamily(run.fontFamily, style.fontVariations, variableFamilies),
      fontSize: run?.fontSize === undefined ? undefined : String(run.fontSize),
      color: forceFlat ? undefined : run?.color,
    };
    const tags: string[] = [];
    for (const key of RUN_KEYS) {
      const target = want[key];
      if (target !== undefined) {
        tags.push(runTag(key, target));
        if (target !== base[key]) active.add(key);
        else active.delete(key);
      } else if (active.has(key)) {
        tags.push(runTag(key, base[key]));
        active.delete(key);
      }
    }
    if (reveal) tags.push(...tokenRevealTags(chunk.token, tokenAnimation, cue, baseColor, 0, forceFlat));
    if (hasAnimators) tags.push(...animatorTags(textAnimatorStateAt(animators, text.value, chunk.start), animated, cue.clip));
    const piece = display(chunk.text);
    out += tags.length > 0 ? `{${tags.join('')}}${piece}` : piece;
  }
  return out;
}

type Box = { x0: number; y0: number; x1: number; y1: number };

/* Gradient bands should span the glyphs libass actually paints, not the nominal line box. */
function measuredTextBox(cue: Cue, opts: AssOptions, metrics: FontMetrics): Box | null {
  const text = cue.clip.text;
  const style = cue.resolved;
  const point = pointOf(cue, opts);
  const em = style.fontSize * cue.clip.scale;
  const tracking = style.letterSpacing * cue.clip.scale;
  const lines = text.value.split('\n');
  const row = rowOf(text, style);
  const blockHeight = lines.length * em;
  const blockTop = row === 2 ? point.y : row === 1 ? point.y - blockHeight / 2 : point.y - blockHeight;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let index = 0; index < lines.length; index += 1) {
    const measured = measureFontLine(metrics, lines[index]!, em, tracking);
    if (measured === null) continue;
    const lineTop = blockTop + index * em;
    const originX =
      text.align === 'left'
        ? point.x
        : text.align === 'right'
          ? point.x - measured.advance
          : point.x - measured.advance / 2;
    x0 = Math.min(x0, originX + measured.left);
    x1 = Math.max(x1, originX + measured.right);
    y0 = Math.min(y0, lineTop + measured.top);
    y1 = Math.max(y1, lineTop + measured.bottom);
  }
  if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(x1) || !Number.isFinite(y1)) return null;
  return { x0, y0, x1, y1 };
}

/* libass cannot measure text for us, so the gradient spans measured glyph ink when the font is
   bundled and falls back to a static line-box estimate for system fonts. */
function textBox(cue: Cue, opts: AssOptions): Box {
  const text = cue.clip.text;
  const style = cue.resolved;
  const point = pointOf(cue, opts);
  const em = style.fontSize * cue.clip.scale;
  const tracking = style.letterSpacing * cue.clip.scale;
  const project = optionProjects.get(opts);
  if (project !== undefined && opts.projectDir !== undefined) {
    const metrics = fontMetricsFor(project, style.fontFamily, style.fontVariations, opts.projectDir);
    if (metrics !== null) {
      const box = measuredTextBox(cue, opts, metrics);
      if (box !== null) return box;
    }
  }
  const lines = text.value.split('\n');
  const longest = Math.max(1, ...lines.map((line) => line.length));
  const width = Math.max(em, longest * em * 0.58 + (longest - 1) * tracking);
  const height = Math.max(em, lines.length * em * 1.18);
  const row = rowOf(text, style);
  const x0 = text.align === 'left' ? point.x : text.align === 'right' ? point.x - width : point.x - width / 2;
  const y0 = row === 2 ? point.y : row === 1 ? point.y - height / 2 : point.y - height;
  return { x0, y0, x1: x0 + width, y1: y0 + height };
}

/**
 * Gradient fill has no native ASS form, so the line is drawn once per band, each copy clipped to
 * a strip perpendicular to the gradient direction and coloured at the strip's centre. The strips
 * span the canvas so the text is never cut; only the colour range follows the estimated box.
 */
function bandClips(box: Box, angle: number, opts: AssOptions): { clip: string; t: number }[] {
  const dir = gradientDirection(angle);
  const perp = { x: -dir.y, y: dir.x };
  const project = (x: number, y: number) => ({ u: x * dir.x + y * dir.y, v: x * perp.x + y * perp.y });
  const boxCorners = [project(box.x0, box.y0), project(box.x1, box.y0), project(box.x1, box.y1), project(box.x0, box.y1)];
  const uMin = Math.min(...boxCorners.map((corner) => corner.u));
  const uMax = Math.max(...boxCorners.map((corner) => corner.u));
  const span = uMax - uMin;
  const canvasCorners = [project(0, 0), project(opts.width, 0), project(opts.width, opts.height), project(0, opts.height)];
  const vMin = Math.min(...canvasCorners.map((corner) => corner.v)) - 1;
  const vMax = Math.max(...canvasCorners.map((corner) => corner.v)) + 1;
  if (!(span > 0.5)) return [];
  const bands: { clip: string; t: number }[] = [];
  for (let index = 0; index < GRADIENT_BANDS; index++) {
    /* A quarter-pixel overlap hides seams between rounded neighbouring polygons. */
    const u0 = uMin + (span * index) / GRADIENT_BANDS - 0.25;
    const u1 = uMin + (span * (index + 1)) / GRADIENT_BANDS + 0.25;
    const points = [
      [u0, vMin],
      [u1, vMin],
      [u1, vMax],
      [u0, vMax],
    ].map(([u, v]) => {
      const clamp = (value: number, high: number) => Math.max(0, Math.min(high, Math.round(value)));
      const x = clamp(u! * dir.x + v! * perp.x, opts.width);
      const y = clamp(u! * dir.y + v! * perp.y, opts.height);
      return `${x} ${y}`;
    });
    bands.push({
      clip: `\\clip(1,m ${points[0]} l ${points[1]} l ${points[2]} l ${points[3]})`,
      t: (index + 0.5) / GRADIENT_BANDS,
    });
  }
  return bands;
}

/**
 * Curved text cannot ride one positioned line, so every character becomes its own Dialogue event
 * placed along the arc from `curveLayout` (shared with the DOM preview). Each character turns to
 * follow the tangent, takes its run styling, and a gradient fill colours it from its place across
 * the block. Fades, clip opacity and word/letter reveal timing still apply per character.
 */
function curvedEvents(cue: Cue, style: CaptionStyle, opts: AssOptions): string[] | null {
  const { clip, name } = cue;
  const text = clip.text;
  const resolved = cue.resolved;
  /* A free path goes through the glyph-effect pipeline (`effectGlyphEvents`) instead. */
  if (hasTextPath(resolved.path) || resolved.curve === 0 || text.value.length === 0) return null;
  const layout = curveLayout(text.value, resolved.curve, resolved.fontSize, resolved.letterSpacing, 1.18, textAdvanceFor(resolved, opts));
  const point = pointOf(cue, opts);
  const scale = clip.scale;
  const percent = Math.round(scale * 100);
  const rotation = clip.rotation;
  const gradient = resolved.fill === 'gradient';
  const dir = gradientDirection(resolved.fillAngle);
  const extent = Math.max(1, Math.abs(dir.x) * layout.width + Math.abs(dir.y) * layout.height);
  const fadeIn = textEntranceFadeSeconds(resolved.animation, clip.fadeIn, resolved.reveal);
  const fadeOut = textExitFadeSeconds(resolved.animation, clip.fadeOut);
  const entranceMs = Math.round(textEntranceSeconds(resolved.animation, clip.fadeIn) * 1000);
  const alpha = lineAlpha(clip);
  const chunks = textChunks(text.value, text.runs, resolved.reveal);
  const stepMs = Math.round(resolved.revealInterval * 1000);
  const tokenAnimation = tokenAnimationOf(resolved.animation, resolved.reveal);
  const lines = text.value.split('\n');
  const events: string[] = [];
  /* libass merges events that share time, layer and style, so each curve glyph takes its own layer. */
  let layer = 0;
  const line = (marked: string, ownLayer = layer++): string =>
    `Dialogue: ${ownLayer},${assTime(clip.start)},${assTime(clip.start + clip.duration)},${name},,0,0,0,,${marked}`;
  let lineStart = 0;
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const lineText = lines[lineIndex]!;
    for (let ci = 0; ci < lineText.length; ci++) {
      const glyph = layout.chars.find((candidate) => candidate.line === lineIndex && candidate.index === ci);
      const character = lineText[ci]!;
      if (glyph === undefined || character === ' ') continue;
      const globalIndex = lineStart + ci;
      const chunk = chunks.find((candidate) => candidate.start <= globalIndex && candidate.end > globalIndex);
      const run = chunk?.run ?? text.runs.find((candidate) => candidate.start <= globalIndex && candidate.end > globalIndex) ?? null;
      const token = chunk?.token ?? 0;
      let colour = resolved.color;
      if (gradient) {
        const u = glyph.x * dir.x + glyph.y * dir.y;
        colour = mixHex(resolved.color, resolved.fillColor2, Math.min(1, Math.max(0, 0.5 + u / extent)));
      }
      const baseColour = run?.color ?? colour;
      const animator = textAnimatorStateAt(resolved.animators, text.value, globalIndex);
      const trackingOffset = animator.tracking * (ci - (lineText.length - 1) / 2);
      const glyphPercent = Math.round(percent * animator.scale);
      const tags: string[] = [
        `\\an5`,
        `\\pos(${Math.round(point.x + (glyph.x + animator.x + trackingOffset) * scale)},${Math.round(point.y + (glyph.y + animator.y) * scale)})`,
        `\\fs${Math.round(resolved.fontSize)}`,
        `\\fscx${glyphPercent}\\fscy${glyphPercent}`,
      ];
      const glyphRotation = rotation + glyph.rotation + animator.rotation;
      if (glyphRotation !== 0) tags.push(`\\frz${Math.round(glyphRotation * 100) / 100}`);
      if (animator.blur > 0) tags.push(`\\blur${round2(animator.blur)}`);
      if (run?.bold !== undefined) tags.push(`\\b${run.bold ? '1' : '0'}`);
      if (run?.italic !== undefined) tags.push(`\\i${run.italic ? '1' : '0'}`);
      if (run?.underline !== undefined) tags.push(`\\u${run.underline ? '1' : '0'}`);
      if (run?.fontFamily !== undefined) tags.push(`\\fn${run.fontFamily}`);
      if (run?.fontSize !== undefined) tags.push(`\\fs${run.fontSize}`);
      if (clip.opacity * animator.opacity < 1) tags.push(`\\alpha&H${alphaByte(clip.opacity * animator.opacity)}&`);
      if (fadeIn > 0 || fadeOut > 0) tags.push(`\\fad(${Math.round(fadeIn * 1000)},${Math.round(fadeOut * 1000)})`);
      if (resolved.reveal !== 'none') {
        tags.push(...tokenRevealTags(token, tokenAnimation, cue, baseColour, glyphRotation));
        if (tokenAnimation !== 'karaoke') tags.push(`\\c${assColor(baseColour)}&`);
      } else if (resolved.animation === 'karaoke') {
        if (entranceMs > 0) {
          tags.push(`\\c${assColor(resolved.highlightColor)}&`);
          tags.push(`\\t(0,${Math.round(entranceMs * 0.35)},\\c${assColor(baseColour)}&)`);
        } else {
          tags.push(`\\c${assColor(baseColour)}&`);
        }
      } else {
        tags.push(`\\c${assColor(baseColour)}&`);
      }
      const piece = escapeAssText(resolved.uppercase ? character.toUpperCase() : character);
      events.push(line(`{${tags.join('')}}${piece}`));
    }
    lineStart += lineText.length + 1;
  }
  return events;
}

/** A line overrides only the parts of its own style that it changed. */
function neutralDialogue(cue: Cue, style: CaptionStyle, opts: AssOptions): string[] {
  const curved = curvedEvents(cue, style, opts);
  if (curved !== null) return curved;

  const { clip, name } = cue;
  const text = clip.text;
  const resolved = cue.resolved;
  const gradient = resolved.fill === 'gradient';
  const animation = resolved.animation;
  /* When reveal is on, wave/bounce/elastic/scatter animate tokens instead of the whole line. */
  const lineAnim: TextAnimation = tokenAnimationOf(animation, resolved.reveal) !== null ? 'none' : animation;
  /* libass merges events that share start, end, layer and style, so each gradient band takes its own layer. */
  const line = (marked: string, layer = 0): string =>
    `Dialogue: ${layer},${assTime(clip.start)},${assTime(clip.start + clip.duration)},${name},,0,0,0,,${marked}`;
  const overrides: string[] = [];
  const lineAlignment = alignmentOf(text, style);
  if (lineAlignment !== alignment(style, 'center')) overrides.push(`\\an${lineAlignment}`);
  if (!cue.advanced) {
    if (resolved.fontSize !== style.fontSize) overrides.push(`\\fs${resolved.fontSize}`);
    if (!gradient && resolved.color !== style.color) overrides.push(`\\c${assColor(resolved.color)}&`);
  }

  const scalesIn =
    lineAnim === 'pop' ||
    lineAnim === 'zoom' ||
    lineAnim === 'stamp' ||
    lineAnim === 'spin' ||
    lineAnim === 'bounce' ||
    lineAnim === 'elastic' ||
    lineAnim === 'focus';
  if (clip.scale !== 1 && !scalesIn) {
    const percent = Math.round(clip.scale * 100);
    overrides.push(`\\fscx${percent}\\fscy${percent}`);
  }
  if (clip.rotation !== 0 && animation !== 'stamp' && animation !== 'swing') overrides.push(`\\frz${clip.rotation}`);
  if (clip.opacity < 1) overrides.push(`\\alpha&H${lineAlpha(clip)}&`);

  const fadeIn = textEntranceFadeSeconds(animation, clip.fadeIn, resolved.reveal);
  const fadeOut = textExitFadeSeconds(animation, clip.fadeOut);
  /* A karaoke line with no per-word reveal sweeps its colour over a normal entrance time. */
  const entrance =
    animation === 'karaoke' && resolved.reveal === 'none' && clip.fadeIn === 0
      ? 0.45
      : textEntranceSeconds(animation, clip.fadeIn);
  const entranceMs = Math.round(entrance * 1000);
  const fadeHandledBySteps = animation === 'glitch' || animation === 'flicker';
  if (!fadeHandledBySteps && (fadeIn > 0 || fadeOut > 0)) {
    overrides.push(`\\fad(${Math.round(fadeIn * 1000)},${Math.round(fadeOut * 1000)})`);
  } else if (fadeHandledBySteps && fadeOut > 0) {
    overrides.push(`\\fad(0,${Math.round(fadeOut * 1000)})`);
  }

  const point = pointOf(cue, opts);
  const em = resolved.fontSize * clip.scale;
  const moveStart = (startX: number, startY: number): void => {
    overrides.push(
      `\\move(${Math.round(startX)},${Math.round(startY)},${Math.round(point.x)},${Math.round(point.y)},0,${entranceMs})`,
    );
  };
  if (lineAnim === 'rise') moveStart(point.x, point.y + em * 0.24);
  else if (lineAnim === 'drop') moveStart(point.x, point.y - em * 0.24);
  else if (lineAnim === 'slide') {
    moveStart(point.x + (text.align === 'right' ? em * 0.28 : -em * 0.28), point.y);
  } else if (lineAnim === 'slide-left') moveStart(point.x + em * 0.6, point.y);
  else if (lineAnim === 'slide-right') moveStart(point.x - em * 0.6, point.y);
  else if (lineAnim === 'slide-up') moveStart(point.x, point.y + em * 0.5);
  else if (lineAnim === 'slide-down') moveStart(point.x, point.y - em * 0.5);
  else if (lineAnim === 'sway') moveStart(point.x - em * 0.18, point.y);
  else if (lineAnim === 'bounce') moveStart(point.x, point.y - em * 0.35);
  else if (lineAnim !== 'glitch' && freePosition(text)) {
    overrides.push(`\\pos(${Math.round(point.x)},${Math.round(point.y)})`);
  }

  const base = Math.round(clip.scale * 100);
  if (lineAnim === 'pop') {
    const start = Math.round(base * 0.4);
    const peak = Math.round(base * 1.05);
    const peakAt = Math.round(entranceMs * 0.7);
    overrides.push(`\\fscx${start}\\fscy${start}`);
    overrides.push(`\\t(0,${peakAt},\\fscx${peak}\\fscy${peak})`);
    overrides.push(`\\t(${peakAt},${entranceMs},\\fscx${base}\\fscy${base})`);
  } else if (lineAnim === 'zoom') {
    const start = Math.round(base * 0.84);
    overrides.push(`\\fscx${start}\\fscy${start}`);
    overrides.push(`\\t(0,${entranceMs},\\fscx${base}\\fscy${base})`);
  } else if (lineAnim === 'stamp') {
    const start = Math.round(base * 0.6);
    const peak = Math.round(base * 1.05);
    const peakAt = Math.round(entranceMs * 0.7);
    overrides.push(`\\frz${clip.rotation - 3}\\fscx${start}\\fscy${start}`);
    overrides.push(`\\t(0,${peakAt},\\frz${clip.rotation}\\fscx${peak}\\fscy${peak})`);
    overrides.push(`\\t(${peakAt},${entranceMs},\\fscx${base}\\fscy${base})`);
  } else if (lineAnim === 'blur') {
    overrides.push(`\\blur10\\t(0,${entranceMs},\\blur0)`);
  } else if (lineAnim === 'flip') {
    overrides.push(`\\fry90\\t(0,${entranceMs},\\fry0)`);
  } else if (lineAnim === 'spin') {
    const start = Math.round(base * 0.5);
    overrides.push(`\\frz${clip.rotation - 180}\\fscx${start}\\fscy${start}`);
    overrides.push(`\\t(0,${entranceMs},\\frz${clip.rotation}\\fscx${base}\\fscy${base})`);
  } else if (lineAnim === 'swing') {
    const left = Math.round(entranceMs * 0.68);
    overrides.push(`\\frz${clip.rotation - 14}`);
    overrides.push(`\\t(0,${left},\\frz${clip.rotation + 5})`);
    overrides.push(`\\t(${left},${entranceMs},\\frz${clip.rotation})`);
  } else if (lineAnim === 'bounce') {
    const start = Math.round(base * 0.5);
    overrides.push(`\\fscx${start}\\fscy${start}`);
    overrides.push(`\\t(0,${Math.round(entranceMs * 0.5)},\\fscx${Math.round(base * 1.12)}\\fscy${Math.round(base * 1.12)})`);
    overrides.push(`\\t(${Math.round(entranceMs * 0.5)},${Math.round(entranceMs * 0.75)},\\fscx${Math.round(base * 0.92)}\\fscy${Math.round(base * 0.92)})`);
    overrides.push(`\\t(${Math.round(entranceMs * 0.75)},${entranceMs},\\fscx${base}\\fscy${base})`);
  } else if (lineAnim === 'elastic') {
    const at = (fraction: number): number => Math.round(entranceMs * fraction);
    overrides.push(`\\fscx${Math.round(base * 0.35)}\\fscy${Math.round(base * 0.35)}`);
    overrides.push(`\\t(0,${at(0.3)},\\fscx${Math.round(base * 1.28)}\\fscy${Math.round(base * 1.28)})`);
    overrides.push(`\\t(${at(0.3)},${at(0.52)},\\fscx${Math.round(base * 0.86)}\\fscy${Math.round(base * 0.86)})`);
    overrides.push(`\\t(${at(0.52)},${at(0.7)},\\fscx${Math.round(base * 1.12)}\\fscy${Math.round(base * 1.12)})`);
    overrides.push(`\\t(${at(0.7)},${at(0.86)},\\fscx${Math.round(base * 0.95)}\\fscy${Math.round(base * 0.95)})`);
    overrides.push(`\\t(${at(0.86)},${entranceMs},\\fscx${base}\\fscy${base})`);
  } else if (lineAnim === 'wave') {
    const left = Math.round(entranceMs * 0.35);
    const middle = Math.round(entranceMs * 0.65);
    overrides.push(`\\frz${clip.rotation - 10}`);
    overrides.push(`\\t(0,${left},\\frz${clip.rotation + 7})`);
    overrides.push(`\\t(${left},${middle},\\frz${clip.rotation - 4})`);
    overrides.push(`\\t(${middle},${entranceMs},\\frz${clip.rotation})`);
  } else if (lineAnim === 'sway') {
    overrides.push(`\\frz${clip.rotation - 4}`);
    overrides.push(`\\t(0,${entranceMs},\\frz${clip.rotation})`);
  } else if (lineAnim === 'focus') {
    overrides.push(`\\blur14\\fscx${Math.round(base * 1.08)}\\fscy${Math.round(base * 1.08)}`);
    overrides.push(`\\t(0,${entranceMs},\\blur0\\fscx${base}\\fscy${base})`);
  } else if (lineAnim === 'wipe' || lineAnim === 'shutter') {
    const box = textBox(cue, opts);
    const pad = em * 0.25;
    const clampX = (value: number): number => Math.max(0, Math.min(opts.width, Math.round(value)));
    const clampY = (value: number): number => Math.max(0, Math.min(opts.height, Math.round(value)));
    const x0 = clampX(box.x0 - pad);
    const x1 = clampX(box.x1 + pad);
    const y0 = clampY(box.y0 - pad);
    const y1 = clampY(box.y1 + pad);
    const full = `\\clip(${x0},${y0},${x1},${y1})`;
    const start = lineAnim === 'wipe' ? `\\clip(${x0},${y0},${x0},${y1})` : `\\clip(${x0},${y0},${x1},${y0})`;
    overrides.push(`${start}\\t(0,${entranceMs},${full})`);
  } else if (lineAnim === 'flicker') {
    const first = GLITCH_STEPS[0]!;
    const stepTime = Math.max(1, Math.round((entranceMs * 0.6) / Math.max(1, GLITCH_STEPS.length - 1)));
    overrides.push(`\\alpha&H${alphaByte(clip.opacity * first.alpha)}&`);
    for (let index = 1; index < GLITCH_STEPS.length; index++) {
      const step = GLITCH_STEPS[index]!;
      const at = index * stepTime;
      overrides.push(`\\t(${at},${at + 1},\\alpha&H${alphaByte(clip.opacity * step.alpha)}&)`);
    }
  } else if (lineAnim === 'karaoke') {
    if (entranceMs > 0) {
      overrides.push(`\\c${assColor(resolved.highlightColor)}&`);
      overrides.push(`\\t(0,${Math.round(entranceMs * 0.35)},\\c${assColor(resolved.color)}&)`);
    }
  }

  const bodyFor = (colour: string, extra: string[] = []): string =>
    `{${[...overrides, ...extra].join('')}}${bodyOf(cue, colour, false, opts.variableFamilies)}`;

  if (animation === 'glitch') {
    /* Each glitch step is a short event at its own offset; the last step settles on the true spot. */
    const steps = GLITCH_STEPS;
    const events: string[] = [];
    const bands =
      gradient ? bandClips(textBox(cue, opts), resolved.fillAngle, opts) : [];
    for (let index = 0; index < steps.length; index++) {
      /* Layers restart per step so gradient bands stay distinct within a step and never collide. */
      let layer = 0;
      const step = steps[index]!;
      const nextAt = index + 1 < steps.length ? steps[index + 1]!.at : null;
      const start = clip.start + (step.at * entranceMs) / 1000;
      const end =
        nextAt !== null
          ? clip.start + (nextAt * entranceMs) / 1000
          : clip.start + clip.duration;
      if (end <= start) continue;
      const fade = index === steps.length - 1 && fadeOut > 0 ? `\\fad(0,${Math.round(fadeOut * 1000)})` : '';
      const offsetX = Math.round(point.x + step.dx * em);
      const offsetY = Math.round(point.y + step.dy * em);
      const position = `\\pos(${offsetX},${offsetY})${fade}`;
      const stepAlpha = step.alpha < 1 ? `\\alpha&H${alphaByte(clip.opacity * step.alpha)}&` : '';
      if (gradient && bands.length > 0) {
        const baseOverrides = overrides.filter((entry) => !entry.startsWith('\\pos(') && !entry.startsWith('\\move(') && !entry.startsWith('\\alpha&') && !entry.startsWith('\\fad('));
        for (const band of bands) {
          const colour = mixHex(resolved.color, resolved.fillColor2, band.t);
          const marked = `{${[...baseOverrides, position, stepAlpha, `\\c${assColor(colour)}&`, band.clip].join('')}}${bodyOf(cue, colour, false, opts.variableFamilies)}`;
          events.push(
            `Dialogue: ${layer++},${assTime(start)},${assTime(end)},${name},,0,0,0,,${marked}`,
          );
        }
        continue;
      }
      const baseOverrides = overrides.filter((entry) => !entry.startsWith('\\pos(') && !entry.startsWith('\\move(') && !entry.startsWith('\\alpha&') && !entry.startsWith('\\fad('));
      const body = bodyOf(cue, resolved.color, false, opts.variableFamilies);
      const marked = `{${[...baseOverrides, position, stepAlpha].join('')}}${body}`;
      events.push(`Dialogue: ${layer++},${assTime(start)},${assTime(end)},${name},,0,0,0,,${marked}`);
    }
    return events;
  }

  if (gradient) {
    const bands = bandClips(textBox(cue, opts), resolved.fillAngle, opts);
    if (bands.length > 0) {
      return bands.map((band, index) => {
        const colour = mixHex(resolved.color, resolved.fillColor2, band.t);
        const extra = [`\\c${assColor(colour)}&`, band.clip];
        return line(bodyFor(colour, extra), index);
      });
    }
  }

  const body = bodyOf(cue, resolved.color, false, opts.variableFamilies);
  const marked = overrides.length > 0 ? `{${overrides.join('')}}${body}` : body;
  return [line(marked)];
}

/* ------------------------------------------------------------------------------------------------
   A19 — layered text effects
   The neutral path above renders a cue exactly as before. A cue with any effect (glow, second
   outline, frame, extrusion, chromatic split, texture, motion blur, blend mode, stacked shadows,
   easing, an exit or a mask reveal) goes through the layer pipeline below: every visual part of
   the line becomes its own Dialogue event — a copy with its own fill, border, blur, offset and
   alpha — and libass draws them back to front by layer number. Mask reveals quantise into the
   same steps the DOM preview uses. `opts.silhouette` paints every colour white so the same
   document works as the alpha mask of a blended caption pass.
   ------------------------------------------------------------------------------------------------ */

function paint(hex: string, opts: AssOptions): string {
  return opts.silhouette ? '#FFFFFF' : hex;
}

function hasTextEffects(r: ResolvedTextStyle): boolean {
  return (
    (r.glow > 0 && r.glowStrength > 0) ||
    r.outline2Width > 0 ||
    r.frame !== 'none' ||
    r.extrude > 0 ||
    r.bevel > 0 ||
    r.rgbSplit > 0 ||
    r.texture !== 'none' ||
    hasTextPath(r.path) ||
    r.motionBlur > 0 ||
    r.textBlend !== 'normal' ||
    r.shadowLayers > 0 ||
    (r.easing !== 'linear' && EASED_ANIMATIONS.has(r.animation)) ||
    r.exitAnimation !== 'none' ||
    MASK_ANIMATIONS.has(r.animation) ||
    hasTextAnimatorOffsets(r.animators)
  );
}

const LAYER_STRIDE = 10000;
const FRAME_LAYER_BASE = 500000;

type Decor = {
  index: number;
  /* undefined keeps the line's own colours; null is a transparent fill; a string forces that colour. */
  fill?: string | null;
  /* undefined keeps the style outline; null removes it; a string forces the outline colour. */
  border?: string | null;
  borderWidth?: number;
  blur?: number;
  dx?: number;
  dy?: number;
  alphaMul?: number;
  flat?: boolean;
  shadow?: boolean;
};

/** Every layer of a text line, back to front; the last entry is the line itself. */
function layersOf(cue: Cue, opts: AssOptions): Decor[] {
  const r = cue.resolved;
  const clip = cue.clip;
  const layers: Decor[] = [];
  const add = (decor: Omit<Decor, 'index'>): void => {
    layers.push({ ...decor, index: layers.length });
  };

  if (r.motionBlur > 0) {
    const n = 4;
    const rad = (r.motionBlurAngle * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    for (let k = n; k >= 1; k--) {
      const d = (-r.motionBlur * k) / n;
      add({
        fill: r.color,
        flat: true,
        shadow: false,
        border: null,
        dx: cos * d,
        dy: sin * d,
        alphaMul: 0.35 * (1 - (k - 1) / n),
      });
    }
  }
  if (r.shadowLayers > 0) {
    const em = r.fontSize * clip.scale;
    const n = r.shadowLayers;
    for (let i = n; i >= 1; i--) {
      add({
        fill: r.shadowColor,
        flat: true,
        shadow: false,
        border: null,
        dx: 0.06 * em * i,
        dy: 0.1 * em * i,
        blur: r.shadowBlur > 0 ? r.shadowBlur : undefined,
        alphaMul: 0.6 * (1 - (i - 1) / (n + 1)),
      });
    }
  }
  if (r.extrude > 0) {
    const n = Math.min(12, Math.max(2, Math.round(r.extrude)));
    const rad = (r.extrudeAngle * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    for (let i = n; i >= 1; i--) {
      const d = (r.extrude * i) / n;
      add({ fill: r.extrudeColor, flat: true, shadow: false, border: null, dx: cos * d, dy: sin * d });
    }
  }
  if (r.bevel > 0) {
    const d = Math.max(0.5, r.bevel * 0.5);
    add({ fill: r.bevelColor, flat: true, shadow: false, border: null, dx: d, dy: d });
    add({ fill: r.bevelHighlight, flat: true, shadow: false, border: null, dx: -d, dy: -d });
  }
  if (r.glow > 0 && r.glowStrength > 0) {
    add({
      fill: null,
      border: r.glowColor,
      borderWidth: r.glow * 1.4 + 2,
      blur: r.glow * 1.2,
      alphaMul: 0.45 * r.glowStrength,
      shadow: false,
    });
    add({
      fill: null,
      border: r.glowColor,
      borderWidth: r.glow * 0.7 + 1,
      blur: r.glow * 0.6,
      alphaMul: 0.6 * r.glowStrength,
      shadow: false,
    });
  }
  if (r.rgbSplit > 0) {
    const rad = (r.rgbAngle * Math.PI) / 180;
    const dx = Math.cos(rad) * r.rgbSplit;
    const dy = Math.sin(rad) * r.rgbSplit;
    add({ fill: '#00FFFF', flat: true, shadow: false, border: null, dx: -dx, dy: -dy, alphaMul: 0.85 });
    add({ fill: '#FF0000', flat: true, shadow: false, border: null, dx, dy, alphaMul: 0.85 });
  }
  if (r.outline2Width > 0) {
    add({ fill: null, border: r.outline2Color, borderWidth: r.outline2Width + r.outlineWidth, shadow: false });
  }
  if (opts.silhouette) {
    add({ fill: '#FFFFFF', flat: true, shadow: true });
  } else {
    add({});
  }
  return layers;
}

type RampProps = { scale?: number; scaleX?: number; scaleY?: number; rot?: number; blur?: number; fry?: number };

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function rampTags(props: RampProps): string {
  let out = '';
  if (props.scale !== undefined || props.scaleX !== undefined || props.scaleY !== undefined) {
    const sx = props.scaleX ?? props.scale ?? 100;
    const sy = props.scaleY ?? props.scale ?? 100;
    out += `\\fscx${sx}\\fscy${sy}`;
  }
  if (props.rot !== undefined) out += `\\frz${round2(props.rot)}`;
  if (props.blur !== undefined) out += `\\blur${round2(Math.max(0, props.blur))}`;
  if (props.fry !== undefined) out += `\\fry${round2(props.fry)}`;
  return out;
}

function lerpProps(start: RampProps, end: RampProps, t: number): RampProps {
  const between = (a: number | undefined, b: number | undefined): number | undefined =>
    a === undefined || b === undefined ? undefined : a + (b - a) * t;
  const out: RampProps = {};
  const scale = between(start.scale, end.scale);
  if (scale !== undefined) out.scale = Math.round(scale);
  const scaleX = between(start.scaleX, end.scaleX);
  if (scaleX !== undefined) out.scaleX = Math.round(scaleX);
  const scaleY = between(start.scaleY, end.scaleY);
  if (scaleY !== undefined) out.scaleY = Math.round(scaleY);
  const rot = between(start.rot, end.rot);
  if (rot !== undefined) out.rot = round2(rot);
  const blur = between(start.blur, end.blur);
  if (blur !== undefined) out.blur = Math.max(0, round2(blur));
  const fry = between(start.fry, end.fry);
  if (fry !== undefined) out.fry = round2(fry);
  return out;
}

/**
 * Start and settled values for the entrance looks that move scale, rotation, blur or the 3D turn.
 * Values are absolute tag values; the layer's static blur (`decorBlur`) is where blur/focus settle.
 */
function rampSpec(
  animation: TextAnimation,
  basePercent: number,
  rotation: number,
  decorBlur: number,
): { start: RampProps; end: RampProps } | null {
  const scaled = (factor: number): number => Math.round(basePercent * factor);
  switch (animation) {
    case 'pop':
      return { start: { scale: scaled(0.4) }, end: { scale: basePercent } };
    case 'zoom':
      return { start: { scale: scaled(0.84) }, end: { scale: basePercent } };
    case 'stamp':
      return { start: { scale: scaled(0.6), rot: round2(rotation - 3) }, end: { scale: basePercent, rot: rotation } };
    case 'blur':
      return { start: { blur: 10 }, end: { blur: decorBlur } };
    case 'flip':
      return { start: { fry: 90 }, end: { fry: 0 } };
    case 'spin':
      return { start: { scale: scaled(0.5), rot: round2(rotation - 180) }, end: { scale: basePercent, rot: rotation } };
    case 'swing':
      return { start: { rot: round2(rotation - 14) }, end: { rot: rotation } };
    case 'bounce':
      return { start: { scale: scaled(0.5) }, end: { scale: basePercent } };
    case 'elastic':
      return { start: { scale: scaled(0.35) }, end: { scale: basePercent } };
    case 'wave':
      return { start: { rot: round2(rotation - 10) }, end: { rot: rotation } };
    case 'focus':
      return { start: { blur: 14, scale: scaled(1.08) }, end: { blur: decorBlur, scale: basePercent } };
    case 'sway':
      return { start: { rot: round2(rotation - 4) }, end: { rot: rotation } };
    default:
      return null;
  }
}

/**
 * The entrance ramp for one layer. A copy that carries its own blur (a glow halo) keeps that
 * blur instead of taking the animated one; when only blur was animated the copy stays still.
 */
function rampFor(
  animation: TextAnimation,
  easing: TextEasing,
  basePercent: number,
  rotation: number,
  decor: Decor,
): { start: RampProps; end: RampProps; easing: TextEasing } | null {
  const spec = rampSpec(animation, basePercent, rotation, decor.blur ?? 0);
  if (spec === null) return null;
  const locked = (decor.blur ?? 0) > 0;
  const start: RampProps = { ...spec.start };
  const end: RampProps = { ...spec.end };
  if (locked) {
    delete start.blur;
    delete end.blur;
    if (start.scale === undefined && start.rot === undefined && start.fry === undefined) return null;
  }
  const effective: TextEasing = easing !== 'linear' && EASED_ANIMATIONS.has(animation) ? easing : 'linear';
  return { start, end, easing: effective };
}

/** `\t` ticks that ease from the start props to the settled end props. */
function rampTicks(start: RampProps, end: RampProps, easing: TextEasing, durationMs: number): string[] {
  const total = Math.max(1, durationMs);
  const settle = rampTags(end);
  if (easing === 'ease-in') return [`\\t(0,${total},2,${settle})`];
  if (easing === 'ease-out') return [`\\t(0,${total},0.6,${settle})`];
  if (easing === 'ease-in-out') {
    const half = Math.max(1, Math.round(total / 2));
    return [`\\t(0,${half},2,${rampTags(lerpProps(start, end, 0.5))})`, `\\t(${half},${total},0.6,${settle})`];
  }
  if (easing === 'back') {
    const knee = Math.max(1, Math.round(total * 0.7));
    return [`\\t(0,${knee},${rampTags(lerpProps(start, end, 1.1))})`, `\\t(${knee},${total},${settle})`];
  }
  return [`\\t(0,${total},${settle})`];
}

const MOVE_ANIMATIONS: ReadonlySet<string> = new Set([
  'rise',
  'drop',
  'slide',
  'slide-left',
  'slide-right',
  'slide-up',
  'slide-down',
  'sway',
  'bounce',
]);

type Timing = {
  animation: TextAnimation;
  lineAnim: TextAnimation;
  entranceMs: number;
  fadeInMs: number;
  fadeOutMs: number;
  exitActive: boolean;
  exitMs: number;
  clipMs: number;
  mask: boolean;
};

function timingOf(cue: Cue): Timing {
  const clip = cue.clip;
  const r = cue.resolved;
  const animation = r.animation;
  const mask = MASK_ANIMATIONS.has(animation);
  const tokenOnly = tokenAnimationOf(animation, r.reveal) !== null;
  const lineAnim: TextAnimation = mask || tokenOnly ? 'none' : animation;
  const exitActive = r.exitAnimation !== 'none' && r.exitDuration > 0;
  const fadeIn = textEntranceFadeSeconds(animation, clip.fadeIn, r.reveal);
  const fadeOut = Math.max(textExitFadeSeconds(animation, clip.fadeOut), exitActive ? r.exitDuration : 0);
  const entrance =
    animation === 'karaoke' && r.reveal === 'none' && clip.fadeIn === 0
      ? 0.45
      : textEntranceSeconds(animation, clip.fadeIn);
  return {
    animation,
    lineAnim,
    entranceMs: Math.round(entrance * 1000),
    fadeInMs: Math.round(fadeIn * 1000),
    fadeOutMs: Math.round(fadeOut * 1000),
    exitActive,
    exitMs: exitActive ? Math.round(Math.min(r.exitDuration, clip.duration) * 1000) : 0,
    clipMs: Math.round(clip.duration * 1000),
    mask,
  };
}

type Span = {
  startSec: number;
  endSec: number;
  offsetMs: number;
  spanMs: number;
  maskClip: string | null;
  fadeIn: boolean;
  fadeOut: boolean;
};

type GlitchStep = { dx: number; dy: number; alpha: number };

/** The mask reveal at `progress` as one vector clip tag covering the padded text box, or null. */
function maskClipTag(cue: Cue, opts: AssOptions, animation: string, progress: number): string | null {
  const regions = maskRegions(animation, progress);
  if (regions.length === 0) return null;
  if (progress >= 1) return null;
  const box = textBox(cue, opts);
  const pad = cue.resolved.fontSize * cue.clip.scale * 0.25;
  const x0 = box.x0 - pad;
  const y0 = box.y0 - pad;
  const w = Math.max(1, box.x1 - box.x0 + pad * 2);
  const h = Math.max(1, box.y1 - box.y0 + pad * 2);
  const clampX = (value: number): number => Math.max(0, Math.min(opts.width, Math.round(value)));
  const clampY = (value: number): number => Math.max(0, Math.min(opts.height, Math.round(value)));
  const parts: string[] = [];
  for (const region of regions) {
    if (region.length < 3) continue;
    const first = region[0]!;
    let path = `m ${clampX(x0 + first[0] * w)} ${clampY(y0 + first[1] * h)}`;
    for (let index = 1; index < region.length; index++) {
      const point = region[index]!;
      path += ` l ${clampX(x0 + point[0] * w)} ${clampY(y0 + point[1] * h)}`;
    }
    parts.push(`${path} l ${clampX(x0 + first[0] * w)} ${clampY(y0 + first[1] * h)}`);
  }
  if (parts.length === 0) return null;
  return `\\clip(1,${parts.join(' ')})`;
}

/** A decorative frame drawn as filled vector bars around the line's estimated box. */
function frameEvents(cue: Cue, opts: AssOptions, timing: Timing): string[] {
  const { clip, resolved, name } = cue;
  if (resolved.frame === 'none') return [];
  const rects = frameRects(resolved.frame, textBox(cue, opts), resolved.frameWidth, resolved.framePadding);
  if (rects.length === 0) return [];
  const colour = assColor(paint(resolved.frameColor, opts));
  const alpha = clip.opacity < 1 ? `\\alpha&H${alphaByte(clip.opacity)}&` : '';
  const fadeInMs = timing.lineAnim === 'glitch' || timing.lineAnim === 'flicker' ? 0 : timing.fadeInMs;
  const fadeOutMs = timing.fadeOutMs;
  const fade = fadeInMs > 0 || fadeOutMs > 0 ? `\\fad(${fadeInMs},${fadeOutMs})` : '';
  const base = FRAME_LAYER_BASE;
  return rects.map((rect, index) => {
    const x0 = Math.round(rect.x);
    const y0 = Math.round(rect.y);
    const x1 = Math.round(rect.x + rect.w);
    const y1 = Math.round(rect.y + rect.h);
    const drawing = `m ${x0} ${y0} l ${x1} ${y0} l ${x1} ${y1} l ${x0} ${y1}`;
    return `Dialogue: ${base + index},${assTime(clip.start)},${assTime(clip.start + clip.duration)},${name},,0,0,0,,{\\an7\\pos(0,0)\\p1\\c${colour}&\\bord0\\shad0${alpha}${fade}}${drawing}`;
  });
}

function effectLineEvents(cue: Cue, style: CaptionStyle, opts: AssOptions): string[] {
  const timing = timingOf(cue);
  const layers = layersOf(cue, opts);
  const mainIndex = layers.length - 1;
  const { clip, name, resolved } = cue;
  const text = clip.text;
  const point = pointOf(cue, opts);
  const em = resolved.fontSize * clip.scale;
  const basePercent = Math.round(clip.scale * 100);
  const rotation = clip.rotation;
  const lineAnim = timing.lineAnim;
  const events: string[] = [];

  const emitSpan = (span: Span, step: GlitchStep | null): void => {
    if (span.endSec <= span.startSec) return;
    const steppedEntrance = lineAnim === 'glitch' || lineAnim === 'flicker';
    const fadeInMs = span.fadeIn && !steppedEntrance ? timing.fadeInMs : 0;
    const fadeOutMs = span.fadeOut ? timing.fadeOutMs : 0;
    const fadeTag = fadeInMs > 0 || fadeOutMs > 0 ? `\\fad(${fadeInMs},${fadeOutMs})` : '';
    const entranceHasMove = MOVE_ANIMATIONS.has(lineAnim) || lineAnim === 'glitch' || step !== null;
    const exitKind = timing.exitActive ? resolved.exitAnimation : 'none';
    const exitStartRel = timing.clipMs - timing.exitMs - span.offsetMs;
    const exitHere = timing.exitActive && timing.exitMs > 0 && exitStartRel < span.spanMs;
    const exitAt = Math.max(0, exitStartRel);

    const push = (layer: number, marked: string): void => {
      events.push(`Dialogue: ${layer},${assTime(span.startSec)},${assTime(span.endSec)},${name},,0,0,0,,${marked}`);
    };

    layers.forEach((decor, layerIndex) => {
      const isMain = layerIndex === mainIndex;
      const layerBase = layerIndex * LAYER_STRIDE;
      const dx = decor.dx ?? 0;
      const dy = decor.dy ?? 0;
      const px = point.x + dx;
      const py = point.y + dy;
      const flat = decor.flat === true || opts.silhouette === true;
      const forcedFill = decor.fill === undefined ? undefined : decor.fill === null ? null : paint(decor.fill, opts);
      /* Gradient strips use a clip of their own, so a mask reveal (also a clip) falls back to a solid fill. */
      const gradient = !flat && forcedFill === undefined && resolved.fill === 'gradient' && span.maskClip === null;

      const tags: string[] = [`\\an${alignmentOf(text, style)}`];
      if (!cue.advanced && resolved.fontSize !== style.fontSize) tags.push(`\\fs${resolved.fontSize}`);

      /* Position: glitch steps and exits use \\move; everything else sits at its anchor. */
      const exitSpread =
        exitHere &&
        !entranceHasMove &&
        (exitKind === 'drop' || exitKind === 'rise' || exitKind === 'slide-left' || exitKind === 'slide-right');
      let exitDx = 0;
      let exitDy = 0;
      if (exitSpread) {
        if (exitKind === 'drop') exitDy = em * 0.8;
        else if (exitKind === 'rise') exitDy = -em * 0.8;
        else if (exitKind === 'slide-left') exitDx = -em * 1.4;
        else if (exitKind === 'slide-right') exitDx = em * 1.4;
      }
      let startMove: Point | null = null;
      if (step === null) {
        if (lineAnim === 'rise') startMove = { x: px, y: py + em * 0.24 };
        else if (lineAnim === 'drop') startMove = { x: px, y: py - em * 0.24 };
        else if (lineAnim === 'slide') startMove = { x: px + (text.align === 'right' ? em * 0.28 : -em * 0.28), y: py };
        else if (lineAnim === 'slide-left') startMove = { x: px + em * 0.6, y: py };
        else if (lineAnim === 'slide-right') startMove = { x: px - em * 0.6, y: py };
        else if (lineAnim === 'slide-up') startMove = { x: px, y: py + em * 0.5 };
        else if (lineAnim === 'slide-down') startMove = { x: px, y: py - em * 0.5 };
        else if (lineAnim === 'sway') startMove = { x: px - em * 0.18, y: py };
        else if (lineAnim === 'bounce') startMove = { x: px, y: py - em * 0.35 };
      }
      if (step !== null) {
        tags.push(`\\pos(${Math.round(point.x + dx + step.dx * em)},${Math.round(point.y + dy + step.dy * em)})`);
      } else if (exitSpread) {
        tags.push(
          `\\move(${Math.round(px)},${Math.round(py)},${Math.round(px + exitDx)},${Math.round(py + exitDy)},${Math.round(exitAt)},${span.spanMs})`,
        );
      } else if (startMove !== null && timing.entranceMs > 0) {
        tags.push(
          `\\move(${Math.round(startMove.x)},${Math.round(startMove.y)},${Math.round(px)},${Math.round(py)},0,${timing.entranceMs})`,
        );
      } else {
        tags.push(`\\pos(${Math.round(px)},${Math.round(py)})`);
      }

      if (clip.scale !== 1) tags.push(`\\fscx${basePercent}\\fscy${basePercent}`);
      if (rotation !== 0) tags.push(`\\frz${rotation}`);

      /* Opacity: clip opacity times the copy's own alpha. */
      const opacity = clip.opacity * (decor.alphaMul ?? 1) * (step !== null ? step.alpha : 1);
      if (opacity < 1) tags.push(`\\alpha&H${alphaByte(opacity)}&`);

      /* Fill and border. */
      if (forcedFill === null) tags.push(`\\1a&HFF&`);
      else if (forcedFill !== undefined && !gradient) tags.push(`\\c${assColor(forcedFill)}&`);
      else if (forcedFill === undefined && !gradient) tags.push(`\\c${assColor(paint(resolved.color, opts))}&`);

      if (decor.border === null) tags.push('\\bord0');
      else if (decor.border !== undefined && !isMain) {
        tags.push(`\\bord${round2(decor.borderWidth ?? resolved.outlineWidth)}`);
        tags.push(`\\3c${assColor(paint(decor.border, opts))}&`);
      } else if (decor.border !== undefined && isMain) {
        /* The silhouette line keeps the style's own border width (and box padding). */
        tags.push(`\\3c${assColor(paint(decor.border, opts))}&`);
      } else if (opts.silhouette) {
        tags.push(`\\3c&HFFFFFF&`);
      }
      if (decor.shadow === false) tags.push('\\shad0');
      else if (isMain && opts.silhouette) tags.push(`\\4c&HFFFFFF&`);

      const decorBlur = decor.blur ?? 0;
      if (decorBlur > 0) tags.push(`\\blur${round2(decorBlur)}`);

      /* Entrance ramp (scale / rotation / blur / 3D turn), shaped by easing. */
      let rampStart: RampProps | null = null;
      const ramp = rampFor(lineAnim, resolved.easing, basePercent, rotation, decor);
      if (ramp !== null && timing.entranceMs > 0) {
        tags.push(rampTags(ramp.start));
        rampStart = ramp.start;
        tags.push(...rampTicks(ramp.start, ramp.end, ramp.easing, timing.entranceMs));
      } else if (ramp === null && timing.entranceMs <= 0) {
        rampStart = null;
      }

      /* Non-ramp entrance looks. */
      if (lineAnim === 'wipe' || lineAnim === 'shutter') {
        const box = textBox(cue, opts);
        const pad = em * 0.25;
        const clampX = (value: number): number => Math.max(0, Math.min(opts.width, Math.round(value)));
        const clampY = (value: number): number => Math.max(0, Math.min(opts.height, Math.round(value)));
        const x0 = clampX(box.x0 - pad);
        const x1 = clampX(box.x1 + pad);
        const y0 = clampY(box.y0 - pad);
        const y1 = clampY(box.y1 + pad);
        const full = `\\clip(${x0},${y0},${x1},${y1})`;
        const start = lineAnim === 'wipe' ? `\\clip(${x0},${y0},${x0},${y1})` : `\\clip(${x0},${y0},${x1},${y0})`;
        if (timing.entranceMs > 0) tags.push(`${start}\\t(0,${timing.entranceMs},${full})`);
      } else if (lineAnim === 'flicker') {
        const first = GLITCH_STEPS[0]!;
        const stepTime = Math.max(1, Math.round((timing.entranceMs * 0.6) / Math.max(1, GLITCH_STEPS.length - 1)));
        tags.push(`\\alpha&H${alphaByte(clip.opacity * (decor.alphaMul ?? 1) * first.alpha)}&`);
        for (let index = 1; index < GLITCH_STEPS.length; index++) {
          const entry = GLITCH_STEPS[index]!;
          const at = index * stepTime;
          tags.push(`\\t(${at},${at + 1},\\alpha&H${alphaByte(clip.opacity * (decor.alphaMul ?? 1) * entry.alpha)}&)`);
        }
      } else if (lineAnim === 'karaoke' && !flat) {
        if (timing.entranceMs > 0) {
          tags.push(`\\c${assColor(resolved.highlightColor)}&`);
          tags.push(`\\t(0,${Math.round(timing.entranceMs * 0.35)},\\c${assColor(resolved.color)}&)`);
        }
      }

      /* Mask reveal clip for this step. */
      if (span.maskClip !== null) tags.push(span.maskClip);

      /* Fades. */
      if (fadeTag !== '') tags.push(fadeTag);

      /* Exit transforms, timed inside the span that holds the clip end. */
      if (exitHere) {
        const start = Math.round(exitAt);
        const end = span.spanMs;
        if (end > start) {
          if (exitKind === 'blur') {
            tags.push(`\\t(${start},${end},\\blur${round2(decorBlur + 8)})`);
          } else if (exitKind === 'zoom-out') {
            tags.push(`\\t(${start},${end},\\fscx${Math.round(basePercent * 0.6)}\\fscy${Math.round(basePercent * 0.6)})`);
          } else if (exitKind === 'spin') {
            tags.push(
              `\\t(${start},${end},\\frz${round2(rotation + 120)}\\fscx${Math.round(basePercent * 0.4)}\\fscy${Math.round(basePercent * 0.4)})`,
            );
          } else if (exitKind === 'glitch') {
            const steps = GLITCH_STEPS;
            const spanMs = end - start;
            for (let index = 0; index < steps.length; index++) {
              const entry = steps[index]!;
              const at = start + Math.round((entry.at * spanMs) / Math.max(1, steps[steps.length - 1]!.at));
              const next = index + 1 < steps.length ? start + Math.round((steps[index + 1]!.at * spanMs) / Math.max(1, steps[steps.length - 1]!.at)) : end;
              if (next <= at) continue;
              tags.push(
                `\\t(${at},${next + 1},\\alpha&H${alphaByte(clip.opacity * (decor.alphaMul ?? 1) * entry.alpha)}&)`,
              );
            }
          } else if (exitKind === 'flicker') {
            const steps = GLITCH_STEPS;
            const spanMs = end - start;
            for (let index = 0; index < steps.length; index++) {
              const entry = steps[index]!;
              const at = start + Math.round((index * spanMs) / steps.length);
              tags.push(
                `\\t(${at},${at + 1},\\alpha&H${alphaByte(clip.opacity * (decor.alphaMul ?? 1) * (index % 2 === 0 ? 1 : 0.15))}&)`,
              );
            }
          }
        }
      }

      /* Body: gradient bands, inline runs / reveal, or plain text. */
      if (gradient) {
        const bands = bandClips(textBox(cue, opts), resolved.fillAngle, opts);
        if (bands.length > 0) {
          bands.forEach((band, bandIndex) => {
            const colour = mixHex(resolved.color, resolved.fillColor2, band.t);
            const marked = `{${[...tags, `\\c${assColor(colour)}&`, band.clip].join('')}}${bodyOf(cue, colour, true, opts.variableFamilies)}`;
            push(layerBase + bandIndex, marked);
          });
          return;
        }
      }
      const bodyColour = forcedFill ?? paint(resolved.color, opts);
      const bodyBody = bodyOf(cue, bodyColour, flat, opts.variableFamilies);
      const marked = `{${tags.join('')}}${bodyBody}`;
      push(layerBase, marked);
    });
  };

  if (lineAnim === 'glitch') {
    const steps = GLITCH_STEPS;
    const entranceMs = Math.max(1, timing.entranceMs);
    for (let index = 0; index < steps.length; index++) {
      const entry = steps[index]!;
      const nextAt = index + 1 < steps.length ? steps[index + 1]!.at : null;
      const startSec = clip.start + (entry.at * entranceMs) / 1000;
      const endSec = nextAt !== null ? clip.start + (nextAt * entranceMs) / 1000 : clip.start + clip.duration;
      if (endSec <= startSec) continue;
      emitSpan(
        {
          startSec,
          endSec,
          offsetMs: Math.round(entry.at * entranceMs),
          spanMs: Math.round((endSec - startSec) * 1000),
          maskClip: null,
          fadeIn: false,
          fadeOut: index === steps.length - 1,
        },
        entry,
      );
    }
  } else if (timing.mask) {
    const d = timing.entranceMs / 1000;
    if (d <= 0) {
      emitSpan(
        {
          startSec: clip.start,
          endSec: clip.start + clip.duration,
          offsetMs: 0,
          spanMs: timing.clipMs,
          maskClip: null,
          fadeIn: true,
          fadeOut: true,
        },
        null,
      );
    } else {
      const clipEnd = clip.start + clip.duration;
      for (let k = 1; k <= MASK_STEPS; k++) {
        const startSec = clip.start + (k * d) / MASK_STEPS;
        const endSec = k === MASK_STEPS ? clipEnd : Math.min(clip.start + ((k + 1) * d) / MASK_STEPS, clipEnd);
        if (endSec <= startSec) continue;
        const maskClip = k === MASK_STEPS ? null : maskClipTag(cue, opts, timing.animation, k / MASK_STEPS);
        const last = endSec >= clipEnd - 1e-9;
        emitSpan(
          {
            startSec,
            endSec,
            offsetMs: Math.round((startSec - clip.start) * 1000),
            spanMs: Math.round((endSec - startSec) * 1000),
            maskClip,
            fadeIn: false,
            fadeOut: last,
          },
          null,
        );
      }
    }
  } else {
    emitSpan(
      {
        startSec: clip.start,
        endSec: clip.start + clip.duration,
        offsetMs: 0,
        spanMs: timing.clipMs,
        maskClip: null,
        fadeIn: true,
        fadeOut: true,
      },
      null,
    );
  }

  events.push(...frameEvents(cue, opts, timing));
  return events;
}

/** A screen-space vector clip that keeps only the erosion grid's surviving cells. */
function textureClip(texture: TextTexture, index: number, strength: number, box: Box): string | null {
  const grid = textureErosion(texture, index, strength);
  if (grid === null) return null;
  const left = box.x0;
  const top = box.y0;
  const width = box.x1 - box.x0;
  const height = box.y1 - box.y0;
  if (width <= 1 || height <= 1) return null;
  const cellW = width / grid.cols;
  const cellH = height / grid.rows;
  const shapes: string[] = [];
  for (let row = 0; row < grid.rows; row += 1) {
    let col = 0;
    while (col < grid.cols) {
      if (!grid.kept[row * grid.cols + col]) {
        col += 1;
        continue;
      }
      const start = col;
      while (col < grid.cols && grid.kept[row * grid.cols + col]) col += 1;
      const x0 = Math.round(left + start * cellW);
      const x1 = Math.round(left + col * cellW);
      const y0 = Math.round(top + row * cellH);
      const y1 = Math.round(top + (row + 1) * cellH);
      if (x1 <= x0 || y1 <= y0) continue;
      shapes.push(`m ${x0} ${y0} l ${x1} ${y0} ${x1} ${y1} ${x0} ${y1}`);
    }
  }
  if (shapes.length === 0) return null;
  return `\\clip(1,${shapes.join(' ')})`;
}

/**
 * Curved and textured lines place every character itself, so each layer becomes one event per
 * glyph. The layout comes from `curveLayout` (straight uniform advance when the curve is 0) and
 * the grain from `textureGlyph`, both shared with the DOM preview.
 */
function effectGlyphEvents(cue: Cue, style: CaptionStyle, opts: AssOptions): string[] {
  const timing = timingOf(cue);
  const layers = layersOf(cue, opts);
  const mainIndex = layers.length - 1;
  const { clip, name, resolved } = cue;
  const text = clip.text;
  const point = pointOf(cue, opts);
  const scale = clip.scale;
  const percent = Math.round(scale * 100);
  const rotation = clip.rotation;
  const alpha = lineAlpha(clip);
  const chunks = textChunks(text.value, text.runs, resolved.reveal);
  const stepMs = Math.round(resolved.revealInterval * 1000);
  const tokenAnimation = tokenAnimationOf(resolved.animation, resolved.reveal);
  /* A free text path has its own normalized baseline in canvas space; when set it replaces both
     the circular arc and the x/y anchor. The path's bounding-box centre is the block anchor. */
  const advanceOf = textAdvanceFor(resolved, opts);
  const project = optionProjects.get(opts);
  const metrics =
    project !== undefined && opts.projectDir !== undefined
      ? fontMetricsFor(project, resolved.fontFamily, resolved.fontVariations, opts.projectDir)
      : null;
  const pathResult = hasTextPath(resolved.path)
    ? pathLayout(text.value, resolved.path, resolved.fontSize, resolved.letterSpacing, opts.width, opts.height, 1.18, advanceOf)
    : null;
  const layout = pathResult ?? curveLayout(text.value, resolved.curve, resolved.fontSize, resolved.letterSpacing, 1.18, advanceOf);
  /* A straight glyph block sits like a plain line: above the bottom margin, below the top one and
     flush to the left/right margin. Curved and path lines keep their centre anchor, as the DOM does. */
  const straight = pathResult === null && resolved.curve === 0;
  const blockWidth = layout.width * scale;
  const blockHeight = layout.height * scale;
  const originX =
    pathResult !== null
      ? pathResult.anchorX
      : !straight
        ? point.x
        : text.align === 'left'
          ? point.x + blockWidth / 2
          : text.align === 'right'
            ? point.x - blockWidth / 2
            : point.x;
  const originY =
    pathResult !== null
      ? pathResult.anchorY
      : !straight || text.y !== undefined
        ? point.y
        : style.position === 'top'
          ? point.y + blockHeight / 2
          : style.position === 'center'
            ? point.y
            : point.y - blockHeight / 2;
  const dir = gradientDirection(resolved.fillAngle);
  const extent = Math.max(1, Math.abs(dir.x) * layout.width + Math.abs(dir.y) * layout.height);
  const lines = text.value.split('\n');
  const lineAnim = timing.lineAnim;
  const steppedEntrance = lineAnim === 'glitch' || lineAnim === 'flicker';
  const fadeInMs = steppedEntrance ? 0 : timing.fadeInMs;
  const fadeOutMs = timing.fadeOutMs;
  const fadeTag = fadeInMs > 0 || fadeOutMs > 0 ? `\\fad(${fadeInMs},${fadeOutMs})` : '';
  const exitKind = timing.exitActive ? resolved.exitAnimation : 'none';
  const exitStartRel = timing.clipMs - timing.exitMs;
  const exitHere = timing.exitActive && timing.exitMs > 0 && exitStartRel < timing.clipMs;
  const exitAt = Math.max(0, exitStartRel);

  /* Mask reveal steps reuse the same event windows; each step clips every glyph. */
  const spans: { startSec: number; endSec: number; maskClip: string | null; first: boolean; last: boolean; offsetMs: number; spanMs: number }[] = [];
  if (timing.mask) {
    const d = timing.entranceMs / 1000;
    const clipEnd = clip.start + clip.duration;
    if (d <= 0) {
      spans.push({ startSec: clip.start, endSec: clipEnd, maskClip: null, first: false, last: true, offsetMs: 0, spanMs: timing.clipMs });
    } else {
      for (let k = 1; k <= MASK_STEPS; k++) {
        const startSec = clip.start + (k * d) / MASK_STEPS;
        const endSec = k === MASK_STEPS ? clipEnd : Math.min(clip.start + ((k + 1) * d) / MASK_STEPS, clipEnd);
        if (endSec <= startSec) continue;
        spans.push({
          startSec,
          endSec,
          maskClip: k === MASK_STEPS ? null : maskClipTag(cue, opts, timing.animation, k / MASK_STEPS),
          first: true,
          last: endSec >= clipEnd - 1e-9,
          offsetMs: Math.round((startSec - clip.start) * 1000),
          spanMs: Math.round((endSec - startSec) * 1000),
        });
      }
    }
  } else {
    spans.push({ startSec: clip.start, endSec: clip.start + clip.duration, maskClip: null, first: true, last: true, offsetMs: 0, spanMs: timing.clipMs });
  }

  const events: string[] = [];
  const maskActive = spans.length > 1 || spans[0]!.maskClip !== null || timing.mask;

  for (const span of spans) {
    if (span.endSec <= span.startSec) continue;
    const glyphLayers = new Map<number, number>();
    const spanFade = timing.mask ? `\\fad(0,${span.last ? fadeOutMs : 0})` : fadeTag;
    let lineStart = 0;
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
      const lineText = lines[lineIndex]!;
      for (let ci = 0; ci < lineText.length; ci++) {
        const glyph = layout.chars.find((candidate) => candidate.line === lineIndex && candidate.index === ci);
        const character = lineText[ci]!;
        if (glyph === undefined || character === ' ') continue;
        const globalIndex = lineStart + ci;
        const chunk = chunks.find((candidate) => candidate.start <= globalIndex && candidate.end > globalIndex);
        const run =
          chunk?.run ?? text.runs.find((candidate) => candidate.start <= globalIndex && candidate.end > globalIndex) ?? null;
        const token = chunk?.token ?? 0;
        const grain = textureGlyph(resolved.texture, globalIndex, resolved.textureStrength);
        const grainRotation = grain.rotation;
        const grainScale = grain.scale;
        const grainScaleX = grain.scaleX;
        const grainScaleY = grain.scaleY;
        const grainAlpha = grain.alpha;

        layers.forEach((decor, layerIndex) => {
          const isMain = layerIndex === mainIndex;
          const dx = decor.dx ?? 0;
          const dy = decor.dy ?? 0;
          const flat = decor.flat === true || opts.silhouette === true;
          const forcedFill = decor.fill === undefined ? undefined : decor.fill === null ? null : paint(decor.fill, opts);
          const gradient = !flat && forcedFill === undefined && resolved.fill === 'gradient';
          const decorBlur = decor.blur ?? 0;
          let colour = resolved.color;
          if (gradient) {
            const u = glyph.x * dir.x + glyph.y * dir.y;
            colour = mixHex(resolved.color, resolved.fillColor2, Math.min(1, Math.max(0, 0.5 + u / extent)));
          }
          if (forcedFill !== null && forcedFill !== undefined) colour = forcedFill;
          const baseColour = opts.silhouette ? '#FFFFFF' : run?.color !== undefined && !flat && forcedFill === undefined ? run.color : colour;

          const animator = textAnimatorStateAt(resolved.animators, text.value, globalIndex);
          const trackingOffset = animator.tracking * (ci - (lineText.length - 1) / 2);
          const gx = glyph.x + grain.dxEm * resolved.fontSize + dx + animator.x + trackingOffset;
          const gy = glyph.y + grain.dyEm * resolved.fontSize + dy + animator.y;
          const glyphRotation = rotation + glyph.rotation + grainRotation + animator.rotation;
          const glyphPercent = Math.round(percent * grainScale * animator.scale);
          const glyphPercentX = Math.round(percent * grainScale * grainScaleX * animator.scale);
          const glyphPercentY = Math.round(percent * grainScale * grainScaleY * animator.scale);

          const tags: string[] = [
            `\\an5`,
            `\\pos(${Math.round(originX + gx * scale)},${Math.round(originY + gy * scale)})`,
            `\\fs${Math.round(resolved.fontSize)}`,
            `\\fscx${glyphPercentX}\\fscy${glyphPercentY}`,
          ];
          if (glyphRotation !== 0) tags.push(`\\frz${round2(glyphRotation)}`);
          if (run?.bold !== undefined && !opts.silhouette) tags.push(`\\b${run.bold ? '1' : '0'}`);
          if (run?.italic !== undefined && !opts.silhouette) tags.push(`\\i${run.italic ? '1' : '0'}`);
          if (run?.underline !== undefined && !opts.silhouette) tags.push(`\\u${run.underline ? '1' : '0'}`);
          if (run?.fontFamily !== undefined && !opts.silhouette) tags.push(`\\fn${instanceFamily(run.fontFamily, resolved.fontVariations, opts.variableFamilies)}`);
          if (run?.fontSize !== undefined && !opts.silhouette) tags.push(`\\fs${run.fontSize}`);

          const opacity = clip.opacity * (decor.alphaMul ?? 1) * grainAlpha * animator.opacity;
          if (opacity < 1) tags.push(`\\alpha&H${alphaByte(opacity)}&`);
          if (forcedFill === null) tags.push(`\\1a&HFF&`);
          else tags.push(`\\c${assColor(baseColour)}&`);

          if (decor.border === null) tags.push('\\bord0');
          else if (decor.border !== undefined && !isMain) {
            tags.push(`\\bord${round2(decor.borderWidth ?? resolved.outlineWidth)}`);
            tags.push(`\\3c${assColor(paint(decor.border, opts))}&`);
          } else if (decor.border !== undefined && isMain) {
            tags.push(`\\3c${assColor(paint(decor.border, opts))}&`);
          } else if (opts.silhouette) {
            tags.push(`\\3c&HFFFFFF&`);
          }
          if (decor.shadow === false) tags.push('\\shad0');
          else if (isMain && opts.silhouette) tags.push(`\\4c&HFFFFFF&`);
          const totalBlur = decorBlur + animator.blur;
          if (totalBlur > 0) tags.push(`\\blur${round2(totalBlur)}`);

          /* Entrance ramps work around each glyph's own anchor. */
          const ramp = rampFor(lineAnim, resolved.easing, glyphPercent, glyphRotation, decor);
          if (ramp !== null && timing.entranceMs > 0) {
            const ratioX = glyphPercentX / Math.max(1, glyphPercent);
            const ratioY = glyphPercentY / Math.max(1, glyphPercent);
            const shaped = (props: RampProps): RampProps =>
              props.scale === undefined
                ? props
                : { ...props, scale: undefined, scaleX: Math.round(props.scale * ratioX), scaleY: Math.round(props.scale * ratioY) };
            const start = shaped(ramp.start);
            const end = shaped(ramp.end);
            tags.push(rampTags(start));
            tags.push(...rampTicks(start, end, ramp.easing, timing.entranceMs));
          }
          if (lineAnim === 'flicker') {
            const first = GLITCH_STEPS[0]!;
            const stepTime = Math.max(1, Math.round((timing.entranceMs * 0.6) / Math.max(1, GLITCH_STEPS.length - 1)));
            tags.push(`\\alpha&H${alphaByte(clip.opacity * (decor.alphaMul ?? 1) * grainAlpha * first.alpha)}&`);
            for (let index = 1; index < GLITCH_STEPS.length; index++) {
              const entry = GLITCH_STEPS[index]!;
              const at = index * stepTime;
              tags.push(`\\t(${at},${at + 1},\\alpha&H${alphaByte(clip.opacity * (decor.alphaMul ?? 1) * grainAlpha * entry.alpha)}&)`);
            }
          }
          if (isMain && resolved.texture !== 'none' && span.maskClip === null) {
            const anchorX = originX + gx * scale;
            const anchorY = originY + gy * scale;
            const factorX = (percent / 100) * grainScale * grainScaleX * animator.scale;
            const factorY = (percent / 100) * grainScale * grainScaleY * animator.scale;
            const fontSize = run?.fontSize ?? resolved.fontSize;
            let inkBox: Box | null = null;
            if (metrics !== null) {
              const glyphId = metrics.glyphId(character.codePointAt(0)!);
              const ink = metrics.bboxOf(glyphId);
              if (ink !== null) {
                const sx = (fontSize * factorX) / (metrics.ascent + metrics.descent);
                const sy = (fontSize * factorY) / (metrics.ascent + metrics.descent);
                const advance = metrics.advanceOf(glyphId);
                const baseline = metrics.ascent * sy - (fontSize * factorY) / 2;
                const x0 = anchorX - (advance * sx) / 2 + ink[0] * sx;
                const x1 = anchorX - (advance * sx) / 2 + ink[2] * sx;
                const y0 = anchorY + baseline - ink[3] * sy;
                const y1 = anchorY + baseline - ink[1] * sy;
                const radians = (glyphRotation * Math.PI) / 180;
                const cos = Math.cos(radians);
                const sin = Math.sin(radians);
                let minX = Infinity;
                let minY = Infinity;
                let maxX = -Infinity;
                let maxY = -Infinity;
                for (const [px, py] of [
                  [x0 - anchorX, y0 - anchorY],
                  [x1 - anchorX, y0 - anchorY],
                  [x1 - anchorX, y1 - anchorY],
                  [x0 - anchorX, y1 - anchorY],
                ] as const) {
                  const rx = px * cos - py * sin + anchorX;
                  const ry = px * sin + py * cos + anchorY;
                  minX = Math.min(minX, rx);
                  maxX = Math.max(maxX, rx);
                  minY = Math.min(minY, ry);
                  maxY = Math.max(maxY, ry);
                }
                const pad = Math.abs(fontSize * factorX) * 0.04 + 2;
                inkBox = { x0: minX - pad, y0: minY - pad, x1: maxX + pad, y1: maxY + pad };
              }
            }
            if (inkBox === null) {
              const halfX = Math.abs(fontSize * factorX) * 0.62;
              const halfY = Math.abs(fontSize * factorY) * 0.62;
              inkBox = { x0: anchorX - halfX, y0: anchorY - halfY, x1: anchorX + halfX, y1: anchorY + halfY };
            }
            const erosion = textureClip(resolved.texture, globalIndex, resolved.textureStrength, inkBox);
            if (erosion !== null) tags.push(erosion);
          }
          if (span.maskClip !== null) tags.push(span.maskClip);
          if (spanFade !== '') tags.push(spanFade);

          if (exitHere && !maskActive) {
            const start = Math.round(exitAt);
            const end = timing.clipMs;
            if (end > start) {
              if (exitKind === 'blur') tags.push(`\\t(${start},${end},\\blur${round2(totalBlur + 8)})`);
              else if (exitKind === 'zoom-out')
                tags.push(`\\t(${start},${end},\\fscx${Math.round(percent * 0.6)}\\fscy${Math.round(percent * 0.6)})`);
              else if (exitKind === 'spin')
                tags.push(`\\t(${start},${end},\\frz${round2(rotation + 120)}\\fscx${Math.round(percent * 0.4)}\\fscy${Math.round(percent * 0.4)})`);
            }
          }

          if (resolved.reveal !== 'none') {
            tags.push(...tokenRevealTags(token, tokenAnimation, cue, baseColour, glyphRotation, flat));
            if (tokenAnimation !== 'karaoke') tags.push(`\\c${assColor(baseColour)}&`);
          }

          /* libass merges events that share time, layer and style, so each glyph takes its own layer. */
          const ordinal = (glyphLayers.get(layerIndex) ?? 0) + 1;
          glyphLayers.set(layerIndex, ordinal);
          const marked = `{${tags.join('')}}${escapeAssText(resolved.uppercase ? character.toUpperCase() : character)}`;
          events.push(
            `Dialogue: ${layerIndex * LAYER_STRIDE + ordinal},${assTime(span.startSec)},${assTime(span.endSec)},${name},,0,0,0,,${marked}`,
          );       });
      }
      lineStart += lineText.length + 1;
    }
  }
  return events;
}

function effectDialogue(cue: Cue, style: CaptionStyle, opts: AssOptions): string[] {
  const r = cue.resolved;
  if (r.curve !== 0 || r.texture !== 'none' || hasTextPath(r.path) || hasTextAnimatorOffsets(r.animators)) return effectGlyphEvents(cue, style, opts);
  return effectLineEvents(cue, style, opts);
}

/**
 * One ASS document for the whole film. Every caption track gets a base style named for its
 * index; a clip with a deeper look gets its own style so a box or weight can vary per line.
 */
export function captionsToAss(project: Project, opts: AssOptions): string {
  const variableFamilies = new Set(project.fonts.filter((font) => font.axes.length > 0).map((font) => font.family));
  const options: AssOptions = { ...opts, variableFamilies };
  optionProjects.set(options, project);
  const cues = cuesOf(project).filter(
    (cue) => options.blend === undefined || cue.resolved.textBlend === options.blend,
  );
  const styles = new Map<string, CaptionStyle>();
  const baseNames = new Set<string>();
  const advancedNames = new Map<string, string>();
  const counters = new Map<number, number>();

  for (const cue of cues) {
    if (!cue.advanced) {
      cue.name = `T${cue.trackIndex}`;
      if (!baseNames.has(cue.name)) {
        baseNames.add(cue.name);
        styles.set(cue.name, { ...cue.base, fontFamily: instanceFamily(cue.base.fontFamily, cue.base.fontVariations, variableFamilies) });
      }
      continue;
    }
    const key = JSON.stringify(cue.resolved);
    let name = advancedNames.get(key);
    if (name === undefined) {
      const next = counters.get(cue.trackIndex) ?? 1;
      counters.set(cue.trackIndex, next + 1);
      name = `T${cue.trackIndex}_${next}`;
      advancedNames.set(key, name);
      styles.set(name, { ...cue.resolved, fontFamily: instanceFamily(cue.resolved.fontFamily, cue.resolved.fontVariations, variableFamilies) });
    }
    cue.name = name;
  }

  const header = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${options.width}`,
    `PlayResY: ${options.height}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    ...[...styles].map(([name, style]) => styleLine(name, style)),
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  return [...header, ...cues.flatMap((cue) => {
      const style = styles.get(cue.name)!;
      return hasTextEffects(cue.resolved)
        ? effectDialogue(cue, style, options)
        : neutralDialogue(cue, style, options);
    }), ''].join('\n');
}
