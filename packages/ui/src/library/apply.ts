import type { Project } from '@xuemint/schema';
import {
  captionStyleOps as coreCaptionStyleOps,
  effectOps as coreEffectOps,
  filterOps as coreFilterOps,
  adjustmentOps as coreAdjustmentOps,
  templateOps as coreTemplateOps,
  textPresetOps as coreTextPresetOps,
  transitionOps as coreTransitionOps,
  vfxOps as coreVfxOps,
} from '@xuemint/core';
import type { Selection, Op } from '../store/editor.js';
import type {
  CaptionPreset,
  EffectPreset,
  FilterPreset,
  TemplatePreset,
  TextPreset,
  TransitionPreset,
  VfxPreset,
} from './catalog.js';

/**
 * The panel turns a catalog pick into the same operations the agent sends. The builders live
 * in @xuemint/core; these wrappers only aim them at the current selection.
 */

function clipIdOf(selection: Selection | null): string | undefined {
  return selection === null ? undefined : selection.clipId;
}

/**
 * A styled title at the playhead. Without explicit words the preset's own sample text is used,
 * falling back to a plain placeholder in core.
 */
export function textPresetOps(project: Project, preset: TextPreset, playhead: number, value?: string): Op[] {
  return coreTextPresetOps(project, preset, playhead, value) as Op[];
}

/** A grade: the named look plus the tone nudges a preset layers over it. */
export function filterOps(project: Project, preset: FilterPreset, selection: Selection | null): Op[] {
  return coreFilterOps(project, preset, clipIdOf(selection)) as Op[];
}

/** A picture effect: how the frame moves while the clip plays. */
export function effectOps(project: Project, preset: EffectPreset, selection: Selection | null): Op[] {
  return coreEffectOps(project, preset, clipIdOf(selection)) as Op[];
}

/** A visual effect stack preset applied to the selected picture clip (or all picture clips). */
export function vfxOps(project: Project, preset: VfxPreset, selection: Selection | null): Op[] {
  return coreVfxOps(project, preset, clipIdOf(selection)) as Op[];
}

/** A transition preset applied to the selected cut clip. */
export function transitionOps(project: Project, preset: TransitionPreset, selection: Selection | null): Op[] {
  return coreTransitionOps(project, preset, clipIdOf(selection)) as Op[];
}

/** The adjustment sliders: one update per touched clip, only the fields the panel sends. */
export function adjustmentOps(
  project: Project,
  patch: {
    brightness?: number;
    contrast?: number;
    saturation?: number;
    temperature?: number;
    opacity?: number;
  },
  selection: Selection | null,
): Op[] {
  return coreAdjustmentOps(project, patch, clipIdOf(selection)) as Op[];
}

/** Caption style belongs to the track; create the caption track when the film has none. */
export function captionStyleOps(project: Project, preset: CaptionPreset): Op[] {
  return coreCaptionStyleOps(project, preset) as Op[];
}

/** A template dresses the whole film in one batch: grade, move, arrivals, title, captions. */
export function templateOps(project: Project, preset: TemplatePreset, playhead: number): Op[] {
  return coreTemplateOps(project, preset, playhead) as Op[];
}

/* Favorites live per section in local storage so a rebuild never loses the star. */
const FAVORITES_KEY = 'xuemint.studio.library.favorites';

export function readFavorites(section: string): string[] {
  try {
    const raw = window.localStorage.getItem(FAVORITES_KEY);
    const all = raw === null ? {} : (JSON.parse(raw) as Record<string, string[]>);
    return Array.isArray(all[section]) ? all[section] : [];
  } catch {
    return [];
  }
}

export function toggleFavorite(section: string, id: string): string[] {
  const current = readFavorites(section);
  const next = current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id];
  try {
    const raw = window.localStorage.getItem(FAVORITES_KEY);
    const all = raw === null ? {} : (JSON.parse(raw) as Record<string, string[]>);
    all[section] = next;
    window.localStorage.setItem(FAVORITES_KEY, JSON.stringify(all));
  } catch {
    // A blocked storage area should not keep the star from toggling in this session.
  }
  return next;
}