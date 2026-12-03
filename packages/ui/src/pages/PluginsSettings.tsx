import { Icon } from '../components/Icon.js';
import { SettingsSection } from './SettingsSection.js';

export function PluginsSettings() {
  return (
    <SettingsSection
      id="plugins"
      icon="puzzle"
      title="Plugins"
      description="Browse the official catalog and install tools from public GitHub repositories."
    >
      <a className="settings__plugin-link" href="#/plugins">
        <span className="settings__plugin-icon" aria-hidden="true"><Icon name="puzzle" size={18} /></span>
        <span>
          <strong>Open the plugin library</strong>
          <span>Search, inspect and manage plugins in one place.</span>
        </span>
        <Icon name="chevron" size={13} />
      </a>
    </SettingsSection>
  );
}
