import { useEffect, useState } from 'react';
import type { Asset } from '@mintdit/schema';
import type { StudioApi } from '../api/client.js';
import { describeError } from '../api/client.js';
import { Icon } from '../components/Icon.js';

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
      setNotice('The stock key is stored for this Studio.');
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
      setNotice('The stock key was removed.');
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setSaving(false);
    }
  }

  async function search(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (query.trim().length < 2) {
      setError('Search for a stock image with two to eighty characters.');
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
      setNotice(`Imported ${photo.name}.`);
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
      setNotice('Imported the file from the web address.');
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setWebBusy(false);
    }
  }

  if (configured === null) return <p className="media-pool__empty">Reading connected sources...</p>;

  return (
    <section className="stock" aria-label="Connected sources">
      <div className="stock__web">
        <h3>From a web address</h3>
        <p>Download one public image, clip, or audio file into this project.</p>
        <form className="stock__row" onSubmit={(event) => void addUrl(event)}>
          <input
            type="url"
            value={url}
            required
            placeholder="https://..."
            aria-label="Media address"
            onChange={(event) => setUrl(event.target.value)}
          />
          <button type="submit" className="button button--primary" disabled={webBusy}>
            {webBusy ? 'Downloading...' : 'Import'}
          </button>
        </form>
      </div>
      <div className="stock__key">
        <h3>Stock library</h3>
        {configured ? (
          <div className="stock__connected">
            <p>A key is connected. Search licensed stills below.</p>
            <button type="button" className="button button--ghost" disabled={saving} onClick={() => void clearKey()}>
              Remove key
            </button>
          </div>
        ) : (
          <form onSubmit={(event) => void saveKey(event)}>
            <p>Add an API key for the stock photo service. It is stored only in this Studio's settings.</p>
            <div className="stock__row">
              <input
                type="password"
                value={keyDraft}
                required
                minLength={8}
                autoComplete="off"
                placeholder="Stock API key"
                aria-label="Stock API key"
                onChange={(event) => setKeyDraft(event.target.value)}
              />
              <button type="submit" className="button button--primary" disabled={saving}>
                {saving ? 'Saving...' : 'Connect'}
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
              placeholder="Search stock stills"
              aria-label="Search stock stills"
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <button type="submit" className="button button--primary" disabled={searching}>
            {searching ? 'Searching...' : 'Search'}
          </button>
        </form>
      ) : null}
      {error === null ? null : <p role="alert" className="media-pool__error">{error}</p>}
      {notice === null ? null : <p className="media-pool__notice">{notice}</p>}
      {results === null ? null : results.length === 0 ? (
        <p className="media-pool__empty">No stock stills match that search.</p>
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
                  aria-label={`Import ${photo.name}`}
                  disabled={importing !== null}
                  onClick={() => void add(photo)}
                >
                  {importing === photo.id ? 'Importing...' : 'Import'}
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}