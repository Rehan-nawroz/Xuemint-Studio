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

export type SideTab = 'inspector' | 'captions' | 'history' | 'film' | 'browser' | 'chat' | 'export';

const TABS: Array<{ id: Exclude<SideTab, 'chat'>; label: string; icon: IconName }> = [
  { id: 'inspector', label: 'Inspector', icon: 'settings' },
  { id: 'captions', label: 'Captions', icon: 'captions' },
  { id: 'history', label: 'History', icon: 'history' },
  { id: 'film', label: 'Film', icon: 'film' },
  { id: 'browser', label: 'Browser', icon: 'globe' },
  { id: 'export', label: 'Export', icon: 'export' },
];

const LABELS: Record<SideTab, string> = {
  inspector: 'Inspector',
  captions: 'Captions',
  history: 'History',
  film: 'Film',
  browser: 'Browser',
  chat: 'Chat',
  export: 'Export',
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
          <div className="side-panel__tabs" role="tablist" aria-label="Editor panels">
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
                <span>{entry.label}</span>
              </button>
            ))}
          </div>
          <div
            className="side-panel__content"
            role="tabpanel"
            id={`panel-${tab}`}
            aria-label={LABELS[tab]}
          >
            {tab === 'inspector' ? <Inspector store={store} dir={dir} onSettings={onSettings} /> : null}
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

        {tab === 'chat' ? (
          <div className="side-panel__chat">
            <ChatPanel dir={dir} client={client} onClose={toggleChat} />
          </div>
        ) : null}
      </div>
    </div>
  );
}
