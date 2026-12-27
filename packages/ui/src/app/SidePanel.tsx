import { useEffect, useRef } from 'react';
import type { StoreApi } from 'zustand';
import type { StudioApi } from '../api/client.js';
import type { EditorState } from '../store/editor.js';
import { Inspector } from '../inspector/Inspector.js';
import { CaptionsPanel } from '../captions/CaptionsPanel.js';
import { HistoryPanel } from '../history/HistoryPanel.js';
import { ChatPanel } from '../chat/ChatPanel.js';
import { ExportPanel } from '../export/ExportPanel.js';
import { FilmPanel } from '../film/FilmPanel.js';
import { BrowserPanel } from '../browser/BrowserPanel.js';
import { Companion } from '../chat/Companion.js';
import { Icon, type IconName } from '../components/Icon.js';
import { useT, type MessageKey } from '../i18n/index.js';

export type SideTab = 'inspector' | 'captions' | 'history' | 'film' | 'browser' | 'chat' | 'export';

const TABS: Array<{ id: Exclude<SideTab, 'chat'>; labelKey: MessageKey; icon: IconName }> = [
  { id: 'inspector', labelKey: 'sidePanel.inspector', icon: 'settings' },
  { id: 'captions', labelKey: 'sidePanel.captions', icon: 'captions' },
  { id: 'history', labelKey: 'sidePanel.history', icon: 'history' },
  { id: 'film', labelKey: 'sidePanel.film', icon: 'film' },
  { id: 'browser', labelKey: 'sidePanel.browser', icon: 'globe' },
  { id: 'export', labelKey: 'sidePanel.export', icon: 'export' },
];

const LABEL_KEYS: Record<SideTab, MessageKey> = {
  inspector: 'sidePanel.inspector',
  captions: 'sidePanel.captions',
  history: 'sidePanel.history',
  film: 'sidePanel.film',
  browser: 'sidePanel.browser',
  chat: 'sidePanel.chat',
  export: 'sidePanel.export',
};

export function SidePanel({
  store,
  dir,
  tab,
  client,
  overlayOpen = false,
  onTabChange,
  onSettings,
}: {
  store: StoreApi<EditorState>;
  dir: string;
  tab: SideTab;
  client: StudioApi;
  overlayOpen?: boolean;
  onTabChange: (tab: SideTab) => void;
  onSettings?: () => void;
}) {
  /* Chat is not a tab: the companion toggles the pane and returns to the last panel. */
  const t = useT();
  const lastTab = useRef<Exclude<SideTab, 'chat'>>('inspector');
  useEffect(() => {
    if (tab !== 'chat') lastTab.current = tab;
  }, [tab]);

  function toggleChat(): void {
    onTabChange(tab === 'chat' ? lastTab.current : 'chat');
  }

  return (
    <div className="side-panel">
      <div className="side-panel__companion">
        <Companion open={tab === 'chat'} onToggle={toggleChat} />
      </div>
      <div className="side-panel__body">
        <div className="side-panel__base" hidden={tab === 'chat'}>
          <div className="side-panel__tabs" role="tablist" aria-label={t('sidePanel.aria')}>
            {TABS.map((entry) => (
              <button
                key={entry.id}
                type="button"
                role="tab"
                aria-selected={tab === entry.id}
                aria-controls={`panel-${entry.id}`}
                className={`side-panel__tab${tab === entry.id ? ' side-panel__tab--active' : ''}`}
                onClick={() => onTabChange(entry.id)}
              >
                <Icon name={entry.icon} size={14} />
                <span>{t(entry.labelKey)}</span>
              </button>
            ))}
          </div>
          <div
            className="side-panel__content"
            role="tabpanel"
            id={`panel-${tab}`}
            aria-label={t(LABEL_KEYS[tab])}
          >
            {tab === 'inspector' ? <Inspector store={store} dir={dir} onSettings={onSettings} client={client} /> : null}
            {tab === 'captions' ? <CaptionsPanel store={store} dir={dir} /> : null}
            {tab === 'history' ? <HistoryPanel store={store} /> : null}
            <div className="side-panel__pane" hidden={tab !== 'film'}>
              <FilmPanel store={store} dir={dir} />
            </div>
            <div className="side-panel__pane" hidden={tab !== 'browser'}>
              <BrowserPanel dir={dir} client={client} active={tab === 'browser' && !overlayOpen} />
            </div>
            <div className="side-panel__pane" hidden={tab !== 'export'}>
              <ExportPanel store={store} dir={dir} />
            </div>
          </div>
        </div>

      </div>
      {tab === 'chat' ? (
        <div className="side-panel__chat">
          <ChatPanel dir={dir} client={client} onClose={toggleChat} />
        </div>
      ) : null}
    </div>
  );
}
