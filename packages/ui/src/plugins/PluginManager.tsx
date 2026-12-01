import { useEffect, useMemo, useState } from 'react';
import { describeError, type StudioApi } from '../api/client.js';
import { Button } from '../components/Button.js';
import { Icon } from '../components/Icon.js';

type JsonProperty = {
  type?: string;
  title?: string;
  description?: string;
  enum?: Array<string | number>;
  default?: unknown;
  minimum?: number;
  maximum?: number;
};

type JsonSchema = {
  type?: string;
  properties?: Record<string, JsonProperty>;
  required?: string[];
};

type PluginAction = {
  id: string;
  title: string;
  description: string;
  effects: string[];
  permissions: string[];
  scope: 'project' | 'global';
  input?: JsonSchema;
  requiresConfirmation: boolean;
  available: boolean;
  missingPermissions: string[];
};

type PluginListing = {
  id: string;
  name: string;
  version: string;
  description: string;
  category?: 'text' | 'media' | 'audio' | 'workflow' | 'utility';
  icon?: string;
  status: 'ready' | 'disabled' | 'permission' | 'broken';
  enabled: boolean;
  permissions: string[];
  granted: string[];
  missingPermissions: string[];
  actions: PluginAction[];
  error?: string;
};

type FieldValue = string | boolean;
type PluginFilter = 'all' | 'ready' | 'attention' | 'disabled';

export type PluginManagerVariant = 'default' | 'panel';

const FILTERS: Array<{ id: PluginFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'ready', label: 'Ready' },
  { id: 'attention', label: 'Needs access' },
  { id: 'disabled', label: 'Off' },
];

const STATUS_LABEL: Record<PluginListing['status'], string> = {
  ready: 'Ready',
  disabled: 'Disabled',
  permission: 'Needs access',
  broken: 'Unavailable',
};

function actionKey(plugin: PluginListing, action: PluginAction): string {
  return `${plugin.id}:${action.id}`;
}

function propertiesOf(action: PluginAction): Record<string, JsonProperty> {
  return action.input?.properties ?? {};
}

function initialFields(action: PluginAction): Record<string, FieldValue> {
  const fields: Record<string, FieldValue> = {};
  for (const [name, property] of Object.entries(propertiesOf(action))) {
    if (property.type === 'boolean') fields[name] = false;
    else if (property.default !== undefined) fields[name] = String(property.default);
    else fields[name] = '';
  }
  return fields;
}

function requestInput(action: PluginAction, fields: Record<string, FieldValue>): Record<string, unknown> {
  const required = new Set(action.input?.required ?? []);
  const input: Record<string, unknown> = {};
  for (const [name, property] of Object.entries(propertiesOf(action))) {
    const value = fields[name];
    if (property.type === 'boolean') {
      input[name] = value === true;
      continue;
    }
    if (typeof value !== 'string') continue;
    if (value === '' && !required.has(name)) continue;
    if (property.type === 'number' || property.type === 'integer') {
      input[name] = Number(value);
      continue;
    }
    if (property.type === 'object' || property.type === 'array') {
      input[name] = JSON.parse(value) as unknown;
      continue;
    }
    input[name] = value;
  }
  return input;
}

function fieldLabel(name: string, property: JsonProperty): string {
  return property.title ?? name;
}

