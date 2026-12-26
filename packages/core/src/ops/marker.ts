import { MARKER_DEFAULT_COLOR, MARKER_NAME_MAX, MARKERS_MAX, XuemintError, newId, sortMarkers, type Marker, type Project } from '@xuemint/schema';
import { z } from 'zod';
import { defineOp } from './registry.js';

const COLOR = /^#[0-9A-Fa-f]{6}$/;

/** How a clip start (or trim edge) aligns: to any marker, or only to beat-derived ones. */
export const SnapSchema = z
  .enum(['marker', 'beat'])
  .describe(
    "Snap the time to the nearest timeline marker ('marker') or the nearest beat marker ('beat', a marker carrying a beat number from marker.fromBeats). Markers come from marker.add or marker.fromBeats.",
  );

export type SnapMode = 'marker' | 'beat';

/**
 * Nearest-marker snap. A caller who asked to snap and has no markers gets an explicit error
 * rather than a silent un-snapped edit, because the whole point was the alignment.
 */
export function snapToMarkerTimes(project: Project, time: number, snap: SnapMode | undefined): number {
  if (snap === undefined) return time;
  const targets = project.markers.filter((marker) => (snap === 'beat' ? marker.beat !== null : true));
  if (targets.length === 0) {
    throw new XuemintError(
      'INVALID_ARGS',
      snap === 'beat'
        ? 'No beat markers to snap to: derive them with marker.fromBeats (beats from audio_beats) or tag markers with a beat number.'
        : 'No markers to snap to: add them with marker.add or derive a beat grid with marker.fromBeats first.',
      { snap, markers: project.markers.length },
    );
  }
  let best = targets[0]!;
  for (const marker of targets) {
    if (Math.abs(marker.time - time) < Math.abs(best.time - time)) best = marker;
  }
  return best.time;
}

function replaceMarkers(project: Project, markers: Marker[]): Project {
  return { ...project, markers: sortMarkers(markers) };
}

function taken(project: Project, id: string): boolean {
  return project.markers.some((marker) => marker.id === id);
}

export const markerAddArgs = z
  .object({
    id: z.string().min(1).optional(),
    time: z.number().finite().nonnegative().describe('Marker time on the timeline, in seconds.'),
    name: z.string().max(MARKER_NAME_MAX).optional().describe('A short label, e.g. "snare", "drop", "scene 2".'),
    color: z.string().regex(COLOR).optional().describe("Marker colour as '#rrggbb'; defaults to the accent yellow."),
    beat: z.number().int().positive().nullable().optional().describe('1-based beat number from beat detection; null (default) marks a hand-placed cue.'),
  })
  .strict();

export type MarkerAddArgs = z.infer<typeof markerAddArgs>;

export const markerAdd = defineOp<MarkerAddArgs>({
  name: 'marker.add',
  description: 'Flag a moment on the timeline: a named, coloured marker that cuts and trims can snap to (snap "marker" or "beat" on clip.add, clip.move and clip.trim).',
  schema: markerAddArgs,
  readOnly: false,
  destructive: false,
  apply(project, args) {
    const id = args.id ?? newId('mrk');
    if (taken(project, id)) {
      throw new XuemintError('INVALID_ARGS', `Marker id ${id} is already used in this project.`, { markerId: id });
    }
    if (project.markers.length >= MARKERS_MAX) {
      throw new XuemintError('INVALID_ARGS', `This project already holds the maximum of ${MARKERS_MAX} markers.`, {
        markers: project.markers.length,
      });
    }
    const marker: Marker = { id, time: args.time, name: args.name ?? '', color: args.color ?? MARKER_DEFAULT_COLOR, beat: args.beat ?? null };
    return replaceMarkers(project, [...project.markers, marker]);
  },
});

export const markerUpdateArgs = z
  .object({
    markerId: z.string().min(1).describe('The marker to change.'),
    time: z.number().finite().nonnegative().optional().describe('New marker time, in seconds.'),
    name: z.string().max(MARKER_NAME_MAX).optional().describe('New label.'),
    color: z.string().regex(COLOR).optional().describe("New colour as '#rrggbb'."),
    beat: z.number().int().positive().nullable().optional().describe('New beat number; null turns the marker into a hand-placed cue.'),
  })
  .strict();

