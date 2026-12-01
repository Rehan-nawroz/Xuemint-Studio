import { useEffect, useState } from 'react';
import { describeError, type StudioApi } from '../api/client.js';
import { Button } from '../components/Button.js';
import { Icon } from '../components/Icon.js';
import { PluginReadme } from './PluginReadme.js';
import { PluginAccess } from './PluginAccess.js';
import { PluginActions } from './PluginActions.js';
import { catalogAssetUrl } from './catalog-asset.js';
import {
  CATEGORY_LABELS,
  PERMISSION_LABELS,
  type CatalogDetailResponse,
  type CatalogPlugin,
  type CatalogView,
  type InstallResponse,
  type InstalledPlugin,
  type UpdateResponse,
} from './types.js';

type DetailTab = 'details' | 'actions' | 'access';

function githubUrl(repository: string, commit: string, path: string): string {
  return `https://github.com/${repository}/blob/${commit}/${path}`;
}

function dateOf(value: string | undefined): string {
  if (value === undefined) return 'Unknown';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Unknown';
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function PluginDetail({
  client,
  dir,
  catalog,
  plugin,
  installed,
  detail,
  detailLoading,
  detailError,
  onLoadDetail,
  onChanged,
  onClose,
}: {
  client: StudioApi;
  dir?: string;
  catalog: CatalogView;
  plugin?: CatalogPlugin;
  installed?: InstalledPlugin;
  detail?: CatalogDetailResponse;
  detailLoading: boolean;
  detailError: string | null;
  onLoadDetail: () => Promise<void>;
  onChanged: () => Promise<void>;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<DetailTab>('details');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (plugin !== undefined && detail === undefined) void onLoadDetail();
  }, [detail, onLoadDetail, plugin]);

  const name = plugin?.name ?? installed?.name ?? plugin?.id ?? 'Plugin';
  const id = plugin?.id ?? installed?.id ?? '';
  const version = plugin?.version ?? installed?.version ?? '';
  const description = plugin?.description ?? installed?.description ?? '';
  const category = plugin?.category ?? installed?.category ?? 'utility';
  const permissions = installed?.permissions ?? plugin?.permissions ?? [];
  const repository = plugin === undefined ? installed?.remote?.repository : catalog.repository;
  const commit = detail?.plugin.commit ?? installed?.remote?.commit ?? catalog.commit;
  const sourceOfficial = installed?.remote === undefined ? plugin !== undefined : installed.remote.verified;
  const unverified = installed?.remote !== undefined && !installed.remote.verified;
  const updateAvailable =
    installed?.remote !== undefined &&
    ((plugin !== undefined && plugin.version !== installed.version) ||
      (detail !== undefined && detail.plugin.commit !== installed.remote.commit));

  const readme = detail?.plugin.readme ?? null;
  const readmePath = plugin?.path ?? installed?.remote?.path ?? id;
  const license = plugin?.license ?? installed?.remote?.license ?? installed?.license ?? null;
  const licensePath = plugin?.licensePath;
  const screenshots = plugin?.screenshots ?? [];
  const icon = plugin?.icon;

  async function install(): Promise<void> {
    if (plugin === undefined) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await client.post<InstallResponse>(`api/plugin-catalog/${encodeURIComponent(plugin.id)}/install`);
      await onChanged();
      setNotice(`${plugin.name} installed. Review its access to enable it.`);
      setTab('access');
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setBusy(false);
    }
  }

  async function update(): Promise<void> {
    if (installed === undefined) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const answer = await client.post<UpdateResponse>(`api/plugin-catalog/${encodeURIComponent(installed.id)}/update`);
      await onChanged();
      setNotice(answer.updated ? `${name} updated. Review its access.` : `${name} is already up to date.`);
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setBusy(false);
    }
  }

  const primary =
    installed === undefined ? (
      <Button variant="primary" disabled={busy} onClick={() => void install()}>
        {busy ? 'Installing…' : 'Install plugin'}
      </Button>
    ) : !installed.enabled ? (
      <Button variant="primary" onClick={() => setTab('access')}>Review access</Button>
    ) : (
      <Button variant="primary" disabled={dir === undefined} onClick={() => setTab('actions')}>
        {dir === undefined ? 'Open a film to use actions' : 'Open actions'}
      </Button>
    );

  return (
    <article className="plugin-detail" aria-label={name}>
      <header className="plugin-hero">
        <div className="plugin-hero__identity">
          <span className="plugin-hero__icon" aria-hidden="true">
            {icon === undefined ? (
              <Icon name="puzzle" size={28} />
            ) : (
              <img src={catalogAssetUrl(catalog.repository, commit, icon)} alt="" />
            )}
          </span>
          <div className="plugin-hero__text">
            <div className="plugin-hero__eyebrow">
              <span>{CATEGORY_LABELS[category]}</span>
              <span>·</span>
              <span>v{version}</span>
              {sourceOfficial ? <span className="plugin-badge plugin-badge--official">Official</span> : null}
              {unverified ? <span className="plugin-badge plugin-badge--warning">Unverified</span> : null}
            </div>
            <h1>{name}</h1>
            <p>{description}</p>
            <div className="plugin-hero__publisher">
              {plugin?.publisher.name ?? installed?.author?.name ?? 'Unknown publisher'}
              {repository === undefined ? null : (
                <>
                  {' · '}
                  <a href={`https://github.com/${repository}`} target="_blank" rel="noreferrer">{repository}</a>
                </>
              )}
            </div>
          </div>
        </div>
        <div className="plugin-hero__actions">
          {primary}
          {updateAvailable ? <Button disabled={busy} onClick={() => void update()}>{busy ? 'Updating…' : 'Update'}</Button> : null}
          <Button onClick={onClose} aria-label="Close plugin details"><Icon name="close" size={13} /></Button>
        </div>
      </header>

      {unverified ? (
        <p className="plugin-alert plugin-alert--warning">
          <strong>Unverified source — use at your own risk.</strong> This plugin was installed from a public repository outside the official catalog.
        </p>
      ) : null}
      {error === null ? null : <p className="plugin-alert plugin-alert--error" role="alert">{error}</p>}
      {notice === null ? null : <p className="plugin-alert" role="status">{notice}</p>}

      <div className="plugin-tabs" role="tablist" aria-label={`${name} sections`}>
        {(['details', 'actions', 'access'] as const).map((entry) => (
          <button
            key={entry}
            type="button"
            role="tab"
            id={`plugin-tab-${entry}`}
            aria-controls={`plugin-panel-${entry}`}
            aria-selected={tab === entry}
            className={`plugin-tabs__tab${tab === entry ? ' is-active' : ''}`}
            onClick={() => setTab(entry)}
          >
            {entry === 'details' ? 'Details' : entry === 'actions' ? 'Actions' : 'Access'}
            {entry === 'actions' && installed !== undefined ? <span>{installed.actions.length}</span> : null}
          </button>
        ))}
      </div>

      <div className="plugin-detail__grid">
        <div className="plugin-detail__main" role="tabpanel" id={`plugin-panel-${tab}`} aria-labelledby={`plugin-tab-${tab}`}>
          {tab === 'details' ? (
            <>
              {plugin === undefined ? (
                installed?.remote === undefined ? (
                  <p className="plugin-unavailable">This plugin is installed from a local folder. Its readme is available in the plugin folder.</p>
                ) : (
                  <div className="plugin-unavailable">
                    <p>The catalog is unavailable, so this readme could not be loaded.</p>
                    <a
                      className="button"
                      href={`https://github.com/${installed.remote.repository}/tree/${installed.remote.commit}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Open on GitHub
                    </a>
                  </div>
                )
              ) : detailLoading && detail === undefined ? (
                <p className="plugin-unavailable">Reading the plugin readme…</p>
              ) : detailError !== null ? (
                <div className="plugin-alert plugin-alert--error" role="alert">
                  <p>{detailError}</p>
                  <Button onClick={() => void onLoadDetail()}>Try again</Button>
                  <a className="button" href={githubUrl(catalog.repository, commit, plugin.readme)} target="_blank" rel="noreferrer">Open on GitHub</a>
                </div>
              ) : readme === null ? (
                <div className="plugin-unavailable">
                  <p>{detail?.plugin.readmeError ?? 'This plugin has no readme.'}</p>
                  <a className="button" href={githubUrl(catalog.repository, commit, plugin.readme)} target="_blank" rel="noreferrer">Open on GitHub</a>
                </div>
              ) : (
                <PluginReadme readme={readme} repository={catalog.repository} commit={commit} path={readmePath} />
              )}
              {screenshots.length === 0 ? null : (
                <section className="plugin-gallery" aria-label="Screenshots">
                  <h3>Screenshots</h3>
                  <div className="plugin-gallery__grid">
                    {screenshots.map((screenshot) => (
                      <img
                        key={screenshot}
                        src={catalogAssetUrl(catalog.repository, commit, screenshot)}
                        alt={`${name} screenshot`}
                        loading="lazy"
                      />
                    ))}
                  </div>
                </section>
              )}
            </>
          ) : null}

          {tab === 'actions' ? (
            installed === undefined ? (
              <div className="plugin-unavailable">
                <h3>Install this plugin first</h3>
                <p>Its actions become available after installation and access approval.</p>
              </div>
            ) : (
              <PluginActions client={client} plugin={installed} dir={dir} onChanged={onChanged} />
            )
          ) : null}

          {tab === 'access' ? (
            installed === undefined ? (
              <div className="plugin-access">
                <h3>Access</h3>
                <p>Installing adds this plugin to the workspace. Nothing runs until you approve its permissions and enable it.</p>
                <ul className="plugin-permissions">
                  {permissions.length === 0 ? <li>No special access requested.</li> : permissions.map((permission) => (
                    <li key={permission}>{PERMISSION_LABELS[permission]} <code>{permission}</code></li>
                  ))}
                </ul>
                {plugin === undefined ? null : (
                  <Button variant="primary" disabled={busy} onClick={() => void install()}>{busy ? 'Installing…' : 'Install plugin'}</Button>
                )}
              </div>
            ) : (
              <PluginAccess client={client} plugin={installed} onChanged={onChanged} />
            )
          ) : null}
        </div>

        <aside className="plugin-detail__meta" aria-label="Plugin metadata">
          <h2>Details</h2>
          <dl>
            <div><dt>Version</dt><dd>{version}</dd></div>
            {plugin?.minAppVersion === undefined ? null : (
              <div><dt>Requires</dt><dd>Mintdit Studio {plugin.minAppVersion} or newer</dd></div>
            )}
            <div><dt>Category</dt><dd>{CATEGORY_LABELS[category]}</dd></div>
            <div><dt>{installed === undefined ? 'Catalog checked' : 'Installed'}</dt><dd>{dateOf(installed?.installedAt ?? catalog.fetchedAt)}</dd></div>
            <div><dt>License</dt><dd>{license ?? 'Not declared'}</dd></div>
            <div><dt>Publisher</dt><dd>{plugin?.publisher.name ?? installed?.author?.name ?? 'Unknown'}</dd></div>
            {repository === undefined ? null : (
              <div>
                <dt>Repository</dt>
                <dd><a href={`https://github.com/${repository}`} target="_blank" rel="noreferrer">{repository}</a></dd>
              </div>
            )}
            <div><dt>Source</dt><dd>{unverified ? 'Unverified GitHub source' : sourceOfficial ? 'Mintdit Official' : 'Local folder'}</dd></div>
          </dl>
          {licensePath === undefined || repository === undefined ? null : (
            <a className="plugin-detail__license" href={githubUrl(repository, commit, licensePath)} target="_blank" rel="noreferrer">
              Read the license
            </a>
          )}
          <div className="plugin-detail__permission-list">
            <h3>Permissions</h3>
            {permissions.length === 0 ? <p>None requested.</p> : (
              <ul>
                {permissions.map((permission) => <li key={permission}>{PERMISSION_LABELS[permission]}</li>)}
              </ul>
            )}
          </div>
          {installed?.remote === undefined ? null : (
            <Button disabled={busy} onClick={() => void update()}>{busy ? 'Checking…' : 'Check for updates'}</Button>
          )}
        </aside>
      </div>
    </article>
  );
}
