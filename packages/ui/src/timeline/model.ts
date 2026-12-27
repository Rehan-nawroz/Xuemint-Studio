import { compDuration, durationOf, findComp, matteSourceIds, parentIdsOf, type Marker, type Project } from '@xuemint/schema';

export const TIMELINE_HEADER_WIDTH = 176;
export const TIMELINE_BASE_PPS = 100;

export type TimelineView = {
  pixelsPerSecond: number;
  scrollLeft: number;
  width: number;
  headerWidth: number;
  rowHeight: number;
  playhead?: number;
  selection?: { trackId: string; clipId: string } | null;
  /** When set, the layout shows this composition's tracks instead of the root timeline. */
  compId?: string | null;
};

export type ClipBox = {
  clipId: string;
  left: number;
  width: number;
  label: string;
  selected: boolean;
  kind: 'media' | 'text';
  /** An adjustment layer has no media of its own and filters the layers beneath it. */
  adjustment: boolean;
  /** A composition clip plays a reusable nested timeline. */
  comp: boolean;
  /** The clip is masked by a track matte layer. */
  matte: boolean;
  /** The clip is used as a matte layer by another clip and is hidden from the picture. */
  matteSource: boolean;
  /** A null object: an invisible controller layer whose transform drives its children. */
  nullObject: boolean;
  /** The clip inherits a parent's transform. */
  parent: boolean;
  /** The clip is used as a parent by another clip. */
  parentSource: boolean;
  /** The layer group the clip belongs to, or null when it stands alone. */
  group: string | null;
  /** A property link drives this clip. */
  link: boolean;
  /** A property link reads this clip. */
  linkSource: boolean;
  compName?: string;
  groupName?: string;
  /* Clips that share time on one track sit in separate lanes, stacked inside the row. */
  lane: number;
  top: number;
  height: number;
};

export type TrackRow = { trackId: string; top: number; height: number; lanes: number; clips: ClipBox[] };

/** Vertical padding above and below the lanes inside one track row, and the gap between lanes. */
export const ROW_PADDING = 6;
export const LANE_GAP = 2;
const LANE_EPSILON = 1e-6;

export type TimelineLayout = {
  rows: TrackRow[];
  ticks: Array<{ at: number; x: number; major: boolean; label: boolean }>;
  /** Ruler flags: one per marker, in time order, at their pixel positions. */
  markers: Array<Marker & { x: number }>;
  /** Beat-marker positions and colours, for the grid lines drawn through the tracks. */
  beatGrid: Array<{ time: number; color: string }>;
  playheadX: number;
  contentWidth: number;
  pixelsPerSecond: number;
};

/** Ticks and labels need room, so both their spacings follow the zoom. */
const TICK_ROOM = 16;
const LABEL_ROOM = 58;
const TICK_STEPS = [0.25, 0.5, 1, 5, 10, 30, 60, 120, 300, 600];
const LABEL_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600];

function stepFor(steps: number[], room: number, pixelsPerSecond: number): number {
  for (const step of steps) {
    if (step * pixelsPerSecond >= room) return step;
  }
  return steps[steps.length - 1]!;
}

function labelOf(project: Project, clipId: string, text: string | null, assetId: string | null, compId: string | null): string {
  if (text !== null) return text;
  if (compId != null) return findComp(project, compId)?.name ?? compId;
  const asset = project.assets.find((candidate) => candidate.id === assetId);
  return asset === undefined ? clipId : (asset.path.split('/').at(-1) ?? clipId);
}

/** Greedy interval colouring: touching clips share a lane, overlapping ones stack. */
function assignLanes(clips: Project['tracks'][number]['clips']): Map<string, number> {
  const order = clips
    .map((clip, index) => ({ clip, index }))
    .sort((a, b) => a.clip.start - b.clip.start || a.index - b.index);
  const laneEnds: number[] = [];
  const lanes = new Map<string, number>();
  for (const { clip } of order) {
    let lane = laneEnds.findIndex((end) => end <= clip.start + LANE_EPSILON);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(clip.start + clip.duration);
    } else {
      laneEnds[lane] = clip.start + clip.duration;
    }
    lanes.set(clip.id, lane);
  }
  return lanes;
}

function laneBox(lane: number, laneCount: number, rowHeight: number): { top: number; height: number } {
  const inner = Math.max(0, rowHeight - 2 * ROW_PADDING);
  if (laneCount <= 1) return { top: ROW_PADDING, height: inner };
  const height = Math.max(2, (inner - (laneCount - 1) * LANE_GAP) / laneCount);
  return { top: ROW_PADDING + lane * (height + LANE_GAP), height };
}

