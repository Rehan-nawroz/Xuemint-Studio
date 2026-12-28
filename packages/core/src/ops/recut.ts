import {
  XuemintError,
  compOfTrack,
  newId,
  sliceKeyframes,
  sliceRotoMasks,
  speedSourceSpan,
  type Clip,
  type Track,
} from '@xuemint/schema';
import { z } from 'zod';
import {
  assertClipFitsTrack,
  assertTrackEditable,
  clampFades,
  clampTransition,
  findClip,
  reconcileTransitions,
} from './lookup.js';
import { defineOp } from './registry.js';

export const clipRecutArgs = z
  .object({
    clipId: z.string().min(1).describe('The clip to recut.'),
    ranges: z
      .array(
        z
          .object({
            start: z.number().finite().nonnegative().describe('Start of a kept stretch, in seconds from the clip start.'),
            end: z.number().finite().positive().describe('End of a kept stretch, in seconds from the clip start.'),
          })
          .strict(),
      )
      .min(1)
      .max(200)
      .describe('Kept stretches of the clip in clip-local seconds, ascending and non-overlapping.'),
    ripple: z
      .boolean()
      .optional()
      .describe('Shift clips that start at or after the original clip end earlier by the removed time (default true).'),
  })
  .strict();

export type ClipRecutArgs = z.infer<typeof clipRecutArgs>;

function round(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

/**
 * Pause removal and filler cuts: replace a clip with the kept stretches of itself joined end to
 * end. Each stretch keeps its source in point, keyframes and masks sliced to the kept window;
 * the first stretch keeps the clip id and arrival transition; later clips on the timeline shift
 * earlier by the removed time.
 */
export const clipRecut = defineOp<ClipRecutArgs>({
  name: 'clip.recut',
  description:
    'Replace a clip with the kept stretches of itself joined end to end (pause removal, filler cuts): each stretch keeps its source in point, keyframes and masks sliced to the kept window, the first stretch keeps the clip id and arrival transition, and clips starting at or after the original clip end shift earlier by the removed time (ripple, default true).',
  schema: clipRecutArgs,
  readOnly: false,
  destructive: false,
  apply(project, args) {
    const { clip, track } = findClip(project, args.clipId);
    assertTrackEditable(track);
    const ranges = [...args.ranges].sort((a, b) => a.start - b.start);
    let previousEnd = 0;
    for (const range of ranges) {
      if (!(range.end > range.start)) {
        throw new XuemintError('INVALID_ARGS', `Recut range ${range.start}..${range.end} must end after it starts.`, { clipId: clip.id });
      }
      if (range.start < previousEnd - 1e-9) {
        throw new XuemintError('INVALID_ARGS', 'Recut ranges must not overlap.', { clipId: clip.id });
      }
      if (range.end > clip.duration + 1e-6) {
        throw new XuemintError('INVALID_ARGS', `Recut range ends at ${range.end}s, past the clip end (${clip.duration}s).`, { clipId: clip.id });
      }
      previousEnd = range.end;
    }
    const pieces: Clip[] = [];
    let offset = 0;
    for (const [index, range] of ranges.entries()) {
      const start = Math.max(0, range.start);
      const end = Math.min(clip.duration, range.end);
      const length = end - start;
      if (length <= 1e-6) continue;
      const base: Clip = {
        ...clip,
        id: index === 0 ? clip.id : newId('clp'),
        start: round(clip.start + offset),
        in: round(clip.in + speedSourceSpan(clip.speed, clip.keyframes.speed, 0, start)),
        duration: round(length),
        keyframes: sliceKeyframes(clip.keyframes, start, end),
        mask: sliceRotoMasks(clip.mask, start, end),
      };
      const faded = clampFades(base, length);
      const piece = index === 0 ? clampTransition(faded, length) : { ...faded, transition: null };
      if (piece.compId !== null) assertClipFitsTrack(project, track, piece);
      pieces.push(piece);
      offset += length;
    }
    if (pieces.length === 0) {
      throw new XuemintError('INVALID_ARGS', 'Recut kept no time from the clip.', { clipId: clip.id });
    }
    const kept = pieces.reduce((total, piece) => total + piece.duration, 0);
    const removed = Math.max(0, clip.duration - kept);
    const originalEnd = clip.start + clip.duration;
    const ripple = args.ripple !== false && removed > 1e-6;
    const shift = (candidate: Clip): Clip =>
      ripple && candidate.start >= originalEnd - 1e-6 ? { ...candidate, start: round(Math.max(0, candidate.start - removed)) } : candidate;
    const updateTrack = (candidate: Track): Track =>
      reconcileTransitions({
        ...candidate,
        clips: [...candidate.clips.filter((other) => other.id !== clip.id).map(shift), ...pieces].sort((a, b) => a.start - b.start),
      });
    const comp = compOfTrack(project, track.id);
    if (comp !== null) {
      return {
        ...project,
        compositions: project.compositions.map((candidate) =>
          candidate.id === comp.id
            ? {
                ...candidate,
                tracks: candidate.tracks.map((other) =>
                  other.id === track.id
                    ? updateTrack(other)
                    : ripple
                      ? { ...other, clips: other.clips.map(shift).sort((a, b) => a.start - b.start) }
                      : other,
                ),
              }
            : candidate,
        ),
      };
    }
    return {
      ...project,
      tracks: project.tracks.map((candidate) =>
        candidate.id === track.id
          ? updateTrack(candidate)
          : ripple
            ? { ...candidate, clips: candidate.clips.map(shift).sort((a, b) => a.start - b.start) }
            : candidate,
      ),
    };
  },
});
