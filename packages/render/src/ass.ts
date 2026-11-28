import type { Clip, ClipText, Project } from '@mintdit/schema';

export type AssOptions = { width: number; height: number };

/* ASS alignment: 1 is bottom left, 2 bottom centre, 3 bottom right. */
const ALIGNMENT: Record<ClipText['align'], number> = { left: 1, center: 2, right: 3 };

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

function captionClips(project: Project): Array<Clip & { text: ClipText }> {
  return project.tracks
    .flatMap((track) => track.clips)
    .filter((clip): clip is Clip & { text: ClipText } => clip.text !== null)
    .sort((a, b) => a.start - b.start);
}

/**
 * One ASS document for the whole film. The first caption sets the default style; a line that
 * differs overrides only what it changed, so the common case stays readable.
 */
export function captionsToAss(project: Project, opts: AssOptions): string {
  const captions = captionClips(project);
  const style: ClipText = captions[0]?.text ?? { value: '', align: 'center', fontSize: 48, color: '#FFFFFF' };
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
    `Style: Default,Arial,${style.fontSize},${assColor(style.color)},&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,${ALIGNMENT[style.align]},10,10,10,1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  const lines = captions.map((clip) => {
    const text = clip.text;
    const overrides: string[] = [];
    if (text.align !== style.align) overrides.push(`\\an${ALIGNMENT[text.align]}`);
    if (text.fontSize !== style.fontSize) overrides.push(`\\fs${text.fontSize}`);
    if (text.color !== style.color) overrides.push(`\\c${assColor(text.color)}&`);
    const body = escapeAssText(text.value);
    const marked = overrides.length > 0 ? `{${overrides.join('')}}${body}` : body;
    return `Dialogue: 0,${assTime(clip.start)},${assTime(clip.start + clip.duration)},Default,,0,0,0,,${marked}`;
  });

  return [...header, ...lines, ''].join('\n');
}
