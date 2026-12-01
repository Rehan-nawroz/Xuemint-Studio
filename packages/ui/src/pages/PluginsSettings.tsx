import { Icon } from '../components/Icon.js';

export function PluginsSettings() {
  return (
    <section className="settings__section" aria-label="Plugins">
      <div className="settings__section-head">
        <div>
          <h2>Plugins</h2>
          <p>Browse the official catalog and install tools from public GitHub repositories.</p>
        </div>
      </div>
      <a className="settings__plugin-link" href="#/plugins">
        <span className="settings__plugin-icon" aria-hidden="true"><Icon name="puzzle" size={18} /></span>
        <span>
          <strong>Open the plugin library</strong>
          <span>Search, inspect and manage plugins in one place.</span>
        </span>
        <Icon name="chevron" size={13} />
      </a>
    </section>
  );
}
