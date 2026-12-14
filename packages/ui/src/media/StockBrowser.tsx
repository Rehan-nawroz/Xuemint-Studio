import { useEffect, useState } from 'react';
import type { Asset } from '@xuemint/schema';
import type { StudioApi } from '../api/client.js';
import { describeError } from '../api/client.js';
import { Icon } from '../components/Icon.js';
import { useT } from '../i18n/index.js';

type StockPhoto = {
  id: string;
  name: string;
  width: number;
  height: number;
  license: string;
  credit: string;
};

export function StockBrowser({
  dir,
  client,
  onImported,
}: {
  dir: string;
  client: StudioApi;
  onImported: (asset: Asset) => void;
}) {
  const t = useT();
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [keyDraft, setKeyDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<StockPhoto[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [importing, setImporting] = useState<string | null>(null);
  const [url, setUrl] = useState('');
  const [webBusy, setWebBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void client
      .get<{ configured: boolean }>('api/stock')
      .then((reply) => {
        if (live) setConfigured(reply.configured);
      })
      .catch((failure: unknown) => {
        if (live) setError(describeError(failure));
      });
    return () => {
      live = false;
    };
  }, [client]);

  async function saveKey(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await client.put('api/stock/key', { key: keyDraft.trim() });
      setConfigured(true);
      setKeyDraft('');
      setNotice(t('media.stockKeyStored'));
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setSaving(false);
    }
  }

  async function clearKey(): Promise<void> {
    setSaving(true);
    setError(null);
    try {
      await client.del('api/stock/key');
      setConfigured(false);
      setResults(null);
      setNotice(t('media.stockKeyRemoved'));
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setSaving(false);
    }
  }

  async function search(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (query.trim().length < 2) {
      setError(t('media.stockQueryHint'));
      return;
    }
    setSearching(true);
    setError(null);
    setNotice(null);
    try {
      const reply = await client.get<{ items: StockPhoto[] }>(`api/stock/search?q=${encodeURIComponent(query.trim())}`);
      setResults(reply.items);
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setSearching(false);
    }
  }

  async function add(photo: StockPhoto): Promise<void> {
    setImporting(photo.id);
    setError(null);
    try {
      const reply = await client.post<{ asset: Asset }>(`api/projects/${encodeURIComponent(dir)}/stock/${photo.id}`);
      onImported(reply.asset);
      setNotice(t('media.importedNamed', { name: photo.name }));
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setImporting(null);
    }
  }

  async function addUrl(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    setWebBusy(true);
    setError(null);
    setNotice(null);
    try {
      const reply = await client.post<{ asset: Asset }>(`api/projects/${encodeURIComponent(dir)}/assets/import-url`, { url: url.trim() });
      onImported(reply.asset);
      setUrl('');
      setNotice(t('media.importedFromWeb'));
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setWebBusy(false);
    }
  }

  if (configured === null) return <p className="media-pool__empty">{t('media.readingConnected')}</p>;

  return (
    <section className="stock" aria-label={t('media.connectedSources')}>
      <div className="stock__web">
        <h3>{t('media.fromWebAddress')}</h3>
        <p>{t('media.fromWebDesc')}</p>
        <form className="stock__row" onSubmit={(event) => void addUrl(event)}>
          <input
            type="url"
            value={url}
            required
            placeholder="https://..."
            aria-label={t('media.mediaAddress')}
            onChange={(event) => setUrl(event.target.value)}
          />
          <button type="submit" className="button button--primary" disabled={webBusy}>
            {webBusy ? t('media.downloading') : t('common.import')}
          </button>
        </form>
      </div>
      <div className="stock__key">
        <h3>{t('media.stockLibrary')}</h3>
        {configured ? (
          <div className="stock__connected">
            <p>{t('media.stockConnected')}</p>
            <button type="button" className="button button--ghost" disabled={saving} onClick={() => void clearKey()}>
              {t('media.removeKey')}
            </button>
          </div>
        ) : (
          <form onSubmit={(event) => void saveKey(event)}>
            <p>{t('media.stockSetup')}</p>
            <div className="stock__row">
              <input
                type="password"
                value={keyDraft}
                required
                minLength={8}
                autoComplete="off"
                placeholder={t('media.stockKeyPlaceholder')}
                aria-label={t('media.stockKeyPlaceholder')}
                onChange={(event) => setKeyDraft(event.target.value)}
              />
              <button type="submit" className="button button--primary" disabled={saving}>
                {saving ? t('common.saving') : t('media.connect')}
              </button>
            </div>
          </form>
        )}
      </div>
      {configured ? (
        <form className="stock__search" onSubmit={(event) => void search(event)}>
          <label className="media-pool__search">
            <Icon name="search" size={13} />
            <input
              type="search"
              value={query}
              placeholder={t('media.searchStock')}
              aria-label={t('media.searchStock')}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <button type="submit" className="button button--primary" disabled={searching}>
            {searching ? t('common.searching') : t('common.search')}
          </button>
        </form>
      ) : null}
      {error === null ? null : <p role="alert" className="media-pool__error">{error}</p>}
      {notice === null ? null : <p className="media-pool__notice">{notice}</p>}
      {results === null ? null : results.length === 0 ? (
        <p className="media-pool__empty">{t('media.noStockMatch')}</p>
      ) : (
        <div className="stock__grid">
          {results.map((photo) => (
            <article key={photo.id} className="stock__card">
              <img src={`api/projects/${encodeURIComponent(dir)}/stock/preview/${photo.id}`} alt={photo.name} loading="lazy" />
              <div className="stock__card-copy">
                <strong>{photo.name}</strong>
                <span>{photo.credit}</span>
                <button
                  type="button"
                  className="button button--ghost"
                  aria-label={t('media.importNamed', { name: photo.name })}
                  disabled={importing !== null}
                  onClick={() => void add(photo)}
                >
                  {importing === photo.id ? t('common.importing') : t('common.import')}
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}