import {
  ClipSchema,
  LiquifyStrokeSchema,
  WARP_KEYS_MAX,
  WARP_MESH_MAX,
  WARP_MESH_MIN,
  WARP_PINS_MAX,
  WARP_STROKES_MAX,
  WarpMeshKeySchema,
  WarpPinSchema,
  WarpPointSchema,
  WarpSchema,
  XuemintError,
  regularMeshPoints,
  warpProblem,
  type Clip,
  type Project,
  type Warp,
} from '@xuemint/schema';
import { z } from 'zod';
import { findClip, withTrack } from './lookup.js';
import { defineOp } from './registry.js';

function assertWarpable(clip: Clip, trackKind: string): void {
  if (trackKind === 'audio') {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} sits on an audio track; warp is for picture clips.`, {
      clipId: clip.id,
    });
  }
  if (clip.adjustment) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} is an adjustment layer; it has no picture to warp.`, {
      clipId: clip.id,
    });
  }
  if (clip.nullObject) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} is a null object; it has no picture to warp.`, {
      clipId: clip.id,
    });
  }
  if (clip.text !== null) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} is a text layer; warp is for picture clips.`, {
      clipId: clip.id,
    });
  }
  if (clip.shape !== null) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} is a shape layer; it has no source media to warp.`, {
      clipId: clip.id,
    });
  }
  if (clip.model !== null) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} is a model layer; it has no source media to warp.`, {
      clipId: clip.id,
    });
  }
  if (clip.particles !== null) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} is a particle layer; it has no source media to warp.`, {
      clipId: clip.id,
    });
  }
  if (clip.waveform !== null) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} is a waveform layer; it has no source media to warp.`, {
      clipId: clip.id,
    });
  }
  if (clip.compId !== null) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} plays a composition; warp is for asset clips.`, {
      clipId: clip.id,
    });
  }
  if (clip.assetId === null) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} has no media asset; warp deforms the clip's picture.`, {
      clipId: clip.id,
    });
  }
}

const WarpMeshInputSchema = z
  .object({
    cols: z.number().int().min(WARP_MESH_MIN).max(WARP_MESH_MAX).describe('Grid columns 2..8.'),
    rows: z.number().int().min(WARP_MESH_MIN).max(WARP_MESH_MAX).describe('Grid rows 2..8.'),
    points: z
      .array(WarpPointSchema)
      .min(WARP_MESH_MIN * WARP_MESH_MIN)
      .max(WARP_MESH_MAX * WARP_MESH_MAX)
      .optional()
      .describe('Rest grid points in row-major order (cols × rows); omit for a regular grid.'),
    keyframes: z
      .array(WarpMeshKeySchema)
      .max(WARP_KEYS_MAX)
      .default([])
      .describe('Moved grid points on the clip-local clock: [{at, points}].'),
  })
  .strict();

export const warpSetArgs = z
  .object({
    clipId: z.string().min(1).describe('The picture clip to warp.'),
    pins: z
      .array(WarpPinSchema)
      .max(WARP_PINS_MAX)
      .optional()
      .describe('Puppet pins: [{x, y, keyframes: [{at, x, y}]}] — rest position plus keyframed moved positions (empty keyframes anchor the pin).'),
    mesh: WarpMeshInputSchema.nullable()
      .optional()
      .describe('Control mesh: {cols, rows, points?, keyframes: [{at, points}]} — a cols×rows grid of rest points with keyframed moved points.'),
    liquify: z
      .array(LiquifyStrokeSchema)
      .max(WARP_STROKES_MAX)
      .optional()
      .describe('Liquify strokes: [{mode push|pinch|bulge|twirl, x, y, radius, strength, dx, dy, keyframes}] — local pushes, pinches, bulges and twirls.'),
  })
  .strict();

export type WarpSetArgs = z.infer<typeof warpSetArgs>;

/**
 * Store a control-point warp on a picture clip (A40): puppet pins (moving-least-squares
 * similarity), a control mesh (triangular grid warp) and liquify strokes, all keyframed on the
 * clip-local clock. The renderer bakes the deformation into the clip's source frames and the
 * Stage previews the same inverse map.
 */
export const warpSet = defineOp<WarpSetArgs>({
  name: 'warp.set',
  description:
    'Store a control-point warp on a picture clip: puppet pins [{x, y, keyframes: [{at, x, y}]}] (moving-least-squares similarity), a control mesh {cols, rows, points?, keyframes: [{at, points}]} (triangular grid warp) and liquify strokes [{mode push|pinch|bulge|twirl, x, y, radius, strength, dx, dy, keyframes}] — all keyframed on the clip-local clock. The renderer warps the clip\'s source frames through it and the Stage previews the same deformation.',
  schema: warpSetArgs,
  readOnly: false,
  destructive: false,
  expose: false,
  apply(project, args) {
    const location = findClip(project, args.clipId);
    const { track, clip } = location;
    assertWarpable(clip, track.kind);
    const mesh =
      args.mesh === null || args.mesh === undefined
        ? null
        : {
            cols: args.mesh.cols,
            rows: args.mesh.rows,
            points: args.mesh.points ?? regularMeshPoints(args.mesh.cols, args.mesh.rows),
            keyframes: args.mesh.keyframes,
          };
    const parsed = WarpSchema.safeParse({
      pins: args.pins ?? [],
      mesh,
      liquify: args.liquify ?? [],
    });
    if (!parsed.success) {
      throw new XuemintError('INVALID_ARGS', `Invalid warp: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`, {
        clipId: clip.id,
        issues: parsed.error.issues,
      });
    }
    const warp: Warp = parsed.data;
    const problem = warpProblem(warp, clip.duration);
    if (problem !== null) throw new XuemintError('INVALID_ARGS', problem, { clipId: clip.id });
    const next = ClipSchema.safeParse({ ...clip, warp });
    if (!next.success) {
      throw new XuemintError('INVALID_ARGS', `Invalid warp: ${next.error.issues.map((issue) => issue.message).join('; ')}`, {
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

export const warpRemoveArgs = z.object({ clipId: z.string().min(1).describe('The clip to clear the warp from.') }).strict();

export type WarpRemoveArgs = z.infer<typeof warpRemoveArgs>;

/** Remove a clip's warp; the clip renders its source picture undeformed again. */
export const warpRemove = defineOp<WarpRemoveArgs>({
  name: 'warp.remove',
  description: "Remove a clip's control-point warp; the clip renders its source picture undeformed again.",
  schema: warpRemoveArgs,
  readOnly: false,
  destructive: false,
  expose: false,
  apply(project, args) {
    const location = findClip(project, args.clipId);
    const { track, clip } = location;
    if (clip.warp === null) {
      throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} has no warp.`, { clipId: clip.id });
    }
    const next = ClipSchema.safeParse({ ...clip, warp: null });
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

/** The warp stored on a clip, or null. */
export function warpOf(project: Project, clipId: string): Warp | null {
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      if (clip.id === clipId) return clip.warp;
    }
  }
  return null;
}
