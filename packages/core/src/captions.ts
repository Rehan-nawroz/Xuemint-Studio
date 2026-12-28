import { XuemintError, newId, splitCues, type CaptionCue, type Project } from '@xuemint/schema';
import { captionStyleOps, findCaption, type PresetOp } from './presets.js';

/**
 * Auto-caption import: turn timed cues (from transcription or an SRT/VTT/JSON file) into text
 * clips on a caption track, optionally replacing the track's existing captions and dressing the
 * track with a caption preset.
 */

export type CaptionImportOptions = {
  /** Seconds on the timeline added to every cue time (default 0). */
  at?: number;
  /** Caption track to fill; defaults to the first unlocked caption track, creating one when absent. */
  trackId?: string;
  /** Remove the track's existing text clips before adding the new cues. */
  replace?: boolean;
  /** Caption preset id (caption-*) applied to the track. */
  style?: string;
  /** Split cues longer than this many characters (default 42). */
  maxChars?: number;
  /** Split cues longer than this many seconds (default 4). */
  maxDuration?: number;
};

export type CaptionImport = { ops: PresetOp[]; trackId: string; clipIds: string[]; cues: CaptionCue[] };

export function captionImportOps(project: Project, cues: readonly CaptionCue[], options: CaptionImportOptions = {}): CaptionImport {
  const at = options.at ?? 0;
  const split = splitCues(cues, {
    ...(options.maxChars === undefined ? {} : { maxChars: options.maxChars }),
    ...(options.maxDuration === undefined ? {} : { maxDuration: options.maxDuration }),
  });
  if (split.length === 0) throw new XuemintError('INVALID_ARGS', 'No caption cues to import.', {});
  const ops: PresetOp[] = [];
  let trackId = options.trackId;
  if (trackId !== undefined) {
    const track = project.tracks.find((candidate) => candidate.id === trackId);
    if (track === undefined) throw new XuemintError('TRACK_NOT_FOUND', `No track ${trackId} in this project.`, { trackId });
    if (track.kind !== 'caption') throw new XuemintError('INVALID_ARGS', `Captions need a caption track; ${trackId} is ${track.kind}.`, { trackId });
    if (track.locked) throw new XuemintError('TRACK_LOCKED', `Track ${trackId} is locked.`, { trackId });
  } else {
    const existing = project.tracks.find((candidate) => candidate.kind === 'caption' && !candidate.locked);
    trackId = existing?.id ?? newId('trk');
    if (existing === undefined) ops.push({ op: 'track.add', args: { id: trackId, kind: 'caption' } });
  }
  const track = project.tracks.find((candidate) => candidate.id === trackId);
  if (options.replace === true && track !== undefined) {
    for (const clip of track.clips) {
      if (clip.text !== null) ops.push({ op: 'clip.remove', args: { clipId: clip.id } });
    }
  }
  if (options.style !== undefined) {
    const preset = findCaption(options.style);
    if (preset === undefined) throw new XuemintError('INVALID_ARGS', `No caption preset "${options.style}".`, { style: options.style });
    ops.push(...captionStyleOps(project, preset, trackId));
  }
  const fontSize = Math.round(Math.min(120, Math.max(28, project.height * 0.05)));
  const clipIds: string[] = [];
  for (const cue of split) {
    const clipId = newId('clp');
    clipIds.push(clipId);
    ops.push({
      op: 'clip.add',
      args: {
        id: clipId,
        trackId,
        assetId: null,
        start: Math.round((at + cue.start) * 1000) / 1000,
        duration: Math.max(0.05, Math.round((cue.end - cue.start) * 1000) / 1000),
        text: {
          value: cue.text,
          fontFamily: 'Arial',
          fontSize,
          color: '#FFFFFF',
          outlineColor: '#000000',
          outlineWidth: 3,
          shadow: 1,
          shadowColor: '#000000',
          animation: 'none',
        },
      },
    });
  }
  return { ops, trackId, clipIds, cues: split };
}
