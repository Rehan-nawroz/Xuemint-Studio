import { useEffect, useState } from 'react';
import { describeError, type StudioApi } from '../api/client.js';
import { Button } from '../components/Button.js';
import { ExternalLink } from '../components/ExternalLink.js';
import { Icon } from '../components/Icon.js';
import { useT } from '../i18n/index.js';
import { PluginReadme } from './PluginReadme.js';
import { PluginAccess } from './PluginAccess.js';
import { PluginActions } from './PluginActions.js';
import { catalogAssetUrl } from './catalog-asset.js';
import {
  CATEGORY_LABEL_KEYS,
  PERMISSION_LABEL_KEYS,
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

function dateOf(value: string | undefined, fallback: string): string {
  if (value === undefined) return fallback;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return fallback;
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
  const t = useT();
  const [tab, setTab] = useState<DetailTab>('details');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (plugin !== undefined && detail === undefined) void onLoadDetail();
  }, [detail, onLoadDetail, plugin]);

  const name = plugin?.name ?? installed?.name ?? plugin?.id ?? t('plugin.fallbackName');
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
      setNotice(t('plugin.installedNotice', { name: plugin.name }));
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
      setNotice(answer.updated ? t('plugin.updatedNotice', { name }) : t('plugin.upToDateNotice', { name }));
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setBusy(false);
    }
  }

  const primary =
    installed === undefined ? (
      <Button variant="primary" disabled={busy} onClick={() => void install()}>
        {busy ? t('plugin.installing') : t('plugin.install')}
      </Button>
    ) : !installed.enabled ? (
      <Button variant="primary" onClick={() => setTab('access')}>{t('plugin.reviewAccess')}</Button>
    ) : (
      <Button variant="primary" disabled={dir === undefined} onClick={() => setTab('actions')}>
        {dir === undefined ? t('plugin.openFilmForActions') : t('plugin.openActions')}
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
              <span>{t(CATEGORY_LABEL_KEYS[category])}</span>
              <span>·</span>
              <span>v{version}</span>
              {sourceOfficial ? <span className="plugin-badge plugin-badge--official">{t('plugin.badgeOfficial')}</span> : null}
              {unverified ? <span className="plugin-badge plugin-badge--warning">{t('plugin.badgeUnverified')}</span> : null}
            </div>
            <h1>{name}</h1>
            <p>{description}</p>
            <div className="plugin-hero__publisher">
              {plugin?.publisher.name ?? installed?.author?.name ?? t('plugin.unknownPublisher')}
              {repository === undefined ? null : (
                <>
                  {' · '}
                  <ExternalLink href={`https://github.com/${repository}`} rel="noreferrer">{repository}</ExternalLink>
                </>
              )}
            </div>
          </div>
        </div>
        <div className="plugin-hero__actions">
          {primary}
          {updateAvailable ? <Button disabled={busy} onClick={() => void update()}>{busy ? t('plugin.updating') : t('plugin.update')}</Button> : null}
          <Button onClick={onClose} aria-label={t('plugin.closeDetails')}><Icon name="close" size={13} /></Button>
        </div>
      </header>

      {unverified ? (
        <p className="plugin-alert plugin-alert--warning">
          <strong>{t('plugin.unverifiedSource')}</strong> {t('plugin.unverifiedBody')}
        </p>
      ) : null}
      {error === null ? null : <p className="plugin-alert plugin-alert--error" role="alert">{error}</p>}
      {notice === null ? null : <p className="plugin-alert" role="status">{notice}</p>}

      <div className="plugin-tabs" role="tablist" aria-label={t('plugin.sectionsAria', { name })}>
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
            {entry === 'details' ? t('plugin.details') : entry === 'actions' ? t('plugin.actionsTab') : t('plugin.accessTab')}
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
                  <p className="plugin-unavailable">{t('plugin.localReadme')}</p>
                ) : (
                  <div className="plugin-unavailable">
                    <p>{t('plugin.readmeUnavailable')}</p>
                    <ExternalLink
                      className="button"
                      href={`https://github.com/${installed.remote.repository}/tree/${installed.remote.commit}`}
                      rel="noreferrer"
                    >
                      {t('plugin.openOnGithub')}
                    </ExternalLink>
                  </div>
                )
              ) : detailLoading && detail === undefined ? (
                <p className="plugin-unavailable">{t('plugin.readingReadme')}</p>
              ) : detailError !== null ? (
                <div className="plugin-alert plugin-alert--error" role="alert">
                  <p>{detailError}</p>
                  <Button onClick={() => void onLoadDetail()}>{t('plugin.tryAgain')}</Button>
                  <ExternalLink className="button" href={githubUrl(catalog.repository, commit, plugin.readme)} rel="noreferrer">{t('plugin.openOnGithub')}</ExternalLink>
                </div>
              ) : readme === null ? (
                <div className="plugin-unavailable">
                  <p>{detail?.plugin.readmeError ?? t('plugin.noReadme')}</p>
                  <ExternalLink className="button" href={githubUrl(catalog.repository, commit, plugin.readme)} rel="noreferrer">{t('plugin.openOnGithub')}</ExternalLink>
                </div>
              ) : (
                <PluginReadme readme={readme} repository={catalog.repository} commit={commit} path={readmePath} />
              )}
              {screenshots.length === 0 ? null : (
                <section className="plugin-gallery" aria-label={t('plugin.screenshots')}>
                  <h3>{t('plugin.screenshots')}</h3>
                  <div className="plugin-gallery__grid">
                    {screenshots.map((screenshot) => (
                      <img
                        key={screenshot}
                        src={catalogAssetUrl(catalog.repository, commit, screenshot)}
                        alt={t('plugin.screenshotAlt', { name })}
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
                <h3>{t('plugin.installFirst')}</h3>
                <p>{t('plugin.installFirstBody')}</p>
              </div>
            ) : (
              <PluginActions client={client} plugin={installed} dir={dir} onChanged={onChanged} />
            )
          ) : null}

          {tab === 'access' ? (
            installed === undefined ? (
              <div className="plugin-access">
                <h3>{t('plugin.accessTab')}</h3>
                <p>{t('plugin.accessIntro')}</p>
                <ul className="plugin-permissions">
                  {permissions.length === 0 ? <li>{t('plugin.noAccessRequested')}</li> : permissions.map((permission) => (
                    <li key={permission}>{t(PERMISSION_LABEL_KEYS[permission])} <code>{permission}</code></li>
                  ))}
                </ul>
                {plugin === undefined ? null : (
                  <Button variant="primary" disabled={busy} onClick={() => void install()}>{busy ? t('plugin.installing') : t('plugin.install')}</Button>
                )}
              </div>
            ) : (
              <PluginAccess client={client} plugin={installed} onChanged={onChanged} />
            )
          ) : null}
        </div>

        <aside className="plugin-detail__meta" aria-label={t('plugin.metadataAria')}>
          <h2>{t('plugin.details')}</h2>
          <dl>
            <div><dt>{t('plugin.version')}</dt><dd>{version}</dd></div>
            {plugin?.minAppVersion === undefined ? null : (
              <div><dt>{t('plugin.requires')}</dt><dd>{t('plugin.requiresVersion', { version: plugin.minAppVersion })}</dd></div>
            )}
            <div><dt>{t('plugin.category')}</dt><dd>{t(CATEGORY_LABEL_KEYS[category])}</dd></div>
            <div><dt>{installed === undefined ? t('plugin.catalogChecked') : t('plugin.installedDate')}</dt><dd>{dateOf(installed?.installedAt ?? catalog.fetchedAt, t('plugin.unknown'))}</dd></div>
            <div><dt>{t('plugin.license')}</dt><dd>{license ?? t('plugin.notDeclared')}</dd></div>
            <div><dt>{t('plugin.publisher')}</dt><dd>{plugin?.publisher.name ?? installed?.author?.name ?? t('plugin.unknown')}</dd></div>
            {repository === undefined ? null : (
              <div>
                <dt>{t('plugin.repository')}</dt>
                <dd><ExternalLink href={`https://github.com/${repository}`} rel="noreferrer">{repository}</ExternalLink></dd>
              </div>
            )}
            <div><dt>{t('plugin.source')}</dt><dd>{unverified ? t('plugin.sourceUnverified') : sourceOfficial ? t('plugin.sourceOfficial') : t('plugin.sourceLocal')}</dd></div>
          </dl>
          {licensePath === undefined || repository === undefined ? null : (
            <ExternalLink className="plugin-detail__license" href={githubUrl(repository, commit, licensePath)} rel="noreferrer">
              {t('plugin.readLicense')}
            </ExternalLink>
          )}
          <div className="plugin-detail__permission-list">
            <h3>{t('plugin.permissions')}</h3>
            {permissions.length === 0 ? <p>{t('plugin.noneRequested')}</p> : (
              <ul>
                {permissions.map((permission) => <li key={permission}>{t(PERMISSION_LABEL_KEYS[permission])}</li>)}
              </ul>
            )}
          </div>
          {installed?.remote === undefined ? null : (
            <Button disabled={busy} onClick={() => void update()}>{busy ? t('plugin.checking') : t('plugin.checkForUpdates')}</Button>
          )}
        </aside>
      </div>
    </article>
  );
}
