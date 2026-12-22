import { CaptionStyleSchema, XuemintError, newId, type Track } from '@xuemint/schema';
import { z } from 'zod';
import { assertTrackEditable, findTrack } from './lookup.js';
import { defineOp } from './registry.js';

/** The only two fields the overlap rule needs, so trim and move can reuse it. */
export type ClipSlot = { id?: string; start: number; duration: number };

/**
 * Clips may touch (one ends where the next starts) but may not share time.
 * The comparison bends by a picosecond so two clips that meet on a decimal
 * boundary (5.4 + 0.82 vs 6.22) count as touching, not overlapping: in binary
 * floating point the sum can land one ulp past the literal.
 */
const TOUCH_EPSILON = 1e-9;
export function overlaps(a: ClipSlot, b: ClipSlot): boolean {
  return a.start < b.start + b.duration - TOUCH_EPSILON && b.start < a.start + a.duration - TOUCH_EPSILON;
}

/** Throw `OVERLAP` naming the clip in the way. Pass `candidate.id` to let a clip slide past itself. */
export function assertNoOverlap(track: Track, candidate: ClipSlot): void {
  const conflict = track.clips.find((clip) => clip.id !== candidate.id && overlaps(clip, candidate));
  if (!conflict) return;
  throw new XuemintError(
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
      throw new XuemintError('INVALID_ARGS', `Track id ${id} is already used in this project.`, { trackId: id });
    }
    const index = args.index ?? project.tracks.length;
    if (index > project.tracks.length) {
      throw new XuemintError(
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

export const trackUpdateArgs = z
  .object({
    trackId: z.string().min(1),
    name: z.string().max(100).optional(),
    locked: z.boolean().optional(),
    hidden: z.boolean().optional(),
    muted: z.boolean().optional(),
    caption: CaptionStyleSchema.partial().nullable().optional(),
    index: z.number().int().nonnegative().optional(),
  })
  .strict()
  .refine((args) => Object.entries(args).some(([key, value]) => key !== 'trackId' && value !== undefined), {
    message: 'pass at least one of name, locked, hidden, muted, caption or index',
  });

export type TrackUpdateArgs = z.infer<typeof trackUpdateArgs>;

/**
 * Edit the track itself. `index` reorders the stack, where 0 is the bottom layer; a locked track
 * can still be renamed or unlocked here, which is the only way out of a lock.
 */
export const trackUpdate = defineOp<TrackUpdateArgs>({
  name: 'track.update',
  description: 'Rename a track, set its locked, hidden or muted flags, style its captions, or move it in the stack.',
  schema: trackUpdateArgs,
  readOnly: false,
  destructive: false,
  apply(project, args) {
    const track = findTrack(project, args.trackId);
    const next: Track = { ...track };
    if (args.name !== undefined) next.name = args.name;
    if (args.locked !== undefined) next.locked = args.locked;
    if (args.hidden !== undefined) next.hidden = args.hidden;
    if (args.muted !== undefined) next.muted = args.muted;
    if (args.caption === null) {
      next.caption = null;
    } else if (args.caption !== undefined) {
      const parsed = CaptionStyleSchema.safeParse({ ...(track.caption ?? {}), ...args.caption });
      if (!parsed.success) {
        throw new XuemintError(
          'INVALID_ARGS',
          `Invalid caption style: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`,
          { trackId: track.id, issues: parsed.error.issues },
        );
      }
      next.caption = parsed.data;
    }

    if (args.index === undefined) {
      return { ...project, tracks: project.tracks.map((candidate) => (candidate.id === track.id ? next : candidate)) };
    }
    if (args.index >= project.tracks.length) {
      throw new XuemintError('INVALID_ARGS', `Index ${args.index} is past the end; the project has ${project.tracks.length} tracks.`, {
        requestedIndex: args.index,
        tracks: project.tracks.length,
      });
    }
    const tracks = project.tracks.filter((candidate) => candidate.id !== track.id);
    tracks.splice(args.index, 0, next);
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
    assertTrackEditable(track);
    if (track.clips.length > 0 && !args.force) {
      throw new XuemintError(
        'TRACK_NOT_EMPTY',
        `Track ${track.id} still holds ${track.clips.length} clip(s); remove them or pass force.`,
        { trackId: track.id, clips: track.clips.length },
      );
    }
    /* Ducks aimed at the removed track would point at nothing; clear them so the rest stays valid. */
    const remaining = project.tracks
      .filter((candidate) => candidate.id !== track.id)
      .map((candidate) =>
        candidate.clips.some((clip) => clip.duck?.by === track.id)
          ? { ...candidate, clips: candidate.clips.map((clip) => (clip.duck?.by === track.id ? { ...clip, duck: null } : clip)) }
          : candidate,
      );
    return { ...project, tracks: remaining };
  },
});
