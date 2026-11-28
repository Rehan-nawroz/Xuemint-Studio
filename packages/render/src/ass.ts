import { CaptionStyleSchema, type CaptionStyle, type Clip, type ClipText, type Project, type Track } from '@mintdit/schema';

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
  const back = style.box ? style.boxColor : style.outlineColor;
  return [
    `Style: ${name}`,
    style.fontFamily,
    String(style.fontSize),
    assColor(style.color),
    assColor(style.color),
    assColor(style.outlineColor),
    assColor(back),
    '0,0,0,0,100,100,0,0',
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

type Cue = { clip: Clip & { text: ClipText }; track: Track; style: CaptionStyle; name: string };

function cuesOf(project: Project): Cue[] {
  const cues: Cue[] = [];
  project.tracks.forEach((track, index) => {
    if (track.hidden) return;
    const style = track.caption ?? CaptionStyleSchema.parse({});
    const name = `T${index}`;
    for (const clip of track.clips) {
      if (clip.text !== null) cues.push({ clip: clip as Clip & { text: ClipText }, track, style, name });
    }
  });
  return cues.sort((a, b) => a.clip.start - b.clip.start);
}

/** A line overrides only the parts of its own track's style that it changed. */
function dialogue(cue: Cue): string {
  const { clip, style, name } = cue;
  const text = clip.text;
  const overrides: string[] = [];
  const clipAlignment = alignment(style, text.align);
  if (clipAlignment !== alignment(style, 'center')) overrides.push(`\\an${clipAlignment}`);
  if (text.fontSize !== style.fontSize) overrides.push(`\\fs${text.fontSize}`);
  if (text.color !== style.color) overrides.push(`\\c${assColor(text.color)}&`);
  const body = escapeAssText(text.value);
  const marked = overrides.length > 0 ? `{${overrides.join('')}}${body}` : body;
  return `Dialogue: 0,${assTime(clip.start)},${assTime(clip.start + clip.duration)},${name},,0,0,0,,${marked}`;
}

/**
 * One ASS document for the whole film. Every track with captions gets a style named for its
 * index, so two tracks can be styled (and positioned) independently.
 */
export function captionsToAss(project: Project, opts: AssOptions): string {
  const cues = cuesOf(project);
  const styles = new Map<string, { name: string; style: CaptionStyle }>();
  for (const cue of cues) styles.set(cue.track.id, { name: cue.name, style: cue.style });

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
    ...[...styles.values()].map((entry) => styleLine(entry.name, entry.style)),
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  return [...header, ...cues.map(dialogue), ''].join('\n');
}
