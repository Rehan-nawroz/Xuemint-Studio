import { MintditError, type Track } from '@mintdit/schema';

/** The only two fields the overlap rule needs, so trim and move can reuse it. */
export type ClipSlot = { id?: string; start: number; duration: number };

/** Clips may touch (one ends where the next starts) but may not share time. */
export function overlaps(a: ClipSlot, b: ClipSlot): boolean {
  return a.start < b.start + b.duration && b.start < a.start + a.duration;
}

/** Throw `OVERLAP` naming the clip in the way. Pass `candidate.id` to let a clip slide past itself. */
export function assertNoOverlap(track: Track, candidate: ClipSlot): void {
  const conflict = track.clips.find((clip) => clip.id !== candidate.id && overlaps(clip, candidate));
  if (!conflict) return;
  throw new MintditError(
    'OVERLAP',
    `Clip [${candidate.start}, ${candidate.start + candidate.duration}) overlaps clip ${conflict.id} on track ${track.id}.`,
    {
      trackId: track.id,
      conflictId: conflict.id,
      start: candidate.start,
      duration: candidate.duration,
    },
  );
}
