import { XuemintError, compDuration, findComp, sliceKeyframes, sliceRotoMasks, speedSourceSpan, touchingAfter, touchingBefore, type Clip } from '@xuemint/schema';
import { z } from 'zod';
import { assertClipFitsTrack, assertFades, assertTrackEditable, clampFades, findAsset, findClip, withTrack } from './lookup.js';
import { defineOp } from './registry.js';

const EPSILON = 1e-4;

function ordered(clips: Clip[]): Clip[] {
  return [...clips].sort((a, b) => a.start - b.start);
}

export const clipSlipArgs = z
  .object({ clipId: z.string().min(1), by: z.number().finite() })
  .strict();

export type ClipSlipArgs = z.infer<typeof clipSlipArgs>;

/** Slip moves the source under a fixed timeline slot; nothing else on the track changes. */
export const clipSlip = defineOp<ClipSlipArgs>({
  name: 'clip.slip',
  description: 'Move the source inside a clip without moving the clip on the timeline.',
  schema: clipSlipArgs,
  readOnly: false,
  destructive: false,
  apply(project, args) {
    const { clip, track } = findClip(project, args.clipId);
    assertTrackEditable(track);
    if (clip.compId !== null) {
      const comp = findComp(project, clip.compId);
      if (!comp) throw new XuemintError('COMP_NOT_FOUND', `No composition ${clip.compId} in this project.`, { compId: clip.compId });
      const span = speedSourceSpan(clip.speed, clip.keyframes.speed, 0, clip.duration);
      const inPoint = clip.in + args.by;
      const limit = compDuration(comp) - span;
      if (inPoint < -EPSILON || inPoint > limit + EPSILON) {
        throw new XuemintError('INVALID_DURATION', `Slip would put clip ${clip.id} outside its composition.`, {
          clipId: clip.id,
          in: inPoint,
          limit: Math.max(0, limit),
        });
      }
      return withTrack(project, track.id, (candidate) => ({
        ...candidate,
        clips: ordered(candidate.clips.map((other) => (other.id === clip.id ? { ...other, in: Math.max(0, inPoint) } : other))),
      }));
    }
    if (clip.assetId === null) {
      throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} has no source to slip.`, { clipId: clip.id });
    }
    const asset = findAsset(project, clip.assetId);
    if (asset.duration === null) {
      throw new XuemintError('INVALID_ARGS', `Asset ${asset.id} is a still; it has no source time to slip.`, {
        clipId: clip.id,
        assetId: asset.id,
      });
    }
    const span = speedSourceSpan(clip.speed, clip.keyframes.speed, 0, clip.duration);
    const inPoint = clip.in + args.by;
    const limit = asset.duration - span;
    if (inPoint < -EPSILON || inPoint > limit + EPSILON) {
      throw new XuemintError('INVALID_DURATION', `Slip would put clip ${clip.id} outside its source.`, {
        clipId: clip.id,
        in: inPoint,
        limit: Math.max(0, limit),
      });
    }
    return withTrack(project, track.id, (candidate) => ({
      ...candidate,
      clips: ordered(candidate.clips.map((other) => (other.id === clip.id ? { ...other, in: Math.max(0, inPoint) } : other))),
    }));
  },
});

export const clipSlideArgs = z
  .object({ clipId: z.string().min(1), by: z.number().finite() })
  .strict();

export type ClipSlideArgs = z.infer<typeof clipSlideArgs>;

/** Slide moves a clip and lets its touching neighbours give or take the same amount of time. */
export const clipSlide = defineOp<ClipSlideArgs>({
  name: 'clip.slide',
  description: 'Move a clip and stretch or trim its touching neighbours, keeping the cut points joined.',
  schema: clipSlideArgs,
  readOnly: false,
  destructive: false,
  apply(project, args) {
    const { clip, track } = findClip(project, args.clipId);
    assertTrackEditable(track);
    const sorted = ordered(track.clips);
    /* Neighbours are found by the cut points, since clips on one track may overlap. */
    const previous = touchingBefore(track.clips, clip);
    const next = touchingAfter(track.clips, clip);
    const delta = args.by;
    const moved: Clip = { ...clip, start: clip.start + delta, transition: delta === 0 ? clip.transition : null };
    if (moved.start < -EPSILON) {
      throw new XuemintError('INVALID_DURATION', `Slide would start clip ${clip.id} before the timeline begins.`, {
        clipId: clip.id,
        start: moved.start,
      });
    }
    moved.start = Math.max(0, moved.start);

    const replacements = new Map<string, Clip>([[clip.id, moved]]);
    if (previous !== null) {
      const duration = previous.duration + delta;
      if (duration <= EPSILON) {
        throw new XuemintError('INVALID_DURATION', `Slide would leave clip ${previous.id} with no time.`, {
          clipId: previous.id,
          duration,
        });
      }
      replacements.set(
        previous.id,
        clampFades(
          { ...previous, transition: null, keyframes: sliceKeyframes(previous.keyframes, 0, duration), mask: sliceRotoMasks(previous.mask, 0, duration) },
          duration,
        ),
      );
    }
    if (next !== null) {
      const start = next.start + delta;
      const duration = next.duration - delta;
      const inPoint = next.in + speedSourceSpan(next.speed, next.keyframes.speed, 0, delta);
      if (duration <= EPSILON || inPoint < -EPSILON) {
        throw new XuemintError('INVALID_DURATION', `Slide would leave clip ${next.id} outside its source.`, {
          clipId: next.id,
          duration,
          in: inPoint,
        });
      }
      replacements.set(
        next.id,
        clampFades(
          {
            ...next,
            start,
            duration,
            in: Math.max(0, inPoint),
            transition: null,
            keyframes: sliceKeyframes(next.keyframes, delta, delta + duration),
            mask: sliceRotoMasks(next.mask, delta, delta + duration),
          },
          duration,
        ),
      );
    }

    const clips = sorted.map((candidate) => replacements.get(candidate.id) ?? candidate);
    for (const replacement of replacements.values()) {
      if (replacement.compId !== null) assertClipFitsTrack(project, track, replacement);
    }
    return withTrack(project, track.id, (candidate) => ({ ...candidate, clips }));
  },
});

export const clipRollArgs = z
  .object({ clipId: z.string().min(1), by: z.number().finite() })
  .strict();

export type ClipRollArgs = z.infer<typeof clipRollArgs>;

/** Roll moves the cut after a clip, extending one side while trimming the other. */
export const clipRoll = defineOp<ClipRollArgs>({
  name: 'clip.roll',
  description: 'Move the cut after a clip, making the clip longer and its neighbour shorter or the reverse.',
  schema: clipRollArgs,
  readOnly: false,
  destructive: false,
  apply(project, args) {
    const { clip, track } = findClip(project, args.clipId);
    assertTrackEditable(track);
    const sorted = ordered(track.clips);
    const next = touchingAfter(track.clips, clip);
    if (next === null) {
      throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} has no touching clip to roll against.`, { clipId: clip.id });
    }
    const leftDuration = clip.duration + args.by;
    const rightDuration = next.duration - args.by;
    const rightIn = next.in + speedSourceSpan(next.speed, next.keyframes.speed, 0, args.by);
    if (leftDuration <= EPSILON || rightDuration <= EPSILON || rightIn < -EPSILON) {
      throw new XuemintError('INVALID_DURATION', `Roll would leave the cut at ${clip.start + clip.duration}s with no clip on one side.`, {
        clipId: clip.id,
        by: args.by,
        leftDuration,
        rightDuration,
      });
    }
    const left = clampFades(
      {
        ...clip,
        duration: leftDuration,
        keyframes: sliceKeyframes(clip.keyframes, 0, leftDuration),
        mask: sliceRotoMasks(clip.mask, 0, leftDuration),
      },
      leftDuration,
    );
    assertFades(left);
    const right = clampFades(
      {
        ...next,
        start: clip.start + leftDuration,
        in: Math.max(0, rightIn),
        duration: rightDuration,
        keyframes: sliceKeyframes(next.keyframes, args.by, args.by + rightDuration),
        mask: sliceRotoMasks(next.mask, args.by, args.by + rightDuration),
      },
      rightDuration,
    );
    assertFades(right);
    if (left.compId !== null) assertClipFitsTrack(project, track, left);
    if (right.compId !== null) assertClipFitsTrack(project, track, right);
    const clips = sorted.map((candidate) => (candidate.id === clip.id ? left : candidate.id === next.id ? right : candidate));
    return withTrack(project, track.id, (candidate) => ({ ...candidate, clips }));
  },
});