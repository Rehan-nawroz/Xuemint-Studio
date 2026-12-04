import type { IconName } from '../components/Icon.js';
import { Icon } from '../components/Icon.js';
import type { WorkspaceSection } from './workspace.js';

/* The rail switches the left panel between the creative sections and the full workspaces. */
const VIEWS: Array<{ id: WorkspaceSection; label: string; icon: IconName }> = [
  { id: 'media', label: 'Media', icon: 'library' },
  { id: 'audio', label: 'Audio', icon: 'music' },
  { id: 'text', label: 'Text', icon: 'text' },
  { id: 'stickers', label: 'Stickers', icon: 'image' },
  { id: 'effects', label: 'Effects', icon: 'spark' },
  { id: 'filters', label: 'Filters', icon: 'sun' },
  { id: 'captions', label: 'Captions', icon: 'captions' },
  { id: 'templates', label: 'Templates', icon: 'canvas' },
  { id: 'adjustments', label: 'Adjustments', icon: 'sliders' },
];

const WORKSPACES: Array<{ id: WorkspaceSection; label: string; icon: IconName }> = [
  { id: 'canvas', label: 'Canvas', icon: 'snapshot' },
  { id: 'plugins', label: 'Plugins', icon: 'puzzle' },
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
  return (
    <nav className="activity-rail" aria-label="Editor workspaces">
      <div className="activity-rail__group">
        {VIEWS.map((view) => (
          <button
            key={view.id}
            type="button"
            className="activity-rail__button"
            aria-label={view.label}
            aria-pressed={section === view.id}
            title={view.label}
            onClick={() => onSelect(view.id)}
          >
            <Icon name={view.icon} size={18} />
          </button>
        ))}
      </div>
      <div className="activity-rail__group activity-rail__group--bottom">
        {WORKSPACES.map((view) => (
          <button
            key={view.id}
            type="button"
            className="activity-rail__button"
            aria-label={view.label}
            aria-pressed={section === view.id}
            title={view.label}
            onClick={() => onSelect(view.id)}
          >
            <Icon name={view.icon} size={18} />
          </button>
        ))}
        <button
          type="button"
          className="activity-rail__button"
          aria-label="Preferences"
          title="Preferences"
          onClick={onPreferences}
        >
          <Icon name="settings" size={17} />
        </button>
      </div>
    </nav>
  );
}