import type { Project } from '@xuemint/schema';
import { adjustmentPlacementOps, type AdjustmentPlacement } from '@xuemint/core';
import type { Op } from '../store/editor.js';

export type { AdjustmentPlacement };

/** Put a two-second adjustment layer above the video stack, creating a track when needed. */
export function addAdjustmentOps(project: Project, playhead: number, name?: string): AdjustmentPlacement {
  const placement = adjustmentPlacementOps(project, playhead, 2, name);
  return { ...placement, ops: placement.ops as Op[] };
}
