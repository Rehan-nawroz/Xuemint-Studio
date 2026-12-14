import { useEffect, useMemo, useState } from 'react';
import type { Asset } from '@xuemint/schema';
import type { StudioApi } from '../api/client.js';
import { describeError } from '../api/client.js';
import { Icon } from '../components/Icon.js';
import { useT } from '../i18n/index.js';

type LibraryItem = {
  id: string;
  name: string;
  kind: 'image' | 'video' | 'audio';
  width: number | null;
  height: number | null;
  duration: number | null;
  orientation: 'landscape' | 'portrait' | 'square' | 'none';
  license: string;
  credit: string;
  description: string;
};

type KindFilter = 'all' | 'image' | 'video' | 'audio';

export function LibraryBrowser({
  dir,
  client,
  onImported,
}: {
  dir: string;
  client: StudioApi;
  onImported: (asset: Asset) => void;
}) {
  const t = useT();
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<KindFilter>('all');
  const [selected, setSelected] = useState<string | null>(null);
  const [importing, setImporting] = useState<string | null>(null);
  const [added, setAdded] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    let live = true;
    void client
      .get<{ items: LibraryItem[] }>('api/library')
      .then((reply) => {
        if (live) setItems(reply.items);
      })
      .catch((failure: unknown) => {
        if (live) setError(describeError(failure));
      });
    return () => {
      live = false;
    };
  }, [client]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (items ?? []).filter((item) => {
      if (kind !== 'all' && item.kind !== kind) return false;
      if (needle === '') return true;
      return `${item.name} ${item.description} ${item.credit}`.toLowerCase().includes(needle);
    });
  }, [items, kind, query]);

  const chosen = filtered.find((item) => item.id === selected) ?? null;

  async function add(item: LibraryItem): Promise<void> {
    setImporting(item.id);
    setError(null);
    try {
      const reply = await client.post<{ asset: Asset }>(`api/projects/${encodeURIComponent(dir)}/library/${item.id}`);
      setAdded((current) => new Set(current).add(item.id));
      onImported(reply.asset);
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setImporting(null);
    }
  }

  return (
    <section className="library" aria-label={t('media.tabFree')}>
      <div className="library__filters">
        <label className="media-pool__search">
          <Icon name="search" size={13} />
          <input
            type="search"
            value={query}
            placeholder={t('media.searchFreePlaceholder')}
            aria-label={t('media.searchFreePlaceholder')}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <div className="library__kinds" role="group" aria-label={t('media.typeAria')}>
          {(['all', 'image', 'video', 'audio'] as const).map((value) => (
            <button
              key={value}
              type="button"
              className="library__kind"
              aria-pressed={kind === value}
              onClick={() => setKind(value)}
            >
              {value === 'all' ? t('common.all') : value === 'image' ? t('media.stills') : value === 'video' ? t('media.clips') : t('track.audio')}
            </button>
          ))}
        </div>
      </div>
      {error === null ? null : <p role="alert" className="media-pool__error">{error}</p>}
      {items === null ? (
        <p className="media-pool__empty">{t('media.readingFree')}</p>
      ) : filtered.length === 0 ? (
        <p className="media-pool__empty">{t('media.noFreeMatch')}</p>
      ) : (
        <div className="library__grid">
          {filtered.map((item) => (
            <button
              key={item.id}
              type="button"
              className="library__card"
              aria-pressed={selected === item.id}
              aria-label={t('media.previewNamed', { name: item.name })}
              onClick={() => setSelected((current) => (current === item.id ? null : item.id))}
            >
              {item.kind === 'audio' ? (
                <span className="library__sound"><Icon name="music" size={22} /></span>
              ) : item.kind === 'video' ? (
                <video
                  className="library__clip"
                  src={`api/library/${item.id}/file`}
                  muted
                  playsInline
                  preload="metadata"
                  aria-hidden="true"
                />
              ) : (
                <img src={`api/library/${item.id}/file`} alt="" loading="lazy" />
              )}
              <span className="library__card-name">{item.name}</span>
              <span className="library__card-meta">{item.kind === 'audio' ? t('track.audio') : item.kind === 'video' ? t('media.clip') : t('media.still')}</span>
            </button>
          ))}
        </div>
      )}
      {chosen === null ? null : (
        <aside className="library__detail" aria-label={t('media.detailsAria', { name: chosen.name })}>
          <button type="button" className="library__close" aria-label={t('media.closePreview')} onClick={() => setSelected(null)}>
            <Icon name="close" size={12} />
          </button>
          <div className="library__preview">
            {chosen.kind === 'image' ? (
              <img src={`api/library/${chosen.id}/file`} alt={chosen.name} />
            ) : chosen.kind === 'video' ? (
              <video src={`api/library/${chosen.id}/file`} controls preload="metadata" />
            ) : (
              <audio src={`api/library/${chosen.id}/file`} controls preload="metadata" />
            )}
          </div>
          <div className="library__detail-copy">
            <h3>{chosen.name}</h3>
            <p>{chosen.description}</p>
            <p className="library__license">
              {chosen.license} · {chosen.credit}
            </p>
            <button
              type="button"
              className="button button--primary"
              disabled={importing !== null || added.has(chosen.id)}
              onClick={() => void add(chosen)}
            >
              {added.has(chosen.id) ? t('media.inProject') : importing === chosen.id ? t('common.importing') : t('media.importToProject')}
            </button>
          </div>
        </aside>
      )}
    </section>
  );
}