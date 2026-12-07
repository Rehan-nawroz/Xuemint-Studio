import type { MotionRenderOptions, MotionRenderResult } from './render.js';
import type { ScaffoldOptions, WorkspaceSummary, WriteCompositionOptions } from './scaffold.js';

/**
 * The seam the tool layer calls through. The package itself is the real bridge; a test supplies
 * a stub that answers the same four calls, so the tools can be exercised without a browser.
 */
export type MotionBridge = {
  scaffold(motionDir: string, options?: ScaffoldOptions): Promise<WorkspaceSummary>;
  writeComposition(motionDir: string, options: WriteCompositionOptions): Promise<WorkspaceSummary>;
  listCompositions(motionDir: string): Promise<WorkspaceSummary>;
  renderComposition(motionDir: string, options: MotionRenderOptions): Promise<MotionRenderResult>;
};

/** What every call hands back: the workspace as it now stands. */
export type MotionWorkspace = WorkspaceSummary;