import {
  ClipSchema,
  SUBJECT_EDGE_DEFAULT,
  SUBJECT_FEATHER_DEFAULT,
  SUBJECT_MASK_ID,
  SUBJECT_MODES,
  SUBJECT_POINTS_MAX,
  SUBJECT_POINTS_MIN,
  SUBJECT_SAMPLES_MAX,
  SUBJECT_TOLERANCE_DEFAULT,
  SubjectSampleSchema,
  SubjectSchema,
  SubjectSeedSchema,
  XuemintError,
  subjectProblem,
  type Clip,
  type Project,
  type RotoPoint,
  type Subject,
  type SubjectSample,
} from '@xuemint/schema';
import { z } from 'zod';
import { findClip, withTrack } from './lookup.js';
import { defineOp } from './registry.js';

function assertIsolatable(clip: Clip, trackKind: string): void {
  if (trackKind === 'audio') {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} sits on an audio track; subject isolation is for picture clips.`, {
      clipId: clip.id,
    });
  }
  if (clip.adjustment) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} is an adjustment layer; it has no picture to isolate a subject from.`, {
      clipId: clip.id,
    });
  }
  if (clip.nullObject) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} is a null object; it has no picture to isolate a subject from.`, {
      clipId: clip.id,
    });
  }
  if (clip.text !== null) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} is a text layer; subject isolation is for picture clips.`, {
      clipId: clip.id,
    });
  }
  if (clip.shape !== null) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} is a shape layer; it has no source media to isolate a subject from.`, {
      clipId: clip.id,
    });
  }
  if (clip.model !== null) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} is a model layer; it has no source media to isolate a subject from.`, {
      clipId: clip.id,
    });
  }
  if (clip.particles !== null) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} is a particle layer; it has no source media to isolate a subject from.`, {
      clipId: clip.id,
    });
  }
  if (clip.waveform !== null) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} is a waveform layer; it has no source media to isolate a subject from.`, {
      clipId: clip.id,
    });
  }
  if (clip.compId !== null) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} plays a composition; subject isolation is for asset clips.`, {
      clipId: clip.id,
    });
  }
  if (clip.assetId === null) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} has no media asset; subject isolation segments the clip's picture.`, {
      clipId: clip.id,
    });
  }
}

export const subjectSetArgs = z
  .object({
    clipId: z.string().min(1).describe('The picture clip to isolate a subject on.'),
    seed: SubjectSeedSchema.nullable().optional().describe('Seed point inside the subject (clip-box fractions); null lets the segmenter pick the largest foreground region.'),
    tolerance: z.number().finite().min(0).max(1).optional().describe('Foreground threshold 0..1 (default 0.15).'),
    feather: z.number().finite().min(0).max(0.5).optional().describe('Edge softness of the subject mask 0..0.5 (default 0.02).'),
    edgeSnap: z.number().finite().min(0).max(1).optional().describe('Edge-snap strength 0..1 (default 0.5).'),
    mode: z.enum(SUBJECT_MODES).optional().describe("'show' keeps only the subject (cutout), 'hide' removes the subject and keeps the background."),
    coverage: z.number().finite().min(0).max(1).optional().describe('Mean share of the clip box covered by the subject (default 0).'),
    maskId: z.string().min(1).max(64).optional().describe('Id of the polygon roto mask the Stage builds from the outline (default "subject").'),
    path: z
      .array(SubjectSampleSchema)
      .min(1)
      .max(SUBJECT_SAMPLES_MAX)
      .describe('Solved outlines on the clip-local clock: [{at, points}] with the same vertex count in every sample.'),
  })
  .strict();

export type SubjectSetArgs = z.infer<typeof subjectSetArgs>;

/**
 * Store a solved subject isolation on a clip (A38): the settings and stats plus the solved
 * outline path on the clip's local clock go on `clip.subject`. The renderer segments the clip's
 * frames into a mask sequence from the same settings and cuts the picture with it; the Stage
 * previews the outline as a polygon roto mask built from the path.
 */
