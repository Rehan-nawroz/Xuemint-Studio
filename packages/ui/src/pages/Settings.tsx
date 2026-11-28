import { useEffect, useState } from 'react';
import { describeError, type StudioApi } from '../api/client.js';
import { Button } from '../components/Button.js';
import { HelpDialog } from '../components/HelpDialog.js';
import { Icon } from '../components/Icon.js';
import { SkipLink } from '../components/SkipLink.js';
import { StatusBar } from '../app/StatusBar.js';
import { StudioMenu, type Menu } from '../app/StudioMenu.js';
import { StudioTitleBar } from '../app/StudioTitleBar.js';
import { useTheme } from '../app/theme.js';

type ProviderView = {
  id: string;
  label: string;
  kind: 'openai' | 'anthropic';
  baseUrl: string;
  model: string;
  hasSecret: boolean;
};

type ProviderDraft = ProviderView & { apiKey: string };

type AcpAgent = { name: string; command: string; args: string[] };

type SettingsBody = {
  providers: ProviderView[];
  defaultProvider?: string;
  approveDestructive: boolean;
  acp: AcpAgent[];
};

export function Settings({ client }: { client: StudioApi }) {
  const [settings, setSettings] = useState<SettingsBody | null>(null);
  const [drafts, setDrafts] = useState<ProviderDraft[]>([]);
  const [acp, setAcp] = useState<AcpAgent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [help, setHelp] = useState<'shortcuts' | 'about' | null>(null);
  const { theme, setTheme } = useTheme();
  const [fresh, setFresh] = useState<ProviderDraft>({ id: '', label: '', kind: 'openai', baseUrl: 'https://api.openai.com/v1', model: '', hasSecret: false, apiKey: '' });

  useEffect(() => {
    let live = true;
    client
      .get<SettingsBody>('api/providers')
      .then((body) => {
        if (!live) return;
        setSettings(body);
        setDrafts(body.providers.map((provider) => ({ ...provider, apiKey: '' })));
        setAcp(body.acp);
      })
      .catch((failure: unknown) => {
        if (live) setError(describeError(failure));
      });
    return () => {
      live = false;
    };
  }, [client]);

  async function saveProvider(draft: ProviderDraft): Promise<void> {
    setError(null);
    setSaved(null);
    try {
      const body = {
        label: draft.label,
        kind: draft.kind,
        baseUrl: draft.baseUrl,
        model: draft.model,
        ...(draft.apiKey === '' ? {} : { apiKey: draft.apiKey }),
      };
      await client.put(`api/providers/${encodeURIComponent(draft.id)}`, body);
      setDrafts((current) => current.map((entry) => (entry.id === draft.id ? { ...entry, apiKey: '', hasSecret: true } : entry)));
      setSaved(`Saved ${draft.label}.`);
    } catch (failure) {
      setError(describeError(failure));
    }
  }

  async function addProvider(): Promise<void> {
    setError(null);
    setSaved(null);
    try {
      const body = {
        label: fresh.label,
        kind: fresh.kind,
        baseUrl: fresh.baseUrl,
        model: fresh.model,
        ...(fresh.apiKey === '' ? {} : { apiKey: fresh.apiKey }),
      };
      await client.put(`api/providers/${encodeURIComponent(fresh.id)}`, body);
      const added: ProviderDraft = { ...fresh, hasSecret: fresh.apiKey !== '', apiKey: '' };
      setDrafts((current) => [...current, added]);
      setSettings((current) => current === null ? current : { ...current, defaultProvider: current.defaultProvider ?? fresh.id });
      setFresh({ id: '', label: '', kind: 'openai', baseUrl: 'https://api.openai.com/v1', model: '', hasSecret: false, apiKey: '' });
      setSaved(`Added ${added.label}.`);
    } catch (failure) {
      setError(describeError(failure));
    }
  }

  async function saveSettings(): Promise<void> {
    if (settings === null) return;
    setError(null);
    setSaved(null);
    try {
      await client.put('api/settings', {
        defaultProvider: settings.defaultProvider,
        approveDestructive: settings.approveDestructive,
        acp,
      });
      setSaved('Settings saved.');
    } catch (failure) {
      setError(describeError(failure));
    }
  }

  const menus: Menu[] = [
    {
      id: 'file',
      label: 'File',
      items: [
        { label: 'Project library', onSelect: () => { window.location.hash = '#/'; } },
      ],
    },
    {
      id: 'view',
      label: 'View',
      items: [
        { label: theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme', onSelect: () => setTheme(theme === 'dark' ? 'light' : 'dark') },
      ],
    },
    {
      id: 'help',
      label: 'Help',
      items: [
        { label: 'Keyboard shortcuts', onSelect: () => setHelp('shortcuts') },
        { label: 'About Mintdit Studio', onSelect: () => setHelp('about') },
      ],
    },
  ];

  return (
    <div className="studio">
      <SkipLink target="main" label="Skip to settings" />
      <StudioTitleBar context="Settings" meta="Studio preferences" settingsCurrent />
      <StudioMenu menus={menus} />
      <main className="settings" id="main" tabIndex={-1}>
        <header className="settings__header">
          <div>
            <span className="settings__eyebrow"><Icon name="settings" size={12} /> Studio preferences</span>
            <h1>Settings</h1>
            <p>Choose providers, approval, and how the Studio looks.</p>
          </div>
          <a className="settings__back" href="#/"><Icon name="arrowLeft" size={13} /> Project library</a>
        </header>

        <AppearanceSection theme={theme} onTheme={setTheme} />

        {error === null ? null : <p className="settings__error" role="alert">{error}</p>}
        {saved === null ? null : <p className="settings__saved">{saved}</p>}

        {settings === null ? (
          <p className="settings__empty">Loading settings…</p>
        ) : (
          <>
      <section className="settings__section" aria-label="Providers">
        <h2>Providers</h2>
        {drafts.length === 0 ? <p>No provider is configured.</p> : null}
        {drafts.length === 0 ? null : (
          <label className="field">
            <span>Default provider</span>
            <select value={settings.defaultProvider ?? drafts[0]!.id} onChange={(event) => setSettings({ ...settings, defaultProvider: event.target.value })}>
              {drafts.map((draft) => <option key={draft.id} value={draft.id}>{draft.label}</option>)}
            </select>
          </label>
        )}
        {drafts.map((draft) => (
          <article className="settings__provider" key={draft.id}>
            <header>
              <h3>{draft.label}</h3>
              <code>{draft.id}</code>
            </header>
            <label className="field">
              <span>Label</span>
              <input value={draft.label} onChange={(event) => setDrafts((current) => current.map((entry) => entry.id === draft.id ? { ...entry, label: event.target.value } : entry))} />
            </label>
            <label className="field">
              <span>Kind</span>
              <select value={draft.kind} onChange={(event) => setDrafts((current) => current.map((entry) => entry.id === draft.id ? { ...entry, kind: event.target.value as ProviderView['kind'] } : entry))}>
                <option value="openai">OpenAI-compatible</option>
                <option value="anthropic">Anthropic</option>
              </select>
            </label>
            <label className="field">
              <span>Base URL</span>
              <input value={draft.baseUrl} onChange={(event) => setDrafts((current) => current.map((entry) => entry.id === draft.id ? { ...entry, baseUrl: event.target.value } : entry))} />
            </label>
            <label className="field">
              <span>Model</span>
              <input value={draft.model} onChange={(event) => setDrafts((current) => current.map((entry) => entry.id === draft.id ? { ...entry, model: event.target.value } : entry))} />
            </label>
            <label className="field">
              <span>API key</span>
              <input
                type="password"
                autoComplete="off"
                placeholder={draft.hasSecret ? 'Saved key — leave blank to keep' : 'Paste a key'}
                value={draft.apiKey}
                onChange={(event) => setDrafts((current) => current.map((entry) => entry.id === draft.id ? { ...entry, apiKey: event.target.value } : entry))}
              />
            </label>
            <div className="settings__actions">
              <Button onClick={() => void saveProvider(draft)}>Save provider</Button>
            </div>
          </article>
        ))}
      </section>

      <section className="settings__section" aria-label="Add provider">
        <h2>Add provider</h2>
        <div className="settings__provider">
          <label className="field"><span>New provider id</span><input value={fresh.id} onChange={(event) => setFresh({ ...fresh, id: event.target.value })} /></label>
          <label className="field"><span>New provider label</span><input value={fresh.label} onChange={(event) => setFresh({ ...fresh, label: event.target.value })} /></label>
          <label className="field">
            <span>New provider kind</span>
            <select value={fresh.kind} onChange={(event) => setFresh({ ...fresh, kind: event.target.value as ProviderView['kind'], baseUrl: event.target.value === 'anthropic' ? 'https://api.anthropic.com' : 'https://api.openai.com/v1' })}>
              <option value="openai">OpenAI-compatible</option>
              <option value="anthropic">Anthropic</option>
            </select>
          </label>
          <label className="field"><span>New provider base URL</span><input value={fresh.baseUrl} onChange={(event) => setFresh({ ...fresh, baseUrl: event.target.value })} /></label>
          <label className="field"><span>New provider model</span><input value={fresh.model} onChange={(event) => setFresh({ ...fresh, model: event.target.value })} /></label>
          <label className="field"><span>New provider API key</span><input type="password" autoComplete="off" value={fresh.apiKey} onChange={(event) => setFresh({ ...fresh, apiKey: event.target.value })} /></label>
          <div className="settings__actions"><Button onClick={() => void addProvider()}>Add provider</Button></div>
        </div>
      </section>
      <section className="settings__section" aria-label="Approval">
        <h2>Approval</h2>
        <label className="check">
          <input
            type="checkbox"
            checked={settings.approveDestructive}
            onChange={(event) => setSettings({ ...settings, approveDestructive: event.target.checked })}
          />
          Approve destructive changes without asking
        </label>
        <p className="settings__hint">A full project replacement always asks, even when this is on.</p>
      </section>

      <section className="settings__section" aria-label="ACP agents">
        <h2>ACP agents</h2>
        {acp.map((agent, index) => (
          <article className="settings__provider" key={index}>
            <label className="field">
              <span>Agent name</span>
              <input value={agent.name} onChange={(event) => setAcp((current) => current.map((entry, at) => at === index ? { ...entry, name: event.target.value } : entry))} />
            </label>
            <label className="field">
              <span>Agent command</span>
              <input value={agent.command} onChange={(event) => setAcp((current) => current.map((entry, at) => at === index ? { ...entry, command: event.target.value } : entry))} />
            </label>
            <label className="field">
              <span>Agent arguments</span>
              <input
                value={agent.args.join(' ')}
                onChange={(event) => setAcp((current) => current.map((entry, at) => at === index ? { ...entry, args: event.target.value.split(/\s+/).filter(Boolean) } : entry))}
              />
            </label>
            <div className="settings__actions">
              <Button variant="danger" onClick={() => setAcp((current) => current.filter((_, at) => at !== index))}>Remove agent</Button>
            </div>
          </article>
        ))}
        <Button onClick={() => setAcp((current) => [...current, { name: '', command: '', args: [] }])}>Add ACP agent</Button>
      </section>

      <div className="settings__save">
        <Button variant="primary" onClick={() => void saveSettings()}>Save settings</Button>
      </div>
          </>
        )}
      </main>
      <StatusBar
        left={<><span className="statusbar__ready"><span className="status-dot" aria-hidden="true" />Local settings</span><span>API keys stay on this machine</span></>}
        right={<span>Mintdit Studio</span>}
      />
      {help === null ? null : <HelpDialog kind={help} onClose={() => setHelp(null)} />}
    </div>
  );
}

function AppearanceSection({
  theme,
  onTheme,
}: {
  theme: 'dark' | 'light';
  onTheme: (theme: 'dark' | 'light') => void;
}) {
  return (
    <section className="settings__section" aria-label="Appearance">
      <div className="settings__section-head">
        <div>
          <h2>Appearance</h2>
          <p>Use a light cutting room or a dim one. The choice follows you between visits.</p>
        </div>
      </div>
      <div className="theme-choice" role="group" aria-label="Theme">
        <button type="button" className="theme-choice__option" aria-pressed={theme === 'dark'} onClick={() => onTheme('dark')}>
          <span className="theme-choice__swatch theme-choice__swatch--dark" aria-hidden="true" />
          <span>Dark</span>
          {theme === 'dark' ? <Icon name="check" size={13} /> : null}
        </button>
        <button type="button" className="theme-choice__option" aria-pressed={theme === 'light'} onClick={() => onTheme('light')}>
          <span className="theme-choice__swatch theme-choice__swatch--light" aria-hidden="true" />
          <span>Light</span>
          {theme === 'light' ? <Icon name="check" size={13} /> : null}
        </button>
      </div>
    </section>
  );
}