export function timelineLayout(project: Project, view: TimelineView): TimelineLayout {
  const comp = view.compId == null ? undefined : (project.compositions ?? []).find((candidate) => candidate.id === view.compId);
  const tracks = comp === undefined ? project.tracks : comp.tracks;
  const duration = comp === undefined ? durationOf(project) : compDuration(comp);
  const matteSources = matteSourceIds(tracks);
  const parentSources = parentIdsOf(tracks);
  const groups = comp === undefined ? (project.groups ?? []) : [];
  const collapsedGroups = new Set(groups.filter((group) => group.collapsed).map((group) => group.id));
  const groupNames = new Map(groups.map((group) => [group.id, group.name] as const));
  const linkTargets = new Set<string>();
  const linkSources = new Set<string>();
  for (const link of project.links ?? []) {
    if (link.target.kind === 'clip') linkTargets.add(link.target.clipId);
    if (link.source.kind === 'clip' || link.source.kind === 'audio') linkSources.add(link.source.clipId);
  }
  const rows: TrackRow[] = tracks.map((track, index) => {
    /* A collapsed group hides its member clips in the timeline; the film is unchanged. */
    const visibleClips =
      collapsedGroups.size === 0
        ? track.clips
        : track.clips.filter((clip) => clip.groupId === null || !collapsedGroups.has(clip.groupId));
    const lanes = assignLanes(visibleClips);
    const count = lanes.size === 0 ? 1 : Math.max(...lanes.values()) + 1;
    return {
      trackId: track.id,
      top: index * view.rowHeight,
      height: view.rowHeight,
      lanes: count,
      clips: visibleClips.map((clip) => {
        const lane = lanes.get(clip.id) ?? 0;
        const box = laneBox(lane, count, view.rowHeight);
        return {
          clipId: clip.id,
          left: view.headerWidth + clip.start * view.pixelsPerSecond - view.scrollLeft,
          width: Math.max(2, clip.duration * view.pixelsPerSecond),
          label: labelOf(project, clip.id, clip.text?.value ?? null, clip.assetId, clip.compId ?? null),
          selected: view.selection?.clipId === clip.id,
          kind: clip.text === null ? 'media' : 'text',
          adjustment: clip.adjustment,
          comp: clip.compId != null,
          matte: clip.matte != null,
          matteSource: matteSources.has(clip.id),
          nullObject: clip.nullObject,
          parent: clip.parentId != null,
          parentSource: parentSources.has(clip.id),
          group: clip.groupId,
          link: linkTargets.has(clip.id),
          linkSource: linkSources.has(clip.id),
          ...(clip.compId == null ? {} : { compName: findComp(project, clip.compId)?.name ?? clip.compId }),
          ...(clip.groupId === null ? {} : { groupName: groupNames.get(clip.groupId) ?? clip.groupId }),
          lane,
          top: box.top,
          height: box.height,
        };
      }),
    };
  });

  const visibleSeconds = Math.max(duration, (view.width - view.headerWidth + view.scrollLeft) / view.pixelsPerSecond);
  const tickStep = stepFor(TICK_STEPS, TICK_ROOM, view.pixelsPerSecond);
  const every =
    LABEL_STEPS.find((step) => step % tickStep === 0 && step * view.pixelsPerSecond >= LABEL_ROOM) ??
    Math.ceil(LABEL_ROOM / view.pixelsPerSecond / tickStep) * tickStep;
  const ticks: TimelineLayout['ticks'] = [];
  for (let at = 0; at <= Math.ceil(visibleSeconds); at += tickStep) {
    ticks.push({
      at,
      x: view.headerWidth + at * view.pixelsPerSecond - view.scrollLeft,
      major: at % 5 === 0,
      label: at % every === 0,
    });
  }

  return {
    rows,
    ticks,
    markers: (comp === undefined ? project.markers : []).map((marker) => ({
      ...marker,
      x: view.headerWidth + marker.time * view.pixelsPerSecond - view.scrollLeft,
    })),
    beatGrid: (comp === undefined ? project.markers : [])
      .filter((marker) => marker.beat !== null)
      .map((marker) => ({ time: marker.time, color: marker.color })),
    playheadX: view.headerWidth + (view.playhead ?? 0) * view.pixelsPerSecond - view.scrollLeft,
    contentWidth: Math.max(view.width, view.headerWidth + duration * view.pixelsPerSecond + 80),
    pixelsPerSecond: view.pixelsPerSecond,
  };
}

/** Marker times the timeline can snap drag edits to, in time order. */
export function markerTimes(project: Project): number[] {
  return project.markers.map((marker) => marker.time);
}

/** The zoom that fits the whole project inside the visible timeline body. */
export function fitTimelineZoom(duration: number, viewportWidth: number): number {
  if (duration <= 0 || viewportWidth <= 0) return 1;
  const usable = viewportWidth - TIMELINE_HEADER_WIDTH - 24;
  const zoom = usable / (duration * TIMELINE_BASE_PPS);
  return Math.min(8, Math.max(0.1, Number(zoom.toFixed(4))));
}

/** A start time snaps when the nearest edge is within the pointer's threshold. */
export function snap(at: number, targets: number[], thresholdPx: number, pixelsPerSecond: number): number {
  let best = at;
  let distance = thresholdPx / pixelsPerSecond;
  for (const target of targets) {
    const gap = Math.abs(target - at);
    if (gap <= distance) {
      best = target;
      distance = gap;
    }
  }
  return best;
}

export function edgesOf(project: Project, exceptClipId?: string, compId: string | null = null): number[] {
  const edges = [0];
  const comp = compId === null ? undefined : (project.compositions ?? []).find((candidate) => candidate.id === compId);
  for (const track of comp === undefined ? project.tracks : comp.tracks) {
    for (const clip of track.clips) {
      if (clip.id === exceptClipId) continue;
      edges.push(clip.start, clip.start + clip.duration);
    }
  }
  return edges;
}
