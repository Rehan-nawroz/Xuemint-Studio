import type { Clip, Project } from '@xuemint/schema';
import type { Op } from '../store/editor.js';

const EPSILON = 1e-6;

function clipById(project: Project, clipId: string): { trackId: string; clip: Clip; index: number } | null {
  for (const track of project.tracks) {
    const index = track.clips.findIndex((clip) => clip.id === clipId);
    if (index >= 0) {
      const clip = track.clips[index];
      if (clip !== undefined) return { trackId: track.id, clip, index };
    }
  }
  return null;
}

function moveOp(clipId: string, start: number): Op {
  return { op: 'clip.move', args: { clipId, start: Math.max(0, Number(start.toFixed(6))) } };
}

/** Remove one clip and pull every later clip back by its full duration. */
export function rippleDeleteOps(project: Project, clipId: string): Op[] {
  const found = clipById(project, clipId);
  if (found === null) return [];
  const end = found.clip.start + found.clip.duration;
  const ops: Op[] = [{ op: 'clip.remove', args: { clipId } }];
  for (const track of project.tracks) {
    if (track.locked) continue;
    for (const clip of track.clips) {
      if (clip.id === clipId || clip.start < end - EPSILON) continue;
      ops.push(moveOp(clip.id, clip.start - found.clip.duration));
    }
  }
  return ops;
}

/** Remove the empty space immediately before one clip, moving that clip and everything later to the left. */
export function closeGapOps(project: Project, clipId: string): Op[] {
  const found = clipById(project, clipId);
  if (found === null) return [];
  const track = project.tracks.find((candidate) => candidate.id === found.trackId);
  if (track === undefined) return [];
  const ordered = [...track.clips].sort((a, b) => a.start - b.start);
  const index = ordered.findIndex((clip) => clip.id === clipId);
  const previous = index > 0 ? ordered[index - 1] : undefined;
  if (previous === undefined) return [];
  const gap = found.clip.start - (previous.start + previous.duration);
  if (gap <= EPSILON) return [];
  const ops: Op[] = [];
  for (const candidate of project.tracks) {
    if (candidate.locked) continue;
    for (const clip of candidate.clips) {
      if (clip.start < found.clip.start - EPSILON) continue;
      ops.push(moveOp(clip.id, clip.start - gap));
    }
  }
  return ops;
}

/** Build the full clip.add payload for a paste, preserving every visual and timing field. */
export function pasteClipArgs(
  clip: Clip,
  trackId: string,
  start: number,
  id: string,
): Record<string, unknown> {
  return {
    id,
    trackId,
    assetId: clip.assetId,
    start,
    duration: clip.duration,
    in: clip.in,
    speed: clip.speed,
    volume: clip.volume,
    ...(clip.text === null ? {} : { text: clip.text }),
    x: clip.x,
    y: clip.y,
    scale: clip.scale,
    rotation: clip.rotation,
    opacity: clip.opacity,
    fadeIn: clip.fadeIn,
    fadeOut: clip.fadeOut,
  };
}
