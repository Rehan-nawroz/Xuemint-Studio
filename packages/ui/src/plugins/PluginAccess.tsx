import { useEffect, useState } from 'react';
import { describeError, type StudioApi } from '../api/client.js';
import { Button } from '../components/Button.js';
import { useT } from '../i18n/index.js';
import { PERMISSION_LABEL_KEYS, type InstalledPlugin, type PluginPermission } from './types.js';

export function PluginAccess({
  client,
  plugin,
  onChanged,
}: {
  client: StudioApi;
  plugin: InstalledPlugin;
  onChanged: () => Promise<void>;
}) {
  const t = useT();
  const [grants, setGrants] = useState<PluginPermission[]>(plugin.granted);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);

  useEffect(() => {
    setGrants(plugin.granted);
  }, [plugin.granted]);

  const complete = plugin.permissions.every((permission) => grants.includes(permission));
  const changed = grants.length !== plugin.granted.length || grants.some((permission) => !plugin.granted.includes(permission));

  async function save(enabled: boolean): Promise<void> {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await client.put(`api/plugins/${encodeURIComponent(plugin.id)}`, { enabled, granted: grants });
      await onChanged();
      setNotice(t(enabled ? 'plugin.enabledNotice' : 'plugin.disabledNotice', { name: plugin.name }));
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setBusy(false);
    }
  }

  async function remove(): Promise<void> {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await client.del(`api/plugins/${encodeURIComponent(plugin.id)}`);
      setRemoving(false);
      await onChanged();
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setBusy(false);
    }
  }

  function toggle(permission: PluginPermission): void {
    setGrants((current) =>
      current.includes(permission) ? current.filter((entry) => entry !== permission) : [...current, permission],
    );
  }

  return (
    <div className="plugin-access">
      <div className="plugin-access__lead">
        <h3>{t('plugin.accessTab')}</h3>
        <p>{t('plugin.accessLead')}</p>
      </div>

      {plugin.error === undefined ? null : <p className="plugin-alert plugin-alert--error" role="alert">{plugin.error}</p>}
      {error === null ? null : <p className="plugin-alert plugin-alert--error" role="alert">{error}</p>}
      {notice === null ? null : <p className="plugin-alert" role="status">{notice}</p>}

      {plugin.permissions.length === 0 ? (
        <p className="plugin-access__empty">{t('plugin.noAccessRequested')}</p>
      ) : (
        <fieldset className="plugin-access__permissions">
          <legend>{t('plugin.requestedPermissions')}</legend>
          {plugin.permissions.map((permission) => (
            <label key={permission} className="plugin-access__permission">
              <input
                type="checkbox"
                checked={grants.includes(permission)}
                disabled={busy}
                onChange={() => toggle(permission)}
              />
              <span>
                <strong>{t(PERMISSION_LABEL_KEYS[permission])}</strong>
                <code>{permission}</code>
              </span>
            </label>
          ))}
          {complete ? null : <p className="plugin-alert">{t('plugin.mustApproveAll')}</p>}
        </fieldset>
      )}

      {plugin.networkHosts === undefined || plugin.networkHosts.length === 0 ? null : (
        <div className="plugin-access__hosts">
          <h4>{t('plugin.networkHosts')}</h4>
          <p>{plugin.networkHosts.join(', ')}</p>
        </div>
      )}

      <div className="plugin-access__buttons">
        {plugin.enabled ? (
          <Button disabled={busy} onClick={() => void save(false)}>{t('plugin.disable')}</Button>
        ) : (
          <Button variant="primary" disabled={busy || !complete} onClick={() => void save(true)}>{t('plugin.enable')}</Button>
        )}
        {plugin.enabled && changed ? (
          <Button disabled={busy || !complete} onClick={() => void save(true)}>{t('plugin.updateAccess')}</Button>
        ) : null}
        {removing ? (
          <>
            <Button variant="danger" disabled={busy} onClick={() => void remove()}>{t('plugin.confirmRemove')}</Button>
            <Button disabled={busy} onClick={() => setRemoving(false)}>{t('plugin.keep')}</Button>
          </>
        ) : (
          <Button disabled={busy} onClick={() => setRemoving(true)}>{t('plugin.remove')}</Button>
        )}
      </div>
      <p className="plugin-access__remove">{t('plugin.removeHint')}</p>
    </div>
  );
}
