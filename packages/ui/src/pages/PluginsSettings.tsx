import { Icon } from '../components/Icon.js';
import { useT } from '../i18n/index.js';
import { SettingsSection } from './SettingsSection.js';

export function PluginsSettings() {
  const t = useT();
  return (
    <SettingsSection
      id="plugins"
      icon="puzzle"
      title={t('rail.plugins')}
      description={t('plugin.settingsDesc')}
    >
      <a className="settings__plugin-link" href="#/plugins">
        <span className="settings__plugin-icon" aria-hidden="true"><Icon name="puzzle" size={18} /></span>
        <span>
          <strong>{t('plugin.openLibrary')}</strong>
          <span>{t('plugin.openLibraryHint')}</span>
        </span>
        <Icon name="chevron" size={13} />
      </a>
    </SettingsSection>
  );
}
