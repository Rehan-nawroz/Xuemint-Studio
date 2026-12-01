import { useEffect } from 'react';
import type { StudioApi } from '../api/client.js';
import { Button } from '../components/Button.js';
import { PluginManager } from './PluginManager.js';

export function PluginsDialog({ client, dir, onClose }: { client: StudioApi; dir: string; onClose: () => void }) {
  useEffect(() => {
    function escape(event: KeyboardEvent): void {
      if (event.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [onClose]);

  return (
    <div className="scrim">
      <div className="dialog dialog--plugins" role="dialog" aria-modal="true" aria-label="Plugins">
        <header className="dialog__header">
          <div>
            <h2 className="dialog__title">Plugins</h2>
            <p className="dialog__hint">Add actions from this film, the terminal and connected agents.</p>
          </div>
          <Button onClick={onClose}>Close</Button>
        </header>
        <PluginManager client={client} dir={dir} />
      </div>
    </div>
  );
}
