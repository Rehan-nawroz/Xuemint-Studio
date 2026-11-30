import {
  resolveTextStyle,
  type CaptionStyle,
  type Clip,
  type ClipText,
  type Project,
  type ResolvedTextStyle,
  type Track,
} from '@mintdit/schema';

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
    String(style.outlineWidth),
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
  'outlineColor',
  'outlineWidth',
  'shadow',
  'shadowColor',
  'box',
  'boxColor',
  'boxOpacity',
] as const;

function hasAdvancedStyle(text: ClipText): boolean {
  return ADVANCED_STYLE_FIELDS.some((field) => text[field] !== undefined);
}

function cuesOf(project: Project): Cue[] {
  const cues: Cue[] = [];
  project.tracks.forEach((track, trackIndex) => {
    if (track.hidden) return;
    const base = track.caption ?? resolveTextStyle({ caption: null }, { text: null });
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

/** Where this line would sit on the canvas with no entrance motion. */
function pointOf(cue: Cue, opts: AssOptions): Point {
  const text = cue.clip.text;
  const style = cue.resolved;
  if (text.x !== undefined && text.y !== undefined) {
    return { x: text.x * opts.width, y: text.y * opts.height };
  }
  const margin = style.margin;
  const x = text.align === 'left' ? margin : text.align === 'right' ? opts.width - margin : opts.width / 2;
  const y = style.position === 'top' ? margin : style.position === 'center' ? opts.height / 2 : opts.height - margin;
  return { x, y };
}

function freePosition(text: ClipText): boolean {
  return text.x !== undefined && text.y !== undefined;
}

/** A line overrides only the parts of its own style that it changed. */
function dialogue(cue: Cue, style: CaptionStyle, opts: AssOptions): string {
  const { clip, name } = cue;
  const text = clip.text;
  const overrides: string[] = [];
  const lineAlignment = freePosition(text) ? 3 + COLUMN[text.align] + 1 : alignment(style, text.align);
  if (lineAlignment !== alignment(style, 'center')) overrides.push(`\\an${lineAlignment}`);
  if (!cue.advanced) {
    if (cue.resolved.fontSize !== style.fontSize) overrides.push(`\\fs${cue.resolved.fontSize}`);
    if (cue.resolved.color !== style.color) overrides.push(`\\c${assColor(cue.resolved.color)}&`);
  }

  if (clip.scale !== 1 && cue.resolved.animation !== 'pop') {
    const percent = Math.round(clip.scale * 100);
    overrides.push(`\\fscx${percent}\\fscy${percent}`);
  }
  if (clip.rotation !== 0) overrides.push(`\\frz${clip.rotation}`);
  if (clip.opacity < 1) {
    const alpha = Math.round((1 - Math.max(0, clip.opacity)) * 255)
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
    overrides.push(`\\alpha&H${alpha}&`);
  }

  const animation = cue.resolved.animation;
  /* A plain Fade gets a default length; Rise and Pop move without fading unless fades were set. */
  const fadeIn = animation === 'fade' && clip.fadeIn === 0 ? 0.35 : clip.fadeIn;
  const fadeOut = animation === 'fade' && clip.fadeOut === 0 ? 0.35 : clip.fadeOut;
  const entrance = clip.fadeIn > 0 ? clip.fadeIn : 0.35;
  if (fadeIn > 0 || fadeOut > 0) {
    overrides.push(`\\fad(${Math.round(fadeIn * 1000)},${Math.round(fadeOut * 1000)})`);
  }

  if (animation === 'rise') {
    const point = pointOf(cue, opts);
    const startY = point.y + 48;
    overrides.push(
      `\\move(${Math.round(point.x)},${Math.round(startY)},${Math.round(point.x)},${Math.round(point.y)},0,${Math.round(entrance * 1000)})`,
    );
  } else if (freePosition(text)) {
    const point = pointOf(cue, opts);
    overrides.push(`\\pos(${Math.round(point.x)},${Math.round(point.y)})`);
  }

  if (animation === 'pop') {
    const base = Math.round(clip.scale * 100);
    const start = Math.round(base * 0.7);
    const peak = Math.round(base * 1.04);
    overrides.push(`\\fscx${start}\\fscy${start}`);
    overrides.push(`\\t(0,${Math.round(entrance * 1000)},\\fscx${peak}\\fscy${peak})`);
    overrides.push(`\\t(${Math.round(entrance * 1000)},${Math.round(entrance * 1000) + 120},\\fscx${base}\\fscy${base})`);
  }

  const body = escapeAssText(text.value);
  const marked = overrides.length > 0 ? `{${overrides.join('')}}${body}` : body;
  return `Dialogue: 0,${assTime(clip.start)},${assTime(clip.start + clip.duration)},${name},,0,0,0,,${marked}`;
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

  return [...header, ...cues.map((cue) => dialogue(cue, styles.get(cue.name)!, opts)), ''].join('\n');
}