export type MarkerUpdateArgs = z.infer<typeof markerUpdateArgs>;

export const markerUpdate = defineOp<MarkerUpdateArgs>({
  name: 'marker.update',
  description: 'Move or rename a timeline marker, recolour it, or change its beat number.',
  schema: markerUpdateArgs,
  readOnly: false,
  destructive: false,
  apply(project, args) {
    const existing = project.markers.find((marker) => marker.id === args.markerId);
    if (existing === undefined) {
      throw new XuemintError('MARKER_NOT_FOUND', `No marker ${args.markerId} in this project.`, { markerId: args.markerId });
    }
    const updated: Marker = { ...existing };
    if (args.time !== undefined) updated.time = args.time;
    if (args.name !== undefined) updated.name = args.name;
    if (args.color !== undefined) updated.color = args.color;
    if (args.beat !== undefined) updated.beat = args.beat;
    return replaceMarkers(project, project.markers.map((marker) => (marker.id === updated.id ? updated : marker)));
  },
});

export const markerRemoveArgs = z
  .object({ markerId: z.string().min(1).describe('The marker to remove.') })
  .strict();

export type MarkerRemoveArgs = z.infer<typeof markerRemoveArgs>;

export const markerRemove = defineOp<MarkerRemoveArgs>({
  name: 'marker.remove',
  description: 'Remove one timeline marker; the clips stay where they are.',
  schema: markerRemoveArgs,
  readOnly: false,
  destructive: false,
  apply(project, args) {
    const existing = project.markers.some((marker) => marker.id === args.markerId);
    if (!existing) {
      throw new XuemintError('MARKER_NOT_FOUND', `No marker ${args.markerId} in this project.`, { markerId: args.markerId });
    }
    return replaceMarkers(project, project.markers.filter((marker) => marker.id !== args.markerId));
  },
});

export const markerClearArgs = z.object({}).strict();

export type MarkerClearArgs = z.infer<typeof markerClearArgs>;

export const markerClear = defineOp<MarkerClearArgs>({
  name: 'marker.clear',
  description: 'Remove every timeline marker; the clips stay where they are.',
  schema: markerClearArgs,
  readOnly: false,
  destructive: false,
  apply(project) {
    return replaceMarkers(project, []);
  },
});

export const markerFromBeatsArgs = z
  .object({
    beats: z
      .array(z.number().finite().nonnegative())
      .min(1)
      .max(MARKERS_MAX)
      .describe('Beat times in seconds on the timeline clock. audio_beats reports the source clock: add the music clip in point when the music starts later than 0.'),
    replace: z.boolean().optional().describe('Remove every existing marker first (default true), so re-deriving never stacks stale grids.'),
    color: z.string().regex(COLOR).optional().describe("Colour for the derived beat markers as '#rrggbb'; defaults to the accent yellow."),
  })
  .strict();

export type MarkerFromBeatsArgs = z.infer<typeof markerFromBeatsArgs>;

export const markerFromBeats = defineOp<MarkerFromBeatsArgs>({
  name: 'marker.fromBeats',
  description:
    'Lay detected beats on the timeline as one marker per beat (named "Beat 1", "Beat 2", …, each carrying its 1-based beat number) so ruler markers, the beat grid and snap "beat" all follow the music. Feed it the beats array from audio_beats.',
  schema: markerFromBeatsArgs,
  readOnly: false,
  destructive: false,
  apply(project, args) {
    const keep = args.replace === false ? project.markers : [];
    const times = [...args.beats].sort((a, b) => a - b);
    if (keep.length + times.length > MARKERS_MAX) {
      throw new XuemintError('INVALID_ARGS', `Deriving ${times.length} beat markers would exceed the maximum of ${MARKERS_MAX}.`, {
        markers: keep.length,
        beats: times.length,
      });
    }
    const derived: Marker[] = times.map((time, index) => ({
      id: newId('mrk'),
      time,
      name: `Beat ${index + 1}`,
      color: args.color ?? MARKER_DEFAULT_COLOR,
      beat: index + 1,
    }));
    return replaceMarkers(project, [...keep, ...derived]);
  },
});
