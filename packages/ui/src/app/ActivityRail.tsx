import type { IconName } from '../components/Icon.js';
import { Icon } from '../components/Icon.js';
import { useT, type MessageKey } from '../i18n/index.js';
import type { WorkspaceSection } from './workspace.js';

/* The rail switches the left panel between the creative sections and the full workspaces. */
const VIEWS: Array<{ id: WorkspaceSection; labelKey: MessageKey; icon: IconName }> = [
  { id: 'media', labelKey: 'rail.media', icon: 'library' },
  { id: 'audio', labelKey: 'rail.audio', icon: 'music' },
  { id: 'text', labelKey: 'rail.text', icon: 'text' },
  { id: 'stickers', labelKey: 'rail.stickers', icon: 'image' },
  { id: 'effects', labelKey: 'rail.effects', icon: 'film' },
  { id: 'transitions', labelKey: 'rail.transitions', icon: 'split' },
  { id: 'filters', labelKey: 'rail.filters', icon: 'sun' },
  { id: 'captions', labelKey: 'rail.captions', icon: 'captions' },
  { id: 'templates', labelKey: 'rail.templates', icon: 'canvas' },
  { id: 'adjustments', labelKey: 'rail.adjustments', icon: 'sliders' },
];

const WORKSPACES: Array<{ id: WorkspaceSection; labelKey: MessageKey; icon: IconName }> = [
  { id: 'canvas', labelKey: 'rail.canvas', icon: 'snapshot' },
  { id: 'plugins', labelKey: 'rail.plugins', icon: 'puzzle' },
];

export function ActivityRail({
  section,
  onSelect,
  onPreferences,
}: {
  section: WorkspaceSection;
  onSelect: (section: WorkspaceSection) => void;
  onPreferences: () => void;
}) {
  const t = useT();
  const prefsLabel = t('rail.preferences');
  return (
    <nav className="activity-rail" aria-label={t('rail.aria')}>
      <div className="activity-rail__group">
        {VIEWS.map((view) => {
          const label = t(view.labelKey);
          return (
            <button
              key={view.id}
              type="button"
              className="activity-rail__button"
              aria-label={label}
              aria-pressed={section === view.id}
              title={label}
              onClick={() => onSelect(view.id)}
            >
              <Icon name={view.icon} size={17} />
              <span className="activity-rail__label">{label}</span>
            </button>
          );
        })}
      </div>
      <div className="activity-rail__group activity-rail__group--bottom">
        {WORKSPACES.map((view) => {
          const label = t(view.labelKey);
          return (
            <button
              key={view.id}
              type="button"
              className="activity-rail__button"
              aria-label={label}
              aria-pressed={section === view.id}
              title={label}
              onClick={() => onSelect(view.id)}
            >
              <Icon name={view.icon} size={17} />
              <span className="activity-rail__label">{label}</span>
            </button>
          );
        })}
        <button
          type="button"
          className="activity-rail__button"
          aria-label={prefsLabel}
          title={prefsLabel}
          onClick={onPreferences}
        >
          <Icon name="settings" size={16} />
          <span className="activity-rail__label">{prefsLabel}</span>
        </button>
      </div>
    </nav>
  );
}