import { durationOf, type Project } from '@mintdit/schema';

export const TIMELINE_HEADER_WIDTH = 120;
export const TIMELINE_BASE_PPS = 100;

export type TimelineView = {
  pixelsPerSecond: number;
  scrollLeft: number;
  width: number;
  headerWidth: number;
  rowHeight: number;
  playhead?: number;
  selection?: { trackId: string; clipId: string } | null;
};

export type ClipBox = {
  clipId: string;
  left: number;
  width: number;
  label: string;
  selected: boolean;
  kind: 'media' | 'text';
};

export type TrackRow = { trackId: string; top: number; height: number; clips: ClipBox[] };

export type TimelineLayout = {
  rows: TrackRow[];
  ticks: Array<{ at: number; x: number; major: boolean }>;
  playheadX: number;
  contentWidth: number;
};

function labelOf(project: Project, clipId: string, text: string | null, assetId: string | null): string {
  if (text !== null) return text;
  const asset = project.assets.find((candidate) => candidate.id === assetId);
  return asset === undefined ? clipId : (asset.path.split('/').at(-1) ?? clipId);
}

export function timelineLayout(project: Project, view: TimelineView): TimelineLayout {
  const duration = durationOf(project);
  const rows: TrackRow[] = project.tracks.map((track, index) => ({
    trackId: track.id,
    top: index * view.rowHeight,
    height: view.rowHeight,
    clips: track.clips.map((clip) => ({
      clipId: clip.id,
      left: view.headerWidth + clip.start * view.pixelsPerSecond - view.scrollLeft,
      width: Math.max(2, clip.duration * view.pixelsPerSecond),
      label: labelOf(project, clip.id, clip.text?.value ?? null, clip.assetId),
      selected: view.selection?.clipId === clip.id,
      kind: clip.text === null ? 'media' : 'text',
    })),
  }));

  const visibleSeconds = Math.max(duration, (view.width - view.headerWidth + view.scrollLeft) / view.pixelsPerSecond);
  const ticks: TimelineLayout['ticks'] = [];
  for (let at = 0; at <= Math.ceil(visibleSeconds); at += 1) {
    ticks.push({
      at,
      x: view.headerWidth + at * view.pixelsPerSecond - view.scrollLeft,
      major: at % 5 === 0,
    });
  }

  return {
    rows,
    ticks,
    playheadX: view.headerWidth + (view.playhead ?? 0) * view.pixelsPerSecond - view.scrollLeft,
    contentWidth: Math.max(view.width, view.headerWidth + duration * view.pixelsPerSecond + 80),
  };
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

export function edgesOf(project: Project, exceptClipId?: string): number[] {
  const edges = [0];
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      if (clip.id === exceptClipId) continue;
      edges.push(clip.start, clip.start + clip.duration);
    }
  }
  return edges;
}
