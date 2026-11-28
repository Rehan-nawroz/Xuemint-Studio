import { ClipSchema, MintditError, type Clip } from '@mintdit/schema';
import { z } from 'zod';
import { assertFades, assertTrackEditable, findClip, withTrack } from './lookup.js';
import { defineOp } from './registry.js';

export const clipUpdateArgs = z
  .object({
    clipId: z.string().min(1),
    x: z.number().finite().min(0).max(1).optional(),
    y: z.number().finite().min(0).max(1).optional(),
    scale: z.number().finite().min(0.05).max(10).optional(),
    rotation: z.number().finite().min(-360).max(360).optional(),
    opacity: z.number().finite().min(0).max(1).optional(),
    fadeIn: z.number().finite().min(0).max(600).optional(),
    fadeOut: z.number().finite().min(0).max(600).optional(),
    speed: z.number().finite().positive().optional(),
    volume: z.number().finite().min(0).max(1).optional(),
  })
  .strict()
  .refine((args) => Object.entries(args).some(([key, value]) => key !== 'clipId' && value !== undefined), {
    message: 'pass at least one field to update',
  });

export type ClipUpdateArgs = z.infer<typeof clipUpdateArgs>;

/**
 * The field-by-field edit the UI makes while dragging: placement, scale, rotation, opacity,
 * fades, speed and volume. Times and the source in point stay with `clip.move`/`clip.trim`, so
 * no single call can leave sound and picture out of sync.
 */
export const clipUpdate = defineOp<ClipUpdateArgs>({
  name: 'clip.update',
  description: 'Change where a clip sits, how big or rotated it is, its opacity, fades, speed or volume.',
  schema: clipUpdateArgs,
  readOnly: false,
  destructive: false,
  apply(project, args) {
    const { clip, track } = findClip(project, args.clipId);
    assertTrackEditable(track);

    const merged: Clip = { ...clip };
    if (args.x !== undefined) merged.x = args.x;
    if (args.y !== undefined) merged.y = args.y;
    if (args.scale !== undefined) merged.scale = args.scale;
    if (args.rotation !== undefined) merged.rotation = args.rotation;
    if (args.opacity !== undefined) merged.opacity = args.opacity;
    if (args.fadeIn !== undefined) merged.fadeIn = args.fadeIn;
    if (args.fadeOut !== undefined) merged.fadeOut = args.fadeOut;
    if (args.speed !== undefined) merged.speed = args.speed;
    if (args.volume !== undefined) merged.volume = args.volume;

    const parsed = ClipSchema.safeParse(merged);
    if (!parsed.success) {
      throw new MintditError('INVALID_ARGS', `Invalid clip: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`, {
        clipId: clip.id,
        issues: parsed.error.issues,
      });
    }
    assertFades(parsed.data);

    return withTrack(project, track.id, (candidate) => ({
      ...candidate,
      clips: candidate.clips.map((other) => (other.id === clip.id ? parsed.data : other)),
    }));
  },
});
