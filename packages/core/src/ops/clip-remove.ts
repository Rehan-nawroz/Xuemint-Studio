import { z } from 'zod';
import { assertTrackEditable, findClip, withTrack } from './lookup.js';
import { defineOp } from './registry.js';

export const clipRemoveArgs = z.object({ clipId: z.string().min(1).describe('The clip to delete from the timeline.') }).strict();

export type ClipRemoveArgs = z.infer<typeof clipRemoveArgs>;

export const clipRemove = defineOp<ClipRemoveArgs>({
  name: 'clip.remove',
  description: 'Delete a clip from the timeline.',
  schema: clipRemoveArgs,
  readOnly: false,
  destructive: true,
  apply(project, args) {
    const { clip, track } = findClip(project, args.clipId);
    assertTrackEditable(track);
    return withTrack(project, track.id, (candidate) => ({
      ...candidate,
      clips: candidate.clips.filter((other) => other.id !== clip.id),
    }));
  },
});
