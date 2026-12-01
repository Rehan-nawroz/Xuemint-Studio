import { useCallback, useEffect, useRef, useState } from 'react';
import type { StudioApi } from '../api/client.js';
import { Button } from '../components/Button.js';
import { Icon } from '../components/Icon.js';
import { GithubInstallDialog } from './GithubInstallDialog.js';
import { PluginDetail } from './PluginDetail.js';
import { PluginList, type PluginView } from './PluginList.js';
import { usePluginsData } from './usePluginsData.js';
import type { PluginCategory } from './types.js';

export function PluginsWorkspace({
  client,
  dir,
  onBack,
  backLabel,
}: {
  client: StudioApi;
  dir?: string;
  onBack: () => void;
  backLabel: string;
}) {
  const data = usePluginsData(client);
  const [view, setView] = useState<PluginView>('explore');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<PluginCategory | 'all'>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [githubOpen, setGithubOpen] = useState(false);
  const autoSelected = useRef(false);

  const catalog = data.overview?.catalog;
  const installed = data.overview?.installed ?? [];

  useEffect(() => {
    if (catalog === undefined || autoSelected.current) return;
    const first = catalog.plugins[0]?.id ?? installed[0]?.id;
    if (first !== undefined) {
      setSelectedId(first);
      autoSelected.current = true;
    }
  }, [catalog, installed]);

  useEffect(() => {
    if (catalog?.offline === true && catalog.commit === '' && installed.length > 0) setView('installed');
  }, [catalog?.commit, catalog?.offline, installed.length]);

  useEffect(() => {
    if (selectedId === null || catalog === undefined) return;
    const exists = catalog.plugins.some((plugin) => plugin.id === selectedId) || installed.some((plugin) => plugin.id === selectedId);
    if (!exists) setSelectedId(null);
  }, [catalog, installed, selectedId]);

  const selectedCatalog = catalog?.plugins.find((plugin) => plugin.id === selectedId);
  const selectedInstalled = installed.find((plugin) => plugin.id === selectedId);
  const selectedDetail = selectedId === null ? undefined : data.details[selectedId];
  const loadSelectedDetail = useCallback(async () => {
    if (selectedId !== null) await data.loadDetail(selectedId);
  }, [data.loadDetail, selectedId]);

  async function changed(): Promise<void> {
    await data.reload();
  }

  return (
    <section className="plugin-workspace" aria-label="Plugins">
      <header className="plugin-workspace__header">
        <div className="plugin-workspace__heading">
          <p className="plugin-eyebrow">Extension library</p>
          <h1>Plugins</h1>
          <p>Find tools that add actions to this film, the command line and connected agents.</p>
        </div>
        <div className="plugin-workspace__actions">
          <Button onClick={() => setGithubOpen(true)}>
            <Icon name="plus" size={13} />
            Install from GitHub
          </Button>
          <Button
            aria-label="Refresh plugin catalog"
            title="Refresh plugin catalog"
            disabled={data.refreshing}
            onClick={() => void data.refreshCatalog()}
          >
            <Icon name="refresh" size={14} />
          </Button>
          <Button onClick={onBack}>
            <Icon name="film" size={13} />
            {backLabel}
          </Button>
        </div>
      </header>

      {catalog?.offline === true && catalog.commit !== '' ? (
        <p className="plugin-alert plugin-alert--warning">
          Offline copy · {catalog.plugins.length} plugin{catalog.plugins.length === 1 ? '' : 's'} from the last check. Refresh when you are back online.
        </p>
      ) : catalog?.stale === true ? (
        <p className="plugin-alert">The catalog is older than usual. Refresh to check for new plugins.</p>
      ) : null}
      {data.error === null ? null : <p className="plugin-alert plugin-alert--error" role="alert">{data.error}</p>}

      {data.loading && data.overview === null ? (
        <div className="plugin-workspace__state">
          <Icon name="puzzle" size={26} />
          <p>Loading plugins…</p>
        </div>
      ) : catalog === undefined ? (
        <div className="plugin-workspace__state">
          <Icon name="puzzle" size={26} />
          <h2>The plugin catalog is unavailable</h2>
          <p>Check your connection and try again. Installed plugins stay on this computer.</p>
          <Button onClick={() => void data.refreshCatalog()}>Try again</Button>
        </div>
      ) : (
        <div className="plugin-workspace__layout">
          <aside className="plugin-workspace__master">
            <PluginList
              catalog={catalog}
              installed={installed}
              view={view}
              query={query}
              category={category}
              selectedId={selectedId}
              onViewChange={setView}
              onQueryChange={setQuery}
              onCategoryChange={setCategory}
              onSelect={(id) => setSelectedId(id)}
            />
          </aside>
          <div className="plugin-workspace__detail">
            {selectedId === null ? (
              <div className="plugin-workspace__welcome">
                <span className="plugin-workspace__welcome-icon" aria-hidden="true"><Icon name="puzzle" size={30} /></span>
                <h2>Choose a plugin</h2>
                <p>Browse the official catalog or install from a public GitHub repository. You approve access before anything runs.</p>
                <Button onClick={() => setGithubOpen(true)}>Install from GitHub</Button>
              </div>
            ) : (
              <PluginDetail
                key={selectedId}
                client={client}
                dir={dir}
                catalog={catalog}
                plugin={selectedCatalog}
                installed={selectedInstalled}
                detail={selectedDetail}
                detailLoading={data.detailLoading === selectedId}
                detailError={data.detailErrors[selectedId] ?? null}
                onLoadDetail={loadSelectedDetail}
                onChanged={changed}
                onClose={() => setSelectedId(null)}
              />
            )}
          </div>
        </div>
      )}

      {githubOpen ? (
        <GithubInstallDialog
          client={client}
          onInstalled={async (id) => {
            await changed();
            setView('installed');
            setSelectedId(id);
          }}
          onClose={() => setGithubOpen(false)}
        />
      ) : null}
    </section>
  );
}
