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
import { Icon, type IconName } from '../components/Icon.js';

export type SideTab = 'inspector' | 'captions' | 'history' | 'film' | 'browser' | 'chat' | 'export';

const TABS: Array<{ id: SideTab; label: string; icon: IconName }> = [
  { id: 'inspector', label: 'Inspector', icon: 'settings' },
  { id: 'captions', label: 'Captions', icon: 'captions' },
  { id: 'history', label: 'History', icon: 'history' },
  { id: 'film', label: 'Film', icon: 'film' },
  { id: 'browser', label: 'Browser', icon: 'globe' },
  { id: 'chat', label: 'Chat', icon: 'chat' },
  { id: 'export', label: 'Export', icon: 'export' },
];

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
  const active = TABS.find((entry) => entry.id === tab) ?? TABS[0]!;
  return (
    <div className="side-panel">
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
            <Icon name={entry.icon} size={13} />
            <span>{entry.label}</span>
          </button>
        ))}
      </div>
      <div
        className="side-panel__content"
        role="tabpanel"
        id={`panel-${active.id}`}
        aria-label={active.label}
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
        <div className="side-panel__pane" hidden={tab !== 'chat'}>
          <ChatPanel dir={dir} client={client} />
        </div>
        <div className="side-panel__pane" hidden={tab !== 'export'}>
          <ExportPanel store={store} dir={dir} />
        </div>
      </div>
    </div>
  );
}