export function PluginManager({
  client,
  dir,
  variant = 'default',
}: {
  client: StudioApi;
  dir?: string;
  variant?: PluginManagerVariant;
}) {
  const [plugins, setPlugins] = useState<PluginListing[]>([]);
  const [grants, setGrants] = useState<Record<string, string[]>>({});
  const [fields, setFields] = useState<Record<string, Record<string, FieldValue>>>({});
  const [confirmed, setConfirmed] = useState<Record<string, boolean>>({});
  const [results, setResults] = useState<Record<string, string>>({});
  const [path, setPath] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<PluginFilter>('all');
  const [installing, setInstalling] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function refresh(): Promise<PluginListing[]> {
    const body = await client.get<{ plugins?: PluginListing[] }>('api/plugins');
    const listed = Array.isArray(body.plugins) ? body.plugins : [];
    setPlugins(listed);
    setGrants(Object.fromEntries(listed.map((plugin) => [plugin.id, [...plugin.granted]])));
    return listed;
  }

  async function reload(): Promise<void> {
    setLoading(true);
    setError(null);
    try {
      await refresh();
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let live = true;
    client
      .get<{ plugins?: PluginListing[] }>('api/plugins')
      .then((body) => {
        if (!live) return;
        const listed = Array.isArray(body.plugins) ? body.plugins : [];
        setPlugins(listed);
        setGrants(Object.fromEntries(listed.map((plugin) => [plugin.id, [...plugin.granted]])));
      })
      .catch((failure: unknown) => {
        if (live) setError(describeError(failure));
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [client]);

  const totals = useMemo(
    () => ({
      actions: plugins.reduce((total, plugin) => total + plugin.actions.length, 0),
      ready: plugins.filter((plugin) => plugin.status === 'ready').length,
    }),
    [plugins],
  );

  const filterCounts = useMemo<Record<PluginFilter, number>>(
    () => ({
      all: plugins.length,
      ready: plugins.filter((plugin) => plugin.status === 'ready').length,
      attention: plugins.filter((plugin) => plugin.status === 'permission' || plugin.status === 'broken').length,
      disabled: plugins.filter((plugin) => plugin.status === 'disabled').length,
    }),
    [plugins],
  );

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return plugins.filter((plugin) => {
      if (filter === 'ready' && plugin.status !== 'ready') return false;
      if (filter === 'attention' && plugin.status !== 'permission' && plugin.status !== 'broken') return false;
      if (filter === 'disabled' && plugin.status !== 'disabled') return false;
      if (needle === '') return true;
      const searchable = [
        plugin.name,
        plugin.id,
        plugin.description,
        plugin.category ?? '',
        ...plugin.actions.map((action) => action.title),
      ]
        .join(' ')
        .toLowerCase();
      return searchable.includes(needle);
    });
  }, [plugins, query, filter]);

  async function browse(): Promise<void> {
    const bridge = (window as unknown as { mintdit?: { pickFolder?: () => Promise<string | null> } }).mintdit;
    if (bridge?.pickFolder === undefined) return;
    const chosen = await bridge.pickFolder();
    if (chosen !== null) setPath(chosen);
  }

  async function install(): Promise<void> {
    if (path.trim() === '') return;
    setBusy('install');
    setError(null);
    setNotice(null);
    try {
      await client.post('api/plugins', { path: path.trim() });
      await refresh();
      setPath('');
      setInstalling(false);
      setNotice('Plugin installed. Choose its access, then enable it.');
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setBusy(null);
    }
  }

  async function update(plugin: PluginListing, enabled: boolean): Promise<void> {
    setBusy(plugin.id);
    setError(null);
    setNotice(null);
    try {
      await client.put(`api/plugins/${encodeURIComponent(plugin.id)}`, {
        enabled,
        granted: grants[plugin.id] ?? plugin.granted,
      });
      await refresh();
      setNotice(enabled ? `${plugin.name} is enabled.` : `${plugin.name} is disabled.`);
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setBusy(null);
    }
  }

  async function remove(plugin: PluginListing): Promise<void> {
    setBusy(plugin.id);
    setError(null);
    setNotice(null);
    try {
      await client.del(`api/plugins/${encodeURIComponent(plugin.id)}`);
      setRemoving(null);
      await refresh();
      setNotice(`Removed ${plugin.name}.`);
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setBusy(null);
    }
  }

  async function run(plugin: PluginListing, action: PluginAction): Promise<void> {
    const key = actionKey(plugin, action);
    setBusy(key);
    setError(null);
    setNotice(null);
    try {
      const input = requestInput(action, fields[key] ?? initialFields(action));
      const body = {
        ...(dir === undefined ? {} : { dir }),
        input,
        ...(action.requiresConfirmation ? { confirm: confirmed[key] === true } : {}),
      };
      const answer = await client.post<{ result: unknown; revision: number | null }>(
        `api/plugins/${encodeURIComponent(plugin.id)}/actions/${encodeURIComponent(action.id)}`,
        body,
      );
      setResults((current) => ({ ...current, [key]: JSON.stringify(answer.result, null, 2) }));
      setNotice(`${plugin.name} finished ${action.title}.`);
      await refresh();
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setBusy(null);
    }
  }

  function toggleGrant(plugin: PluginListing, permission: string): void {
    setGrants((current) => {
      const held = current[plugin.id] ?? plugin.granted;
      return {
        ...current,
        [plugin.id]: held.includes(permission) ? held.filter((entry) => entry !== permission) : [...held, permission],
      };
    });
  }

  function setField(key: string, name: string, value: FieldValue): void {
    setFields((current) => ({ ...current, [key]: { ...(current[key] ?? {}), [name]: value } }));
  }

  const installer = (
    <div className="plugins__bar">
      <label className="field plugins__install">
        <span>Plugin folder</span>
        <span className="plugins__path">
          <input value={path} onChange={(event) => setPath(event.target.value)} placeholder="Choose a folder with plugin.json" />
          <Button onClick={() => void browse()}>Browse…</Button>
        </span>
      </label>
      <Button variant="primary" disabled={path.trim() === '' || busy !== null} onClick={() => void install()}>
        <Icon name="plus" size={12} /> Install
      </Button>
    </div>
  );

  return (
    <div className={`plugins plugins--${variant}`}>
      {variant === 'panel' ? (
        <>
          <div className="plugins__toolbar">
            <Button className="plugins__install-toggle" aria-expanded={installing} onClick={() => setInstalling(!installing)}>
              <Icon name={installing ? 'close' : 'plus'} size={13} />
              {installing ? 'Close installer' : 'Install from folder'}
            </Button>
            <Button
              className="plugins__refresh"
              aria-label="Refresh plugins"
              title="Refresh plugins"
              disabled={busy !== null}
              onClick={() => void reload()}
            >
              <Icon name="refresh" size={14} />
            </Button>
          </div>
          {installing ? installer : null}
          <label className="plugins__search">
            <Icon name="search" size={13} />
            <input
              type="search"
              value={query}
              aria-label="Search plugins"
              placeholder="Search plugins"
              onChange={(event) => setQuery(event.target.value)}
            />
            {query === '' ? null : (
              <button type="button" className="plugins__search-clear" aria-label="Clear search" onClick={() => setQuery('')}>
                <Icon name="close" size={11} />
              </button>
            )}
          </label>
          <div className="plugins__filters" role="group" aria-label="Filter plugins">
            {FILTERS.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className={`plugins__filter${filter === entry.id ? ' is-active' : ''}`}
                aria-pressed={filter === entry.id}
                onClick={() => setFilter(entry.id)}
              >
                {entry.label}
                <span>{filterCounts[entry.id]}</span>
              </button>
            ))}
          </div>
        </>
      ) : (
        installer
      )}
      {variant === 'panel' ? (
        <details className="plugins__safety">
          <summary>How plugins run</summary>
          <p>
            A plugin runs its own JavaScript on this computer. It only receives the access you approve here; write, spend and
            send actions can still change files or reach the network.
          </p>
        </details>
      ) : (
        <p className="plugins__hint">
          A plugin runs its own JavaScript on this computer. It only receives the access you approve here; write, spend and send
          actions can still change files or reach the network.
        </p>
      )}

      {error === null ? null : <p className="dialog__error" role="alert">{error}</p>}
      {notice === null ? null : <p className="plugins__notice" role="status">{notice}</p>}
      {loading && plugins.length === 0 ? <p className="plugins__empty">Reading installed plugins…</p> : null}
      {!loading && plugins.length === 0 ? (
        <p className="plugins__empty">No plugins yet. Install one to add actions here, in the command line and to agents.</p>
      ) : null}
      {plugins.length === 0 ? null : (
        <p className="plugins__count">
          {plugins.length} plugin{plugins.length === 1 ? '' : 's'} · {totals.ready} ready · {totals.actions} action
          {totals.actions === 1 ? '' : 's'}
          {visible.length === plugins.length ? '' : ` · showing ${visible.length}`}
        </p>
      )}
      {!loading && plugins.length > 0 && visible.length === 0 ? (
        <p className="plugins__empty">No plugins match this view.</p>
      ) : null}

      <div className="plugins__list">
        {visible.map((plugin) => {
          const held = grants[plugin.id] ?? plugin.granted;
          const complete = plugin.permissions.every((permission) => held.includes(permission));
          const changed =
            held.length !== plugin.granted.length || held.some((permission) => !plugin.granted.includes(permission));
          const cardControls = (
            <>
              {plugin.error === undefined ? null : <p className="plugins__error">{plugin.error}</p>}

              {plugin.permissions.length === 0 ? (
                <p className="plugins__none">Asks for no special access.</p>
              ) : (
                <fieldset className="plugins__access">
                  <legend>Access</legend>
                  {plugin.permissions.map((permission) => (
                    <label key={permission} className="plugins__grant">
                      <input
                        type="checkbox"
                        checked={held.includes(permission)}
                        disabled={busy !== null}
                        onChange={() => toggleGrant(plugin, permission)}
                      />
                      <span>{permission}</span>
                    </label>
                  ))}
                  {complete ? null : <p className="plugins__warning">Every requested permission must be approved before it can run.</p>}
                </fieldset>
              )}

              <div className="plugins__actions-bar">
                {plugin.enabled ? (
                  <Button disabled={busy !== null} onClick={() => void update(plugin, false)}>
                    Disable
                  </Button>
                ) : (
                  <Button variant="primary" disabled={busy !== null || !complete} onClick={() => void update(plugin, true)}>
                    Enable
                  </Button>
                )}
                {plugin.enabled && changed ? (
                  <Button disabled={busy !== null || !complete} onClick={() => void update(plugin, true)}>
                    Update access
                  </Button>
                ) : null}
                {removing === plugin.id ? (
                  <>
                    <Button variant="danger" disabled={busy !== null} onClick={() => void remove(plugin)}>
                      Confirm remove
                    </Button>
                    <Button disabled={busy !== null} onClick={() => setRemoving(null)}>
                      Keep
                    </Button>
                  </>
                ) : (
                  <Button disabled={busy !== null} onClick={() => setRemoving(plugin.id)}>
                    Remove
                  </Button>
                )}
              </div>

              {plugin.actions.length === 0 ? null : (
                <div className="plugins__actions">
                  {plugin.actions.map((action) => {
                    const key = actionKey(plugin, action);
                    const values = fields[key] ?? initialFields(action);
                    const properties = Object.entries(propertiesOf(action));
                    return (
                      <details key={action.id} className="plugins__action">
                        <summary>
                          <span>{action.title}</span>
                          <span className="plugins__effect">{action.effects.join(' · ')}</span>
                        </summary>
                        {action.description === '' ? null : <p className="plugins__description">{action.description}</p>}
                        {properties.length === 0 ? null : (
                          <div className="plugins__fields">
                            {properties.map(([name, property]) => {
                              const required = (action.input?.required ?? []).includes(name);
                              const label = `${fieldLabel(name, property)}${required ? ' *' : ''}`;
                              if (property.enum !== undefined) {
                                return (
                                  <label key={name} className="field">
                                    <span>{label}</span>
                                    <select
                                      value={String(values[name] ?? '')}
                                      onChange={(event) => setField(key, name, event.target.value)}
                                    >
                                      <option value="">Choose…</option>
                                      {property.enum.map((option) => (
                                        <option key={String(option)} value={String(option)}>
                                          {String(option)}
                                        </option>
                                      ))}
                                    </select>
                                  </label>
                                );
                              }
                              if (property.type === 'boolean') {
                                return (
                                  <label key={name} className="plugins__check">
                                    <input
                                      type="checkbox"
                                      checked={values[name] === true}
                                      onChange={(event) => setField(key, name, event.target.checked)}
                                    />
                                    <span>{label}</span>
                                  </label>
                                );
                              }
                              if (property.type === 'object' || property.type === 'array') {
                                return (
                                  <label key={name} className="field field--wide">
                                    <span>{label}</span>
                                    <textarea
                                      rows={3}
                                      value={String(values[name] ?? '')}
                                      onChange={(event) => setField(key, name, event.target.value)}
                                      placeholder={property.type === 'array' ? '[…]' : '{…}'}
                                    />
                                  </label>
                                );
                              }
                              return (
                                <label key={name} className="field">
                                  <span>{label}</span>
                                  <input
                                    type={property.type === 'number' || property.type === 'integer' ? 'number' : 'text'}
                                    min={property.minimum}
                                    max={property.maximum}
                                    value={String(values[name] ?? '')}
                                    onChange={(event) => setField(key, name, event.target.value)}
                                  />
                                  {property.description === undefined ? null : <span className="field__hint">{property.description}</span>}
                                </label>
                              );
                            })}
                          </div>
                        )}
                        {action.requiresConfirmation ? (
                          <label className="plugins__check">
                            <input
                              type="checkbox"
                              checked={confirmed[key] === true}
                              onChange={(event) => setConfirmed((current) => ({ ...current, [key]: event.target.checked }))}
                            />
                            <span>I understand this action can spend, send or make a lasting change.</span>
                          </label>
                        ) : null}
                        <div className="plugins__run">
                          <Button
                            disabled={
                              busy !== null ||
                              !action.available ||
                              (action.scope === 'project' && dir === undefined) ||
                              (action.requiresConfirmation && confirmed[key] !== true)
                            }
                            onClick={() => void run(plugin, action)}
                          >
                            Run {action.title}
                          </Button>
                          {action.scope === 'project' && dir === undefined ? <span className="plugins__hint">Open a film to run this action.</span> : null}
                          {action.available ? null : <span className="plugins__warning">Needs: {action.missingPermissions.join(', ')}</span>}
                        </div>
                        {results[key] === undefined ? null : (
                          <pre className="plugins__result" aria-label={`${action.title} result`}>
                            {results[key]}
                          </pre>
                        )}
                      </details>
                    );
                  })}
                </div>
              )}
            </>
          );

          return variant === 'panel' ? (
            <details key={plugin.id} className="plugins__card plugins__card--panel" aria-label={plugin.name}>
              <summary className="plugins__summary">
                <span className="plugins__glyph" aria-hidden="true">
                  {plugin.icon ?? plugin.name.charAt(0).toUpperCase()}
                </span>
                <span className="plugins__summary-text">
                  <span className="plugins__summary-title">{plugin.name}</span>
                  {plugin.description === '' ? null : (
                    <span className="plugins__summary-description">{plugin.description}</span>
                  )}
                  <span className="plugins__summary-meta">
                    {plugin.category ?? 'utility'} · {plugin.version} · {plugin.actions.length} action
                    {plugin.actions.length === 1 ? '' : 's'}
                  </span>
                </span>
                <span className="plugins__summary-tail">
                  <span className={`plugins__status plugins__status--${plugin.status}`}>{STATUS_LABEL[plugin.status]}</span>
                  <Icon className="plugins__summary-chevron" name="chevron" size={12} />
                </span>
              </summary>
              <div className="plugins__body">
                <span className="plugins__meta">
                  {plugin.id} · {plugin.version}
                </span>
                {cardControls}
              </div>
            </details>
          ) : (
            <article key={plugin.id} className="plugins__card" aria-label={plugin.name}>
              <header className="plugins__head">
                <div className="plugins__identity">
                  <h3>{plugin.name}</h3>
                  <span className="plugins__meta">
                    {plugin.id} · {plugin.version}
                  </span>
                </div>
                <span className={`plugins__status plugins__status--${plugin.status}`}>{STATUS_LABEL[plugin.status]}</span>
              </header>
              {plugin.description === '' ? null : <p className="plugins__description">{plugin.description}</p>}
              {cardControls}
            </article>
          );
        })}
      </div>
    </div>
  );
}
