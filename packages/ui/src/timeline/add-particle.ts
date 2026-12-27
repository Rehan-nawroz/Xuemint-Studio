import type { ParticlePreset, Project } from '@xuemint/schema';
import { particlePlacementOps, type ParticlePlacement } from '@xuemint/core';
import type { Op } from '../store/editor.js';

export type { ParticlePlacement };

/** Put a four-second particle layer on the first free video track, creating one when needed. */
export function addParticleOps(project: Project, playhead: number, preset: ParticlePreset = 'dust'): ParticlePlacement {
  const placement = particlePlacementOps(project, playhead, preset, 4);
  return { ...placement, ops: placement.ops as Op[] };
}
