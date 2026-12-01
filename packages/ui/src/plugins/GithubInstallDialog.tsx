import { useEffect, useState } from 'react';
import { describeError, type StudioApi } from '../api/client.js';
import { Button } from '../components/Button.js';
import { Icon } from '../components/Icon.js';
import { PluginReadme } from './PluginReadme.js';
import { PERMISSION_LABELS, type GithubPreview, type InstallResponse } from './types.js';

export function GithubInstallDialog({
  client,
  onInstalled,
  onClose,
}: {
  client: StudioApi;
  onInstalled: (id: string) => Promise<void>;
  onClose: () => void;
}) {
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
      <div className="dialog plugin-github" role="dialog" aria-modal="true" aria-label="Install from GitHub">
        <header className="dialog__header">
          <div>
            <p className="plugin-eyebrow">External source</p>
            <h2 className="dialog__title">Install from GitHub</h2>
          </div>
          <Button onClick={onClose} disabled={busy}>Close</Button>
        </header>
        <form
          className="plugin-github__form"
          onSubmit={(event) => {
            event.preventDefault();
            void check();
          }}
        >
          <label className="field">
            <span>Repository URL</span>
            <span className="plugin-github__url">
              <input
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                placeholder="https://github.com/owner/repository"
                autoFocus
              />
              <Button type="submit" disabled={busy || url.trim() === ''}>{busy && preview === null ? 'Checking…' : 'Preview'}</Button>
            </span>
            <small>Public repositories only. You can also paste a link to a plugin folder.</small>
          </label>
        </form>

        {error === null ? null : <p className="plugin-alert plugin-alert--error" role="alert">{error}</p>}

        {preview === null ? (
          <div className="plugin-github__empty">
            <Icon name="puzzle" size={24} />
            <p>Preview the source before anything is downloaded.</p>
          </div>
        ) : (
          <div className="plugin-github__preview">
            <div className="plugin-github__identity">
              <div>
                <h3>{preview.manifest.name}</h3>
                <p>{preview.repository} · v{preview.manifest.version}</p>
              </div>
              <span className={`plugin-badge ${preview.verified ? 'plugin-badge--official' : 'plugin-badge--warning'}`}>
                {preview.verified ? 'Official' : 'Unverified'}
              </span>
            </div>
            {preview.verified ? null : (
              <p className="plugin-alert plugin-alert--warning">
                Unverified source — use at your own risk. This plugin comes from a public repository that is not the official catalog.
              </p>
            )}
            <dl className="plugin-github__facts">
              <div><dt>Repository</dt><dd>{preview.repository}</dd></div>
              <div><dt>Folder</dt><dd>{preview.path}</dd></div>
              <div><dt>License</dt><dd>{preview.license ?? 'Not declared'}</dd></div>
              <div><dt>Commit</dt><dd><code>{preview.commit.slice(0, 10)}</code></dd></div>
            </dl>
            <div className="plugin-github__permissions">
              <h4>Requests</h4>
              {preview.manifest.permissions.length === 0 ? (
                <p>No special access.</p>
              ) : (
                <ul>
                  {preview.manifest.permissions.map((permission) => (
                    <li key={permission}>{PERMISSION_LABELS[permission]}</li>
                  ))}
                </ul>
              )}
            </div>
            {preview.readme === null ? (
              preview.readmeError === undefined ? null : <p className="plugin-alert">The readme could not be read: {preview.readmeError}</p>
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
                {busy ? 'Installing…' : preview.verified ? 'Install plugin' : 'Install anyway'}
              </Button>
              <Button disabled={busy} onClick={onClose}>Cancel</Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
