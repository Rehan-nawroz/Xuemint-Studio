import { durationOf, type Project } from '@mintdit/schema';

/**
 * The film ends on a whole frame: a clip that runs half a frame into the next one still needs
 * that frame rendered. `fps` defaults to the project's own rate, and can be overridden.
 */
export function filmLength(project: Project, fps: number = project.fps): { frames: number; duration: number } {
  const raw = durationOf(project);
  /* Rounding first keeps 0.1 + 0.2 style drift from adding a frame. */
  const frames = Math.ceil(Number((raw * fps).toFixed(6)));
  return { frames, duration: frames / fps };
}
