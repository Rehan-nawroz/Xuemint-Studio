import { resolve } from 'node:path';
import { detectBeats } from '@xuemint/render';
import { UsageError, number, value } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

/**
 * Detect the tempo, beat grid and onsets of an audio or video file so a cut list can snap to
 * the beat. Read-only: prints JSON or a compact summary on the source clock.
 */
export async function beatsCommand(context: CommandContext): Promise<CommandResult> {
  const { project, parsed, store } = context;
  const fileRaw = value(parsed, 'file');
  if (fileRaw === undefined) {
    throw new UsageError('beats needs --file <audio or video> (relative to the project directory or absolute)');
  }
  const start = value(parsed, 'start') === undefined ? undefined : number(parsed, 'start');
  const end = value(parsed, 'end') === undefined ? undefined : number(parsed, 'end');
  const file = resolve(store.dir, fileRaw);
  const report = await detectBeats({
    file,
    ...(start === undefined ? {} : { start }),
    ...(end === undefined ? {} : { end }),
  });

  if (parsed.switches.has('json')) {
    return { project, note: '', raw: JSON.stringify({ ok: true, file: fileRaw, ...report }) };
  }

  const ms = (seconds: number): string => `${Number(seconds.toFixed(3))}s`;
  const lines: string[] = [];
  if (report.bpm === null) {
    lines.push(
      `Beats: no steady pulse in ${ms(report.start)}..${ms(report.end)} (${report.beats.length} beats, ${report.onsets.length} onsets)`,
    );
  } else {
    lines.push(
      `Beats: ${report.bpm} BPM (${report.beatInterval ?? 60 / report.bpm}s per beat), ${report.beats.length} beats, ${report.onsets.length} onsets over ${ms(report.start)}..${ms(report.end)}`,
    );
    if (report.beats.length > 0) lines.push(`Beat times: ${report.beats.map((time) => Number(time.toFixed(3))).join(', ')}`);
  }
  if (report.onsets.length > 0) {
    lines.push(`Onsets: ${report.onsets.map((time) => Number(time.toFixed(3))).join(', ')}`);
  }
  /* Point at the marker path: the same times become snap targets for clip.add/move/trim. */
  if (report.beats.length > 0 || report.onsets.length > 0) {
    lines.push('Snap cuts to these: apply marker.fromBeats {beats}, then clip.add/clip.move/clip.trim with snap "beat" (see `xuemint ops`).');
  }
  return { project, note: '', raw: lines.join('\n') };
}
