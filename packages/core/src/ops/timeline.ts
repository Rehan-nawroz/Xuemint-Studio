import { z } from 'zod';
import { defineOp } from './registry.js';

export const timelineClearArgs = z
  .object({
    keepTracks: z
      .boolean()
      .optional()
      .describe('Keep the tracks themselves (ids, names, flags, caption style) and empty every clip instead of deleting the tracks.'),
  })
  .strict();

export type TimelineClearArgs = z.infer<typeof timelineClearArgs>;

/**
 * Rebuilding a film is one reset plus one batch: clear removes every clip and (unless keepTracks)
 * every track in a single revision, and a following project_apply adds the new timeline in one
 * more. Assets, fonts, LUTs and film settings are untouched, and locked tracks do not block it.
 */
export const timelineClear = defineOp<TimelineClearArgs>({
  name: 'timeline.clear',
  description:
    'Remove every clip and track from the root timeline in one step (one revision). Assets, fonts, LUTs, film settings and compositions stay (delete a composition with comp.remove); locked tracks do not block it. Pass keepTracks to keep the tracks and only empty their clips. Follow with project_apply to add a whole new timeline in one call.',
  schema: timelineClearArgs,
  readOnly: false,
  destructive: true,
  apply(project, args) {
    const tracks =
      args.keepTracks === true
        ? project.tracks.map((track) => ({ ...track, clips: [] }))
        : [];
    return { ...project, tracks, groups: [], links: [] };
  },
});
