import {
  REVEAL_FADE_SECONDS,
  baseStyleFor,
  gradientDirection,
  mixHex,
  resolveTextStyle,
  textChunks,
  textEntranceFadeSeconds,
  textEntranceSeconds,
  textExitFadeSeconds,
  type CaptionStyle,
  type Clip,
  type ClipText,
  type Project,
  type ResolvedTextStyle,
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
  return Math.round((1 - Math.max(0, Math.min(1, clip.opacity))) * 255)
    .toString(16)
    .padStart(2, '0')
    .toUpperCase();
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
function bodyOf(cue: Cue, baseColor: string): string {
  const text = cue.clip.text;
  const style = cue.resolved;
  const display = (slice: string): string => escapeAssText(style.uppercase ? slice.toUpperCase() : slice);
  const reveal = style.reveal !== 'none';
  if (text.runs.length === 0 && !reveal) return display(text.value);
  const chunks = textChunks(text.value, text.runs, style.reveal);
  const fadeMs = Math.round(REVEAL_FADE_SECONDS * 1000);
  const stepMs = Math.round(style.revealInterval * 1000);
  const alpha = lineAlpha(cue.clip);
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
    if (reveal) {
      const delay = chunk.token * stepMs;
      tags.push(`\\alpha&HFF&`);
      tags.push(`\\t(${delay},${delay + fadeMs},\\alpha&H${alpha}&)`);
    }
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

/** A line overrides only the parts of its own style that it changed. */
function dialogue(cue: Cue, style: CaptionStyle, opts: AssOptions): string[] {
  const { clip, name } = cue;
  const text = clip.text;
  const gradient = cue.resolved.fill === 'gradient';
  /* libass merges events that share start, end, layer and style, so each gradient band takes its own layer. */
  const line = (marked: string, layer = 0): string =>
    `Dialogue: ${layer},${assTime(clip.start)},${assTime(clip.start + clip.duration)},${name},,0,0,0,,${marked}`;
  const overrides: string[] = [];
  const lineAlignment = alignmentOf(text, style);
  if (lineAlignment !== alignment(style, 'center')) overrides.push(`\\an${lineAlignment}`);
  if (!cue.advanced) {
    if (cue.resolved.fontSize !== style.fontSize) overrides.push(`\\fs${cue.resolved.fontSize}`);
    if (!gradient && cue.resolved.color !== style.color) overrides.push(`\\c${assColor(cue.resolved.color)}&`);
  }

  const animation = cue.resolved.animation;
  const scalesIn = animation === 'pop' || animation === 'zoom' || animation === 'stamp';
  if (clip.scale !== 1 && !scalesIn) {
    const percent = Math.round(clip.scale * 100);
    overrides.push(`\\fscx${percent}\\fscy${percent}`);
  }
  if (clip.rotation !== 0 && animation !== 'stamp') overrides.push(`\\frz${clip.rotation}`);
  if (clip.opacity < 1) overrides.push(`\\alpha&H${lineAlpha(clip)}&`);

  const fadeIn = textEntranceFadeSeconds(animation, clip.fadeIn);
  const fadeOut = textExitFadeSeconds(animation, clip.fadeOut);
  const entrance = textEntranceSeconds(animation, clip.fadeIn);
  const entranceMs = Math.round(entrance * 1000);
  if (fadeIn > 0 || fadeOut > 0) {
    overrides.push(`\\fad(${Math.round(fadeIn * 1000)},${Math.round(fadeOut * 1000)})`);
  }

  const point = pointOf(cue, opts);
  const em = cue.resolved.fontSize * clip.scale;
  if (animation === 'rise' || animation === 'drop' || animation === 'slide') {
    const startX = animation === 'slide' ? point.x + (text.align === 'right' ? em * 0.28 : -em * 0.28) : point.x;
    const startY = animation === 'rise' ? point.y + em * 0.24 : animation === 'drop' ? point.y - em * 0.24 : point.y;
    overrides.push(
      `\\move(${Math.round(startX)},${Math.round(startY)},${Math.round(point.x)},${Math.round(point.y)},0,${entranceMs})`,
    );
  } else if (freePosition(text)) {
    overrides.push(`\\pos(${Math.round(point.x)},${Math.round(point.y)})`);
  }

  const base = Math.round(clip.scale * 100);
  if (animation === 'pop') {
    const start = Math.round(base * 0.4);
    const peak = Math.round(base * 1.05);
    const peakAt = Math.round(entranceMs * 0.7);
    overrides.push(`\\fscx${start}\\fscy${start}`);
    overrides.push(`\\t(0,${peakAt},\\fscx${peak}\\fscy${peak})`);
    overrides.push(`\\t(${peakAt},${entranceMs},\\fscx${base}\\fscy${base})`);
  } else if (animation === 'zoom') {
    const start = Math.round(base * 0.84);
    overrides.push(`\\fscx${start}\\fscy${start}`);
    overrides.push(`\\t(0,${entranceMs},\\fscx${base}\\fscy${base})`);
  } else if (animation === 'stamp') {
    const start = Math.round(base * 0.6);
    const peak = Math.round(base * 1.05);
    const peakAt = Math.round(entranceMs * 0.7);
    overrides.push(`\\frz${clip.rotation - 3}\\fscx${start}\\fscy${start}`);
    overrides.push(`\\t(0,${peakAt},\\frz${clip.rotation}\\fscx${peak}\\fscy${peak})`);
    overrides.push(`\\t(${peakAt},${entranceMs},\\fscx${base}\\fscy${base})`);
  } else if (animation === 'blur') {
    overrides.push(`\\blur10\\t(0,${entranceMs},\\blur0)`);
  }

  if (gradient) {
    const bands = bandClips(textBox(cue, opts), cue.resolved.fillAngle, opts);
    if (bands.length > 0) {
      return bands.map((band, index) => {
        const colour = mixHex(cue.resolved.color, cue.resolved.fillColor2, band.t);
        const marked = `{${[...overrides, `\\c${assColor(colour)}&`, band.clip].join('')}}${bodyOf(cue, colour)}`;
        return line(marked, index);
      });
    }
  }

  const body = bodyOf(cue, cue.resolved.color);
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
