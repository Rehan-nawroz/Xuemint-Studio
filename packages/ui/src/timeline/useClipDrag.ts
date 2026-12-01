import { useState, type PointerEvent } from 'react';
import { snapToFrame, type Clip, type Project, type Track } from '@mintdit/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { edgesOf, snap, type TimelineView } from './model.js';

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

export function useClipDrag(project: Project, view: TimelineView, store: StoreApi<EditorState>, rowAt?: (clientY: number) => Track | undefined) {
  const [drag, setDrag] = useState<DragState | null>(null);

  function down(event: PointerEvent, clip: Clip, track: Track, mode: DragMode = 'move'): void {
    if (track.locked) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    store.getState().select(track.id, clip.id);
    setDrag({ clipId: clip.id, trackId: track.id, mode, startX: event.clientX, startY: event.clientY, startAt: clip.start, startDuration: clip.duration, dx: 0, dy: 0 });
  }

  function move(event: PointerEvent): void {
    setDrag((current) => {
      if (current === null) return current;
      const target = rowAt?.(event.clientY);
      const source = project.tracks.find((track) => track.id === current.trackId);
      const compatible =
        current.mode === 'move' &&
        target !== undefined &&
        !target.locked &&
        target.id !== current.trackId &&
        target.kind === source?.kind;
      return {
        ...current,
        dx: event.clientX - current.startX,
        dy: event.clientY - current.startY,
        toTrackId: compatible ? target.id : undefined,
      };
    });
  }

  function up(): void {
    if (drag === null) return;
    const current = drag;
    setDrag(null);
    const playhead = store.getState().playhead;
    if (current.mode === 'move') {
      if (current.toTrackId === undefined && Math.abs(current.dx) < 4) return;
      const delta = Math.abs(current.dx) < 4 ? 0 : current.dx / view.pixelsPerSecond;
      const start = snapToFrame(
        snap(Math.max(0, current.startAt + delta), [...edgesOf(project, current.clipId), playhead], 8, view.pixelsPerSecond),
        project.fps,
      );
      const args: Record<string, unknown> = { clipId: current.clipId, start };
      if (current.toTrackId !== undefined) args.toTrackId = current.toTrackId;
      void store.getState().apply([{ op: 'clip.move', args }]);
      return;
    }
    if (Math.abs(current.dx) < 4) return;
    const delta = current.dx / view.pixelsPerSecond;
    if (current.mode === 'end') {
      const end = snapToFrame(current.startAt + current.startDuration + delta, project.fps);
      const duration = Math.max(1 / project.fps, end - current.startAt);
      void store.getState().apply([{ op: 'clip.trim', args: { clipId: current.clipId, duration } }]);
      return;
    }
    const start = snapToFrame(Math.max(0, current.startAt + delta), project.fps);
    const duration = Math.max(1 / project.fps, current.startDuration - (start - current.startAt));
    void store.getState().apply([
      { op: 'clip.trim', args: { clipId: current.clipId, start, duration } },
    ]);
  }

  return { drag, down, move, up };
}