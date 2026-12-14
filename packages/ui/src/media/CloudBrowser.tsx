import { useCallback, useEffect, useState } from 'react';
import type { Asset } from '@xuemint/schema';
import type { StudioApi } from '../api/client.js';
import { describeError } from '../api/client.js';
import { Icon } from '../components/Icon.js';
import { useT } from '../i18n/index.js';

type Provider = {
  id: string;
  label: string;
  docsUrl: string;
  secretHint: string;
  configured: boolean;
  account: { label: string; connectedAt: number } | null;
};

type CloudFile = {
  id: string;
  name: string;
  kind: 'image' | 'video' | 'audio';
  size: number;
  modifiedAt: string;
};

type Listing = { items: CloudFile[]; next: string | null; loading: boolean };

function sizeLabel(bytes: number): string {
  if (bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function dateLabel(value: string): string {
  if (value === '') return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString();
}

export function CloudBrowser({
  dir,
  client,
  onImported,
}: {
  dir: string;
  client: StudioApi;
  onImported: (asset: Asset) => void;
}) {
  const t = useT();
  const [providers, setProviders] = useState<Provider[] | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [listings, setListings] = useState<Record<string, Listing>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadProviders = useCallback(async (): Promise<void> => {
    try {
      const reply = await client.get<{ providers: Provider[] }>('api/cloud');
      setProviders(Array.isArray(reply.providers) ? reply.providers : []);
    } catch (failure) {
      setError(describeError(failure));
    }
  }, [client]);

  useEffect(() => {
    void loadProviders();
    const onFocus = (): void => {
      void loadProviders();
    };
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
    };
  }, [loadProviders]);

  async function openUrl(url: string): Promise<boolean> {
    const bridge = window.xuemint;
    if (bridge?.openExternal === undefined) {
      setError(t('media.cloudDesktopSignIn'));
      return false;
    }
    try {
      await bridge.openExternal(url);
      return true;
    } catch {
      setError(t('media.cloudSignInFailed'));
      return false;
    }
  }

  function beginEdit(provider: Provider): void {
    setEditing(provider.id);
    setClientId('');
    setClientSecret('');
    setError(null);
    setNotice(null);
  }

  async function saveApp(event: React.FormEvent, provider: Provider): Promise<void> {
    event.preventDefault();
    setBusy(`save:${provider.id}`);
    setError(null);
    setNotice(null);
    try {
      const reply = await client.put<{ providers: Provider[] }>(`api/cloud/${encodeURIComponent(provider.id)}/config`, {
        clientId: clientId.trim(),
        clientSecret: clientSecret.trim(),
      });
      setProviders(reply.providers);
      setEditing(null);
      setClientSecret('');
      setNotice(t('media.cloudAppReady', { name: provider.label }));
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setBusy(null);
    }
  }

  async function connect(provider: Provider): Promise<void> {
    setBusy(`connect:${provider.id}`);
    setError(null);
    setNotice(null);
    try {
      const reply = await client.post<{ url: string }>(`api/cloud/${encodeURIComponent(provider.id)}/start`);
      if (await openUrl(reply.url)) {
        setNotice(t('media.cloudFinishSignIn', { name: provider.label }));
      }
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setBusy(null);
    }
  }

  async function disconnect(provider: Provider): Promise<void> {
    setBusy(`disconnect:${provider.id}`);
    setError(null);
    setNotice(null);
    try {
      await client.del(`api/cloud/${encodeURIComponent(provider.id)}`);
      setListings((current) => {
        const next = { ...current };
        delete next[provider.id];
        return next;
      });
      if (open === provider.id) setOpen(null);
      await loadProviders();
      setNotice(t('media.cloudDisconnected', { name: provider.label }));
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setBusy(null);
    }
  }

  async function loadFiles(provider: Provider, cursor: string | null): Promise<void> {
    setListings((current) => ({
      ...current,
      [provider.id]: {
        items: current[provider.id]?.items ?? [],
        next: current[provider.id]?.next ?? null,
        loading: true,
      },
    }));
    setError(null);
    try {
      const suffix = cursor === null ? '' : `?cursor=${encodeURIComponent(cursor)}`;
      const reply = await client.get<{ items: CloudFile[]; next: string | null }>(
        `api/cloud/${encodeURIComponent(provider.id)}/files${suffix}`,
      );
      setListings((current) => ({
        ...current,
        [provider.id]: {
          items: cursor === null ? reply.items : [...(current[provider.id]?.items ?? []), ...reply.items],
          next: reply.next,
          loading: false,
        },
      }));
    } catch (failure) {
      setError(describeError(failure));
      setListings((current) => ({
        ...current,
        [provider.id]: { items: current[provider.id]?.items ?? [], next: null, loading: false },
      }));
      void loadProviders();
    }
  }

  function browse(provider: Provider): void {
    if (open === provider.id) {
      setOpen(null);
      return;
    }
    setOpen(provider.id);
    const listing = listings[provider.id];
    if (listing === undefined) void loadFiles(provider, null);
  }

  async function importFile(provider: Provider, file: CloudFile): Promise<void> {
    setBusy(`import:${provider.id}:${file.id}`);
    setError(null);
    setNotice(null);
    try {
      const reply = await client.post<{ asset: Asset }>(
        `api/projects/${encodeURIComponent(dir)}/cloud/${encodeURIComponent(provider.id)}/${encodeURIComponent(file.id)}`,
      );
      onImported(reply.asset);
      setNotice(t('media.importedNamed', { name: file.name }));
    } catch (failure) {
      setError(describeError(failure));
      void loadProviders();
    } finally {
      setBusy(null);
    }
  }

  if (providers === null) return <p className="media-pool__empty">{t('media.readingCloud')}</p>;

  return (
    <section className="cloud" aria-label={t('media.cloudDrives')}>
      <header className="cloud__head">
        <div>
          <h3>{t('media.cloudDrives')}</h3>
          <p>{t('media.cloudDesc')}</p>
        </div>
      </header>
      {error === null ? null : <p role="alert" className="media-pool__error">{error}</p>}
      {notice === null ? null : <p className="media-pool__notice">{notice}</p>}
      {providers.map((provider) => {
        const listing = listings[provider.id];
        return (
          <article key={provider.id} className="cloud__provider" aria-label={provider.label}>
            <header className="cloud__provider-head">
              <Icon name="folder" size={14} />
              <strong>{provider.label}</strong>
              <span className={provider.account === null ? 'cloud__state' : 'cloud__state cloud__state--on'}>
                {provider.account === null ? t('media.notConnected') : t('media.connectedAs', { account: provider.account.label })}
              </span>
            </header>
            {provider.account === null ? (
              <>
                {editing === provider.id ? (
                  <form className="cloud__form" onSubmit={(event) => void saveApp(event, provider)}>
                    <p>{provider.secretHint}</p>
                    <label>
                      {t('media.cloudClientId')}
                      <input
                        value={clientId}
                        required
                        maxLength={500}
                        autoComplete="off"
                        onChange={(event) => setClientId(event.target.value)}
                      />
                    </label>
                    <label>
                      {t('media.cloudClientSecret')}
                      <input
                        type="password"
                        value={clientSecret}
                        maxLength={500}
                        autoComplete="off"
                        onChange={(event) => setClientSecret(event.target.value)}
                      />
                    </label>
                    <div className="cloud__actions">
                      <button type="submit" className="button button--primary" disabled={busy !== null}>
                        {busy === `save:${provider.id}` ? t('common.saving') : t('media.cloudSaveApp')}
                      </button>
                      <button type="button" className="button button--ghost" onClick={() => setEditing(null)}>
                        {t('common.cancel')}
                      </button>
                      <button
                        type="button"
                        className="cloud__link"
                        onClick={() => void openUrl(provider.docsUrl)}
                      >
                        {t('media.cloudCreateApp')}
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="cloud__actions">
                    <button
                      type="button"
                      className="button button--primary"
                      disabled={busy !== null}
                      onClick={() => (provider.configured ? void connect(provider) : beginEdit(provider))}
                    >
                      {busy === `connect:${provider.id}`
                        ? t('media.cloudOpening')
                        : provider.configured
                          ? t('media.connect')
                          : t('media.cloudSetUpApp')}
                    </button>
                    {provider.configured ? (
                      <button type="button" className="button button--ghost" onClick={() => beginEdit(provider)}>
                        {t('media.cloudChangeApp')}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="cloud__link"
                      onClick={() => void openUrl(provider.docsUrl)}
                    >
                      {t('media.cloudCreateApp')}
                    </button>
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="cloud__actions">
                  <button type="button" className="button button--primary" onClick={() => browse(provider)}>
                    {open === provider.id ? t('media.hideFiles') : t('media.browseFiles')}
                  </button>
                  <button
                    type="button"
                    className="button button--ghost"
                    disabled={busy !== null}
                    onClick={() => void disconnect(provider)}
                  >
                    {busy === `disconnect:${provider.id}` ? t('media.cloudDisconnecting') : t('media.disconnect')}
                  </button>
                </div>
                {open === provider.id ? (
                  <div className="cloud__files">
                    {listing === undefined || (listing.loading && listing.items.length === 0) ? (
                      <p className="media-pool__empty">{t('common.loading')}</p>
                    ) : listing.items.length === 0 ? (
                      <p className="media-pool__empty">{t('media.cloudEmpty')}</p>
                    ) : (
                      listing.items.map((file) => (
                        <div key={file.id} className="cloud__file">
                          <Icon name={file.kind === 'audio' ? 'volume' : 'film'} size={13} />
                          <div className="cloud__file-copy">
                            <strong>{file.name}</strong>
                            <span>
                              {[file.kind, sizeLabel(file.size), dateLabel(file.modifiedAt)].filter((part) => part !== '').join(' · ')}
                            </span>
                          </div>
                          <button
                            type="button"
                            className="button button--ghost"
                            aria-label={t('media.importNamed', { name: file.name })}
                            disabled={busy !== null}
                            onClick={() => void importFile(provider, file)}
                          >
                            {busy === `import:${provider.id}:${file.id}` ? t('common.importing') : t('common.import')}
                          </button>
                        </div>
                      ))
                    )}
                    {listing !== undefined && listing.next !== null ? (
                      <button
                        type="button"
                        className="button button--ghost cloud__more"
                        disabled={listing.loading}
                        onClick={() => void loadFiles(provider, listing.next)}
                      >
                        {listing.loading ? t('common.loading') : t('media.loadMoreFiles')}
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </>
            )}
          </article>
        );
      })}
    </section>
  );
}
