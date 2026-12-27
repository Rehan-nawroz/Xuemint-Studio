import { z } from 'zod';

/**
 * Motion tracking (A36): a motion track is a sampled path measured from a clip's media — a point,
 * a planar patch, a face or the whole frame (camera). Samples are stored on the asset's source
 * clock: `at` is source seconds, `x`/`y` are canvas fractions, `scale` is relative to the first
 * sample and `rotation` is degrees relative to the first sample. For camera tracks `x`/`y` are the
 * frame shift relative to the first sample (0 at the start); for point, planar and face tracks
 * they are the tracked region's centre. Tracks are pure data: a `track` link source reads them
 * non-destructively, `track.apply` bakes them into keyframes, and the renderer mirrors the same
 * piecewise-linear interpolation in its ffmpeg expressions.
 */
export const TRACK_KINDS = ['point', 'planar', 'face', 'camera'] as const;

export type TrackKind = (typeof TRACK_KINDS)[number];

/** Properties a track reports and a link or `track.apply` can read. */
export const TRACK_PROPERTIES = ['x', 'y', 'scale', 'rotation'] as const;

export type TrackProperty = (typeof TRACK_PROPERTIES)[number];

/** How many samples one track may hold. */
export const TRACK_SAMPLES_MAX = 1200;

/** How many motion tracks one film may carry. */
export const TRACKS_MAX = 32;

/** Longest track name. */
export const TRACK_NAME_MAX = 80;

export const TrackSampleSchema = z
  .object({
    at: z.number().finite().min(-1).max(86400).describe('Source time of the sample in seconds.'),
    x: z.number().finite().min(-4).max(5).describe('Tracked x in canvas fractions (camera: shift from the first sample).'),
    y: z.number().finite().min(-4).max(5).describe('Tracked y in canvas fractions (camera: shift from the first sample).'),
    scale: z.number().finite().min(0.05).max(20).default(1).describe('Scale relative to the first sample.'),
    rotation: z.number().finite().min(-3600).max(3600).default(0).describe('Rotation in degrees relative to the first sample.'),
    confidence: z.number().finite().min(0).max(1).default(1).describe('Match confidence 0..1 (1 = perfect match).'),
  })
  .strict();

export type TrackSample = z.infer<typeof TrackSampleSchema>;

export const TrackRegionSchema = z
  .object({
    x: z.number().finite().min(0).max(1).describe('Region left edge as a canvas fraction.'),
    y: z.number().finite().min(0).max(1).describe('Region top edge as a canvas fraction.'),
    width: z.number().finite().min(0.01).max(1).describe('Region width as a canvas fraction.'),
    height: z.number().finite().min(0.01).max(1).describe('Region height as a canvas fraction.'),
  })
  .strict();

export type TrackRegion = z.infer<typeof TrackRegionSchema>;

export const MotionTrackSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1).max(TRACK_NAME_MAX),
    kind: z.enum(TRACK_KINDS),
    assetId: z.string().min(1).nullable().default(null),
    start: z.number().finite().min(0).max(86400).describe('Source time of the first sample in seconds.'),
    duration: z.number().finite().min(0.01).max(86400).describe('Tracked span in source seconds.'),
    region: TrackRegionSchema.describe('Tracked region on the canvas at the first sample.'),
    samples: z.array(TrackSampleSchema).min(1).max(TRACK_SAMPLES_MAX),
  })
  .strict();

export type MotionTrack = z.infer<typeof MotionTrackSchema>;

/** Why one motion track cannot stand, or null when it can. */
export function trackProblem(track: MotionTrack): string | null {
  if (track.samples.length === 0) return `Track ${track.id} has no samples.`;
  if (track.samples.length > TRACK_SAMPLES_MAX) {
    return `Track ${track.id} has ${track.samples.length} samples; a track holds at most ${TRACK_SAMPLES_MAX}.`;
  }
  const end = track.start + track.duration;
  let previous = -Infinity;
  for (const sample of track.samples) {
    if (sample.at <= previous) return `Track ${track.id} samples must be in strictly ascending time order.`;
    previous = sample.at;
    if (sample.at < track.start - 1e-6 || sample.at > end + 1e-6) {
      return `Track ${track.id} sample at ${sample.at}s falls outside its span ${track.start}..${end}s.`;
    }
  }
  if (track.region.x + track.region.width > 1 + 1e-6 || track.region.y + track.region.height > 1 + 1e-6) {
    return `Track ${track.id} region must stay inside the canvas.`;
  }
  return null;
}

/** Why a project's motion track table cannot stand, or null when it can. */
export function trackTableProblem(project: { motionTracks?: readonly MotionTrack[] }): string | null {
  const tracks = project.motionTracks ?? [];
  if (tracks.length > TRACKS_MAX) {
    return `A project may carry at most ${TRACKS_MAX} motion tracks (${tracks.length} given).`;
  }
  const seen = new Set<string>();
  for (const track of tracks) {
    if (seen.has(track.id)) return `Motion track id ${track.id} is used more than once; track ids are unique.`;
    seen.add(track.id);
    const problem = trackProblem(track);
    if (problem !== null) return problem;
  }
  return null;
}

/** The stored motion track with this id, or undefined. */
export function trackFor(project: { motionTracks?: readonly MotionTrack[] }, trackId: string): MotionTrack | undefined {
  return (project.motionTracks ?? []).find((track) => track.id === trackId);
}

