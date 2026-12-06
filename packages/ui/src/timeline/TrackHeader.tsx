import type { Track } from '@xuemint/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { Icon, type IconName } from '../components/Icon.js';

export function TrackHeader({
  track,
  index,
  store,
  height = 56,
  onMenu,
}: {
  track: Track;
  index: number;
  store: StoreApi<EditorState>;
  height?: number;
  onMenu?: (x: number, y: number) => void;
}) {
  const kind = track.kind[0]!.toUpperCase() + track.kind.slice(1);
  const label = track.name === '' ? `${kind} ${index + 1}` : track.name;
  const update = (field: 'locked' | 'hidden' | 'muted'): void => {
    void store.getState().apply([{ op: 'track.update', args: { trackId: track.id, [field]: !track[field] } }]);
  };
  const openMenu = (event: { currentTarget: HTMLElement; preventDefault?: () => void }): void => {
    event.preventDefault?.();
    const rect = event.currentTarget.getBoundingClientRect();
    onMenu?.(rect.left, rect.bottom + 4);
  };
  const buttons: Array<{ field: 'locked' | 'hidden' | 'muted'; icon: IconName; name: string }> = [
    { field: 'locked', icon: track.locked ? 'lock' : 'unlock', name: `Lock ${label}` },
    { field: 'hidden', icon: track.hidden ? 'eyeOff' : 'eye', name: `Hide ${label}` },
    { field: 'muted', icon: track.muted ? 'volumeOff' : 'volume', name: `Mute ${label}` },
  ];
  return (
    <div
      className={`track-header${track.locked ? ' track-header--locked' : ''}`}
      data-height={height <= 44 ? 'compact' : height >= 76 ? 'tall' : 'standard'}
      style={{ height }}
      onContextMenu={(event) => openMenu(event)}
    >
      <span className={`track-header__kind track-header__kind--${track.kind}`} aria-hidden="true">
        {track.kind.slice(0, 1).toUpperCase()}
      </span>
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
        <button
          type="button"
          className="track-header__button track-header__button--menu"
          aria-label={`Track options for ${label}`}
          aria-haspopup="menu"
          title={`Track options for ${label}`}
          onClick={(event) => openMenu(event)}
        >
          <Icon name="dots" size={12} />
        </button>
      </div>
    </div>
  );
}
