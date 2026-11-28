import { useEffect } from 'react';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand';
import { durationOf } from '@mintdit/schema';
import type { EditorState } from '../store/editor.js';
import { createClock } from './clock.js';

function timecode(seconds: number): string {
  const safe = Math.max(0, seconds);
  return `${Math.floor(safe / 60)}:${(safe % 60).toFixed(1).padStart(4, '0')}`;
}

export function Transport({ store }: { store: StoreApi<EditorState> }) {
  const project = useStore(store, (state) => state.project);
  const playhead = useStore(store, (state) => state.playhead);
  const playing = useStore(store, (state) => state.playing);
  const seek = useStore(store, (state) => state.seek);
  const toggle = useStore(store, (state) => state.toggle);
  const duration = project === null ? 0 : durationOf(project);
  const fps = project?.fps ?? 30;

  useEffect(() => {
    if (!playing || duration <= 0) return;
    const clock = createClock({ duration, fps, onFrame: (at) => seek(at) });
    clock.seek(store.getState().playhead);
    clock.start();
    return () => clock.stop();
  }, [playing, duration, fps, seek, store]);

  return (
    <div className="transport">
      <button
        type="button"
        className="transport__play"
        aria-label={playing ? 'Pause' : 'Play'}
        disabled={duration <= 0}
        onClick={() => {
          if (!playing && playhead >= duration) seek(0);
          toggle();
        }}
      >
        {playing ? '❚❚' : '▶'}
      </button>
      <span className="transport__time">{timecode(playhead)}</span>
      <input
        className="transport__scrub"
        type="range"
        aria-label="Playhead"
        min={0}
        max={duration}
        step={1 / fps}
        value={Math.min(playhead, duration)}
        onChange={(event) => seek(Number(event.target.value))}
      />
      <span className="transport__time">{timecode(duration)}</span>
    </div>
  );
}
