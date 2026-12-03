import { ClipSchema, ClipTextSchema, MintditError, newId, type ClipText, type Project } from '@mintdit/schema';
import { z } from 'zod';
import { assertClipFitsTrack, assertFades, assertTrackEditable, findTrack, reconcileTransitions } from './lookup.js';
import { defineOp } from './registry.js';
import { assertNoOverlap } from './track.js';

/* A text block may arrive with only words; the look fields fall back to the document defaults. */
const TextBlockArgs = ClipTextSchema.extend({ value: z.string() }).strict();

export const clipAddArgs = z
  .object({
    id: z.string().min(1).optional(),
    trackId: z.string().min(1).describe('The track the clip lands on.'),
    assetId: z.string().min(1).nullable().optional().describe('The media to play; omit for a text-only title.'),
    start: z.number().finite().nonnegative().describe('Where the clip begins on the timeline, in seconds.'),
    duration: z.number().finite().positive().describe('How long the clip runs, in seconds.'),
    in: z.number().finite().nonnegative().optional().describe('Where in the source media the clip starts, in seconds. Defaults to 0.'),
    speed: z.number().finite().positive().max(100).optional(),
    volume: z.number().finite().min(0).max(1).optional(),
    text: TextBlockArgs.optional(),
    x: z.number().finite().min(0).max(1).optional(),
    y: z.number().finite().min(0).max(1).optional(),
    scale: z.number().finite().min(0.05).max(10).optional(),
    rotation: z.number().finite().min(-360).max(360).optional(),
    opacity: z.number().finite().min(0).max(1).optional(),
    fadeIn: z.number().finite().min(0).max(600).optional(),
    fadeOut: z.number().finite().min(0).max(600).optional(),
  })
  .strict();

export type ClipAddArgs = z.infer<typeof clipAddArgs>;

function buildText(args: z.infer<typeof TextBlockArgs>): ClipText {
  const parsed = ClipTextSchema.safeParse(args);
  if (!parsed.success) {
    throw new MintditError('INVALID_ARGS', `Invalid text block: ${parsed.error.issues.map((i) => i.message).join('; ')}`, {
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}

export const clipAdd = defineOp<ClipAddArgs>({
  name: 'clip.add',
  description: 'Place a clip on a track: a slice of an asset at a start time, or a block of text.',
  schema: clipAddArgs,
  readOnly: false,
  destructive: false,
  apply(project, args) {
    const track = findTrack(project, args.trackId);
    assertTrackEditable(track);
    const id = args.id ?? newId('clp');

    const taken = project.tracks.some((candidate) => candidate.clips.some((clip) => clip.id === id));
    if (taken) throw new MintditError('INVALID_ARGS', `Clip id ${id} is already used in this project.`, { clipId: id });

    const parsed = ClipSchema.safeParse({
      id,
      assetId: args.assetId ?? null,
      start: args.start,
      duration: args.duration,
      in: args.in ?? 0,
      speed: args.speed ?? 1,
      volume: args.volume ?? 1,
      text: args.text ? buildText(args.text) : null,
      x: args.x,
      y: args.y,
      scale: args.scale,
      rotation: args.rotation,
      opacity: args.opacity,
      fadeIn: args.fadeIn,
      fadeOut: args.fadeOut,
    });
    if (!parsed.success) {
      throw new MintditError('INVALID_ARGS', `Invalid clip: ${parsed.error.issues.map((i) => i.message).join('; ')}`, {
        issues: parsed.error.issues,
      });
    }
    assertClipFitsTrack(project, track, parsed.data);
    assertNoOverlap(track, parsed.data);
    assertFades(parsed.data);

    const clips = [...track.clips, parsed.data].sort((a, b) => a.start - b.start);
    return {
      ...project,
      tracks: project.tracks.map((candidate) =>
        candidate.id === track.id ? reconcileTransitions({ ...candidate, clips }) : candidate,
      ),
    };
  },
});
