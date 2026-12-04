import type { Project } from '@mintdit/schema';
import { titlePlacementOps, type TitlePlacement } from '@mintdit/core';
import type { Op } from '../store/editor.js';

export type { TitlePlacement };

/** Put a three-second editable title on the first free caption track, creating one when needed. */
export function addTitleOps(project: Project, playhead: number): TitlePlacement {
  const placement = titlePlacementOps(project, playhead);
  return { ...placement, ops: placement.ops as Op[] };
}