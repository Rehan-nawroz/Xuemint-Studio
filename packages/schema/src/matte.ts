import { z } from 'zod';

/**
 * Track matte modes, mirroring After Effects' track matte choices: the matte layer's alpha
 * (straight or inverted) or its luminance (straight or inverted) masks the target clip.
 */
export const MATTE_MODES = ['alpha', 'alpha-inverted', 'luma', 'luma-inverted'] as const;

export const MatteModeSchema = z.enum(MATTE_MODES);
export type MatteMode = (typeof MATTE_MODES)[number];

/**
 * A clip's track matte: another picture clip on the same timeline whose alpha or luminance
 * masks this clip. The matte layer itself is hidden from the picture (its sound still mixes).
 */
export const MatteSchema = z
  .object({
    clipId: z.string().min(1),
    mode: MatteModeSchema.default('alpha'),
  })
  .strict();

export type Matte = z.infer<typeof MatteSchema>;

/** True when a clip has no matte (null, undefined or a neutral placeholder). */
export function isNeutralMatte(matte: Matte | null | undefined): boolean {
  return matte == null;
}

/**
 * The matte value 0..1 for one pixel, shared by the stage preview and the renderer's tests.
 * `alpha` is the matte pixel's alpha 0..1 and `luma` its luminance 0..1 (transparent pixels
 * count as black, so luma is premultiplied by alpha).
 */
export function matteValue(mode: MatteMode, alpha: number, luma: number): number {
  const a = Math.min(1, Math.max(0, alpha));
  const l = Math.min(1, Math.max(0, luma));
  switch (mode) {
    case 'alpha':
      return a;
    case 'alpha-inverted':
      return 1 - a;
    case 'luma':
      return l * a;
    case 'luma-inverted':
      return 1 - l * a;
  }
}

/** How long the outgoing cutout holds at full strength before fading, as a share of the window. */
export const SUBJECT_REVEAL_HOLD = 0.6;

/**
 * Opacity of the outgoing subject cutout during a `subject-reveal` transition: full strength
 * for the first 60% of the window, then a linear fade to 0 at the end.
 */
export function subjectRevealAmount(progress: number): number {
  const p = Math.min(1, Math.max(0, progress));
  if (p <= SUBJECT_REVEAL_HOLD) return 1;
  return Math.max(0, 1 - (p - SUBJECT_REVEAL_HOLD) / (1 - SUBJECT_REVEAL_HOLD));
}

/** A clip shape the matte helpers need; loose so schema, core and UI can all pass their clips. */
export interface MatteClipLike {
  id: string;
  assetId?: string | null;
  compId?: string | null;
  text?: unknown;
  shape?: unknown;
  adjustment?: boolean;
  matte?: Matte | null;
}

export interface MatteTrackLike {
  clips: readonly MatteClipLike[];
}

/** Every clip id used as a matte layer by some clip in these tracks. */
export function matteSourceIds(tracks: readonly MatteTrackLike[]): Set<string> {
  const ids = new Set<string>();
  for (const track of tracks) {
    for (const clip of track.clips) {
      if (clip.matte != null) ids.add(clip.matte.clipId);
    }
  }
  return ids;
}

/** The clips in these tracks whose matte layer is `sourceId`. */
export function matteTargetsOf<T extends MatteClipLike>(tracks: readonly { clips: readonly T[] }[], sourceId: string): T[] {
  const targets: T[] = [];
  for (const track of tracks) {
    for (const clip of track.clips) {
      if (clip.matte != null && clip.matte.clipId === sourceId) targets.push(clip);
    }
  }
  return targets;
}

/** Whether a clip can serve as a matte layer: a video or image clip, not text, adjustment or a comp. */
export function canBeMatteSource(clip: MatteClipLike): boolean {
  return (clip.assetId != null || clip.shape != null) && clip.text == null && clip.adjustment !== true && clip.compId == null;
}

/**
 * Validate one clip's matte against the tracks of its own container (the film's root tracks or
 * one composition's tracks). Returns a human-readable problem, or null when the matte is valid.
 */
export function matteProblem(tracks: readonly MatteTrackLike[], clip: MatteClipLike): string | null {
  if (clip.matte == null) return null;
  const sourceId = clip.matte.clipId;
  if (sourceId === clip.id) return `Clip ${clip.id} cannot use itself as its matte layer.`;
  const source = tracks.flatMap((track) => track.clips).find((candidate) => candidate.id === sourceId);
  if (!source) {
    return `Matte layer clip ${sourceId} was not found on this timeline; a matte layer must be a picture clip on the same timeline.`;
  }
  if (!canBeMatteSource(source)) {
    return `Matte layer clip ${sourceId} must be a video or image clip; text, adjustment and composition clips cannot be matte layers.`;
  }
  if (source.matte != null) {
    return `Matte layer clip ${sourceId} already has a matte of its own; matte layers cannot be chained.`;
  }
  return null;
}
