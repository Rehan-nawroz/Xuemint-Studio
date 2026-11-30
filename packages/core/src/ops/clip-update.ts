import { ClipSchema, CropSchema, LookSchema, MintditError, TransitionSchema, type Clip } from '@mintdit/schema';
import { z } from 'zod';
import { assertFades, assertTrackEditable, assertTransition, findClip, withTrack } from './lookup.js';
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
    look: LookSchema.optional(),
    lookStrength: z.number().finite().min(0).max(1).optional(),
    brightness: z.number().finite().min(-1).max(1).optional(),
    contrast: z.number().finite().min(-0.9).max(2).optional(),
    saturation: z.number().finite().min(-1).max(2).optional(),
    temperature: z.number().finite().min(-1).max(1).optional(),
    crop: CropSchema.optional(),
    flipH: z.boolean().optional(),
    flipV: z.boolean().optional(),
    transition: TransitionSchema.nullable().optional(),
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
  description: 'Change a clip\'s placement, opacity, fades, speed, volume, colour, crop, flips or transition.',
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
    if (args.look !== undefined) merged.look = args.look;
    if (args.lookStrength !== undefined) merged.lookStrength = args.lookStrength;
    if (args.brightness !== undefined) merged.brightness = args.brightness;
    if (args.contrast !== undefined) merged.contrast = args.contrast;
    if (args.saturation !== undefined) merged.saturation = args.saturation;
    if (args.temperature !== undefined) merged.temperature = args.temperature;
    if (args.crop !== undefined) merged.crop = args.crop;
    if (args.flipH !== undefined) merged.flipH = args.flipH;
    if (args.flipV !== undefined) merged.flipV = args.flipV;
    if (args.transition !== undefined) merged.transition = args.transition;

    const parsed = ClipSchema.safeParse(merged);
    if (!parsed.success) {
      throw new MintditError('INVALID_ARGS', `Invalid clip: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`, {
        clipId: clip.id,
        issues: parsed.error.issues,
      });
    }
    assertFades(parsed.data);
    assertTransition(project, track, parsed.data);

    return withTrack(project, track.id, (candidate) => ({
      ...candidate,
      clips: candidate.clips.map((other) => (other.id === clip.id ? parsed.data : other)),
    }));
  },
});