/** One interpolated sample: the four tracked properties plus confidence at time `at`. */
export interface TrackValue {
  x: number;
  y: number;
  scale: number;
  rotation: number;
  confidence: number;
}

/**
 * The track's value at time `at` (source seconds): piecewise-linear between samples, clamped to
 * the first and last sample outside the tracked span. Mirrors the renderer's hinge expression.
 */
export function trackSampleAt(track: Pick<MotionTrack, 'samples'>, at: number): TrackValue {
  const samples = track.samples;
  const first = samples[0]!;
  if (samples.length === 1 || at <= first.at) {
    return { x: first.x, y: first.y, scale: first.scale, rotation: first.rotation, confidence: first.confidence };
  }
  const last = samples[samples.length - 1]!;
  if (at >= last.at) {
    return { x: last.x, y: last.y, scale: last.scale, rotation: last.rotation, confidence: last.confidence };
  }
  let lo = 0;
  let hi = samples.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid]!.at <= at) lo = mid;
    else hi = mid;
  }
  const a = samples[lo]!;
  const b = samples[hi]!;
  const span = b.at - a.at;
  const f = span <= 0 ? 0 : (at - a.at) / span;
  return {
    x: a.x + (b.x - a.x) * f,
    y: a.y + (b.y - a.y) * f,
    scale: a.scale + (b.scale - a.scale) * f,
    rotation: a.rotation + (b.rotation - a.rotation) * f,
    confidence: a.confidence + (b.confidence - a.confidence) * f,
  };
}

/** One tracked property at time `at` (source seconds). */
export function trackValueAt(track: Pick<MotionTrack, 'samples'>, property: TrackProperty, at: number): number {
  return trackSampleAt(track, at)[property];
}

/** Per-property tolerances for simplification: x/y in canvas fractions, scale relative, rotation degrees. */
export interface TrackTolerance {
  xy: number;
  scale: number;
  rotation: number;
}

/** Default simplification tolerances (about 1/500 of the canvas, 0.2% scale, 0.36° rotation). */
export const TRACK_TOLERANCE_DEFAULT: TrackTolerance = { xy: 0.002, scale: 0.002, rotation: 0.36 };

function toleranceOf(tolerance: number | Partial<TrackTolerance> | undefined): TrackTolerance {
  if (tolerance === undefined) return TRACK_TOLERANCE_DEFAULT;
  if (typeof tolerance === 'number') {
    const xy = Math.max(0, tolerance);
    return { xy, scale: xy, rotation: xy * 180 };
  }
  return {
    xy: Math.max(0, tolerance.xy ?? TRACK_TOLERANCE_DEFAULT.xy),
    scale: Math.max(0, tolerance.scale ?? TRACK_TOLERANCE_DEFAULT.scale),
    rotation: Math.max(0, tolerance.rotation ?? TRACK_TOLERANCE_DEFAULT.rotation),
  };
}

function rdpKeep(points: readonly { at: number; value: number }[], tolerance: number): Set<number> {
  const keep = new Set<number>();
  const n = points.length;
  if (n === 0) return keep;
  keep.add(0);
  keep.add(n - 1);
  if (n <= 2 || tolerance <= 0) {
    for (let i = 0; i < n; i += 1) keep.add(i);
    return keep;
  }
  const stack: [number, number][] = [[0, n - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    if (end - start <= 1) continue;
    const a = points[start]!;
    const b = points[end]!;
    const span = b.at - a.at;
    let worst = -1;
    let worstIndex = -1;
    for (let i = start + 1; i < end; i += 1) {
      const p = points[i]!;
      const expected = span <= 0 ? a.value : a.value + ((b.value - a.value) * (p.at - a.at)) / span;
      const error = Math.abs(p.value - expected);
      if (error > worst) {
        worst = error;
        worstIndex = i;
      }
    }
    if (worst > tolerance && worstIndex > 0) {
      keep.add(worstIndex);
      stack.push([start, worstIndex], [worstIndex, end]);
    }
  }
  return keep;
}

/**
 * Ramer–Douglas–Peucker simplification of a track's samples: keeps the first and last sample and
 * every sample where any of x, y, scale or rotation deviates from the straight line between kept
 * neighbours by more than the tolerance. Used for baked keyframes and renderer expressions.
 */
export function simplifyTrackSamples(
  samples: readonly TrackSample[],
  tolerance?: number | Partial<TrackTolerance>,
): TrackSample[] {
  if (samples.length <= 2) return [...samples];
  const tol = toleranceOf(tolerance);
  const keep = new Set<number>();
  const properties: { key: TrackProperty; tolerance: number }[] = [
    { key: 'x', tolerance: tol.xy },
    { key: 'y', tolerance: tol.xy },
    { key: 'scale', tolerance: tol.scale },
    { key: 'rotation', tolerance: tol.rotation },
  ];
  for (const { key, tolerance: limit } of properties) {
    const points = samples.map((sample) => ({ at: sample.at, value: sample[key] }));
    for (const index of rdpKeep(points, limit)) keep.add(index);
  }
  keep.add(0);
  keep.add(samples.length - 1);
  return samples.filter((_, index) => keep.has(index));
}