export const subjectSet = defineOp<SubjectSetArgs>({
  name: 'subject.set',
  description:
    'Store an automatic subject isolation on a picture clip: settings (seed, tolerance, feather, edgeSnap, mode show|hide) plus the solved outline path [{at, points}] on the clip-local clock. mode show keeps only the subject, mode hide removes it; the renderer cuts the picture with a per-frame mask sequence and the Stage previews the outline.',
  schema: subjectSetArgs,
  readOnly: false,
  destructive: false,
  expose: false,
  apply(project, args) {
    const location = findClip(project, args.clipId);
    const { track, clip } = location;
    assertIsolatable(clip, track.kind);
    const path: SubjectSample[] = args.path.map((sample) => ({
      at: sample.at,
      points: sample.points.map((point): RotoPoint => ({ x: point.x, y: point.y })),
    }));
    const first = path[0]!;
    const vertexCount = first.points.length;
    if (vertexCount < SUBJECT_POINTS_MIN || vertexCount > SUBJECT_POINTS_MAX) {
      throw new XuemintError('INVALID_ARGS', `A subject outline holds ${SUBJECT_POINTS_MIN}..${SUBJECT_POINTS_MAX} points (${vertexCount} given).`, {
        clipId: clip.id,
      });
    }
    let previous = Number.NEGATIVE_INFINITY;
    for (let index = 0; index < path.length; index += 1) {
      const sample = path[index]!;
      if (index > 0 && sample.at <= previous) {
        throw new XuemintError('INVALID_ARGS', 'Subject outline samples must be in strictly ascending time order.', { clipId: clip.id });
      }
      if (sample.at > clip.duration + 1e-6) {
        throw new XuemintError('INVALID_ARGS', `Subject outline sample at ${sample.at}s falls outside the clip (0..${clip.duration}s).`, {
          clipId: clip.id,
        });
      }
      if (sample.points.length !== vertexCount) {
        throw new XuemintError('INVALID_ARGS', `Subject outline sample ${index} has ${sample.points.length} points; every sample needs ${vertexCount}.`, {
          clipId: clip.id,
        });
      }
      previous = sample.at;
    }
    const parsed = SubjectSchema.safeParse({
      seed: args.seed ?? null,
      tolerance: args.tolerance ?? SUBJECT_TOLERANCE_DEFAULT,
      feather: args.feather ?? SUBJECT_FEATHER_DEFAULT,
      edgeSnap: args.edgeSnap ?? SUBJECT_EDGE_DEFAULT,
      mode: args.mode ?? 'show',
      points: vertexCount,
      sampleCount: path.length,
      coverage: args.coverage ?? 0,
      maskId: args.maskId ?? SUBJECT_MASK_ID,
      path,
    });
    if (!parsed.success) {
      throw new XuemintError('INVALID_ARGS', `Invalid subject isolation: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`, {
        clipId: clip.id,
        issues: parsed.error.issues,
      });
    }
    const subject: Subject = parsed.data;
    const problem = subjectProblem(subject, clip.duration);
    if (problem !== null) throw new XuemintError('INVALID_ARGS', problem, { clipId: clip.id });
    const next = ClipSchema.safeParse({ ...clip, subject });
    if (!next.success) {
      throw new XuemintError('INVALID_ARGS', `Invalid subject isolation: ${next.error.issues.map((issue) => issue.message).join('; ')}`, {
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

export const subjectRemoveArgs = z.object({ clipId: z.string().min(1).describe('The clip to clear subject isolation from.') }).strict();

export type SubjectRemoveArgs = z.infer<typeof subjectRemoveArgs>;

/** Remove a clip's automatic subject isolation; the clip renders its full picture again. */
export const subjectRemove = defineOp<SubjectRemoveArgs>({
  name: 'subject.remove',
  description: 'Remove a clip\'s automatic subject isolation; the clip renders its full picture again.',
  schema: subjectRemoveArgs,
  readOnly: false,
  destructive: false,
  expose: false,
  apply(project, args) {
    const location = findClip(project, args.clipId);
    const { track, clip } = location;
    if (clip.subject === null) {
      throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} is not isolated.`, { clipId: clip.id });
    }
    const next = ClipSchema.safeParse({ ...clip, subject: null });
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

/** The subject isolation stored on a clip, or null. */
export function subjectOf(project: Project, clipId: string): Subject | null {
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      if (clip.id === clipId) return clip.subject;
    }
  }
  return null;
}
