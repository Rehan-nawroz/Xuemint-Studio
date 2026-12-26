import { z } from 'zod';

const COLOR = /^#[0-9A-Fa-f]{6}$/;

/** Markers default to the accent yellow so a hand-placed flag reads against any footage. */
export const MARKER_DEFAULT_COLOR = '#F9AB00';

export const MARKER_NAME_MAX = 100;

/** A timeline keeps a bounded marker list so one derived beat grid cannot bloat the document. */
export const MARKERS_MAX = 2000;

/**
 * A marker is a flagged moment on the timeline: a hand-placed cue (`beat: null`) or a point
 * derived from beat detection (`beat` counts beats from 1 in marker order). Markers carry no
 * media; they are alignment targets for cuts and trims.
 */
export const MarkerSchema = z
  .object({
    id: z.string().min(1),
    time: z.number().finite().nonnegative(),
    name: z.string().max(MARKER_NAME_MAX).default(''),
    color: z.string().regex(COLOR).default(MARKER_DEFAULT_COLOR),
    /** 1-based beat number when the marker came from beat detection; null for a hand-placed one. */
    beat: z.number().int().positive().nullable().default(null),
  })
  .strict();

export type Marker = z.infer<typeof MarkerSchema>;

export const MARKERS_NONE: Marker[] = [];

/** Markers read best in time order; ops and the ruler both rely on it. */
export function sortMarkers(markers: Marker[]): Marker[] {
  return [...markers].sort((a, b) => a.time - b.time || a.id.localeCompare(b.id));
}
