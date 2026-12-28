import { XuemintError } from './errors.js';

/**
 * Caption cues and the text formats around them: SRT and WebVTT parsing and writing, transcript
 * JSON (whisper segments, word timestamps, plain cue lists), cue splitting for readable lines,
 * and the kept ranges of a pause-removal recut.
 */

export type CaptionCue = { start: number; end: number; text: string };

export type SilenceSpan = { start: number; end: number };

export type RecutRange = { start: number; end: number };

function round(value: number, digits = 3): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/** SRT and WebVTT timestamps: `HH:MM:SS,mmm` (SRT) or `HH:MM:SS.mmm` (WebVTT). */
export function formatCaptionTime(seconds: number, separator: ',' | '.' = ','): string {
  const total = Math.max(0, Math.round(seconds * 1000));
  const hours = Math.floor(total / 3_600_000);
  const minutes = Math.floor(total / 60_000) % 60;
  const secs = Math.floor(total / 1000) % 60;
  return [hours, minutes, secs].map((part) => String(part).padStart(2, '0')).join(':') + separator + String(total % 1000).padStart(3, '0');
}

/** Parse `HH:MM:SS,mmm`, `MM:SS.mmm` or plain seconds into seconds. */
export function parseCaptionTime(text: string): number {
  const trimmed = text.trim().replace(',', '.');
  const parts = trimmed.split(':');
  if (parts.length === 1) {
    const value = Number(parts[0]);
    if (!Number.isFinite(value)) throw new XuemintError('INVALID_ARGS', `Invalid caption time "${text}".`, { text });
    return value;
  }
  if (parts.length > 3) throw new XuemintError('INVALID_ARGS', `Invalid caption time "${text}".`, { text });
  let seconds = 0;
  for (const part of parts) {
    const value = Number(part);
    if (!Number.isFinite(value) || value < 0) throw new XuemintError('INVALID_ARGS', `Invalid caption time "${text}".`, { text });
    seconds = seconds * 60 + value;
  }
  return seconds;
}

function cleanCueText(lines: readonly string[]): string {
  return lines
    .map((line) =>
      line
        .replace(/<[^>]+>/g, '')
        .replace(/\{\\[^}]*\}/g, '')
        .trim(),
    )
    .filter((line) => line !== '')
    .join('\n');
}

function parseTimedBlocks(text: string, vtt: boolean): CaptionCue[] {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const blocks = normalized.split(/\n{2,}/);
  const cues: CaptionCue[] = [];
  for (const block of blocks) {
    const lines = block.split('\n').map((line) => line.trimEnd());
    if (lines.length === 0) continue;
    if (vtt && lines[0]!.startsWith('WEBVTT')) continue;
    if (vtt && lines[0]!.startsWith('NOTE')) continue;
    const timingIndex = lines.findIndex((line) => line.includes('-->'));
    if (timingIndex < 0) continue;
    const [left, right] = lines[timingIndex]!.split('-->');
    if (left === undefined || right === undefined) continue;
    const start = parseCaptionTime(left.trim().split(/\s+/)[0] ?? '');
    const end = parseCaptionTime(right.trim().split(/\s+/)[0] ?? '');
    const body = cleanCueText(lines.slice(timingIndex + 1));
    if (body === '' || !(end > start)) continue;
    cues.push({ start: round(start), end: round(end), text: body });
  }
  return cues.sort((a, b) => a.start - b.start);
}

/** Parse SubRip (SRT) text into cues. */
export function parseSrt(text: string): CaptionCue[] {
  return parseTimedBlocks(text, false);
}

/** Parse WebVTT text into cues. */
export function parseVtt(text: string): CaptionCue[] {
  return parseTimedBlocks(text, true);
}

function asTime(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    try {
      return parseCaptionTime(value);
    } catch {
      return null;
    }
  }
  return null;
}

