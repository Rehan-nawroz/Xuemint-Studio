import type { StudioApi } from '../api/client.js';
import { PluginManager } from './PluginManager.js';

export function PluginsPanel({ client, dir }: { client: StudioApi; dir: string }) {
  return (
    <div className="plugins-panel">
      <header className="plugins-panel__head">
        <p className="plugins-panel__eyebrow">Workspace</p>
        <h2>Plugins</h2>
        <p>Local tools that add actions to this film.</p>
      </header>
      <PluginManager client={client} dir={dir} variant="panel" />
    </div>
  );
}
