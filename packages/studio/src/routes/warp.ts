import type { ProjectStore } from '@xuemint/core';
import {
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
  type ProjectPayload,
  type Warp,
} from '@xuemint/schema';
import { z } from 'zod';
import { applyOps, payloadOf } from './ops.js';

const WARP_MESH = z
  .object({
    cols: z.number().int().min(WARP_MESH_MIN).max(WARP_MESH_MAX),
    rows: z.number().int().min(WARP_MESH_MIN).max(WARP_MESH_MAX),
    points: z.array(WarpPointSchema).min(WARP_MESH_MIN * WARP_MESH_MIN).max(WARP_MESH_MAX * WARP_MESH_MAX).optional(),
    keyframes: z.array(WarpMeshKeySchema).max(WARP_KEYS_MAX).default([]),
  })
  .strict();

const WARP = z
  .object({
    clipId: z.string().min(1),
    pins: z.array(WarpPinSchema).max(WARP_PINS_MAX).optional(),
    mesh: WARP_MESH.nullable().optional(),
    liquify: z.array(LiquifyStrokeSchema).max(WARP_STROKES_MAX).optional(),
    store: z.boolean().default(true),
  })
  .strict();

export type WarpRouteResult = ProjectPayload & { warp: Warp };

function findClip(project: Project, clipId: string): Clip {
  const tracks = [...project.tracks, ...project.compositions.flatMap((comp) => comp.tracks)];
  for (const track of tracks) {
    const clip = track.clips.find((candidate) => candidate.id === clipId);
    if (clip !== undefined) return clip;
  }
  throw new XuemintError('CLIP_NOT_FOUND', `No clip ${clipId} in this project.`, { clipId });
}

function assertWarpable(project: Project, clip: Clip): void {
  if (clip.adjustment || clip.nullObject || clip.text !== null || clip.shape !== null || clip.model !== null || clip.particles !== null || clip.waveform !== null || clip.compId !== null || clip.assetId === null) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} has no source media to warp; warp is for asset picture clips.`, {
      clipId: clip.id,
    });
  }
  const asset = project.assets.find((candidate) => candidate.id === clip.assetId);
  if (asset === undefined) {
    throw new XuemintError('ASSET_NOT_FOUND', `No asset ${clip.assetId} in this project.`, { assetId: clip.assetId });
  }
  if (asset.kind !== 'video' && asset.kind !== 'image') {
    throw new XuemintError('INVALID_ARGS', `Asset ${asset.id} is not picture media; warp deforms video or image assets.`, {
      assetId: asset.id,
    });
  }
}

/**
 * Store a control-point warp on a clip (A40): puppet pins (moving-least-squares similarity), a
 * control mesh (triangular grid warp, regular grid when points are omitted) and liquify strokes,
 * all keyframed on the clip-local clock. Stores the warp with `warp.set` and returns the project
 * payload plus the stored warp; `store: false` returns the warp without touching the project.
 */
export async function warpClipRoute(store: ProjectStore, projectDir: string, input: unknown): Promise<WarpRouteResult> {
  const parsed = WARP.safeParse(input);
  if (!parsed.success) {
    throw new XuemintError(
      'INVALID_ARGS',
      `warp needs {clipId, pins?, mesh?, liquify?, store?}: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`,
      { issues: parsed.error.issues },
    );
  }
  const { clipId, pins, mesh, liquify, store: keep } = parsed.data;
  const project = store.read();
  const clip = findClip(project, clipId);
  assertWarpable(project, clip);
  const parsedWarp = WarpSchema.safeParse({
    pins: pins ?? [],
    mesh:
      mesh === null || mesh === undefined
        ? null
        : {
            cols: mesh.cols,
            rows: mesh.rows,
            points: mesh.points ?? regularMeshPoints(mesh.cols, mesh.rows),
            keyframes: mesh.keyframes,
          },
    liquify: liquify ?? [],
  });
  if (!parsedWarp.success) {
    throw new XuemintError('INVALID_ARGS', `Invalid warp: ${parsedWarp.error.issues.map((issue) => issue.message).join('; ')}`, {
      clipId,
      issues: parsedWarp.error.issues,
    });
  }
  const warp = parsedWarp.data;
  const problem = warpProblem(warp, clip.duration);
  if (problem !== null) throw new XuemintError('INVALID_ARGS', problem, { clipId });
  if (!keep) {
    return { ...payloadOf(store), warp };
  }
  const payload = await applyOps(store, {
    ops: [
      {
        op: 'warp.set',
        args: { clipId, pins: warp.pins, mesh: warp.mesh, liquify: warp.liquify },
      },
    ],
  });
  const stored = findClip(payload.project, clipId).warp ?? warp;
  return { ...payload, warp: stored };
}
