import { useEffect, type CSSProperties } from 'react';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand';
import { durationOf } from '@xuemint/schema';
import type { EditorState } from '../store/editor.js';
import { Icon } from '../components/Icon.js';
import { useT } from '../i18n/index.js';
import { createClock } from './clock.js';
import { formatTimecode } from './timecode.js';

export function Transport({
  store,
  onFullscreen,
}: {
  store: StoreApi<EditorState>;
  onFullscreen?: () => void;
}) {
  const project = useStore(store, (state) => state.project);
  const playhead = useStore(store, (state) => state.playhead);
  const playing = useStore(store, (state) => state.playing);
  const seek = useStore(store, (state) => state.seek);
  const toggle = useStore(store, (state) => state.toggle);
  const stop = useStore(store, (state) => state.stop);
  const t = useT();
  const duration = project === null ? 0 : durationOf(project);
  const fps = project?.fps ?? 30;
  const progress = duration <= 0 ? 0 : Math.min(100, Math.max(0, (playhead / duration) * 100));
  const step = 1 / fps;

  useEffect(() => {
    if (!playing || duration <= 0) return;
    /* The clock stops itself at the end; without stop() the button would stay on pause forever. */
    const clock = createClock({ duration, fps, onFrame: (at) => seek(at), onEnd: () => stop() });
    clock.seek(store.getState().playhead);
    clock.start();
    return () => clock.stop();
  }, [playing, duration, fps, seek, stop, store]);

  function jump(delta: number): void {
    seek(Math.min(duration, Math.max(0, playhead + delta)));
  }

  return (
    <div className="transport" data-automation-id="transport">
      <div className="transport__scrub-row">
        <span className="transport__time transport__time--current" aria-label={t('transport.currentTime')}>
          {formatTimecode(playhead, fps)}
        </span>
        <input
          className="transport__scrub"
          type="range"
          aria-label={t('transport.playhead')}
          min={0}
          max={Math.max(duration, step)}
          step={step}
          value={Math.min(playhead, Math.max(duration, step))}
          aria-valuetext={formatTimecode(playhead, fps)}
          style={{ '--scrub-progress': `${progress.toFixed(2)}%` } as CSSProperties}
          disabled={duration <= 0}
          onChange={(event) => seek(Number(event.target.value))}
        />
        <span className="transport__time transport__time--total" aria-label={t('transport.totalTime')}>
          {formatTimecode(duration, fps)}
        </span>
      </div>
      <div className="transport__row">
        <div className="transport__controls">
          <button type="button" className="transport__button" aria-label={t('transport.goToStart')} title={t('transport.goToStart')} onClick={() => seek(0)}>
            <Icon name="skipBack" size={14} />
          </button>
          <button type="button" className="transport__button transport__button--prev" aria-label={t('menu.prevFrame')} title={t('transport.prevFrameTitle')} onClick={() => jump(-step)}>
            <Icon name="chevron" size={14} />
          </button>
          <button
            type="button"
            className="transport__play"
            data-automation-id="transport-play"
            aria-label={playing ? t('menu.pause') : t('menu.play')}
            title={playing ? t('transport.pauseTitle') : t('transport.playTitle')}
            disabled={duration <= 0}
            onClick={() => {
              if (!playing && playhead >= duration) seek(0);
              toggle();
            }}
          >
            <Icon name={playing ? 'pause' : 'play'} size={15} />
          </button>
          <button type="button" className="transport__button transport__button--next" aria-label={t('menu.nextFrame')} title={t('transport.nextFrameTitle')} onClick={() => jump(step)}>
            <Icon name="chevron" size={14} />
          </button>
          <button type="button" className="transport__button" aria-label={t('transport.goToEnd')} title={t('transport.goToEnd')} onClick={() => seek(duration)}>
            <Icon name="skipForward" size={14} />
          </button>
        </div>
        <span className="transport__fps" title={t('transport.fpsTitle')}>{t('common.fps', { fps })}</span>
        <div className="transport__right">
          <span className="transport__fit">{t('common.fit')}</span>
          <button
            type="button"
            className="transport__button"
            aria-label={t('transport.fullscreenAria')}
            title={t('transport.fullscreenTitle')}
            disabled={onFullscreen === undefined}
            onClick={onFullscreen}
          >
            <Icon name="fullscreen" size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}
