import { z } from 'zod';
import { assertLinksValid, assertTrackEditable, clearLinkReferences, clearMatteReferences, clearParentReferences, findClip, withTrack } from './lookup.js';
import { defineOp } from './registry.js';

export const clipRemoveArgs = z.object({ clipId: z.string().min(1).describe('The clip to delete from the timeline.') }).strict();

export type ClipRemoveArgs = z.infer<typeof clipRemoveArgs>;

export const clipRemove = defineOp<ClipRemoveArgs>({
  name: 'clip.remove',
  description: 'Delete a clip from the timeline. Clips that used it as a matte layer lose their matte; clips that used it as a parent lose their parent.',
  schema: clipRemoveArgs,
  readOnly: false,
  destructive: true,
  apply(project, args) {
    const { clip, track } = findClip(project, args.clipId);
    assertTrackEditable(track);
    const removed = withTrack(project, track.id, (candidate) => ({
      ...candidate,
      clips: candidate.clips.filter((other) => other.id !== clip.id),
    }));
    const cleared = clearLinkReferences(clearParentReferences(clearMatteReferences(removed, track, clip.id), track, new Set([clip.id])), new Set([clip.id]));
    assertLinksValid(cleared);
    return cleared;
  },
});
