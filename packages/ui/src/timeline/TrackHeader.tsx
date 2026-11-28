import type { Track } from '@mintdit/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';

export function TrackHeader({
  track,
  index,
  store,
}: {
  track: Track;
  index: number;
  store: StoreApi<EditorState>;
}) {
  const label = track.name === '' ? `${track.kind} ${index + 1}` : track.name;
  const update = (field: 'locked' | 'hidden' | 'muted'): void => {
    void store.getState().apply([{ op: 'track.update', args: { trackId: track.id, [field]: !track[field] } }]);
  };
  const buttons = [
    { field: 'locked' as const, text: track.locked ? '🔒' : '🔓', name: `Lock ${label}` },
    { field: 'hidden' as const, text: track.hidden ? '🙈' : '👁', name: `Hide ${label}` },
    { field: 'muted' as const, text: track.muted ? '🔇' : '🔊', name: `Mute ${label}` },
  ];
  return (
    <div className="track-header" style={{ height: 56 }}>
      <span className="track-header__name" title={label}>
        {label}
      </span>
      <div className="track-header__buttons">
        {buttons.map((button) => (
          <button
            key={button.field}
            type="button"
            className="track-header__button"
            aria-label={button.name}
            aria-pressed={track[button.field]}
            onClick={() => update(button.field)}
          >
            {button.text}
          </button>
        ))}
      </div>
    </div>
  );
}
