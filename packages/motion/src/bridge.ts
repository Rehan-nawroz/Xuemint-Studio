import type { MotionRenderOptions, MotionRenderResult, MotionStillOptions, MotionStillResult } from './render.js';
import type {
  EditCompositionOptions,
  RemoveCompositionOptions,
  ScaffoldOptions,
  WorkspaceSummary,
  WriteCompositionOptions,
} from './scaffold.js';

/**
 * The seam the tool layer calls through. The package itself is the real bridge; a test supplies
 * a stub that answers the same calls, so the tools can be exercised without a browser.
 */
export type MotionBridge = {
  scaffold(motionDir: string, options?: ScaffoldOptions): Promise<WorkspaceSummary>;
  writeComposition(motionDir: string, options: WriteCompositionOptions): Promise<WorkspaceSummary>;
  editComposition(motionDir: string, options: EditCompositionOptions): Promise<WorkspaceSummary>;
  removeComposition(motionDir: string, options: RemoveCompositionOptions): Promise<WorkspaceSummary>;
  listCompositions(motionDir: string): Promise<WorkspaceSummary>;
  renderComposition(motionDir: string, options: MotionRenderOptions): Promise<MotionRenderResult>;
  renderStills(motionDir: string, options: MotionStillOptions): Promise<MotionStillResult>;
};

/** What every call hands back: the workspace as it now stands. */
export type MotionWorkspace = WorkspaceSummary;