function asText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function cueFromObject(value: unknown): CaptionCue | null {
  if (value === null || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  const timestamps = record.timestamps as Record<string, unknown> | undefined;
  const start = asTime(record.start) ?? asTime(timestamps?.from);
  const end = asTime(record.end) ?? asTime(timestamps?.to);
  const text = asText(record.text) || asText(record.value);
  if (start === null || end === null || text === '' || !(end > start)) return null;
  return { start: round(start), end: round(end), text };
}

function wordFromObject(value: unknown): { start: number; end: number; text: string } | null {
  if (value === null || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  const timestamps = record.timestamps as Record<string, unknown> | undefined;
  const start = asTime(record.start) ?? asTime(timestamps?.from);
  const end = asTime(record.end) ?? asTime(timestamps?.to);
  const text = asText(record.word) || asText(record.text) || asText(record.value);
  if (start === null || end === null || text === '') return null;
  return { start, end: Math.max(end, start + 0.01), text };
}

function groupWords(words: ReadonlyArray<{ start: number; end: number; text: string }>, maxChars = 42, maxDuration = 4): CaptionCue[] {
  const cues: CaptionCue[] = [];
  let current: { start: number; end: number; words: string[] } | null = null;
  const flush = (): void => {
    if (current === null) return;
    cues.push({ start: round(current.start), end: round(current.end), text: current.words.join(' ') });
    current = null;
  };
  for (const word of words) {
    if (current !== null) {
      const gap = word.start - current.end;
      const length = current.words.join(' ').length + 1 + word.text.length;
      if (gap > 0.6 || length > maxChars || word.end - current.start > maxDuration) flush();
    }
    if (current === null) current = { start: word.start, end: word.end, words: [word.text] };
    else {
      current.words.push(word.text);
      current.end = Math.max(current.end, word.end);
    }
  }
  flush();
  return cues;
}

/**
 * Read a transcript in any of the shapes tools produce: a cue list, whisper `segments`,
 * `transcription` entries with `timestamps`, or word timestamps (`words`) grouped into cues.
 */
export function parseTranscript(data: unknown): CaptionCue[] {
  if (Array.isArray(data)) {
    const cues = data.map(cueFromObject).filter((cue): cue is CaptionCue => cue !== null);
    if (cues.length > 0) return cues.sort((a, b) => a.start - b.start);
    const words = data.map(wordFromObject).filter((word): word is { start: number; end: number; text: string } => word !== null);
    if (words.length > 0) return groupWords(words);
    throw new XuemintError('INVALID_ARGS', 'The transcript array has no cues or words.', {});
  }
  if (data === null || typeof data !== 'object') {
    throw new XuemintError('INVALID_ARGS', 'The transcript must be a JSON object or array.', {});
  }
  const record = data as Record<string, unknown>;
  for (const key of ['segments', 'transcription', 'cues']) {
    const list = record[key];
    if (Array.isArray(list)) {
      const cues = list.map(cueFromObject).filter((cue): cue is CaptionCue => cue !== null);
      if (cues.length > 0) return cues.sort((a, b) => a.start - b.start);
    }
  }
  if (Array.isArray(record.words)) {
    const words = record.words.map(wordFromObject).filter((word): word is { start: number; end: number; text: string } => word !== null);
    if (words.length > 0) return groupWords(words);
  }
  throw new XuemintError('INVALID_ARGS', 'The transcript has no segments, cues or words with timings.', {});
}

/** Write cues as SubRip (SRT). */
export function formatSrt(cues: readonly CaptionCue[]): string {
  const lines: string[] = [];
  [...cues]
    .sort((a, b) => a.start - b.start)
    .forEach((cue, index) => {
      lines.push(String(index + 1));
      lines.push(`${formatCaptionTime(cue.start, ',')} --> ${formatCaptionTime(cue.end, ',')}`);
      lines.push(cue.text);
      lines.push('');
    });
  return lines.join('\n');
}

/** Write cues as WebVTT. */
export function formatVtt(cues: readonly CaptionCue[]): string {
  const lines: string[] = ['WEBVTT', ''];
  [...cues]
    .sort((a, b) => a.start - b.start)
    .forEach((cue) => {
      lines.push(`${formatCaptionTime(cue.start, '.')} --> ${formatCaptionTime(cue.end, '.')}`);
      lines.push(cue.text);
      lines.push('');
    });
  return lines.join('\n');
}

/**
 * Split long cues into readable lines: each line at most `maxChars` characters and `maxDuration`
 * seconds, with the cue's time shared out by character count.
 */
export function splitCues(cues: readonly CaptionCue[], options: { maxChars?: number; maxDuration?: number } = {}): CaptionCue[] {
  const maxChars = Math.max(8, Math.round(options.maxChars ?? 42));
  const maxDuration = Math.max(0.5, options.maxDuration ?? 4);
  const out: CaptionCue[] = [];
  for (const cue of cues) {
    const text = cue.text.replace(/\s+/g, ' ').trim();
    if (text === '') continue;
    const duration = cue.end - cue.start;
    if (text.length <= maxChars && duration <= maxDuration) {
      out.push({ start: round(cue.start), end: round(cue.end), text });
      continue;
    }
    const words = text.split(' ');
    const lines: string[] = [];
    let line = '';
    for (const word of words) {
      if (line === '') line = word;
      else if (line.length + 1 + word.length <= maxChars) line += ` ${word}`;
      else {
        lines.push(line);
        line = word;
      }
    }
    if (line !== '') lines.push(line);
    const totalChars = lines.reduce((total, entry) => total + entry.length, 0);
    let cursor = cue.start;
    for (const entry of lines) {
      const share = totalChars === 0 ? 1 / lines.length : entry.length / totalChars;
      const span = Math.min(maxDuration, Math.max(0.2, duration * share));
      const end = Math.min(cue.end, cursor + span);
      if (end > cursor + 1e-6) out.push({ start: round(cursor), end: round(end), text: entry });
      cursor = end;
    }
  }
  return out;
}

/**
 * Kept stretches of a clip after removing pauses: silences at least `minPause` seconds long are
 * cut, keeping `padding` seconds of air on both sides of each cut. Ranges are clip-local seconds.
 */
export function recutRanges(
  silences: readonly SilenceSpan[],
  duration: number,
  options: { minPause?: number; padding?: number } = {},
): RecutRange[] {
  const minPause = Math.max(0, options.minPause ?? 0.6);
  const padding = Math.max(0, options.padding ?? 0.08);
  const clamped = silences
    .map((span) => ({ start: Math.max(0, Math.min(duration, span.start)), end: Math.max(0, Math.min(duration, span.end)) }))
    .filter((span) => span.end > span.start)
    .sort((a, b) => a.start - b.start);
  const merged: SilenceSpan[] = [];
  for (const span of clamped) {
    const last = merged[merged.length - 1];
    if (last !== undefined && span.start <= last.end + 1e-6) last.end = Math.max(last.end, span.end);
    else merged.push({ ...span });
  }
  const cuts: SilenceSpan[] = [];
  for (const span of merged) {
    if (span.end - span.start < minPause) continue;
    const start = span.start + padding;
    const end = span.end - padding;
    if (end - start <= 0.05) continue;
    cuts.push({ start, end });
  }
  const ranges: RecutRange[] = [];
  let cursor = 0;
  for (const cut of cuts) {
    if (cut.start > cursor + 1e-6) ranges.push({ start: round(cursor), end: round(cut.start) });
    cursor = Math.max(cursor, cut.end);
  }
  if (cursor < duration - 1e-6) ranges.push({ start: round(cursor), end: round(duration) });
  if (ranges.length === 0) return [{ start: 0, end: round(duration) }];
  return ranges;
}
