import { useEffect, type CSSProperties } from 'react';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand';
import { durationOf } from '@mintdit/schema';
import type { EditorState } from '../store/editor.js';
import { Icon } from '../components/Icon.js';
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
  const progress = duration <= 0 ? 0 : Math.min(100, Math.max(0, (playhead / duration) * 100));

  useEffect(() => {
    if (!playing || duration <= 0) return;
    const clock = createClock({ duration, fps, onFrame: (at) => seek(at) });
    clock.seek(store.getState().playhead);
    clock.start();
    return () => clock.stop();
  }, [playing, duration, fps, seek, store]);

  return (
    <div className="transport">
      <div className="transport__row">
        <div className="transport__controls">
          <button type="button" className="transport__button" aria-label="Go to start" title="Go to start" onClick={() => seek(0)}>
            <Icon name="skipBack" size={14} />
          </button>
          <button
            type="button"
            className="transport__play"
            aria-label={playing ? 'Pause' : 'Play'}
            title={playing ? 'Pause (Space)' : 'Play (Space)'}
            disabled={duration <= 0}
            onClick={() => {
              if (!playing && playhead >= duration) seek(0);
              toggle();
            }}
          >
            <Icon name={playing ? 'pause' : 'play'} size={15} />
          </button>
          <button type="button" className="transport__button" aria-label="Go to end" title="Go to end" onClick={() => seek(duration)}>
            <Icon name="skipForward" size={14} />
          </button>
        </div>
        <div className="transport__readout">
          <span className="transport__time transport__time--current">{timecode(playhead)}</span>
          <span className="transport__of">/</span>
          <span className="transport__time">{timecode(duration)}</span>
          <span className="transport__fps">{fps} fps</span>
        </div>
      </div>
      <input
        className="transport__scrub"
        type="range"
        aria-label="Playhead"
        min={0}
        max={duration}
        step={1 / fps}
        value={Math.min(playhead, duration)}
        aria-valuetext={timecode(playhead)}
        style={{ '--scrub-progress': `${progress.toFixed(2)}%` } as CSSProperties}
        disabled={duration <= 0}
        onChange={(event) => seek(Number(event.target.value))}
      />
    </div>
  );
}
