import {
  ClipSchema,
  MotionTrackSchema,
  TRACKS_MAX,
  newId,
  TRACK_KINDS,
  TRACK_NAME_MAX,
  TRACK_SAMPLES_MAX,
  TrackRegionSchema,
  TrackSampleSchema,
  XuemintError,
  simplifyTrackSamples,
  trackFor,
  trackProblem,
  trackSampleAt,
  type Clip,
  type Keyframe,
  type MotionTrack,
  type Project,
  type TrackKind,
  type TrackSample,
} from '@xuemint/schema';
import { z } from 'zod';
import { assertLinksValid, findAsset, findClip, withTrack } from './lookup.js';
import { defineOp } from './registry.js';

const KIND_LABEL: Record<TrackKind, string> = { point: 'Point', planar: 'Planar', face: 'Face', camera: 'Camera' };

function findMotionTrack(project: Project, trackId: string): MotionTrack {
  const track = trackFor(project, trackId);
  if (track === undefined) {
    throw new XuemintError('TRACK_NOT_FOUND', `No motion track ${trackId} in this project.`, { trackId });
  }
  return track;
}

function defaultName(project: Project, kind: TrackKind): string {
  const used = new Set(project.motionTracks.filter((track) => track.kind === kind).map((track) => track.name));
  let index = 1;
  while (used.has(`${KIND_LABEL[kind]} ${index}`)) index += 1;
  return `${KIND_LABEL[kind]} ${index}`;
}

export const motionTrackAddArgs = z
  .object({
    id: z.string().min(1).optional().describe('Track id (mtr_…); generated when omitted.'),
    name: z.string().min(1).max(TRACK_NAME_MAX).optional().describe('Display name; defaults to "Point 1", "Face 1" and so on.'),
    kind: z.enum(TRACK_KINDS).describe('Tracking kind: point (translation), planar (translation, scale, rotation), face or camera (whole frame).'),
    assetId: z.string().min(1).nullable().optional().describe('The picture asset the track was measured from, or null for a hand-written track.'),
    start: z.number().finite().min(0).max(86400).describe('Source time of the first sample in seconds.'),
    duration: z.number().finite().min(0.01).max(86400).describe('Tracked span in source seconds.'),
    region: TrackRegionSchema.describe('Tracked region on the canvas at the first sample, in canvas fractions.'),
    samples: z
      .array(TrackSampleSchema)
      .min(1)
      .max(TRACK_SAMPLES_MAX)
      .describe('Samples on the asset source clock: {at, x, y, scale?, rotation?, confidence?}.'),
  })
  .strict();

export type MotionTrackAddArgs = z.infer<typeof motionTrackAddArgs>;

/**
 * Store a motion track measured from media (A36): a point, planar, face or camera path on the
 * asset's source clock. A `track` link source reads x, y, scale or rotation from it, and
 * motionTrack.apply bakes it into clip keyframes.
 */
export const motionTrackAdd = defineOp<MotionTrackAddArgs>({
  name: 'motionTrack.add',
  description:
    'Store a motion track measured from media: kind point, planar, face or camera; region in canvas fractions; samples {at, x, y, scale?, rotation?, confidence?} on the asset source clock (x/y canvas fractions; for camera tracks x/y are the frame shift from the first sample). Up to 32 tracks of 1200 samples. A track link source reads x, y, scale or rotation from it; motionTrack.apply bakes it into keyframes.',
  schema: motionTrackAddArgs,
  readOnly: false,
  destructive: false,
  expose: false,
  apply(project, args) {
    if (args.assetId !== undefined && args.assetId !== null) {
      const asset = findAsset(project, args.assetId);
      if (asset.kind !== 'video' && asset.kind !== 'image') {
        throw new XuemintError('INVALID_ARGS', `Asset ${asset.id} is not picture media; motion tracking reads video or image assets.`, {
          assetId: asset.id,
        });
      }
    }
    if (args.id !== undefined && project.motionTracks.some((track) => track.id === args.id)) {
      throw new XuemintError('INVALID_ARGS', `Motion track id ${args.id} is already used in this project.`, { trackId: args.id });
    }
    if (project.motionTracks.length >= TRACKS_MAX) {
      throw new XuemintError('INVALID_ARGS', `This project already holds the maximum of ${TRACKS_MAX} motion tracks.`, {
        motionTracks: project.motionTracks.length,
      });
    }
    const parsed = MotionTrackSchema.safeParse({
      id: args.id ?? 'mtr_pending',
      name: args.name ?? defaultName(project, args.kind),
      kind: args.kind,
      assetId: args.assetId ?? null,
      start: args.start,
      duration: args.duration,
      region: args.region,
      samples: args.samples,
    });
    if (!parsed.success) {
      throw new XuemintError('INVALID_ARGS', `Invalid motion track: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`, {
        issues: parsed.error.issues,
      });
    }
    const track: MotionTrack = { ...parsed.data, id: args.id ?? newTrackId(project) };
    const problem = trackProblem(track);
    if (problem !== null) throw new XuemintError('INVALID_ARGS', problem, { trackId: track.id });
    return { ...project, motionTracks: [...project.motionTracks, track] };
  },
});

