import { CaptionStyleSchema, XuemintError, compOfTrack, findComp, newId, type Track } from '@xuemint/schema';
import { z } from 'zod';
import { allTracks, assertTrackEditable, clearLinkReferences, findTrack } from './lookup.js';
import { defineOp } from './registry.js';

export const trackAddArgs = z
  .object({
    id: z.string().min(1).optional(),
    kind: z.enum(['video', 'audio', 'caption']),
    name: z.string().max(100).optional().describe('Optional display name for the new track, for example "Titles" or "Music".'),
    index: z.number().int().nonnegative().optional(),
    comp: z.string().min(1).optional().describe('Composition id to add the track inside; omit to add it to the root timeline.'),
  })
  .strict();

export type TrackAddArgs = z.infer<typeof trackAddArgs>;

export const trackAdd = defineOp<TrackAddArgs>({
  name: 'track.add',
  description:
    'Add an empty track, optionally named (name), so no follow-up track.update is needed; appended after the existing tracks unless an index is given. Pass comp to add the track inside a composition instead of the root timeline.',
  schema: trackAddArgs,
  readOnly: false,
  destructive: false,
  apply(project, args) {
    const id = args.id ?? newId('trk');
    if (allTracks(project).some((track) => track.id === id)) {
      throw new XuemintError('INVALID_ARGS', `Track id ${id} is already used in this project.`, { trackId: id });
    }
    const track: Track = {
      id,
      kind: args.kind,
      clips: [],
      name: args.name ?? '',
      locked: false,
      hidden: false,
      muted: false,
      caption: null,
    };
    if (args.comp !== undefined) {
      const comp = findComp(project, args.comp);
      if (!comp) throw new XuemintError('COMP_NOT_FOUND', `No composition ${args.comp} in this project.`, { compId: args.comp });
      const index = args.index ?? comp.tracks.length;
      if (index > comp.tracks.length) {
        throw new XuemintError(
          'INVALID_ARGS',
          `Index ${index} is past the end; composition ${comp.id} has ${comp.tracks.length} tracks.`,
          { requestedIndex: index, tracks: comp.tracks.length },
        );
      }
      const tracks = [...comp.tracks];
      tracks.splice(index, 0, track);
      return {
        ...project,
        compositions: project.compositions.map((candidate) => (candidate.id === comp.id ? { ...candidate, tracks } : candidate)),
      };
    }
    const index = args.index ?? project.tracks.length;
    if (index > project.tracks.length) {
      throw new XuemintError(
        'INVALID_ARGS',
        `Index ${index} is past the end; the project has ${project.tracks.length} tracks.`,
        { requestedIndex: index, tracks: project.tracks.length },
      );
    }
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

    const parent = compOfTrack(project, track.id);
    const siblings = parent === null ? project.tracks : parent.tracks;
    const replace = (tracks: Track[]): Track[] => tracks.map((candidate) => (candidate.id === track.id ? next : candidate));
    if (args.index === undefined) {
      if (parent === null) return { ...project, tracks: replace(project.tracks) };
      return {
        ...project,
        compositions: project.compositions.map((comp) => (comp.id === parent.id ? { ...comp, tracks: replace(comp.tracks) } : comp)),
      };
    }
    if (args.index >= siblings.length) {
      throw new XuemintError('INVALID_ARGS', `Index ${args.index} is past the end; the ${parent === null ? 'project' : `composition ${parent.id}`} has ${siblings.length} tracks.`, {
        requestedIndex: args.index,
        tracks: siblings.length,
      });
    }
    const reordered = siblings.filter((candidate) => candidate.id !== track.id);
    reordered.splice(args.index, 0, next);
    if (parent === null) return { ...project, tracks: reordered };
    return {
      ...project,
      compositions: project.compositions.map((comp) => (comp.id === parent.id ? { ...comp, tracks: reordered } : comp)),
    };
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
    /* Ducks aimed at the removed track, mattes and parents pointing at its clips would point at nothing; clear them so the rest stays valid. */
    const removedClips = new Set(track.clips.map((clip) => clip.id));
    const clean = (tracks: Track[]): Track[] =>
      tracks
        .filter((candidate) => candidate.id !== track.id)
        .map((candidate) =>
          candidate.clips.some(
            (clip) =>
              clip.duck?.by === track.id ||
              (clip.matte !== null && removedClips.has(clip.matte.clipId)) ||
              (clip.parentId !== null && removedClips.has(clip.parentId)),
          )
            ? {
                ...candidate,
                clips: candidate.clips.map((clip) => {
                  const next = clip.duck?.by === track.id ? { ...clip, duck: null } : clip;
                  const unmatted = next.matte !== null && removedClips.has(next.matte.clipId) ? { ...next, matte: null } : next;
                  return unmatted.parentId !== null && removedClips.has(unmatted.parentId)
                    ? { ...unmatted, parentId: null }
                    : unmatted;
                }),
              }
            : candidate,
        );
    return clearLinkReferences(
      {
        ...project,
        tracks: clean(project.tracks),
        compositions: project.compositions.map((comp) => ({ ...comp, tracks: clean(comp.tracks) })),
      },
      removedClips,
    );
  },
});
