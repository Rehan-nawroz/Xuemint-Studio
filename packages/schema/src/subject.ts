import { z } from 'zod';
import type { RotoKey, RotoMask, RotoPoint } from './roto.js';

/**
 * Automatic subject isolation (A38, Roto Brush equivalent): a clip can carry a `subject` record
 * with the settings of the isolation and the solved outline path on the clip's local clock. The
 * renderer segments the clip's frames into a mask sequence and cuts the picture with it (so the
 * subject can drive A23 matte compositing and the `subject-reveal` transition), while the Stage
 * previews the same outline as a polygon roto mask built from `subject.path` (`subjectRotoMask`).
 * `mode: 'show'` keeps only the subject (a cutout); `mode: 'hide'` removes the subject and leaves
 * the background.
 */
export const SUBJECT_MODES = ['show', 'hide'] as const;

export type SubjectMode = (typeof SUBJECT_MODES)[number];

export const SUBJECT_TOLERANCE_DEFAULT = 0.15;
export const SUBJECT_FEATHER_DEFAULT = 0.02;
export const SUBJECT_EDGE_DEFAULT = 0.5;
export const SUBJECT_POINTS_DEFAULT = 24;
export const SUBJECT_POINTS_MIN = 3;
export const SUBJECT_POINTS_MAX = 64;
export const SUBJECT_SAMPLES_MAX = 120;
export const SUBJECT_MASK_ID = 'subject';

export const SubjectSeedSchema = z
  .object({
    x: z.number().finite().min(0).max(1).describe('Seed point across the clip box, 0 (left) to 1 (right).'),
    y: z.number().finite().min(0).max(1).describe('Seed point down the clip box, 0 (top) to 1 (bottom).'),
  })
  .strict();

export type SubjectSeed = z.infer<typeof SubjectSeedSchema>;

export const SubjectPointSchema = z
  .object({
    x: z.number().finite().min(0).max(1).describe('Point across the clip box, 0 (left) to 1 (right).'),
    y: z.number().finite().min(0).max(1).describe('Point down the clip box, 0 (top) to 1 (bottom).'),
  })
  .strict();

export const SubjectSampleSchema = z
  .object({
    at: z.number().finite().min(0).max(86400).describe('Clip-local time of the outline sample in seconds.'),
    points: z
      .array(SubjectPointSchema)
      .min(SUBJECT_POINTS_MIN)
      .max(SUBJECT_POINTS_MAX)
      .describe('Polygon outline points in clip-box fractions (the same vertex count in every sample).'),
  })
  .strict();

export type SubjectSample = z.infer<typeof SubjectSampleSchema>;

export const SubjectSchema = z
  .object({
    seed: SubjectSeedSchema.nullable().default(null).describe('Point inside the subject; null lets the segmenter pick the largest foreground region.'),
    tolerance: z.number().finite().min(0).max(1).default(SUBJECT_TOLERANCE_DEFAULT).describe('Foreground threshold 0..1: how far a pixel must differ from the background to count as subject.'),
    feather: z.number().finite().min(0).max(0.5).default(SUBJECT_FEATHER_DEFAULT).describe('Edge softness of the subject mask as a fraction of the shorter box side.'),
    edgeSnap: z.number().finite().min(0).max(1).default(SUBJECT_EDGE_DEFAULT).describe('Edge-snap strength 0..1: how far contour points may move to sit on the strongest nearby edge.'),
    mode: z.enum(SUBJECT_MODES).default('show').describe("'show' keeps only the subject (cutout), 'hide' removes the subject and keeps the background."),
    points: z.number().int().min(SUBJECT_POINTS_MIN).max(SUBJECT_POINTS_MAX).default(SUBJECT_POINTS_DEFAULT).describe('Vertices in the solved polygon outline (3..64).'),
    sampleCount: z.number().int().min(1).max(SUBJECT_SAMPLES_MAX).describe('Number of outline samples in path.'),
    coverage: z.number().finite().min(0).max(1).describe('Mean share of the clip box covered by the subject across the samples.'),
    maskId: z.string().min(1).max(64).default(SUBJECT_MASK_ID).describe('Id of the polygon roto mask the Stage builds from the outline.'),
    path: z.array(SubjectSampleSchema).min(1).max(SUBJECT_SAMPLES_MAX).describe('Solved outlines on the clip-local clock: [{at, points}] with the same vertex count in every sample.'),
  })
  .strict();

export type Subject = z.infer<typeof SubjectSchema>;

