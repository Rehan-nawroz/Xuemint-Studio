import { useEffect, useState } from 'react';
import { newId, type Track } from '@mintdit/schema';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { Icon, type IconName } from '../components/Icon.js';

function TrackManagerRow({ track, index, store }: { track: Track; index: number; store: StoreApi<EditorState> }) {
  const [name, setName] = useState(track.name);
  useEffect(() => setName(track.name), [track.name]);
  const kind = track.kind[0]!.toUpperCase() + track.kind.slice(1);
  const label = track.name === '' ? `${kind} track` : track.name;
  const update = (field: 'locked' | 'hidden' | 'muted'): void => {
    void store.getState().apply([{ op: 'track.update', args: { trackId: track.id, [field]: !track[field] } }]);
  };
  const commitName = (): void => {
    if (name === track.name) return;
    void store.getState().apply([{ op: 'track.update', args: { trackId: track.id, name } }]);
  };
  const controls: Array<{ field: 'locked' | 'hidden' | 'muted'; icon: IconName; name: string }> = [
    { field: 'locked', icon: track.locked ? 'lock' : 'unlock', name: `Lock ${label}` },
    { field: 'hidden', icon: track.hidden ? 'eyeOff' : 'eye', name: `Hide ${label}` },
    { field: 'muted', icon: track.muted ? 'volumeOff' : 'volume', name: `Mute ${label}` },
  ];
  return (
    <div className="track-manager__row">
      <span className={`track-manager__kind track-manager__kind--${track.kind}`} aria-hidden="true">
        {track.kind.slice(0, 1).toUpperCase()}
      </span>
      <input
        className="track-manager__name"
        aria-label="Track name"
        title="Rename track"
        value={name}
        placeholder={`${kind} ${index + 1}`}
        onChange={(event) => setName(event.target.value)}
        onBlur={commitName}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
      />
      <span className="track-manager__count">{track.clips.length} clip{track.clips.length === 1 ? '' : 's'}</span>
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
          aria-label={`Delete ${label}`}
          title={`Delete ${label}`}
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
      <div className="dialog dialog--tracks" role="dialog" aria-modal="true" aria-label="Track manager">
        <header className="dialog__header">
          <div>
            <h2 className="dialog__title">Track manager</h2>
            <p className="dialog__hint">{project.tracks.length} track{project.tracks.length === 1 ? '' : 's'} in this film</p>
          </div>
          <button type="button" className="icon-button" aria-label="Close" onClick={onClose} autoFocus>
            <Icon name="close" />
          </button>
        </header>
        <div className="track-manager">
          {project.tracks.length === 0 ? <p className="track-manager__empty">This film has no tracks yet.</p> : null}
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
          <button type="button" className="button" aria-label="Add video track" onClick={() => add('video')}><Icon name="plus" size={13} /> Video</button>
          <button type="button" className="button" aria-label="Add audio track" onClick={() => add('audio')}><Icon name="plus" size={13} /> Audio</button>
          <button type="button" className="button" aria-label="Add caption track" onClick={() => add('caption')}><Icon name="plus" size={13} /> Caption</button>
          <button type="button" className="button button--primary" onClick={onClose}>Done</button>
        </footer>
      </div>
    </div>
  );
}