function newTrackId(project: Project): string {
  const taken = new Set(project.motionTracks.map((track) => track.id));
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const id = newId('mtr');
    if (!taken.has(id)) return id;
  }
  throw new XuemintError('INVALID_ARGS', 'Could not allocate a free motion track id.');
}

export const motionTrackUpdateArgs = z
  .object({
    trackId: z.string().min(1).describe('The motion track to change.'),
    name: z.string().min(1).max(TRACK_NAME_MAX).optional().describe('New display name.'),
  })
  .strict();

export type MotionTrackUpdateArgs = z.infer<typeof motionTrackUpdateArgs>;

/** Rename a stored motion track. */
export const motionTrackUpdate = defineOp<MotionTrackUpdateArgs>({
  name: 'motionTrack.update',
  description: 'Rename a stored motion track.',
  schema: motionTrackUpdateArgs,
  readOnly: false,
  destructive: false,
  expose: false,
  apply(project, args) {
    const track = findMotionTrack(project, args.trackId);
    if (args.name === undefined) return project;
    const next: MotionTrack = { ...track, name: args.name };
    return { ...project, motionTracks: project.motionTracks.map((candidate) => (candidate.id === track.id ? next : candidate)) };
  },
});

export const motionTrackRemoveArgs = z.object({ trackId: z.string().min(1).describe('The motion track to remove.') }).strict();

export type MotionTrackRemoveArgs = z.infer<typeof motionTrackRemoveArgs>;

/** Remove one motion track; refused while a link still reads it. */
export const motionTrackRemove = defineOp<MotionTrackRemoveArgs>({
  name: 'motionTrack.remove',
  description: 'Remove a stored motion track; refused while a link reads that track.',
  schema: motionTrackRemoveArgs,
  readOnly: false,
  destructive: false,
  expose: false,
  apply(project, args) {
    const track = findMotionTrack(project, args.trackId);
    const readers = project.links.filter((link) => link.source.kind === 'track' && link.source.trackId === track.id);
    if (readers.length > 0) {
      throw new XuemintError(
        'INVALID_ARGS',
        `Motion track ${track.id} is read by ${readers.length} link(s) (${readers.map((link) => link.id).join(', ')}); remove or update the link first.`,
        { trackId: track.id, links: readers.map((link) => link.id) },
      );
    }
    const next: Project = { ...project, motionTracks: project.motionTracks.filter((candidate) => candidate.id !== track.id) };
    assertLinksValid(next);
    return next;
  },
});

export const motionTrackApplyArgs = z
  .object({
    trackId: z.string().min(1).describe('The motion track to bake into keyframes.'),
    clipId: z.string().min(1).describe('The picture clip whose keyframes follow the track.'),
    property: z
      .enum(['position', 'x', 'y', 'scale', 'rotation'])
      .default('position')
      .describe('Which clip property the track drives: position (x and y), x, y, scale or rotation.'),
    tolerance: z
      .number()
      .finite()
      .min(0)
      .max(1)
      .optional()
      .describe('Simplification tolerance in canvas fractions (default 0.002); larger keeps fewer keys.'),
  })
  .strict();

export type MotionTrackApplyArgs = z.infer<typeof motionTrackApplyArgs>;

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const round = (value: number, digits: number): number => Number(value.toFixed(digits));

/** Evenly thin a key list to at most `max` keys, always keeping the first and last. */
function capKeys(keys: Keyframe[], max: number): Keyframe[] {
  if (keys.length <= max) return keys;
  const picked: Keyframe[] = [];
  for (let index = 0; index < max; index += 1) {
    const at = Math.round((index * (keys.length - 1)) / (max - 1));
    const key = keys[at]!;
    if (picked.length === 0 || picked[picked.length - 1]!.at !== key.at) picked.push(key);
  }
  return picked;
}

/**
 * Bake a motion track into a clip's keyframes (A36): samples inside the clip's source window
 * (in .. in + duration × speed) are simplified and mapped to clip-local seconds. Point, planar
 * and face tracks set x/y to the tracked centre; camera tracks add their relative shift to the
 * clip's base x/y. Scale multiplies the clip's scale, rotation adds to the clip's rotation.
 * Existing keys for the written properties are replaced.
 */
