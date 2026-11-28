import type { Track } from '@mintdit/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { Icon, type IconName } from '../components/Icon.js';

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
  const buttons: Array<{ field: 'locked' | 'hidden' | 'muted'; icon: IconName; name: string }> = [
    { field: 'locked', icon: track.locked ? 'lock' : 'unlock', name: `Lock ${label}` },
    { field: 'hidden', icon: track.hidden ? 'eyeOff' : 'eye', name: `Hide ${label}` },
    { field: 'muted', icon: track.muted ? 'volumeOff' : 'volume', name: `Mute ${label}` },
  ];
  return (
    <div className="track-header" style={{ height: 56 }}>
      <span className="track-header__kind" aria-hidden="true">{track.kind.slice(0, 1).toUpperCase()}</span>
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
            title={button.name}
            aria-pressed={track[button.field]}
            onClick={() => update(button.field)}
          >
            <Icon name={button.icon} size={12} />
          </button>
        ))}
      </div>
    </div>
  );
}
