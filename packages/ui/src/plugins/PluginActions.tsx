import { useState } from 'react';
import { describeError, type StudioApi } from '../api/client.js';
import { Button } from '../components/Button.js';
import { useT } from '../i18n/index.js';
import { fieldLabel, initialFields, propertiesOf, requestInput, type FieldValue } from './action-input.js';
import type { InstalledPlugin, JsonProperty, PluginAction } from './types.js';

function actionKey(plugin: InstalledPlugin, action: PluginAction): string {
  return `${plugin.id}:${action.id}`;
}

function Field({
  scope,
  name,
  property,
  value,
  required,
  onChange,
}: {
  scope: string;
  name: string;
  property: JsonProperty;
  value: FieldValue;
  required: boolean;
  onChange: (value: FieldValue) => void;
}) {
  const id = `plugin-field-${scope}-${name}`;
  if (property.type === 'boolean') {
    return (
      <label className="plugin-action__check" htmlFor={id}>
        <input id={id} type="checkbox" checked={value === true} onChange={(event) => onChange(event.target.checked)} />
        <span>{fieldLabel(name, property)}</span>
      </label>
    );
  }
  if (property.enum !== undefined && property.enum.length > 0) {
    return (
      <label className="field" htmlFor={id}>
        <span>{fieldLabel(name, property)}{required ? ' *' : ''}</span>
        <select id={id} value={String(value)} onChange={(event) => onChange(event.target.value)}>
          {property.enum.map((entry) => (
            <option key={String(entry)} value={String(entry)}>{String(entry)}</option>
          ))}
        </select>
        {property.description === undefined ? null : <small>{property.description}</small>}
      </label>
    );
  }
  const multiline = property.type === 'object' || property.type === 'array';
  return (
    <label className="field" htmlFor={id}>
      <span>{fieldLabel(name, property)}{required ? ' *' : ''}</span>
      {multiline ? (
        <textarea id={id} rows={3} value={String(value)} onChange={(event) => onChange(event.target.value)} />
      ) : (
        <input
          id={id}
          type={property.type === 'number' || property.type === 'integer' ? 'number' : 'text'}
          value={String(value)}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
      {property.description === undefined ? null : <small>{property.description}</small>}
    </label>
  );
}

export function PluginActions({
  client,
  plugin,
  dir,
  onChanged,
}: {
  client: StudioApi;
  plugin: InstalledPlugin;
  dir?: string;
  onChanged: () => Promise<void>;
}) {
  const [fields, setFields] = useState<Record<string, Record<string, FieldValue>>>({});
  const [confirmed, setConfirmed] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const t = useT();

  if (!plugin.enabled) {
    return (
      <div className="plugin-unavailable">
        <h3>{t('plugin.actionsPaused')}</h3>
        <p>{t('plugin.actionsPausedHint')}</p>
      </div>
    );
  }

  if (plugin.actions.length === 0) {
    return <p className="plugin-unavailable">{t('plugin.noActions')}</p>;
  }

  async function run(action: PluginAction): Promise<void> {
    if (dir === undefined) return;
    const key = actionKey(plugin, action);
    setBusy(key);
    setError(null);
    setNotice(null);
    try {
      const input = requestInput(action, fields[key] ?? initialFields(action));
      const answer = await client.post<{ result: unknown }>(
        `api/plugins/${encodeURIComponent(plugin.id)}/actions/${encodeURIComponent(action.id)}`,
        { dir, input, ...(action.requiresConfirmation ? { confirm: confirmed[key] === true } : {}) },
      );
      setResults((current) => ({ ...current, [key]: JSON.stringify(answer.result, null, 2) }));
      setNotice(t('plugin.actionFinished', { title: action.title }));
      await onChanged();
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="plugin-actions">
      <div className="plugin-actions__lead">
        <h3>{t('plugin.actionsTab')}</h3>
        <p>
          {dir === undefined
            ? t('plugin.actionsLeadOpen')
            : t('plugin.actionsLead')}
        </p>
      </div>
      {error === null ? null : <p className="plugin-alert plugin-alert--error" role="alert">{error}</p>}
      {notice === null ? null : <p className="plugin-alert" role="status">{notice}</p>}
      {plugin.actions.map((action) => {
        const key = actionKey(plugin, action);
        const values = fields[key] ?? initialFields(action);
        const properties = Object.entries(propertiesOf(action));
        const required = new Set(action.input?.required ?? []);
        const disabled = dir === undefined || busy !== null || !action.available;
        return (
          <section key={action.id} className="plugin-action" aria-label={action.title}>
            <header className="plugin-action__head">
              <div>
                <h4>{action.title}</h4>
                {action.description === '' ? null : <p>{action.description}</p>}
              </div>
              <span className="plugin-action__effect">{action.effects.join(' · ')}</span>
            </header>
            {action.available ? null : (
              <p className="plugin-alert">{t('plugin.missingAccess', { permissions: action.missingPermissions.join(', ') })}</p>
            )}
            {properties.length === 0 ? null : (
              <div className="plugin-action__fields">
                {properties.map(([name, property]) => (
                  <Field
                    key={name}
                    scope={action.id}
                    name={name}
                    property={property}
                    value={values[name] ?? ''}
                    required={required.has(name)}
                    onChange={(value) =>
                      setFields((current) => ({ ...current, [key]: { ...(current[key] ?? {}), [name]: value } }))
                    }
                  />
                ))}
              </div>
            )}
            <div className="plugin-action__footer">
              {action.requiresConfirmation ? (
                <label className="plugin-action__check">
                  <input
                    type="checkbox"
                    checked={confirmed[key] === true}
                    onChange={(event) => setConfirmed((current) => ({ ...current, [key]: event.target.checked }))}
                  />
                  <span>{action.effects.includes('spend') ? t('plugin.reviewSpend') : t('plugin.reviewSend')}</span>
                </label>
              ) : null}
              <Button
                variant="primary"
                disabled={disabled || (action.requiresConfirmation && confirmed[key] !== true)}
                onClick={() => void run(action)}
              >
                {busy === key ? t('plugin.running') : t('plugin.runAction')}
              </Button>
            </div>
            {dir === undefined ? <p className="plugin-action__hint">{t('plugin.actionsLeadOpen')}</p> : null}
            {results[key] === undefined ? null : (
              <pre className="plugin-action__result" aria-label={t('plugin.actionResultAria', { title: action.title })}>{results[key]}</pre>
            )}
          </section>
        );
      })}
    </div>
  );
}
