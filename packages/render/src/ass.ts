import {
  GLITCH_STEPS,
  REVEAL_FADE_SECONDS,
  TOKEN_REVEAL_ANIMATIONS,
  baseStyleFor,
  curveLayout,
  gradientDirection,
  mixHex,
  resolveTextStyle,
  scatterSeed,
  textChunks,
  textEntranceFadeSeconds,
  textEntranceSeconds,
  textExitFadeSeconds,
  type CaptionStyle,
  type Clip,
  type ClipText,
  type Project,
  type ResolvedTextStyle,
  type TextAnimation,
  type Track,
} from '@xuemint/schema';

export type AssOptions = { width: number; height: number };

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

/** One `Style:` line; a box swaps the outline for a filled backing in the box colour. */
export function styleLine(name: string, style: CaptionStyle): string {
  const border = style.box ? 3 : 1;
  const back = style.box ? style.boxColor : style.shadowColor;
  return [
    `Style: ${name}`,
    style.fontFamily,
    String(style.fontSize),
    assColor(style.color),
    assColor(style.color),
    assColor(style.outlineColor),
    assColorAlpha(back, style.box ? style.boxOpacity : 1),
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
    return [`\\c${assColor(baseColor)}&`, `\\t(${delay},${delay + 10},\\c${assColor(style.highlightColor)}&)`];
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

function bodyOf(cue: Cue, baseColor: string): string {
  const text = cue.clip.text;
  const style = cue.resolved;
  const display = (slice: string): string => escapeAssText(style.uppercase ? slice.toUpperCase() : slice);
  const reveal = style.reveal !== 'none';
  if (text.runs.length === 0 && !reveal) return display(text.value);
  const chunks = textChunks(text.value, text.runs, style.reveal);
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
  for (const chunk of chunks) {
    const run = chunk.run;
    const want: Record<(typeof RUN_KEYS)[number], string | undefined> = {
      bold: run?.bold === undefined ? undefined : run.bold ? '1' : '0',
      italic: run?.italic === undefined ? undefined : run.italic ? '1' : '0',
      underline: run?.underline === undefined ? undefined : run.underline ? '1' : '0',
      fontFamily: run?.fontFamily,
      fontSize: run?.fontSize === undefined ? undefined : String(run.fontSize),
      color: run?.color,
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
    if (reveal) tags.push(...tokenRevealTags(chunk.token, tokenAnimation, cue, baseColor));
    const piece = display(chunk.text);
    out += tags.length > 0 ? `{${tags.join('')}}${piece}` : piece;
  }
  return out;
}

type Box = { x0: number; y0: number; x1: number; y1: number };

/* libass cannot measure text for us, so the gradient spans a static estimate of the line's box. */
function textBox(cue: Cue, opts: AssOptions): Box {
  const text = cue.clip.text;
  const style = cue.resolved;
  const point = pointOf(cue, opts);
  const em = style.fontSize * cue.clip.scale;
  const lines = text.value.split('\n');
  const longest = Math.max(1, ...lines.map((line) => line.length));
  const tracking = style.letterSpacing * cue.clip.scale;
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
  if (resolved.curve === 0 || text.value.length === 0) return null;
  const layout = curveLayout(text.value, resolved.curve, resolved.fontSize, resolved.letterSpacing);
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
      const tags: string[] = [
        `\\an5`,
        `\\pos(${Math.round(point.x + glyph.x * scale)},${Math.round(point.y + glyph.y * scale)})`,
        `\\fs${Math.round(resolved.fontSize)}`,
        `\\fscx${percent}\\fscy${percent}`,
      ];
      const glyphRotation = rotation + glyph.rotation;
      if (glyphRotation !== 0) tags.push(`\\frz${Math.round(glyphRotation * 100) / 100}`);
      if (run?.bold !== undefined) tags.push(`\\b${run.bold ? '1' : '0'}`);
      if (run?.italic !== undefined) tags.push(`\\i${run.italic ? '1' : '0'}`);
      if (run?.underline !== undefined) tags.push(`\\u${run.underline ? '1' : '0'}`);
      if (run?.fontFamily !== undefined) tags.push(`\\fn${run.fontFamily}`);
      if (run?.fontSize !== undefined) tags.push(`\\fs${run.fontSize}`);
      if (clip.opacity < 1) tags.push(`\\alpha&H${alpha}&`);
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
function dialogue(cue: Cue, style: CaptionStyle, opts: AssOptions): string[] {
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
    `{${[...overrides, ...extra].join('')}}${bodyOf(cue, colour)}`;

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
          const marked = `{${[...baseOverrides, position, stepAlpha, `\\c${assColor(colour)}&`, band.clip].join('')}}${bodyOf(cue, colour)}`;
          events.push(
            `Dialogue: ${layer++},${assTime(start)},${assTime(end)},${name},,0,0,0,,${marked}`,
          );
        }
        continue;
      }
      const baseOverrides = overrides.filter((entry) => !entry.startsWith('\\pos(') && !entry.startsWith('\\move(') && !entry.startsWith('\\alpha&') && !entry.startsWith('\\fad('));
      const body = bodyOf(cue, resolved.color);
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

  const body = bodyOf(cue, resolved.color);
  const marked = overrides.length > 0 ? `{${overrides.join('')}}${body}` : body;
  return [line(marked)];
}

/**
 * One ASS document for the whole film. Every caption track gets a base style named for its
 * index; a clip with a deeper look gets its own style so a box or weight can vary per line.
 */
export function captionsToAss(project: Project, opts: AssOptions): string {
  const cues = cuesOf(project);
  const styles = new Map<string, CaptionStyle>();
  const baseNames = new Set<string>();
  const advancedNames = new Map<string, string>();
  const counters = new Map<number, number>();

  for (const cue of cues) {
    if (!cue.advanced) {
      cue.name = `T${cue.trackIndex}`;
      if (!baseNames.has(cue.name)) {
        baseNames.add(cue.name);
        styles.set(cue.name, cue.base);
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
      styles.set(name, cue.resolved);
    }
    cue.name = name;
  }

  const header = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${opts.width}`,
    `PlayResY: ${opts.height}`,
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

  return [...header, ...cues.flatMap((cue) => dialogue(cue, styles.get(cue.name)!, opts)), ''].join('\n');
}
