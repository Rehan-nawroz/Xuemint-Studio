import type { ProjectStore } from '@xuemint/core';
import { trackClip } from '@xuemint/render';
import { TRACK_KINDS, TrackRegionSchema, XuemintError, newId, type MotionTrack, type ProjectPayload } from '@xuemint/schema';
import { z } from 'zod';
import { applyOps, payloadOf } from './ops.js';

const TRACK = z
  .object({
    clipId: z.string().min(1),
    kind: z.enum(TRACK_KINDS).default('point'),
    region: TrackRegionSchema.optional(),
    start: z.number().finite().min(0).optional(),
    end: z.number().finite().min(0).optional(),
    fps: z.number().finite().min(1).max(60).optional(),
    name: z.string().min(1).max(80).optional(),
    store: z.boolean().default(true),
    apply: z.enum(['position', 'x', 'y', 'scale', 'rotation']).nullable().optional(),
  })
  .strict();

export type TrackRouteResult = ProjectPayload & { track: MotionTrack | null };

/**
 * Track a clip's media (A36): runs the block-matching tracker on the clip's source window, stores
 * the resulting motion track on the project (motionTrack.add) and optionally bakes it into the
 * clip's keyframes (motionTrack.apply). Returns the project payload plus the stored track.
 */
export async function trackClipRoute(store: ProjectStore, projectDir: string, input: unknown): Promise<TrackRouteResult> {
  const parsed = TRACK.safeParse(input);
  if (!parsed.success) {
    throw new XuemintError('INVALID_ARGS', `track needs {clipId, kind, region?, start?, end?, fps?, store?, apply?}: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`, {
      issues: parsed.error.issues,
    });
  }
  const { clipId, kind, region, start, end, fps, name, store: keep, apply } = parsed.data;
  if (!keep && apply !== undefined && apply !== null) {
    throw new XuemintError('INVALID_ARGS', 'track apply needs store: true so the track exists to apply.', { clipId });
  }
  const result = await trackClip(store.read(), projectDir, { clipId, kind, region, start, end, fps });
  if (!keep) {
    return { ...payloadOf(store), track: null };
  }
  const id = newId('mtr');
  const ops: { op: string; args: Record<string, unknown> }[] = [
    {
      op: 'motionTrack.add',
      args: {
        id,
        name: name ?? undefined,
        kind: result.kind,
        assetId: result.assetId,
        start: result.start,
        duration: result.duration,
        region: result.region,
        samples: result.samples,
      },
    },
  ];
  if (apply !== undefined && apply !== null) {
    ops.push({ op: 'motionTrack.apply', args: { trackId: id, clipId, property: apply } });
  }
  const payload = await applyOps(store, { ops });
  const track = payload.project.motionTracks.find((candidate) => candidate.id === id) ?? null;
  return { ...payload, track };
}
