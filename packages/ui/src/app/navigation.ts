import { durationOf, type Project } from '@xuemint/schema';

const EPSILON = 1e-6;

export function clampTime(time: number, duration: number): number {
  if (!Number.isFinite(time)) return 0;
  return Math.min(duration, Math.max(0, time));
}

export function stepFrame(time: number, direction: -1 | 1, fps: number, duration: number): number {
  return clampTime(time + direction / fps, duration);
}

export function stepSecond(time: number, direction: -1 | 1, duration: number): number {
  return clampTime(time + direction, duration);
}

export function editPoints(project: Project): number[] {
  const points = [0, durationOf(project)];
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      points.push(clip.start, clip.start + clip.duration);
    }
  }
  return [...new Set(points.map((point) => Number(point.toFixed(6))))].sort((a, b) => a - b);
}

/** The nearest cut or clip edge in one direction, never the point the playhead is already on. */
export function stepEdit(project: Project, time: number, direction: -1 | 1): number {
  const points = editPoints(project);
  if (direction > 0) {
    const next = points.find((point) => point > time + EPSILON);
    return next ?? durationOf(project);
  }
  const previous = [...points].reverse().find((point) => point < time - EPSILON);
  return previous ?? 0;
}
