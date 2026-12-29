import type { Track } from '@xuemint/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { Icon, type IconName } from '../components/Icon.js';
import { useT, type MessageKey } from '../i18n/index.js';

const KIND_KEY: Record<Track['kind'], MessageKey> = { video: 'track.video', audio: 'track.audio', caption: 'track.text' };
const KIND_ICON: Record<Track['kind'], IconName> = { video: 'film', audio: 'music', caption: 'captions' };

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
  const t = useT();
  const kind = t(KIND_KEY[track.kind]);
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
    { field: 'locked', icon: track.locked ? 'lock' : 'unlock', name: t('track.lock', { label }) },
    { field: 'hidden', icon: track.hidden ? 'eyeOff' : 'eye', name: t('track.hide', { label }) },
  ];
  // A caption track carries no sound, so muting it would be a dead control.
  if (track.kind !== 'caption') {
    buttons.push({ field: 'muted', icon: track.muted ? 'volumeOff' : 'volume', name: t('track.mute', { label }) });
  }
  return (
    <div
      className={`track-header${track.locked ? ' track-header--locked' : ''}`}
      data-automation-id={`timeline.track.${track.id}`}
      data-height={height <= 44 ? 'compact' : height >= 76 ? 'tall' : 'standard'}
      style={{ height }}
      onContextMenu={(event) => openMenu(event)}
    >
      <span className="track-header__name" title={label}>
        {label}
      </span>
      <div className="track-header__icons">
        <span className={`track-header__kind track-header__kind--${track.kind}`} aria-hidden="true">
          <Icon name={KIND_ICON[track.kind]} size={13} />
        </span>
        {buttons.map((button) => (
          <button
            key={button.field}
            type="button"
            className="track-header__button"
            data-automation-id={`timeline.track.${track.id}.${button.field}`}
            aria-label={button.name}
            title={button.name}
            aria-pressed={track[button.field]}
            onClick={() => update(button.field)}
          >
            <Icon name={button.icon} size={13} />
          </button>
        ))}
        <button
          type="button"
          className="track-header__button track-header__button--menu"
          data-automation-id={`timeline.track.${track.id}.menu`}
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
