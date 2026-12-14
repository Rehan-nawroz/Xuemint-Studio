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
import { useT } from '../i18n/index.js';
import { PluginsWorkspace } from '../plugins/PluginsWorkspace.js';

export function PluginsPage({ client }: { client: StudioApi }) {
  const t = useT();
  const { theme, toggle } = useTheme();
  const [help, setHelp] = useState<'shortcuts' | 'about' | null>(null);

  const menus: Menu[] = [
    {
      id: 'file',
      label: t('menu.file'),
      items: [
        { label: t('menu.projectLibrary'), onSelect: () => { window.location.hash = '#/'; } },
        { label: t('common.settings'), onSelect: () => { window.location.hash = '#/settings'; } },
      ],
    },
    {
      id: 'view',
      label: t('menu.view'),
      items: [{ label: theme === 'dark' ? t('theme.switchToLight') : t('theme.switchToDark'), onSelect: toggle }],
    },
    {
      id: 'help',
      label: t('menu.help'),
      items: [
        { label: t('menu.keyboardShortcuts'), onSelect: () => setHelp('shortcuts') },
        { label: t('menu.about'), onSelect: () => setHelp('about') },
      ],
    },
  ];

  return (
    <div className="studio studio--plugins-page">
      <SkipLink target="main" label={t('plugin.skipToPlugins')} />
      <StudioTitleBar context={t('rail.plugins')} meta={t('plugin.extensionLibrary')} />
      <StudioMenu menus={menus} />
      <div className="toolbar" role="toolbar" aria-label={t('plugin.actionsAria')}>
        <a className="toolbar__button" href="#/">
          <Icon name="library" />
          <span className="toolbar__label">{t('menu.library')}</span>
        </a>
        <a className="toolbar__button" href="#/settings">
          <Icon name="settings" />
          <span className="toolbar__label">{t('common.settings')}</span>
        </a>
      </div>
      <main className="plugin-page" id="main" tabIndex={-1}>
        <PluginsWorkspace
          client={client}
          onBack={() => { window.location.hash = '#/'; }}
          backLabel={t('settings.backToLibrary')}
        />
      </main>
      <StatusBar
        left={
          <>
            <span className="statusbar__ready"><span className="status-dot" aria-hidden="true" />{t('plugin.extensionLibrary')}</span>
            <span>{t('plugin.localOnly')}</span>
          </>
        }
        right={<span>{t('plugin.approvedAccessOnly')}</span>}
      />
      {help === null ? null : <HelpDialog kind={help} onClose={() => setHelp(null)} />}
    </div>
  );
}
