import { MintditError } from '@mintdit/schema';
import { formatSubtitleTime } from '@mintdit/render';

export type Cue = { start: number; end: number; text: string };

const TIME = /^(\d{1,3}):(\d{2}):(\d{2})[,.](\d{1,3})$/;

function seconds(value: string): number {
  const match = TIME.exec(value.trim());
  if (match === null) {
    throw new MintditError('INVALID_ARGS', `"${value}" is not an SRT timestamp.`, { value });
  }
  const [, hours, minutes, secs, millis] = match;
  return Number(hours) * 3600 + Number(minutes) * 60 + Number(secs) + Number(millis!.padEnd(3, '0')) / 1000;
}

/** Parse SRT (and the cue blocks of WebVTT) into timeline seconds. */
export function parseSrt(input: string): Cue[] {
  const text = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const blocks = text.split(/\n{2,}/).map((block) => block.trim()).filter((block) => block !== '');
  const cues: Cue[] = [];
  for (const [index, block] of blocks.entries()) {
    const lines = block.split('\n');
    const timing = lines.findIndex((line) => line.includes('-->'));
    if (timing < 0) continue;
    if (lines[timing - 1] !== undefined && !/^\d+$/.test(lines[timing - 1]!.trim())) {
      // A non-numeric line before the timing is a WebVTT header or a malformed index; ignore it.
    }
    const [from, to] = lines[timing]!.split('-->').map((part) => part.trim());
    if (from === undefined || to === undefined || to === '') {
      throw new MintditError('INVALID_ARGS', `Cue ${index + 1} has no end time.`, { cue: index + 1 });
    }
    const start = seconds(from);
    const end = seconds(to);
    if (end < start) {
      throw new MintditError('INVALID_ARGS', `Cue ${index + 1} ends before it starts.`, { cue: index + 1, start, end });
    }
    const body = lines.slice(timing + 1).map((line) => line.replace(/[ \t]+$/, '')).join('\n').replace(/^\n+|\n+$/g, '');
    cues.push({ start, end, text: body });
  }
  return cues;
}

export function toSrt(cues: Cue[]): string {
  return cues
    .map((cue, index) => `${index + 1}\n${formatSubtitleTime(cue.start, ',')} --> ${formatSubtitleTime(cue.end, ',')}\n${cue.text}\n`)
    .join('\n');
}
