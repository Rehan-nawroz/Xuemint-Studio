import { useState } from 'react';
import type { StudioApi } from '../api/client.js';
import { HelpDialog } from '../components/HelpDialog.js';
import { Icon } from '../components/Icon.js';
import { SkipLink } from '../components/SkipLink.js';
import { StatusBar } from '../app/StatusBar.js';
import { StudioMenu } from '../app/StudioMenu.js';
import type { Menu } from '../app/menu.js';
import { StudioTitleBar } from '../app/StudioTitleBar.js';
import { useTheme } from '../app/theme.js';
import { PluginsWorkspace } from '../plugins/PluginsWorkspace.js';

export function PluginsPage({ client }: { client: StudioApi }) {
  const { theme, toggle } = useTheme();
  const [help, setHelp] = useState<'shortcuts' | 'about' | null>(null);

  const menus: Menu[] = [
    {
      id: 'file',
      label: 'File',
      items: [
        { label: 'Project library', onSelect: () => { window.location.hash = '#/'; } },
        { label: 'Settings', onSelect: () => { window.location.hash = '#/settings'; } },
      ],
    },
    {
      id: 'view',
      label: 'View',
      items: [{ label: theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme', onSelect: toggle }],
    },
    {
      id: 'help',
      label: 'Help',
      items: [
        { label: 'Keyboard shortcuts', onSelect: () => setHelp('shortcuts') },
        { label: 'About Mintdit Studio', onSelect: () => setHelp('about') },
      ],
    },
  ];

  return (
    <div className="studio studio--plugins-page">
      <SkipLink target="main" label="Skip to plugins" />
      <StudioTitleBar context="Plugins" meta="Extension library" />
      <StudioMenu menus={menus} />
      <div className="toolbar" role="toolbar" aria-label="Plugin actions">
        <a className="toolbar__button" href="#/">
          <Icon name="library" />
          <span className="toolbar__label">Library</span>
        </a>
        <a className="toolbar__button" href="#/settings">
          <Icon name="settings" />
          <span className="toolbar__label">Settings</span>
        </a>
      </div>
      <main className="plugin-page" id="main" tabIndex={-1}>
        <PluginsWorkspace
          client={client}
          onBack={() => { window.location.hash = '#/'; }}
          backLabel="Back to library"
        />
      </main>
      <StatusBar
        left={
          <>
            <span className="statusbar__ready"><span className="status-dot" aria-hidden="true" />Extension library</span>
            <span>Local only</span>
          </>
        }
        right={<span>Approved access only</span>}
      />
      {help === null ? null : <HelpDialog kind={help} onClose={() => setHelp(null)} />}
    </div>
  );
}
