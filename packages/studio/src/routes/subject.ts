import type { ProjectStore } from '@xuemint/core';
import { isolateSubject } from '@xuemint/render';
import {
  SUBJECT_MODES,
  SubjectSeedSchema,
  XuemintError,
  type Clip,
  type Project,
  type ProjectPayload,
  type RotoMask,
  type Subject,
  type SubjectSample,
} from '@xuemint/schema';
import { z } from 'zod';
import { applyOps, payloadOf } from './ops.js';

const SUBJECT = z
  .object({
    clipId: z.string().min(1),
    seed: SubjectSeedSchema.nullable().optional(),
    tolerance: z.number().finite().min(0).max(1).optional(),
    feather: z.number().finite().min(0).max(0.5).optional(),
    edgeSnap: z.number().finite().min(0).max(1).optional(),
    mode: z.enum(SUBJECT_MODES).optional(),
    points: z.number().int().min(3).max(64).optional(),
    store: z.boolean().default(true),
  })
  .strict();

export type SubjectRouteResult = ProjectPayload & { subject: Subject; mask: RotoMask; samples: SubjectSample[] };

function findClip(project: Project, clipId: string): Clip {
  const tracks = [...project.tracks, ...project.compositions.flatMap((comp) => comp.tracks)];
  for (const track of tracks) {
    const clip = track.clips.find((candidate) => candidate.id === clipId);
    if (clip !== undefined) return clip;
  }
  throw new XuemintError('CLIP_NOT_FOUND', `No clip ${clipId} in this project.`, { clipId });
}

/**
 * Isolate a clip's subject (A38): segments the clip's picture across its duration (background
 * model, connected component from the seed or the largest region, temporal propagation, contour
 * trace, resample and edge snap) and stores the solved outline as a keyframed polygon roto mask
 * plus the `clip.subject` record with `subject.set`. Returns the project payload plus the solved
 * subject, mask and samples; `store: false` returns them without touching the project.
 */
export async function subjectClipRoute(store: ProjectStore, projectDir: string, input: unknown): Promise<SubjectRouteResult> {
  const parsed = SUBJECT.safeParse(input);
  if (!parsed.success) {
    throw new XuemintError(
      'INVALID_ARGS',
      `subject needs {clipId, seed?, tolerance?, feather?, edgeSnap?, mode?, points?, store?}: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`,
      { issues: parsed.error.issues },
    );
  }
  const { clipId, seed, tolerance, feather, edgeSnap, mode, points, store: keep } = parsed.data;
  const project = store.read();
  const solved = await isolateSubject(project, projectDir, {
    clipId,
    seed: seed ?? null,
    tolerance,
    feather,
    edgeSnap,
    mode,
    points,
  });
  if (!keep) {
    return { ...payloadOf(store), subject: solved.subject, mask: solved.mask, samples: solved.samples };
  }
  const payload = await applyOps(store, {
    ops: [
      {
        op: 'subject.set',
        args: {
          clipId,
          seed: solved.subject.seed,
          tolerance: solved.subject.tolerance,
          feather: solved.subject.feather,
          edgeSnap: solved.subject.edgeSnap,
          mode: solved.subject.mode,
          coverage: solved.subject.coverage,
          maskId: solved.subject.maskId,
          path: solved.subject.path,
        },
      },
    ],
  });
  const clip = findClip(payload.project, clipId);
  const stored = clip.subject ?? solved.subject;
  return { ...payload, subject: stored, mask: solved.mask, samples: solved.samples };
}
