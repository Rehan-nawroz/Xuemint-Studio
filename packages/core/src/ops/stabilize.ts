import {
  ClipSchema,
  STABILIZE_CROP_DEFAULT,
  STABILIZE_METHOD_DEFAULT,
  STABILIZE_METHODS,
  STABILIZE_ROLLING_SHUTTER_DEFAULT,
  STABILIZE_SAMPLES_MAX,
  STABILIZE_SMOOTHNESS_DEFAULT,
  StabilizeSampleSchema,
  StabilizeSchema,
  XuemintError,
  stabilizeProblem,
  type Clip,
  type Project,
  type Stabilize,
} from '@xuemint/schema';
import { z } from 'zod';
import { findClip, withTrack } from './lookup.js';
import { defineOp } from './registry.js';

function assertStabilizable(clip: Clip, trackKind: string): void {
  if (trackKind === 'audio') {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} sits on an audio track; stabilisation is for picture clips.`, {
      clipId: clip.id,
    });
  }
  if (clip.adjustment) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} is an adjustment layer; it has no media to stabilise.`, {
      clipId: clip.id,
    });
  }
  if (clip.nullObject) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} is a null object; it has no picture to stabilise.`, {
      clipId: clip.id,
    });
  }
  if (clip.text !== null) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} is a text layer; stabilisation is for picture clips.`, {
      clipId: clip.id,
    });
  }
  if (clip.shape !== null) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} is a shape layer; it has no source media to stabilise.`, {
      clipId: clip.id,
    });
  }
  if (clip.model !== null) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} is a model layer; it has no source media to stabilise.`, {
      clipId: clip.id,
    });
  }
  if (clip.particles !== null) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} is a particle layer; it has no source media to stabilise.`, {
      clipId: clip.id,
    });
  }
  if (clip.waveform !== null) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} is a waveform layer; it has no source media to stabilise.`, {
      clipId: clip.id,
    });
  }
  if (clip.compId !== null) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} plays a composition; stabilisation is for asset clips.`, {
      clipId: clip.id,
    });
  }
  if (clip.assetId === null) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} has no media asset; stabilisation measures the clip's source motion.`, {
      clipId: clip.id,
    });
  }
}

export const stabilizeSetArgs = z
  .object({
    clipId: z.string().min(1).describe('The picture clip to stabilise.'),
    smoothness: z.number().finite().min(0).max(1).optional().describe('Smoothing strength 0..1 (default 0.5; 0 = no smoothing, 1 = 2.5 s window).'),
    crop: z.number().finite().min(0).max(0.45).optional().describe('Crop-zoom 0..0.45 (default 0.05): the picture zooms by 1 / (1 - 2 * crop) to cover the edges.'),
    method: z.enum(STABILIZE_METHODS).optional().describe('position (translation only) or similarity (translation, rotation and scale).'),
    rollingShutter: z.number().finite().min(0).max(1).optional().describe('Rolling-shutter correction 0..1 (default 0; 1 = 50 ms readout shear).'),
    path: z
      .array(StabilizeSampleSchema)
      .min(1)
      .max(STABILIZE_SAMPLES_MAX)
      .describe('Correction samples on the clip-local clock: {at, x, y, scale?, rotation?, shear?}.'),
  })
  .strict();

export type StabilizeSetArgs = z.infer<typeof stabilizeSetArgs>;

/**
 * Store a solved stabilisation on a clip (A37): the smoothing/crop/method/rolling-shutter
 * settings plus the correction path on the clip's local clock. The renderer warps the clip's
 * source frames through the path and the Stage composes it into the layer transform.
 */
export const stabilizeSet = defineOp<StabilizeSetArgs>({
  name: 'stabilize.set',
  description:
    'Store a warp stabilisation on a picture clip: smoothness 0..1, crop 0..0.45 (crop-zoom 1 / (1 - 2 * crop)), method position|similarity, rollingShutter 0..1 and the correction path [{at, x, y, scale?, rotation?, shear?}] on the clip-local clock. The renderer warps the clip\'s source frames through the path; the Stage composes it into the layer transform.',
  schema: stabilizeSetArgs,
  readOnly: false,
  destructive: false,
  expose: false,
  apply(project, args) {
    const location = findClip(project, args.clipId);
    const { track, clip } = location;
    assertStabilizable(clip, track.kind);
    const parsed = StabilizeSchema.safeParse({
      smoothness: args.smoothness ?? STABILIZE_SMOOTHNESS_DEFAULT,
      crop: args.crop ?? STABILIZE_CROP_DEFAULT,
      method: args.method ?? STABILIZE_METHOD_DEFAULT,
      rollingShutter: args.rollingShutter ?? STABILIZE_ROLLING_SHUTTER_DEFAULT,
      path: args.path,
    });
    if (!parsed.success) {
      throw new XuemintError('INVALID_ARGS', `Invalid stabilisation: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`, {
        clipId: clip.id,
        issues: parsed.error.issues,
      });
    }
    const stabilize: Stabilize = parsed.data;
    const problem = stabilizeProblem(stabilize, clip.duration);
    if (problem !== null) throw new XuemintError('INVALID_ARGS', problem, { clipId: clip.id });
    const next = ClipSchema.safeParse({ ...clip, stabilize });
    if (!next.success) {
      throw new XuemintError('INVALID_ARGS', `Invalid stabilisation: ${next.error.issues.map((issue) => issue.message).join('; ')}`, {
        clipId: clip.id,
        issues: next.error.issues,
      });
    }
    return withTrack(project, track.id, (candidate) => ({
      ...candidate,
      clips: candidate.clips.map((other) => (other.id === clip.id ? next.data : other)),
    }));
  },
});

export const stabilizeRemoveArgs = z.object({ clipId: z.string().min(1).describe('The clip to clear stabilisation from.') }).strict();

export type StabilizeRemoveArgs = z.infer<typeof stabilizeRemoveArgs>;

/** Remove a clip's stabilisation; the clip renders its source picture unwarped again. */
export const stabilizeRemove = defineOp<StabilizeRemoveArgs>({
  name: 'stabilize.remove',
  description: 'Remove a clip\'s warp stabilisation; the clip renders its source picture unwarped again.',
  schema: stabilizeRemoveArgs,
  readOnly: false,
  destructive: false,
  expose: false,
  apply(project, args) {
    const location = findClip(project, args.clipId);
    const { track, clip } = location;
    if (clip.stabilize === null) {
      throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} is not stabilised.`, { clipId: clip.id });
    }
    const next = ClipSchema.safeParse({ ...clip, stabilize: null });
    if (!next.success) {
      throw new XuemintError('INVALID_ARGS', `Invalid clip: ${next.error.issues.map((issue) => issue.message).join('; ')}`, {
        clipId: clip.id,
        issues: next.error.issues,
      });
    }
    return withTrack(project, track.id, (candidate) => ({
      ...candidate,
      clips: candidate.clips.map((other) => (other.id === clip.id ? next.data : other)),
    }));
  },
});

/** The stabilisation stored on a clip, or null. */
export function stabilizeOf(project: Project, clipId: string): Stabilize | null {
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      if (clip.id === clipId) return clip.stabilize;
    }
  }
  return null;
}