export const motionTrackApply = defineOp<MotionTrackApplyArgs>({
  name: 'motionTrack.apply',
  description:
    'Bake a motion track into a clip\'s keyframes: property position (x and y), x, y, scale or rotation. Samples inside the clip\'s source window (in .. in + duration × speed) are simplified (tolerance in canvas fractions, default 0.002) and written as linear keys on the clip\'s own clock, replacing existing keys for those properties. Point, planar and face tracks set x/y to the tracked centre; camera tracks add their relative shift to the clip\'s base x/y; scale multiplies the clip scale and rotation adds to the clip rotation.',
  schema: motionTrackApplyArgs,
  readOnly: false,
  destructive: false,
  expose: false,
  apply(project, args) {
    const track = findMotionTrack(project, args.trackId);
    const location = findClip(project, args.clipId);
    const { track: timelineTrack, clip } = location;
    if (timelineTrack.kind === 'audio') {
      throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} sits on an audio track; motionTrack.apply writes picture keyframes.`, {
        clipId: clip.id,
      });
    }
    if (clip.adjustment === true) {
      throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} is an adjustment layer; adjustment layers have no transform to keyframe.`, {
        clipId: clip.id,
      });
    }
    if (clip.text != null) {
      throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} is a text layer; text layers keep their own animation and cannot take keyframes.`, {
        clipId: clip.id,
      });
    }
    const speed = clip.speed > 0 ? clip.speed : 1;
    const sourceStart = clip.in;
    const sourceEnd = clip.in + clip.duration * speed;
    const first = track.samples[0]!;
    const last = track.samples[track.samples.length - 1]!;
    if (sourceEnd < first.at - 1e-6 || sourceStart > last.at + 1e-6) {
      throw new XuemintError(
        'INVALID_ARGS',
        `Motion track ${track.id} (${first.at}..${last.at}s) does not overlap clip ${clip.id} (${sourceStart}..${sourceEnd}s).`,
        { trackId: track.id, clipId: clip.id },
      );
    }
    const windowed: TrackSample[] = [];
    if (sourceStart > first.at + 1e-6 && sourceStart < last.at - 1e-6) {
      windowed.push({ ...trackSampleAt(track, sourceStart), at: sourceStart });
    }
    for (const sample of track.samples) {
      if (sample.at >= sourceStart - 1e-6 && sample.at <= sourceEnd + 1e-6) windowed.push(sample);
    }
    if (sourceEnd > first.at + 1e-6 && sourceEnd < last.at - 1e-6) {
      windowed.push({ ...trackSampleAt(track, sourceEnd), at: sourceEnd });
    }
    if (windowed.length === 0) {
      const at = clamp(sourceStart, first.at, last.at);
      windowed.push({ ...trackSampleAt(track, at), at });
    }
    const simplified = simplifyTrackSamples(windowed, args.tolerance);
    const localOf = (at: number): number => round(clamp((at - clip.in) / speed, 0, clip.duration), 4);
    const keysFor = (valueOf: (sample: TrackSample) => number): Keyframe[] => {
      const keys: Keyframe[] = [];
      for (const sample of simplified) {
        const at = localOf(sample.at);
        const key: Keyframe = { at, value: round(valueOf(sample), 5), ease: 'linear' };
        if (keys.length > 0 && keys[keys.length - 1]!.at === at) keys[keys.length - 1] = key;
        else keys.push(key);
      }
      return capKeys(keys, 240);
    };
    const camera = track.kind === 'camera';
    const xOf = (sample: TrackSample): number => clamp(camera ? clip.x + sample.x : sample.x, 0, 1);
    const yOf = (sample: TrackSample): number => clamp(camera ? clip.y + sample.y : sample.y, 0, 1);
    const scaleOf = (sample: TrackSample): number => clamp(clip.scale * sample.scale, 0.05, 10);
    const rotationOf = (sample: TrackSample): number => clamp(clip.rotation + sample.rotation, -3600, 3600);
    const written: Partial<Clip['keyframes']> = {};
    if (args.property === 'position' || args.property === 'x') written.x = keysFor(xOf);
    if (args.property === 'position' || args.property === 'y') written.y = keysFor(yOf);
    if (args.property === 'scale') written.scale = keysFor(scaleOf);
    if (args.property === 'rotation') written.rotation = keysFor(rotationOf);
    const merged: Clip = { ...clip, keyframes: { ...clip.keyframes, ...written } };
    const parsed = ClipSchema.safeParse(merged);
    if (!parsed.success) {
      throw new XuemintError('INVALID_ARGS', `Invalid clip keyframes: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`, {
        clipId: clip.id,
        issues: parsed.error.issues,
      });
    }
    return withTrack(project, timelineTrack.id, (candidate) => ({
      ...candidate,
      clips: candidate.clips.map((other) => (other.id === clip.id ? parsed.data : other)),
    }));
  },
});
