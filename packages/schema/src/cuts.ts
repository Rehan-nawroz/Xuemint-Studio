/* Shared cut geometry: how clips find the neighbour they touch across a cut.
   Clips on one track may overlap, so a neighbour is found by the cut time, not by
   position in the sorted list. */

/** Two edges within a millisecond meet at the same cut, as the renderer's transitions assume. */
export const CUT_TOLERANCE = 0.001;

export type CutSlot = { id?: string; start: number; duration: number };

type Indexed<T> = { clip: T; index: number };

/**
 * The clip that ends where `clip` starts. When several clips end there, the
 * latest-starting one wins because it draws on top; ties go to the later entry.
 */
export function touchingBefore<T extends CutSlot>(clips: readonly T[], clip: T): T | null {
  let best: Indexed<T> | null = null;
  for (const [index, candidate] of clips.entries()) {
    if (candidate.id !== undefined && candidate.id === clip.id) continue;
    if (Math.abs(candidate.start + candidate.duration - clip.start) > CUT_TOLERANCE) continue;
    if (
      best === null ||
      candidate.start > best.clip.start ||
      (candidate.start === best.clip.start && index > best.index)
    ) {
      best = { clip: candidate, index };
    }
  }
  return best?.clip ?? null;
}

/**
 * The clip that starts where `clip` ends. When several start there, the earliest
 * entry wins so the result does not depend on the order the clips were added in.
 */
export function touchingAfter<T extends CutSlot>(clips: readonly T[], clip: T): T | null {
  let best: Indexed<T> | null = null;
  for (const [index, candidate] of clips.entries()) {
    if (candidate.id !== undefined && candidate.id === clip.id) continue;
    if (Math.abs(clip.start + clip.duration - candidate.start) > CUT_TOLERANCE) continue;
    if (
      best === null ||
      candidate.start < best.clip.start ||
      (candidate.start === best.clip.start && index < best.index)
    ) {
      best = { clip: candidate, index };
    }
  }
  return best?.clip ?? null;
}
