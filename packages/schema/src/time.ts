/* Frame math shared by the editor and the exporter; seconds stay the storage unit. */

export type FilmRange = { start: number; end: number };

export function frameIndex(seconds: number, fps: number): number {
  if (!Number.isFinite(seconds) || !Number.isFinite(fps) || fps <= 0) return 0;
  return Math.max(0, Math.round(seconds * fps));
}

export function snapToFrame(seconds: number, fps: number): number {
  return frameIndex(seconds, fps) / fps;
}

/** Snap both edges inward so a chosen range never grows past the handles the user set. */
export function snapRange(range: FilmRange, fps: number): FilmRange {
  const start = frameIndex(range.start, fps) / fps;
  const end = frameIndex(range.end, fps) / fps;
  return { start, end: Math.max(start, end) };
}

export function rangeDuration(range: FilmRange): number {
  return Math.max(0, range.end - range.start);
}
