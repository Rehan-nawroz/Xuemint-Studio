import { useEffect, useState } from 'react';
import { newId, type Track } from '@xuemint/schema';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand';
import { usePlural, useT } from '../i18n/index.js';
import type { EditorState } from '../store/editor.js';
import { Icon, type IconName } from '../components/Icon.js';

const KIND_KEYS = {
  video: 'track.video',
  audio: 'track.audio',
  caption: 'track.caption',
  text: 'track.text',
} as const;

function TrackManagerRow({ track, index, store }: { track: Track; index: number; store: StoreApi<EditorState> }) {
  const t = useT();
  const plural = usePlural();
  const [name, setName] = useState(track.name);
  useEffect(() => setName(track.name), [track.name]);
  const kind = t(KIND_KEYS[track.kind]);
  const label = track.name === '' ? kind : track.name;
  const update = (field: 'locked' | 'hidden' | 'muted'): void => {
    void store.getState().apply([{ op: 'track.update', args: { trackId: track.id, [field]: !track[field] } }]);
  };
  const commitName = (): void => {
    if (name === track.name) return;
    void store.getState().apply([{ op: 'track.update', args: { trackId: track.id, name } }]);
  };
  const controls: Array<{ field: 'locked' | 'hidden' | 'muted'; icon: IconName; name: string }> = [
    { field: 'locked', icon: track.locked ? 'lock' : 'unlock', name: t('track.lock', { label }) },
    { field: 'hidden', icon: track.hidden ? 'eyeOff' : 'eye', name: t('track.hide', { label }) },
    { field: 'muted', icon: track.muted ? 'volumeOff' : 'volume', name: t('track.mute', { label }) },
  ];
  return (
    <div className="track-manager__row">
      <span className={`track-manager__kind track-manager__kind--${track.kind}`} aria-hidden="true">
        {track.kind.slice(0, 1).toUpperCase()}
      </span>
      <input
        className="track-manager__name"
        aria-label={t('track.nameAria')}
        title={t('track.rename')}
        value={name}
        placeholder={`${kind} ${index + 1}`}
        onChange={(event) => setName(event.target.value)}
        onBlur={commitName}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
      />
      <span className="track-manager__count">{plural('common.clip', track.clips.length)}</span>
      <div className="track-manager__controls">
        {controls.map((control) => (
          <button
            key={control.field}
            type="button"
            className="icon-button"
            aria-label={control.name}
            title={control.name}
            aria-pressed={track[control.field]}
            onClick={() => update(control.field)}
          >
            <Icon name={control.icon} size={12} />
          </button>
        ))}
        <button
          type="button"
          className="icon-button icon-button--danger"
          aria-label={t('track.delete', { label })}
          title={t('track.delete', { label })}
          disabled={track.locked}
          onClick={() => void store.getState().apply([{ op: 'track.remove', args: { trackId: track.id, force: true } }])}
        >
          <Icon name="trash" size={12} />
        </button>
      </div>
    </div>
  );
}

export function TrackManagerDialog({ store, onClose }: { store: StoreApi<EditorState>; onClose: () => void }) {
  const t = useT();
  const plural = usePlural();
  const project = useStore(store, (state) => state.project);
  useEffect(() => {
    const escape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [onClose]);
  if (project === null) return null;
  const add = (kind: Track['kind']): void => {
    void store.getState().apply([{ op: 'track.add', args: { id: newId('trk'), kind } }]);
  };
  return (
    <div className="scrim" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="dialog dialog--tracks" role="dialog" aria-modal="true" aria-label={t('track.managerAria')}>
        <header className="dialog__header">
          <div>
            <h2 className="dialog__title">{t('track.manager')}</h2>
            <p className="dialog__hint">{plural('track.count', project.tracks.length)}</p>
          </div>
          <button type="button" className="icon-button" aria-label={t('common.close')} onClick={onClose} autoFocus>
            <Icon name="close" />
          </button>
        </header>
        <div className="track-manager">
          {project.tracks.length === 0 ? <p className="track-manager__empty">{t('track.noneYet')}</p> : null}
          {project.tracks.map((track, index) => (
            <TrackManagerRow
              key={track.id}
              track={track}
              index={project.tracks.slice(0, index).filter((candidate) => candidate.kind === track.kind).length}
              store={store}
            />
          ))}
        </div>
        <footer className="dialog__actions track-manager__actions">
          <button type="button" className="button" aria-label={t('track.addVideo')} onClick={() => add('video')}><Icon name="plus" size={13} /> {t('track.video')}</button>
          <button type="button" className="button" aria-label={t('track.addAudio')} onClick={() => add('audio')}><Icon name="plus" size={13} /> {t('track.audio')}</button>
          <button type="button" className="button" aria-label={t('track.addCaption')} onClick={() => add('caption')}><Icon name="plus" size={13} /> {t('track.caption')}</button>
          <button type="button" className="button button--primary" onClick={onClose}>{t('common.done')}</button>
        </footer>
      </div>
    </div>
  );
}
