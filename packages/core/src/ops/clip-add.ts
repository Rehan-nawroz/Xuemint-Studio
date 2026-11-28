import {
  ClipSchema,
  ClipTextSchema,
  MintditError,
  newId,
  type ClipText,
  type Project,
  type Track,
} from '@mintdit/schema';
import { z } from 'zod';
import { defineOp } from './registry.js';
import { assertNoOverlap } from './track.js';

const COLOR = /^#[0-9A-Fa-f]{6}$/;

/* A partial text block: the document stores the full one, the schema supplies the defaults. */
const TextBlockArgs = z
  .object({
    value: z.string(),
    align: z.enum(['left', 'center', 'right']).optional(),
    fontSize: z.number().finite().positive().max(400).optional(),
    color: z.string().regex(COLOR).optional(),
  })
  .strict();

export const clipAddArgs = z
  .object({
    id: z.string().min(1).optional(),
    trackId: z.string().min(1),
    assetId: z.string().min(1).nullable().optional(),
    start: z.number().finite().nonnegative(),
    duration: z.number().finite().positive(),
    in: z.number().finite().nonnegative().optional(),
    volume: z.number().finite().min(0).max(1).optional(),
    text: TextBlockArgs.optional(),
  })
  .strict();

export type ClipAddArgs = z.infer<typeof clipAddArgs>;

function findTrack(project: Project, trackId: string): Track {
  const track = project.tracks.find((candidate) => candidate.id === trackId);
  if (!track) throw new MintditError('TRACK_NOT_FOUND', `No track ${trackId} in this project.`, { trackId });
  return track;
}

function buildText(args: z.infer<typeof TextBlockArgs>): ClipText {
  const parsed = ClipTextSchema.safeParse(args);
  if (!parsed.success) {
    throw new MintditError('INVALID_ARGS', `Invalid text block: ${parsed.error.issues.map((i) => i.message).join('; ')}`, {
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}

/* Picture and sound do not mix on one track, so a video track takes video or images only. */
function assertAssetFits(project: Project, track: Track, assetId: string): void {
  const asset = project.assets.find((candidate) => candidate.id === assetId);
  if (!asset) throw new MintditError('ASSET_NOT_FOUND', `No asset ${assetId} in this project.`, { assetId });
  const wantsAudio = track.kind === 'audio';
  if (wantsAudio !== (asset.kind === 'audio')) {
    throw new MintditError(
      'INVALID_ARGS',
      `Asset ${asset.id} is ${asset.kind} and cannot go on ${track.kind} track ${track.id}.`,
      { assetId: asset.id, trackId: track.id, assetKind: asset.kind, trackKind: track.kind },
    );
  }
}

export const clipAdd = defineOp<ClipAddArgs>({
  name: 'clip.add',
  description: 'Place a clip on a track: a slice of an asset at a start time, or a block of text.',
  schema: clipAddArgs,
  readOnly: false,
  destructive: false,
  apply(project, args) {
    const track = findTrack(project, args.trackId);
    const id = args.id ?? newId('clp');

    const taken = project.tracks.some((candidate) => candidate.clips.some((clip) => clip.id === id));
    if (taken) throw new MintditError('INVALID_ARGS', `Clip id ${id} is already used in this project.`, { clipId: id });

    const text = args.text ? buildText(args.text) : null;
    if (text && args.assetId) {
      throw new MintditError('INVALID_ARGS', 'A text clip has no asset; pass text or assetId, not both.', { clipId: id });
    }
    if (text && track.kind === 'audio') {
      throw new MintditError('INVALID_ARGS', `Text cannot go on audio track ${track.id}.`, { clipId: id, trackId: track.id });
    }
    if (args.assetId) assertAssetFits(project, track, args.assetId);

    const parsed = ClipSchema.safeParse({
      id,
      assetId: args.assetId ?? null,
      start: args.start,
      duration: args.duration,
      in: args.in ?? 0,
      speed: 1,
      volume: args.volume ?? 1,
      text,
    });
    if (!parsed.success) {
      throw new MintditError('INVALID_ARGS', `Invalid clip: ${parsed.error.issues.map((i) => i.message).join('; ')}`, {
        issues: parsed.error.issues,
      });
    }
    assertNoOverlap(track, parsed.data);

    const clips = [...track.clips, parsed.data].sort((a, b) => a.start - b.start);
    return {
      ...project,
      tracks: project.tracks.map((candidate) => (candidate.id === track.id ? { ...candidate, clips } : candidate)),
    };
  },
});
