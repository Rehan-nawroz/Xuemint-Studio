import { MintditError, newId, type Track } from '@mintdit/schema';
import { z } from 'zod';
import { findTrack } from './lookup.js';
import { defineOp } from './registry.js';

/** The only two fields the overlap rule needs, so trim and move can reuse it. */
export type ClipSlot = { id?: string; start: number; duration: number };

/** Clips may touch (one ends where the next starts) but may not share time. */
export function overlaps(a: ClipSlot, b: ClipSlot): boolean {
  return a.start < b.start + b.duration && b.start < a.start + a.duration;
}

/** Throw `OVERLAP` naming the clip in the way. Pass `candidate.id` to let a clip slide past itself. */
export function assertNoOverlap(track: Track, candidate: ClipSlot): void {
  const conflict = track.clips.find((clip) => clip.id !== candidate.id && overlaps(clip, candidate));
  if (!conflict) return;
  throw new MintditError(
    'OVERLAP',
    `Clip [${candidate.start}, ${candidate.start + candidate.duration}) overlaps clip ${conflict.id} on track ${track.id}.`,
    {
      trackId: track.id,
      conflictId: conflict.id,
      start: candidate.start,
      duration: candidate.duration,
    },
  );
}

export const trackAddArgs = z
  .object({
    id: z.string().min(1).optional(),
    kind: z.enum(['video', 'audio', 'caption']),
    index: z.number().int().nonnegative().optional(),
  })
  .strict();

export type TrackAddArgs = z.infer<typeof trackAddArgs>;

export const trackAdd = defineOp<TrackAddArgs>({
  name: 'track.add',
  description: 'Add an empty track; appended after the existing tracks unless an index is given.',
  schema: trackAddArgs,
  readOnly: false,
  destructive: false,
  apply(project, args) {
    const id = args.id ?? newId('trk');
    if (project.tracks.some((track) => track.id === id)) {
      throw new MintditError('INVALID_ARGS', `Track id ${id} is already used in this project.`, { trackId: id });
    }
    const index = args.index ?? project.tracks.length;
    if (index > project.tracks.length) {
      throw new MintditError(
        'INVALID_ARGS',
        `Index ${index} is past the end; the project has ${project.tracks.length} tracks.`,
        { requestedIndex: index, tracks: project.tracks.length },
      );
    }
    const track: Track = { id, kind: args.kind, clips: [], name: '', locked: false, hidden: false, muted: false, caption: null };
    const tracks = [...project.tracks];
    tracks.splice(index, 0, track);
    return { ...project, tracks };
  },
});

export const trackRemoveArgs = z
  .object({ trackId: z.string().min(1), force: z.boolean().optional() })
  .strict();

export type TrackRemoveArgs = z.infer<typeof trackRemoveArgs>;

export const trackRemove = defineOp<TrackRemoveArgs>({
  name: 'track.remove',
  description: 'Delete a track and everything on it; refuses a non-empty track unless forced.',
  schema: trackRemoveArgs,
  readOnly: false,
  destructive: true,
  apply(project, args) {
    const track = findTrack(project, args.trackId);
    if (track.clips.length > 0 && !args.force) {
      throw new MintditError(
        'TRACK_NOT_EMPTY',
        `Track ${track.id} still holds ${track.clips.length} clip(s); remove them or pass force.`,
        { trackId: track.id, clips: track.clips.length },
      );
    }
    return { ...project, tracks: project.tracks.filter((candidate) => candidate.id !== track.id) };
  },
});
