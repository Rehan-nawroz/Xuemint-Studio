import { useState } from 'react';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { Inspector } from '../inspector/Inspector.js';
import { CaptionsPanel } from '../captions/CaptionsPanel.js';
import { HistoryPanel } from '../history/HistoryPanel.js';
import { ChatPanel } from '../chat/ChatPanel.js';
import { ExportPanel } from '../export/ExportPanel.js';

type Tab = 'inspector' | 'captions' | 'history' | 'chat';

const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'inspector', label: 'Inspector' },
  { id: 'captions', label: 'Captions' },
  { id: 'history', label: 'History' },
  { id: 'chat', label: 'Chat' },
];

export function SidePanel({ store, dir }: { store: StoreApi<EditorState>; dir: string }) {
  const [tab, setTab] = useState<Tab>('inspector');
  return (
    <div className="side-panel">
      <div className="side-panel__tabs" role="tablist" aria-label="Editor panels">
        {TABS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="tab"
            aria-selected={tab === entry.id}
            className={`side-panel__tab${tab === entry.id ? ' side-panel__tab--active' : ''}`}
            onClick={() => setTab(entry.id)}
          >
            {entry.label}
          </button>
        ))}
      </div>
      <div className="side-panel__content" role="tabpanel" aria-label={TABS.find((entry) => entry.id === tab)?.label}>
        {tab === 'inspector' ? <Inspector store={store} /> : null}
        {tab === 'captions' ? <CaptionsPanel store={store} dir={dir} /> : null}
        {tab === 'history' ? <HistoryPanel store={store} /> : null}
        <div className="side-panel__pane" hidden={tab !== 'chat'}>
          <ChatPanel dir={dir} />
        </div>
      </div>
      <ExportPanel store={store} dir={dir} />
    </div>
  );
}