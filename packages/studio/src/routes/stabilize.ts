import type { ProjectStore } from '@xuemint/core';
import { trackClip } from '@xuemint/render';
import {
  STABILIZE_CROP_DEFAULT,
  STABILIZE_METHOD_DEFAULT,
  STABILIZE_METHODS,
  STABILIZE_ROLLING_SHUTTER_DEFAULT,
  STABILIZE_SMOOTHNESS_DEFAULT,
  StabilizeSchema,
  XuemintError,
  solveStabilize,
  stabilizeProblem,
  type CameraSample,
  type Clip,
  type Project,
  type ProjectPayload,
  type Stabilize,
} from '@xuemint/schema';
import { z } from 'zod';
import { applyOps, payloadOf } from './ops.js';

const STABILIZE = z
  .object({
    clipId: z.string().min(1),
    smoothness: z.number().finite().min(0).max(1).optional(),
    crop: z.number().finite().min(0).max(0.45).optional(),
    method: z.enum(STABILIZE_METHODS).optional(),
    rollingShutter: z.number().finite().min(0).max(1).optional(),
    store: z.boolean().default(true),
  })
  .strict();

export type StabilizeRouteResult = ProjectPayload & { stabilize: Stabilize | null };

function findClip(project: Project, clipId: string): Clip {
  const tracks = [...project.tracks, ...project.compositions.flatMap((comp) => comp.tracks)];
  for (const track of tracks) {
    const clip = track.clips.find((candidate) => candidate.id === clipId);
    if (clip !== undefined) return clip;
  }
  throw new XuemintError('CLIP_NOT_FOUND', `No clip ${clipId} in this project.`, { clipId });
}

function assertStabilizable(project: Project, clip: Clip): void {
  if (clip.adjustment || clip.nullObject || clip.text !== null || clip.shape !== null || clip.model !== null || clip.particles !== null || clip.waveform !== null || clip.compId !== null || clip.assetId === null) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} has no source media to stabilise; stabilisation is for asset picture clips.`, {
      clipId: clip.id,
    });
  }
  const asset = project.assets.find((candidate) => candidate.id === clip.assetId);
  if (asset === undefined) {
    throw new XuemintError('ASSET_NOT_FOUND', `No asset ${clip.assetId} in this project.`, { assetId: clip.assetId });
  }
  if (asset.kind !== 'video' && asset.kind !== 'image') {
    throw new XuemintError('INVALID_ARGS', `Asset ${asset.id} is not picture media; stabilisation reads video or image assets.`, {
      assetId: asset.id,
    });
  }
}

/**
 * Stabilise a clip (A37): measures the clip's whole-frame camera path with the A36 tracker, solves
 * the smoothed correction path (smoothness, crop-zoom, method, rolling-shutter shear) and stores
 * it on the clip with `stabilize.set`. Returns the project payload plus the solved stabilisation;
 * `store: false` returns the solved path without touching the project.
 */
export async function stabilizeClipRoute(store: ProjectStore, projectDir: string, input: unknown): Promise<StabilizeRouteResult> {
  const parsed = STABILIZE.safeParse(input);
  if (!parsed.success) {
    throw new XuemintError(
      'INVALID_ARGS',
      `stabilize needs {clipId, smoothness?, crop?, method?, rollingShutter?, store?}: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`,
      { issues: parsed.error.issues },
    );
  }
  const { clipId, smoothness, crop, method, rollingShutter, store: keep } = parsed.data;
  const project = store.read();
  const clip = findClip(project, clipId);
  assertStabilizable(project, clip);
  const speed = clip.speed > 0 ? clip.speed : 1;
  const tracked = await trackClip(project, projectDir, { clipId, kind: 'camera' });
  const camera: CameraSample[] = [];
  for (const sample of tracked.samples) {
    const at = (sample.at - clip.in) / speed;
    if (at < -1e-6 || at > clip.duration + 1e-6) continue;
    camera.push({ at: Math.min(clip.duration, Math.max(0, at)), x: sample.x, y: sample.y, scale: sample.scale, rotation: sample.rotation });
  }
  if (camera.length === 0) {
    camera.push({ at: 0, x: 0, y: 0, scale: 1, rotation: 0 });
  }
  const path = solveStabilize(camera, {
    smoothness: smoothness ?? STABILIZE_SMOOTHNESS_DEFAULT,
    crop: crop ?? STABILIZE_CROP_DEFAULT,
    method: method ?? STABILIZE_METHOD_DEFAULT,
    rollingShutter: rollingShutter ?? STABILIZE_ROLLING_SHUTTER_DEFAULT,
    aspect: project.width / project.height,
  });
  const parsedStabilize = StabilizeSchema.safeParse({
    smoothness: smoothness ?? STABILIZE_SMOOTHNESS_DEFAULT,
    crop: crop ?? STABILIZE_CROP_DEFAULT,
    method: method ?? STABILIZE_METHOD_DEFAULT,
    rollingShutter: rollingShutter ?? STABILIZE_ROLLING_SHUTTER_DEFAULT,
    path,
  });
  if (!parsedStabilize.success) {
    throw new XuemintError('INVALID_ARGS', `Invalid stabilisation: ${parsedStabilize.error.issues.map((issue) => issue.message).join('; ')}`, {
      clipId,
      issues: parsedStabilize.error.issues,
    });
  }
  const stabilize = parsedStabilize.data;
  const problem = stabilizeProblem(stabilize, clip.duration);
  if (problem !== null) throw new XuemintError('INVALID_ARGS', problem, { clipId });
  if (!keep) {
    return { ...payloadOf(store), stabilize };
  }
  const payload = await applyOps(store, {
    ops: [
      {
        op: 'stabilize.set',
        args: {
          clipId,
          smoothness: stabilize.smoothness,
          crop: stabilize.crop,
          method: stabilize.method,
          rollingShutter: stabilize.rollingShutter,
          path: stabilize.path,
        },
      },
    ],
  });
  const stored = findClip(payload.project, clipId).stabilize ?? stabilize;
  return { ...payload, stabilize: stored };
}
