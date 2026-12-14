import { useMemo } from 'react';
import { Icon } from '../components/Icon.js';
import { useT } from '../i18n/index.js';
import { catalogAssetUrl, isOfficialRepository } from './catalog-asset.js';
import {
  CATEGORY_LABEL_KEYS,
  type CatalogPlugin,
  type CatalogView,
  type InstalledPlugin,
  type PluginCategory,
} from './types.js';

export type PluginView = 'explore' | 'installed';

export type PluginListProps = {
  catalog: CatalogView;
  installed: InstalledPlugin[];
  view: PluginView;
  query: string;
  category: PluginCategory | 'all';
  selectedId: string | null;
  onViewChange: (view: PluginView) => void;
  onQueryChange: (query: string) => void;
  onCategoryChange: (category: PluginCategory | 'all') => void;
  onSelect: (id: string) => void;
};

const CATEGORIES: Array<PluginCategory | 'all'> = ['all', 'text', 'media', 'audio', 'workflow', 'utility'];

function matches(plugin: CatalogPlugin, installed: InstalledPlugin | undefined, query: string): boolean {
  if (query === '') return true;
  const haystack = [plugin.name, plugin.id, plugin.description, plugin.publisher.name, plugin.category, installed?.name ?? '']
    .join(' ')
    .toLowerCase();
  return haystack.includes(query.toLowerCase());
}

function updateAvailable(plugin: CatalogPlugin, installed: InstalledPlugin | undefined): boolean {
  return installed !== undefined && installed.remote !== undefined && installed.version !== plugin.version;
}

export function PluginList(props: PluginListProps) {
  const t = useT();
  const { catalog, installed, view, query, category, selectedId } = props;
  const byId = useMemo(() => new Map(installed.map((plugin) => [plugin.id, plugin])), [installed]);
  const official = isOfficialRepository(catalog.repository);
  const rows = useMemo(() => {
    const catalogRows = catalog.plugins
      .map((plugin) => ({ catalog: plugin, installed: byId.get(plugin.id) }))
      .filter((row) => (view === 'installed' ? row.installed !== undefined : true))
      .filter((row) => category === 'all' || row.catalog.category === category)
      .filter((row) => matches(row.catalog, row.installed, query));
    const known = new Set(catalog.plugins.map((plugin) => plugin.id));
    const localRows =
      view === 'installed'
        ? installed
            .filter((plugin) => !known.has(plugin.id))
            .filter((plugin) => category === 'all' || plugin.category === category)
            .filter((plugin) => query === '' || `${plugin.name} ${plugin.id} ${plugin.description}`.toLowerCase().includes(query.toLowerCase()))
            .map((plugin) => ({ catalog: undefined, installed: plugin }))
        : [];
    return [...catalogRows, ...localRows];
  }, [byId, catalog.plugins, category, installed, query, view]);

  return (
    <div className="plugin-browser">
      <div className="plugin-browser__tabs" role="tablist" aria-label={t('plugin.viewsAria')}>
        <button
          type="button"
          role="tab"
          aria-selected={view === 'explore'}
          className={`plugin-browser__tab${view === 'explore' ? ' is-active' : ''}`}
          onClick={() => props.onViewChange('explore')}
        >
          {t('plugin.explore')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={view === 'installed'}
          className={`plugin-browser__tab${view === 'installed' ? ' is-active' : ''}`}
          onClick={() => props.onViewChange('installed')}
        >
          {t('plugin.installed')}
          {installed.length === 0 ? null : <span className="plugin-browser__count">{installed.length}</span>}
        </button>
      </div>

      <label className="plugin-browser__search">
        <Icon name="search" size={14} />
        <input
          type="search"
          value={query}
          aria-label={t('plugin.searchPlaceholder')}
          placeholder={t('plugin.searchPlaceholder')}
          onChange={(event) => props.onQueryChange(event.target.value)}
        />
        {query === '' ? null : (
          <button type="button" aria-label={t('plugin.clearSearch')} onClick={() => props.onQueryChange('')}>
            <Icon name="close" size={11} />
          </button>
        )}
      </label>

      <label className="plugin-browser__category">
        <span className="sr-only">{t('plugin.categoryAria')}</span>
        <select value={category} onChange={(event) => props.onCategoryChange(event.target.value as PluginCategory | 'all')}>
          {CATEGORIES.map((entry) => (
            <option key={entry} value={entry}>
              {entry === 'all' ? t('plugin.allCategories') : t(CATEGORY_LABEL_KEYS[entry])}
            </option>
          ))}
        </select>
      </label>

      <div className="plugin-browser__list" role="group" aria-label={view === 'explore' ? t('plugin.officialPluginsAria') : t('plugin.installedPluginsAria')}>
        {rows.length === 0 ? (
          <div className="plugin-browser__empty">
            <Icon name="puzzle" size={22} />
            <p>{query === '' ? (view === 'installed' ? t('plugin.emptyInstalled') : t('plugin.emptyView')) : t('plugin.emptySearch')}</p>
          </div>
        ) : (
          rows.map((row) => {
            const id = row.catalog?.id ?? row.installed!.id;
            const name = row.catalog?.name ?? row.installed!.name;
            const description = row.catalog?.description ?? row.installed!.description;
            const icon = row.catalog?.icon;
            const rowOfficial = row.catalog !== undefined && official;
            const update = row.catalog !== undefined && updateAvailable(row.catalog, row.installed);
            return (
              <button
                key={id}
                type="button"
                className={`plugin-browser__item${selectedId === id ? ' is-selected' : ''}`}
                aria-current={selectedId === id ? 'true' : undefined}
                onClick={() => props.onSelect(id)}
              >
                <span className="plugin-browser__icon" aria-hidden="true">
                  {icon === undefined ? (
                    <Icon name="puzzle" size={18} />
                  ) : (
                    <img src={catalogAssetUrl(catalog.repository, catalog.commit, icon)} alt="" loading="lazy" />
                  )}
                </span>
                <span className="plugin-browser__body">
                  <span className="plugin-browser__title">
                    <strong>{name}</strong>
                    {rowOfficial ? <span className="plugin-badge plugin-badge--official">{t('plugin.badgeOfficial')}</span> : null}
                    {row.installed !== undefined ? <span className="plugin-badge plugin-badge--installed">{t('plugin.badgeInstalled')}</span> : null}
                    {update ? <span className="plugin-badge plugin-badge--update">{t('plugin.badgeUpdate')}</span> : null}
                  </span>
                  <span className="plugin-browser__description">{description}</span>
                  <span className="plugin-browser__meta">
                    {t(CATEGORY_LABEL_KEYS[row.catalog?.category ?? row.installed!.category])} · v{row.catalog?.version ?? row.installed!.version}
                  </span>
                </span>
                <Icon className="plugin-browser__chevron" name="chevron" size={12} />
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
