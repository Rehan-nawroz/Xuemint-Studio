import { useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand';
import type { Clip, Track } from '@mintdit/schema';
import type { EditorState } from '../store/editor.js';
import { timelineLayout } from './model.js';
import { useClipDrag } from './useClipDrag.js';
import { ClipView } from './ClipView.js';
import { TrackHeader } from './TrackHeader.js';
import { Ruler } from './Ruler.js';

const HEADER_WIDTH = 120;
const ROW_HEIGHT = 56;
const BASE_PPS = 100;

function editable(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
}

export function Timeline({ store }: { store: StoreApi<EditorState> }) {
  const project = useStore(store, (state) => state.project);
  const selection = useStore(store, (state) => state.selection);
  const playhead = useStore(store, (state) => state.playhead);
  const zoom = useStore(store, (state) => state.zoom);
  const seek = useStore(store, (state) => state.seek);
  const [width, setWidth] = useState(900);
  const body = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const element = body.current;
    if (element === null) return;
    if (element.clientWidth > 0) setWidth(element.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const measured = entries[0]?.contentRect.width;
      if (measured !== undefined && measured > 0) setWidth(measured);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const pixelsPerSecond = BASE_PPS * zoom;
  const view = { pixelsPerSecond, scrollLeft: 0, width, headerWidth: HEADER_WIDTH, rowHeight: ROW_HEIGHT, playhead, selection };
  const trackAt = (clientY: number): Track | undefined => {
    const rect = body.current?.getBoundingClientRect();
    if (project === null || rect === undefined) return undefined;
    const index = Math.floor((clientY - rect.top) / ROW_HEIGHT);
    return project.tracks[index];
  };
  const drag = useClipDrag(project ?? ({ tracks: [], assets: [] } as never), view, store, trackAt);

  useEffect(() => {
    function onKey(event: KeyboardEvent): void {
      if (editable(event.target)) return;
      const state = store.getState();
      const current = state.project;
      if (current === null) return;
      const selected = state.selection;
      const clip = selected === null
        ? current.tracks.flatMap((track) => track.clips).find((candidate) => candidate.start <= state.playhead && state.playhead < candidate.start + candidate.duration)
        : current.tracks.flatMap((track) => track.clips).find((candidate) => candidate.id === selected.clipId);
      if (event.key === 's' && !event.metaKey && !event.ctrlKey && !event.altKey) {
        if (clip === undefined) return;
        if (state.playhead <= clip.start || state.playhead >= clip.start + clip.duration) return;
        event.preventDefault();
        void state.apply([{ op: 'clip.split', args: { clipId: clip.id, at: state.playhead } }]);
        return;
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && clip !== undefined) {
        event.preventDefault();
        void state.apply([{ op: 'clip.remove', args: { clipId: clip.id } }]);
        return;
      }
      if (event.shiftKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight') && clip !== undefined) {
        event.preventDefault();
        const frame = 1 / current.fps;
        const start = Math.max(0, clip.start + (event.key === 'ArrowRight' ? frame : -frame));
        void state.apply([{ op: 'clip.move', args: { clipId: clip.id, start } }]);
        return;
      }
      if (event.key === '+' || event.key === '=') {
        state.setZoom(state.zoom * 1.25);
      } else if (event.key === '-') {
        state.setZoom(state.zoom / 1.25);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [store]);

  if (project === null) return null;
  const layout = timelineLayout(project, view);
  const clips = new Map<string, Clip>(project.tracks.flatMap((track) => track.clips.map((clip) => [clip.id, clip] as const)));

  return (
    <div className="timeline">
      <Ruler layout={layout} headerWidth={HEADER_WIDTH} onSeek={seek} />
      <div className="timeline__body" ref={body} style={{ height: project.tracks.length * ROW_HEIGHT }}>
        {project.tracks.map((track, index) => (
          <div className="timeline__row" key={track.id} style={{ top: index * ROW_HEIGHT, height: ROW_HEIGHT }}>
            <TrackHeader track={track} index={index} store={store} />
            {layout.rows[index]!.clips.map((box) => {
              const clip = clips.get(box.clipId);
              return clip === undefined ? null : (
                <ClipView
                  key={box.clipId}
                  box={box}
                  clip={clip}
                  track={track}
                  store={store}
                  drag={drag.drag}
                  down={drag.down}
                  move={drag.move}
                  up={drag.up}
                />
              );
            })}
          </div>
        ))}
        <div className="playhead" style={{ left: layout.playheadX }} aria-hidden="true" />
      </div>
    </div>
  );
}
