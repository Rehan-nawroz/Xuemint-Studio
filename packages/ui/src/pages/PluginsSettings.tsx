import type { StudioApi } from '../api/client.js';
import { PluginManager } from '../plugins/PluginManager.js';

export function PluginsSettings({ client }: { client: StudioApi }) {
  return (
    <section className="settings__section" aria-label="Plugins">
      <div className="settings__section-head">
        <div>
          <h2>Plugins</h2>
          <p>Install local actions that extend the film, the command line and connected agents.</p>
        </div>
      </div>
      <PluginManager client={client} />
    </section>
  );
}
