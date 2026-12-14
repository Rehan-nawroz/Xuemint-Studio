import { useEffect, useState } from 'react';
import { describeError, type StudioApi } from '../api/client.js';
import { Button } from '../components/Button.js';
import { Icon } from '../components/Icon.js';
import { useT } from '../i18n/index.js';
import { PluginReadme } from './PluginReadme.js';
import { PERMISSION_LABEL_KEYS, type GithubPreview, type InstallResponse } from './types.js';

export function GithubInstallDialog({
  client,
  onInstalled,
  onClose,
}: {
  client: StudioApi;
  onInstalled: (id: string) => Promise<void>;
  onClose: () => void;
}) {
  const t = useT();
  const [url, setUrl] = useState('');
  const [preview, setPreview] = useState<GithubPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    function escape(event: KeyboardEvent): void {
      if (event.key === 'Escape' && !busy) onClose();
    }
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [busy, onClose]);

  async function check(): Promise<void> {
    setBusy(true);
    setError(null);
    setPreview(null);
    try {
      const answer = await client.post<{ preview: GithubPreview }>('api/plugin-catalog/github/preview', { url: url.trim() });
      setPreview(answer.preview);
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setBusy(false);
    }
  }

  async function install(): Promise<void> {
    if (preview === null) return;
    setBusy(true);
    setError(null);
    try {
      const answer = await client.post<InstallResponse>('api/plugin-catalog/github/install', { url: url.trim(), commit: preview.commit });
      await onInstalled(answer.manifest.id);
      onClose();
    } catch (failure) {
      setError(describeError(failure));
      setBusy(false);
    }
  }

  return (
    <div className="scrim">
      <div className="dialog plugin-github" role="dialog" aria-modal="true" aria-label={t('plugin.installFromGithub')}>
        <header className="dialog__header">
          <div>
            <p className="plugin-eyebrow">{t('plugin.externalSource')}</p>
            <h2 className="dialog__title">{t('plugin.installFromGithub')}</h2>
          </div>
          <Button onClick={onClose} disabled={busy}>{t('common.close')}</Button>
        </header>
        <form
          className="plugin-github__form"
          onSubmit={(event) => {
            event.preventDefault();
            void check();
          }}
        >
          <label className="field">
            <span>{t('plugin.repositoryUrl')}</span>
            <span className="plugin-github__url">
              <input
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                placeholder="https://github.com/owner/repository"
                autoFocus
              />
              <Button type="submit" disabled={busy || url.trim() === ''}>{busy && preview === null ? t('plugin.checking') : t('plugin.preview')}</Button>
            </span>
            <small>{t('plugin.publicReposOnly')}</small>
          </label>
        </form>

        {error === null ? null : <p className="plugin-alert plugin-alert--error" role="alert">{error}</p>}

        {preview === null ? (
          <div className="plugin-github__empty">
            <Icon name="puzzle" size={24} />
            <p>{t('plugin.previewHint')}</p>
          </div>
        ) : (
          <div className="plugin-github__preview">
            <div className="plugin-github__identity">
              <div>
                <h3>{preview.manifest.name}</h3>
                <p>{preview.repository} · v{preview.manifest.version}</p>
              </div>
              <span className={`plugin-badge ${preview.verified ? 'plugin-badge--official' : 'plugin-badge--warning'}`}>
                {preview.verified ? t('plugin.badgeOfficial') : t('plugin.badgeUnverified')}
              </span>
            </div>
            {preview.verified ? null : (
              <p className="plugin-alert plugin-alert--warning">
                {t('plugin.unverifiedSource')} {t('plugin.unverifiedGithubBody')}
              </p>
            )}
            <dl className="plugin-github__facts">
              <div><dt>{t('plugin.repository')}</dt><dd>{preview.repository}</dd></div>
              <div><dt>{t('plugin.folder')}</dt><dd>{preview.path}</dd></div>
              <div><dt>{t('plugin.license')}</dt><dd>{preview.license ?? t('plugin.notDeclared')}</dd></div>
              <div><dt>{t('plugin.commit')}</dt><dd><code>{preview.commit.slice(0, 10)}</code></dd></div>
            </dl>
            <div className="plugin-github__permissions">
              <h4>{t('plugin.requests')}</h4>
              {preview.manifest.permissions.length === 0 ? (
                <p>{t('plugin.noSpecialAccess')}</p>
              ) : (
                <ul>
                  {preview.manifest.permissions.map((permission) => (
                    <li key={permission}>{t(PERMISSION_LABEL_KEYS[permission])}</li>
                  ))}
                </ul>
              )}
            </div>
            {preview.readme === null ? (
              preview.readmeError === undefined ? null : <p className="plugin-alert">{t('plugin.readmeError', { error: preview.readmeError })}</p>
            ) : (
              <div className="plugin-github__readme">
                <PluginReadme
                  readme={preview.readme}
                  repository={preview.repository}
                  commit={preview.commit}
                  path={preview.path}
                />
              </div>
            )}
            <div className="plugin-github__buttons">
              <Button variant="primary" disabled={busy} onClick={() => void install()}>
                {busy ? t('plugin.installing') : preview.verified ? t('plugin.install') : t('plugin.installAnyway')}
              </Button>
              <Button disabled={busy} onClick={onClose}>{t('common.cancel')}</Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
