import { useRef, useState, type PointerEvent } from 'react';
import { snapToFrame, type Clip, type Project, type Track } from '@xuemint/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { edgesOf, markerTimes, snap, type TimelineView } from './model.js';

export type DragMode = 'move' | 'start' | 'end';
export type DragState = {
  clipId: string;
  trackId: string;
  mode: DragMode;
  startX: number;
  startY: number;
  startAt: number;
  startDuration: number;
  dx: number;
  dy: number;
  toTrackId?: string;
};

const DRAG_THRESHOLD = 4;

export function useClipDrag(project: Project, view: TimelineView, store: StoreApi<EditorState>, rowAt?: (clientY: number) => Track | undefined) {
  const [drag, setDrag] = useState<DragState | null>(null);
  // Pointer events can arrive faster than React renders. Keep the live drag in a
  // ref so `up` always commits the newest position instead of a stale render.
  const active = useRef<DragState | null>(null);

  function commit(next: DragState | null): void {
    active.current = next;
    setDrag(next);
  }

  function down(event: PointerEvent, clip: Clip, track: Track, mode: DragMode = 'move'): void {
    if (track.locked) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    store.getState().select(track.id, clip.id);
    commit({
      clipId: clip.id,
      trackId: track.id,
      mode,
      startX: event.clientX,
      startY: event.clientY,
      startAt: clip.start,
      startDuration: clip.duration,
      dx: 0,
      dy: 0,
    });
  }

  function move(event: PointerEvent): void {
    const current = active.current;
    if (current === null) return;
    const dx = event.clientX - current.startX;
    const dy = event.clientY - current.startY;
    const target = rowAt?.(event.clientY);
    const source = project.tracks.find((track) => track.id === current.trackId);
    const compatible =
      current.mode === 'move' &&
      target !== undefined &&
      !target.locked &&
      target.id !== current.trackId &&
      target.kind === source?.kind;
    const toTrackId = compatible ? target.id : undefined;
    if (dx === current.dx && dy === current.dy && toTrackId === current.toTrackId) return;
    commit({ ...current, dx, dy, toTrackId });
  }

  function up(): void {
    const current = active.current;
    if (current === null) return;
    commit(null);
    const state = store.getState();
    const playhead = state.playhead;
    /* Marker snapping replaces frame snapping: a beat rarely lands on a frame edge. */
    const snapTargets = (): number[] => {
      const edges = [...edgesOf(project, current.clipId), playhead];
      return state.snapMarkers ? [...edges, ...markerTimes(project)] : edges;
    };
    const quantize = (at: number): number => (state.snapMarkers ? at : snapToFrame(at, project.fps));
    if (current.mode === 'move') {
      if (current.toTrackId === undefined && Math.abs(current.dx) < DRAG_THRESHOLD) return;
      const delta = Math.abs(current.dx) < DRAG_THRESHOLD ? 0 : current.dx / view.pixelsPerSecond;
      const start = quantize(snap(Math.max(0, current.startAt + delta), snapTargets(), 8, view.pixelsPerSecond));
      const args: Record<string, unknown> = { clipId: current.clipId, start };
      if (current.toTrackId !== undefined) args.toTrackId = current.toTrackId;
      void store.getState().apply([{ op: 'clip.move', args }]);
      return;
    }
    if (Math.abs(current.dx) < DRAG_THRESHOLD) return;
    const delta = current.dx / view.pixelsPerSecond;
    if (current.mode === 'end') {
      const rawEnd = current.startAt + current.startDuration + delta;
      const end = state.snapMarkers ? snap(rawEnd, markerTimes(project), 8, view.pixelsPerSecond) : snapToFrame(rawEnd, project.fps);
      const duration = Math.max(1 / project.fps, end - current.startAt);
      void store.getState().apply([{ op: 'clip.trim', args: { clipId: current.clipId, duration } }]);
      return;
    }
    const start = quantize(snap(Math.max(0, current.startAt + delta), snapTargets(), 8, view.pixelsPerSecond));
    const duration = Math.max(1 / project.fps, current.startDuration - (start - current.startAt));
    void store.getState().apply([
      { op: 'clip.trim', args: { clipId: current.clipId, start, duration } },
    ]);
  }

  return { drag, down, move, up };
}
