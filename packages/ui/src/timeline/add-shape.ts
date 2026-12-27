import type { Project, ShapeKind } from '@xuemint/schema';
import { shapePlacementOps, type ShapePlacement } from '@xuemint/core';
import type { Op } from '../store/editor.js';

export type { ShapePlacement };

/** Put a three-second vector shape layer on the first free video track, creating one when needed. */
export function addShapeOps(project: Project, playhead: number, kind: ShapeKind = 'rect'): ShapePlacement {
  const placement = shapePlacementOps(project, playhead, 3, kind);
  return { ...placement, ops: placement.ops as Op[] };
}
