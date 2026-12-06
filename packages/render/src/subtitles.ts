import type { ClipText, Project } from '@xuemint/schema';

export type SubtitleFormat = 'srt' | 'vtt';
export type SubtitleOptions = { format: SubtitleFormat };

/** Sidecars use millisecond precision; ASS is the only format that stops at centiseconds. */
export function formatSubtitleTime(seconds: number, separator: ',' | '.'): string {
  const total = Math.max(0, Math.floor(seconds * 1000));
  const hours = Math.floor(total / 3_600_000);
  const minutes = Math.floor(total / 60_000) % 60;
  const secs = Math.floor(total / 1000) % 60;
  return [hours, minutes, secs].map((part) => String(part).padStart(2, '0')).join(':') + separator + String(total % 1000).padStart(3, '0');
}

/** SRT or WebVTT text for every visible caption, in timeline order. */
export function subtitles(project: Project, opts: SubtitleOptions): string {
  const separator = opts.format === 'srt' ? ',' : '.';
  const cues = project.tracks
    .filter((track) => !track.hidden)
    .flatMap((track) => track.clips)
    .filter((clip): clip is typeof clip & { text: ClipText } => clip.text !== null)
    .sort((a, b) => a.start - b.start);

  const lines: string[] = opts.format === 'vtt' ? ['WEBVTT', ''] : [];
  cues.forEach((clip, index) => {
    lines.push(String(index + 1));
    lines.push(`${formatSubtitleTime(clip.start, separator)} --> ${formatSubtitleTime(clip.start + clip.duration, separator)}`);
    lines.push(clip.text.value);
    lines.push('');
  });
  return lines.join('\n');
}