/** True when a clip has no automatic subject isolation. */
export function isNeutralSubject(subject: Subject | null | undefined): boolean {
  return subject == null;
}

/** Why one subject record cannot stand, or null when it can. */
export function subjectProblem(subject: Subject, duration?: number): string | null {
  if (subject.maskId.length === 0) return 'A subject isolation needs a mask id.';
  if (subject.maskId.length > 64) return 'A subject mask id holds at most 64 characters.';
  if (subject.path.length === 0) return 'A subject isolation needs at least one outline sample.';
  if (subject.path.length > SUBJECT_SAMPLES_MAX) {
    return `A subject isolation holds at most ${SUBJECT_SAMPLES_MAX} samples (${subject.path.length} given).`;
  }
  if (subject.sampleCount !== subject.path.length) {
    return `Subject sampleCount ${subject.sampleCount} does not match the ${subject.path.length} outline sample(s).`;
  }
  const vertexCount = subject.path[0]!.points.length;
  if (vertexCount < SUBJECT_POINTS_MIN || vertexCount > SUBJECT_POINTS_MAX) {
    return `A subject outline holds ${SUBJECT_POINTS_MIN}..${SUBJECT_POINTS_MAX} points (${vertexCount} given).`;
  }
  if (subject.points !== vertexCount) {
    return `Subject points ${subject.points} does not match the ${vertexCount} outline point(s).`;
  }
  if (!Number.isFinite(subject.tolerance) || !Number.isFinite(subject.feather) || !Number.isFinite(subject.edgeSnap) || !Number.isFinite(subject.coverage)) {
    return 'Subject isolation values must be finite numbers.';
  }
  if (subject.coverage < 0 || subject.coverage > 1) return 'Subject coverage must be between 0 and 1.';
  if (subject.seed !== null && (!Number.isFinite(subject.seed.x) || !Number.isFinite(subject.seed.y))) {
    return 'Subject seed must be a finite point.';
  }
  let previous = Number.NEGATIVE_INFINITY;
  for (let index = 0; index < subject.path.length; index += 1) {
    const sample = subject.path[index]!;
    if (sample.at <= previous) return 'Subject outline samples must be in strictly ascending time order.';
    previous = sample.at;
    if (duration !== undefined && sample.at > duration + 1e-6) {
      return `Subject outline sample at ${sample.at}s falls outside the clip (0..${duration}s).`;
    }
    if (sample.points.length !== vertexCount) {
      return `Subject outline sample ${index} has ${sample.points.length} points; every sample needs ${vertexCount}.`;
    }
    for (const point of sample.points) {
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return 'Subject outline points must be finite numbers.';
    }
  }
  return null;
}

/**
 * Build the keyframed polygon roto mask for a solved subject: a `polygon` shape whose base points
 * are the first sample and whose keyframes hold every sample (same vertex count, strictly
 * ascending times). The Stage preview and the UI use it to draw the cutout outline; the renderer
 * cuts the picture with the exact per-frame mask sequence instead.
 */
export function subjectMaskFromSamples(
  samples: readonly SubjectSample[],
  options: { id?: string; mode?: SubjectMode; feather?: number } = {},
): RotoMask {
  const first = samples[0];
  if (first === undefined) throw new Error('A subject mask needs at least one sample.');
  const id = options.id ?? SUBJECT_MASK_ID;
  const mode = options.mode ?? 'show';
  const feather = options.feather ?? SUBJECT_FEATHER_DEFAULT;
  const copy = (points: readonly RotoPoint[]): RotoPoint[] => points.map((point) => ({ x: point.x, y: point.y }));
  const keyframes: RotoKey[] = samples.map((sample) => ({
    at: sample.at,
    points: copy(sample.points),
    feather,
    ease: 'linear',
  }));
  return {
    id,
    shape: 'polygon',
    points: copy(first.points),
    feather,
    invert: false,
    opacity: 1,
    mode,
    color: '#000000',
    blurRadius: 12,
    inpaintRadius: 0.1,
    keyframes,
  };
}

/** The polygon roto mask a subject record describes, for the Stage preview and overlays. */
export function subjectRotoMask(subject: Subject): RotoMask {
  return subjectMaskFromSamples(subject.path, { id: subject.maskId, mode: subject.mode, feather: subject.feather });
}

/** The roto mask for a clip's subject, or undefined when the clip is not isolated. */
export function subjectMaskOf(clip: { subject?: Subject | null }): RotoMask | undefined {
  const subject = clip.subject ?? null;
  return subject === null ? undefined : subjectRotoMask(subject);
}
