import { Icon } from '../components/Icon.js';
import { useT } from '../i18n/index.js';

/** Shortcut from Settings to the plugin library. */
export function PluginsSettings() {
  const t = useT();
  return (
    <a className="settings-plugin-link" href="#/plugins">
      <span className="settings-plugin-link__icon" aria-hidden="true"><Icon name="puzzle" size={18} /></span>
      <span className="settings-plugin-link__copy">
        <strong>{t('plugin.openLibrary')}</strong>
        <span>{t('plugin.openLibraryHint')}</span>
      </span>
      <Icon name="chevron" size={13} />
    </a>
  );
}
