import { useEffect, useState } from 'react';
import { describeError, type StudioApi } from '../api/client.js';
import { Button } from '../components/Button.js';
import { PERMISSION_LABELS, type InstalledPlugin, type PluginPermission } from './types.js';

export function PluginAccess({
  client,
  plugin,
  onChanged,
}: {
  client: StudioApi;
  plugin: InstalledPlugin;
  onChanged: () => Promise<void>;
}) {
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
      setNotice(enabled ? `${plugin.name} is enabled.` : `${plugin.name} is disabled.`);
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
        <h3>Access</h3>
        <p>
          A plugin runs its own JavaScript on this computer and receives only the access approved here. Write actions can
          change files; spend and send actions ask for confirmation each time.
        </p>
      </div>

      {plugin.error === undefined ? null : <p className="plugin-alert plugin-alert--error" role="alert">{plugin.error}</p>}
      {error === null ? null : <p className="plugin-alert plugin-alert--error" role="alert">{error}</p>}
      {notice === null ? null : <p className="plugin-alert" role="status">{notice}</p>}

      {plugin.permissions.length === 0 ? (
        <p className="plugin-access__empty">This plugin asks for no special access.</p>
      ) : (
        <fieldset className="plugin-access__permissions">
          <legend>Requested permissions</legend>
          {plugin.permissions.map((permission) => (
            <label key={permission} className="plugin-access__permission">
              <input
                type="checkbox"
                checked={grants.includes(permission)}
                disabled={busy}
                onChange={() => toggle(permission)}
              />
              <span>
                <strong>{PERMISSION_LABELS[permission]}</strong>
                <code>{permission}</code>
              </span>
            </label>
          ))}
          {complete ? null : <p className="plugin-alert">Every requested permission must be approved before this plugin can run.</p>}
        </fieldset>
      )}

      {plugin.networkHosts === undefined || plugin.networkHosts.length === 0 ? null : (
        <div className="plugin-access__hosts">
          <h4>Network hosts</h4>
          <p>{plugin.networkHosts.join(', ')}</p>
        </div>
      )}

      <div className="plugin-access__buttons">
        {plugin.enabled ? (
          <Button disabled={busy} onClick={() => void save(false)}>Disable</Button>
        ) : (
          <Button variant="primary" disabled={busy || !complete} onClick={() => void save(true)}>Enable</Button>
        )}
        {plugin.enabled && changed ? (
          <Button disabled={busy || !complete} onClick={() => void save(true)}>Update access</Button>
        ) : null}
        {removing ? (
          <>
            <Button variant="danger" disabled={busy} onClick={() => void remove()}>Confirm remove</Button>
            <Button disabled={busy} onClick={() => setRemoving(false)}>Keep</Button>
          </>
        ) : (
          <Button disabled={busy} onClick={() => setRemoving(true)}>Remove</Button>
        )}
      </div>
      <p className="plugin-access__remove">Removing a plugin deletes its installed files. Plugin data stays on this computer.</p>
    </div>
  );
}
