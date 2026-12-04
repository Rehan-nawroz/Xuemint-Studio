import type { CaptionStyle, Project } from '@mintdit/schema';
import type { Op, Selection } from '../store/editor.js';
import { addTitleOps } from '../timeline/add-title.js';
import type {
  CaptionPreset,
  EffectPreset,
  FilterPreset,
  TemplatePreset,
  TextPreset,
  TextStyleFields,
} from './catalog.js';
import { findCaption, findEffect, findFilter, findText } from './catalog.js';

/**
 * Turns a catalog pick into ordinary document operations. The panel never edits the timeline
 * itself: it builds ops here and the store applies them through the same path as every other edit.
 */

/** Picture clips are the grade/effect targets; text-only layers never take a picture effect. */
function pictureClips(project: Project): Array<{ trackId: string; clipId: string }> {
  const out: Array<{ trackId: string; clipId: string }> = [];
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      if (clip.assetId !== null) out.push({ trackId: track.id, clipId: clip.id });
    }
  }
  return out;
}

/**
 * The clips a picture effect or grade lands on: the selection when one exists, otherwise
 * every picture clip — the same "apply to what you are looking at" rule for both.
 */
function targets(project: Project, selection: Selection | null): Array<{ trackId: string; clipId: string }> {
  if (selection !== null) return [{ trackId: selection.trackId, clipId: selection.clipId }];
  return pictureClips(project);
}

function styleArgs(style: TextStyleFields, fontSize: number): Record<string, unknown> {
  return {
    fontFamily: style.fontFamily,
    fontSize,
    color: style.color,
    bold: style.bold ?? false,
    italic: style.italic ?? false,
    uppercase: style.uppercase ?? false,
    letterSpacing: style.letterSpacing ?? 0,
    outlineColor: style.outlineColor,
    outlineWidth: style.outlineWidth,
    shadow: style.shadow,
    shadowColor: style.shadowColor,
    box: style.box ?? false,
    boxColor: style.boxColor ?? '#000000',
    boxOpacity: style.boxOpacity ?? 1,
    boxPadding: style.boxPadding ?? 18,
    align: style.align ?? 'center',
    x: style.x ?? 0.5,
    y: style.y ?? 0.5,
    animation: style.animation,
  };
}

/** A styled title at the playhead: place it first, then dress it with one style pass. */
export function textPresetOps(project: Project, preset: TextPreset, playhead: number, value = 'Your title'): Op[] {
  const placement = addTitleOps(project, playhead);
  const fontSize = Math.round(Math.min(200, Math.max(28, project.height * preset.size)));
  return [
    ...placement.ops,
    { op: 'clip.setText', args: { clipId: placement.clipId, value, ...styleArgs(preset.style, fontSize) } },
  ];
}

/** A grade: the named look plus the tone nudges a preset layers over it. */
export function filterOps(project: Project, preset: FilterPreset, selection: Selection | null): Op[] {
  return targets(project, selection).map((target) => ({
    op: 'clip.update',
    args: {
      ...target,
      look: preset.look,
      lookStrength: preset.lookStrength,
      brightness: preset.tone.brightness ?? 0,
      contrast: preset.tone.contrast ?? 0,
      saturation: preset.tone.saturation ?? 0,
      temperature: preset.tone.temperature ?? 0,
    },
  }));
}

/** A picture effect: how the frame moves while the clip plays. */
export function effectOps(project: Project, preset: EffectPreset, selection: Selection | null): Op[] {
  return targets(project, selection).map((target) => ({
    op: 'clip.update',
    args: { ...target, motion: preset.motion, motionStrength: preset.motionStrength },
  }));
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
  return targets(project, selection).map((target) => ({ op: 'clip.update', args: { ...target, ...patch } }));
}

/** Caption style belongs to the track; create the caption track when the film has none. */
export function captionStyleOps(project: Project, preset: CaptionPreset): Op[] {
  const s = preset.style;
  const style: Partial<CaptionStyle> = {
    fontFamily: s.fontFamily,
    fontSize: 42,
    color: s.color,
    bold: s.bold ?? false,
    italic: s.italic ?? false,
    uppercase: s.uppercase ?? false,
    letterSpacing: s.letterSpacing ?? 0,
    outlineColor: s.outlineColor,
    outlineWidth: s.outlineWidth,
    shadow: s.shadow,
    shadowColor: s.shadowColor,
    box: s.box ?? false,
    boxColor: s.boxColor ?? '#000000',
    boxOpacity: s.boxOpacity ?? 1,
    boxPadding: s.boxPadding ?? 18,
    position: preset.position,
    margin: preset.margin,
  };
  const tracks = project.tracks.filter((track) => track.kind === 'caption' && !track.locked);
  if (tracks.length > 0) {
    return tracks.map((track) => ({ op: 'track.update', args: { trackId: track.id, caption: style } }));
  }
  const trackId = `trk-${preset.id}`;
  return [
    { op: 'track.add', args: { id: trackId, kind: 'caption', name: 'Captions' } },
    { op: 'track.update', args: { trackId, caption: style } },
  ];
}

/** A template dresses the whole film in one batch: grade, move, arrivals, title, captions. */
export function templateOps(project: Project, preset: TemplatePreset, playhead: number): Op[] {
  const filter = findFilter(preset.filter);
  const effect = findEffect(preset.effect);
  const text = findText(preset.text);
  const caption = findCaption(preset.caption);
  const ops: Op[] = [];
  const clips = pictureClips(project);
  for (const target of clips) {
    if (filter !== undefined) {
      ops.push({
        op: 'clip.update',
        args: {
          ...target,
          look: filter.look,
          lookStrength: filter.lookStrength,
          brightness: filter.tone.brightness ?? 0,
          contrast: filter.tone.contrast ?? 0,
          saturation: filter.tone.saturation ?? 0,
          temperature: filter.tone.temperature ?? 0,
        },
      });
    }
    if (effect !== undefined) {
      ops.push({
        op: 'clip.update',
        args: { ...target, motion: effect.motion, motionStrength: effect.motionStrength },
      });
    }
    ops.push({
      op: 'clip.update',
      args: { ...target, transition: { kind: preset.transition, duration: 0.5 } },
    });
  }
  if (text !== undefined) ops.push(...textPresetOps(project, text, playhead, preset.name));
  if (caption !== undefined) ops.push(...captionStyleOps(project, caption));
  return ops;
}

/* Favorites live per section in local storage so a rebuild never loses the star. */
const FAVORITES_KEY = 'mintdit.studio.library.favorites';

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