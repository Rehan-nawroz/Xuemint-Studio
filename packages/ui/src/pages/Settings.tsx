import { useEffect, useRef, useState } from 'react';
import { describeError, type StudioApi } from '../api/client.js';
import { Button } from '../components/Button.js';
import { HelpDialog } from '../components/HelpDialog.js';
import { Icon, type IconName } from '../components/Icon.js';
import { SkipLink } from '../components/SkipLink.js';
import { StatusBar } from '../app/StatusBar.js';
import { StudioMenu } from '../app/StudioMenu.js';
import type { Menu } from '../app/menu.js';
import { StudioTitleBar } from '../app/StudioTitleBar.js';
import { useTheme } from '../app/theme.js';
import { hashForRoute, settingsReturnRoute, type Route } from '../app/useHashRoute.js';
import { PROVIDER_PRESETS, presetById, uniqueProviderId } from '../app/provider-presets.js';
import { updateActionLabel, updateStatusLine, useUpdates, versionLabel } from '../app/updates.js';
import { PluginsSettings } from './PluginsSettings.js';
import { SettingsSection } from './SettingsSection.js';

type ProviderView = {
  id: string;
  label: string;
  kind: 'openai' | 'anthropic';
  baseUrl: string;
  model: string;
  imageModel?: string;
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

type SectionId = 'appearance' | 'providers' | 'approval' | 'plugins' | 'agents' | 'about';

const SECTIONS: ReadonlyArray<{ id: SectionId; label: string; icon: IconName }> = [
  { id: 'appearance', label: 'Appearance', icon: 'sun' },
  { id: 'providers', label: 'Providers', icon: 'globe' },
  { id: 'approval', label: 'Approval', icon: 'lock' },
  { id: 'plugins', label: 'Plugins', icon: 'puzzle' },
  { id: 'agents', label: 'ACP agents', icon: 'wire' },
  { id: 'about', label: 'About', icon: 'info' },
];

/** Enough to tell a Windows download from a macOS one without a native call. */
function platformLabel(): string {
  const platform = typeof window === 'undefined' ? undefined : window.xuemint?.platform;
  const name = platform === 'darwin' ? 'macOS' : platform === 'linux' ? 'Linux' : platform === 'win32' ? 'Windows' : 'Browser preview';
  const agent = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  if (name === 'Browser preview') return name;
  const arch = /arm64|aarch64/i.test(agent) ? 'arm64' : 'x64';
  return `${name} · ${arch}`;
}

function providerInitials(draft: ProviderDraft): string {
  const source = draft.label.trim() === '' ? draft.id.trim() : draft.label.trim();
  return source.slice(0, 2).toUpperCase() || '—';
}

/** The close control names the screen it goes back to, because that changes with the journey. */
function closeSettingsTitle(route: Route): string {
  if (route.name === 'project') return 'Close settings and return to the film';
  if (route.name === 'plugins') return 'Close settings and return to plugins';
  return 'Close settings and return to the project library';
}

export function Settings({ client }: { client: StudioApi }) {
  const [settings, setSettings] = useState<SettingsBody | null>(null);
  const [drafts, setDrafts] = useState<ProviderDraft[]>([]);
  const [acp, setAcp] = useState<AcpAgent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [help, setHelp] = useState<'shortcuts' | 'about' | null>(null);
  const [activeSection, setActiveSection] = useState<SectionId>('appearance');
  const [returnRoute] = useState<Route>(settingsReturnRoute);
  const { theme, setTheme } = useTheme();
  const update = useUpdates();
  const version = update.state?.currentVersion ?? null;
  const updateStatus = update.state?.status ?? 'unsupported';
  const updateBusy = updateStatus === 'checking' || updateStatus === 'downloading';

  function runUpdateAction(): void {
    if (updateStatus === 'ready') update.install();
    else if (updateStatus === 'available') update.download();
    else update.check();
  }
  const scroller = useRef<HTMLElement>(null);
  const [fresh, setFresh] = useState<ProviderDraft>({ id: '', label: '', kind: 'openai', baseUrl: 'https://api.openai.com/v1', model: '', imageModel: '', hasSecret: false, apiKey: '' });
  const [service, setService] = useState('custom');
  const preset = presetById(service);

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
        ...(draft.imageModel === undefined || draft.imageModel.trim() === '' ? {} : { imageModel: draft.imageModel.trim() }),
        ...(draft.apiKey === '' ? {} : { apiKey: draft.apiKey }),
      };
      await client.put(`api/providers/${encodeURIComponent(draft.id)}`, body);
      setDrafts((current) => current.map((entry) => (entry.id === draft.id ? { ...entry, apiKey: '', hasSecret: entry.hasSecret || draft.apiKey !== '' } : entry)));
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
        ...(fresh.imageModel === undefined || fresh.imageModel.trim() === '' ? {} : { imageModel: fresh.imageModel.trim() }),
        ...(fresh.apiKey === '' ? {} : { apiKey: fresh.apiKey }),
      };
      await client.put(`api/providers/${encodeURIComponent(fresh.id)}`, body);
      const added: ProviderDraft = { ...fresh, hasSecret: fresh.apiKey !== '', apiKey: '' };
      setDrafts((current) => [...current, added]);
      setSettings((current) => current === null ? current : { ...current, defaultProvider: current.defaultProvider ?? fresh.id });
      setFresh({ id: '', label: '', kind: 'openai', baseUrl: 'https://api.openai.com/v1', model: '', imageModel: '', hasSecret: false, apiKey: '' });
      setService('custom');
      setSaved(`Added ${added.label}.`);
    } catch (failure) {
      setError(describeError(failure));
    }
  }

  /** Selecting a service fills the form; a custom endpoint leaves it blank for hand entry. */
  function chooseService(id: string): void {
    setService(id);
    const preset = presetById(id);
    if (preset === undefined) {
      setFresh({ id: '', label: '', kind: 'openai', baseUrl: 'https://api.openai.com/v1', model: '', imageModel: '', hasSecret: false, apiKey: fresh.apiKey });
      return;
    }
    setFresh({
      id: uniqueProviderId(preset.id, drafts),
      label: preset.label,
      kind: preset.kind,
      baseUrl: preset.baseUrl,
      model: preset.model,
      imageModel: preset.imageModel ?? '',
      hasSecret: false,
      apiKey: fresh.apiKey,
    });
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

  function showSection(id: SectionId): void {
    setActiveSection(id);
    document.getElementById(`settings-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function trackSection(): void {
    const root = scroller.current;
    if (root === null) return;
    const edge = root.getBoundingClientRect().top + 96;
    let current: SectionId = 'appearance';
    for (const section of SECTIONS) {
      const node = document.getElementById(`settings-${section.id}`);
      if (node !== null && node.getBoundingClientRect().top <= edge) current = section.id;
    }
    setActiveSection(current);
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
        { label: 'About Xuemint Studio', onSelect: () => setHelp('about') },
      ],
    },
  ];

  return (
    <div className="studio">
      <SkipLink target="main" label="Skip to settings" />
      <StudioTitleBar context="Settings" settingsCurrent />
      <StudioMenu menus={menus} />
      <main className="settings" id="main" tabIndex={-1} ref={scroller} onScroll={trackSection}>
        <header className="settings__header">
          <div>
            <span className="settings__eyebrow">Studio preferences</span>
            <h1>Settings</h1>
            <p>Choose providers, approval, and how the Studio looks.</p>
          </div>
          <a
            className="settings__close"
            href={hashForRoute(returnRoute)}
            aria-label="Close settings"
            title={closeSettingsTitle(returnRoute)}
          >
            <Icon name="close" size={15} />
          </a>
        </header>

        <div className="settings__layout">
          <nav className="settings__nav" aria-label="Settings sections">
            <span className="settings__nav-label">On this page</span>
            {SECTIONS.map((section) => (
              <button
                key={section.id}
                type="button"
                className="settings__nav-item"
                aria-current={activeSection === section.id ? 'true' : undefined}
                onClick={() => showSection(section.id)}
              >
                <Icon name={section.icon} size={14} />
                <span>{section.label}</span>
                {section.id === 'providers' && drafts.length > 0 ? <span className="settings__nav-count">{drafts.length}</span> : null}
                {section.id === 'agents' && acp.length > 0 ? <span className="settings__nav-count">{acp.length}</span> : null}
              </button>
            ))}
            <p className="settings__nav-note"><Icon name="lock" size={11} /> Keys stay on this machine.</p>
          </nav>

          <div className="settings__content">
            {settings === null && error !== null ? <p className="settings__error" role="alert">{error}</p> : null}

            {settings === null && error === null ? (
              <p className="settings__empty">Loading settings…</p>
            ) : null}

            {settings === null ? null : (
              <>
                <SettingsSection
                  id="appearance"
                  icon="sun"
                  title="Appearance"
                  description="Use a light cutting room or a dim one. The choice follows you between visits."
                >
                  <div className="theme-choice" role="group" aria-label="Theme">
                    <button type="button" className="theme-choice__option" aria-pressed={theme === 'dark'} onClick={() => setTheme('dark')}>
                      <span className="theme-choice__swatch theme-choice__swatch--dark" aria-hidden="true" />
                      <span className="theme-choice__copy">
                        <strong>Dark</strong>
                        <span>Dim cutting room</span>
                      </span>
                      {theme === 'dark' ? <Icon name="check" size={13} /> : null}
                    </button>
                    <button type="button" className="theme-choice__option" aria-pressed={theme === 'light'} onClick={() => setTheme('light')}>
                      <span className="theme-choice__swatch theme-choice__swatch--light" aria-hidden="true" />
                      <span className="theme-choice__copy">
                        <strong>Light</strong>
                        <span>Light cutting room</span>
                      </span>
                      {theme === 'light' ? <Icon name="check" size={13} /> : null}
                    </button>
                  </div>
                </SettingsSection>

                <SettingsSection
                  id="providers"
                  icon="globe"
                  title="Providers"
                  description="Connect the models that write, revise, and review your films."
                  aside={<span className="settings__count">{drafts.length === 0 ? 'None configured' : `${drafts.length} configured`}</span>}
                >
                  {drafts.length === 0 ? (
                    <p className="settings__empty"><Icon name="info" size={14} /> No provider is configured. Add one below.</p>
                  ) : null}

                  {drafts.length === 0 ? null : (
                    <label className="field settings__default">
                      <span>Default provider</span>
                      <select value={settings.defaultProvider ?? drafts[0]!.id} onChange={(event) => setSettings({ ...settings, defaultProvider: event.target.value })}>
                        {drafts.map((draft) => <option key={draft.id} value={draft.id}>{draft.label}</option>)}
                      </select>
                      <span className="field__hint">Used when a new conversation starts.</span>
                    </label>
                  )}

                  <div className="settings__list">
                    {drafts.map((draft) => (
                      <article className="settings__group" key={draft.id}>
                        <header className="settings__group-head">
                          <div className="settings__group-title">
                            <span className="settings__mark" aria-hidden="true">{providerInitials(draft)}</span>
                            <div>
                              <h3>{draft.label.trim() === '' ? draft.id : draft.label}</h3>
                              <p className="settings__group-meta">
                                <code>{draft.id}</code>
                                <span className="settings__dot" aria-hidden="true" />
                                <span>{draft.kind === 'anthropic' ? 'Anthropic' : 'OpenAI-compatible'}</span>
                              </p>
                            </div>
                          </div>
                          {draft.hasSecret ? <span className="badge">Key saved</span> : <span className="settings__key-missing">No key</span>}
                        </header>

                        <div className="settings__fields">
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
                            <span>Model</span>
                            <input value={draft.model} onChange={(event) => setDrafts((current) => current.map((entry) => entry.id === draft.id ? { ...entry, model: event.target.value } : entry))} />
                          </label>
                          <label className="field">
                            <span>Image model</span>
                            <input
                              placeholder="Defaults to the model above"
                              value={draft.imageModel ?? ''}
                              onChange={(event) => setDrafts((current) => current.map((entry) => entry.id === draft.id ? { ...entry, imageModel: event.target.value } : entry))}
                            />
                          </label>
                          <label className="field field--wide">
                            <span>Base URL</span>
                            <input value={draft.baseUrl} onChange={(event) => setDrafts((current) => current.map((entry) => entry.id === draft.id ? { ...entry, baseUrl: event.target.value } : entry))} />
                          </label>
                          <label className="field field--wide">
                            <span>API key</span>
                            <input
                              type="password"
                              autoComplete="off"
                              placeholder={draft.hasSecret ? 'Saved key — leave blank to keep' : 'Paste a key'}
                              value={draft.apiKey}
                              onChange={(event) => setDrafts((current) => current.map((entry) => entry.id === draft.id ? { ...entry, apiKey: event.target.value } : entry))}
                            />
                          </label>
                        </div>

                        <div className="settings__group-actions">
                          <Button onClick={() => void saveProvider(draft)}>Save provider</Button>
                        </div>
                      </article>
                    ))}
                  </div>

                  <div className="settings__add">
                    <div className="settings__add-head">
                      <span className="settings__add-icon" aria-hidden="true"><Icon name="plus" size={14} /></span>
                      <div>
                        <h3>Add provider</h3>
                        <p>Pick a service, paste its key, and the endpoint is filled in. Custom takes any OpenAI-compatible or Anthropic URL.</p>
                      </div>
                    </div>

                    <div className="settings__fields">
                      <div className="field field--wide">
                        <span>Service</span>
                        <select aria-label="Service" value={service} onChange={(event) => chooseService(event.target.value)}>
                          {PROVIDER_PRESETS.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
                          <option value="custom">Custom / local endpoint</option>
                        </select>
                        <span className="field__hint">
                          {preset === undefined
                            ? 'Any OpenAI-compatible or Anthropic endpoint.'
                            : <>{preset.note} <a href={preset.keyUrl} target="_blank" rel="noreferrer">Get a key</a></>}
                        </span>
                      </div>
                      <label className="field">
                        <span>Provider id</span>
                        <input value={fresh.id} onChange={(event) => setFresh({ ...fresh, id: event.target.value })} />
                        <span className="field__hint">Lowercase, no spaces. Cannot be changed later.</span>
                      </label>
                      <label className="field"><span>Label</span><input value={fresh.label} onChange={(event) => setFresh({ ...fresh, label: event.target.value })} /></label>
                      <label className="field">
                        <span>Kind</span>
                        <select value={fresh.kind} onChange={(event) => setFresh({ ...fresh, kind: event.target.value as ProviderView['kind'], baseUrl: event.target.value === 'anthropic' ? 'https://api.anthropic.com' : 'https://api.openai.com/v1' })}>
                          <option value="openai">OpenAI-compatible</option>
                          <option value="anthropic">Anthropic</option>
                        </select>
                      </label>
                      <label className="field">
                        <span>Model</span>
                        <input value={fresh.model} onChange={(event) => setFresh({ ...fresh, model: event.target.value })} />
                        <span className="field__hint">Starting model; pick another in the chat model menu.</span>
                      </label>
                      <label className="field"><span>Image model</span><input placeholder="Optional" value={fresh.imageModel ?? ''} onChange={(event) => setFresh({ ...fresh, imageModel: event.target.value })} /></label>
                      <label className="field field--wide"><span>Base URL</span><input value={fresh.baseUrl} onChange={(event) => setFresh({ ...fresh, baseUrl: event.target.value })} /></label>
                      <label className="field field--wide"><span>New API key</span><input type="password" autoComplete="off" value={fresh.apiKey} onChange={(event) => setFresh({ ...fresh, apiKey: event.target.value })} /></label>
                    </div>

                    <div className="settings__group-actions">
                      <Button
                        disabled={fresh.id.trim() === '' || fresh.label.trim() === '' || fresh.model.trim() === '' || fresh.baseUrl.trim() === ''}
                        onClick={() => void addProvider()}
                      >
                        <Icon name="plus" size={12} /> Add provider
                      </Button>
                    </div>
                  </div>
                </SettingsSection>

                <SettingsSection
                  id="approval"
                  icon="lock"
                  title="Approval"
                  description="Choose how much the agent can change without stopping to ask."
                >
                  <label className="settings__switch">
                    <span className="settings__switch-copy">
                      <strong>Approve destructive changes</strong>
                      <span>Apply destructive edits without a confirmation step.</span>
                    </span>
                    <input
                      type="checkbox"
                      checked={settings.approveDestructive}
                      onChange={(event) => setSettings({ ...settings, approveDestructive: event.target.checked })}
                    />
                    <span className="settings__switch-track" aria-hidden="true" />
                  </label>
                  <p className="settings__hint">A full project replacement always asks, even when this is on.</p>
                </SettingsSection>

                <PluginsSettings />

                <SettingsSection
                  id="agents"
                  icon="wire"
                  title="ACP agents"
                  description="Local agents that can join a review room over the Agent Client Protocol."
                  aside={<span className="settings__count">{acp.length === 0 ? 'None registered' : `${acp.length} registered`}</span>}
                >
                  {acp.length === 0 ? <p className="settings__empty"><Icon name="info" size={14} /> No agent is registered.</p> : null}

                  <div className="settings__list">
                    {acp.map((agent, index) => (
                      <article className="settings__group" key={index}>
                        <header className="settings__group-head">
                          <div className="settings__group-title">
                            <span className="settings__mark" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
                            <div>
                              <h3>{agent.name.trim() === '' ? `Agent ${String(index + 1).padStart(2, '0')}` : agent.name}</h3>
                              <p className="settings__group-meta">Agent Client Protocol</p>
                            </div>
                          </div>
                          <Button variant="danger" onClick={() => setAcp((current) => current.filter((_, at) => at !== index))}>Remove agent</Button>
                        </header>

                        <div className="settings__fields">
                          <label className="field">
                            <span>Agent name</span>
                            <input value={agent.name} onChange={(event) => setAcp((current) => current.map((entry, at) => at === index ? { ...entry, name: event.target.value } : entry))} />
                          </label>
                          <label className="field">
                            <span>Agent command</span>
                            <input value={agent.command} onChange={(event) => setAcp((current) => current.map((entry, at) => at === index ? { ...entry, command: event.target.value } : entry))} />
                          </label>
                          <label className="field field--wide">
                            <span>Agent arguments</span>
                            <input
                              value={agent.args.join(' ')}
                              onChange={(event) => setAcp((current) => current.map((entry, at) => at === index ? { ...entry, args: event.target.value.split(/\s+/).filter(Boolean) } : entry))}
                            />
                          </label>
                        </div>
                      </article>
                    ))}
                  </div>

                  <div className="settings__group-actions settings__group-actions--start">
                    <Button onClick={() => setAcp((current) => [...current, { name: '', command: '', args: [] }])}><Icon name="plus" size={12} /> Add ACP agent</Button>
                  </div>
                </SettingsSection>

                <SettingsSection
                  id="about"
                  icon="info"
                  title="About"
                  description="The build you are running, and how it keeps itself current."
                  aside={<span className="settings__count">{versionLabel(version)}</span>}
                >
                  <dl className="about-build">
                    <div className="about-build__row">
                      <dt>Version</dt>
                      <dd><code>{versionLabel(version)}</code></dd>
                    </div>
                    <div className="about-build__row">
                      <dt>Platform</dt>
                      <dd>{platformLabel()}</dd>
                    </div>
                    <div className="about-build__row">
                      <dt>Updates</dt>
                      <dd className="about-build__status">{updateStatusLine(update.state)}</dd>
                    </div>
                  </dl>

                  <p className="settings__hint">
                    Updates are published to GitHub Releases and install when the app restarts. Projects stay in your
                    Videos folder and are never touched.
                  </p>

                  <div className="settings__group-actions settings__group-actions--start">
                    <Button
                      variant={updateStatus === 'ready' ? 'primary' : undefined}
                      disabled={!update.supported || updateBusy}
                      onClick={runUpdateAction}
                    >
                      <Icon name={updateStatus === 'ready' ? 'refresh' : 'import'} size={12} />
                      {updateActionLabel(update.state)}
                    </Button>
                    {update.supported ? null : (
                      <span className="about-build__note">Open the installed app to receive updates.</span>
                    )}
                  </div>
                </SettingsSection>
              </>
            )}
          </div>
        </div>
      </main>
      {settings === null ? null : (
        <footer className="settings__footer">
          <p
            className={`settings__footer-status${error === null ? '' : ' settings__footer-status--error'}${saved === null ? '' : ' settings__footer-status--saved'}`}
            role={error === null ? 'status' : 'alert'}
            aria-live="polite"
          >
            {error ?? saved ?? 'Provider cards save on their own. Defaults, approval, and agents save with Save settings.'}
          </p>
          <Button variant="primary" onClick={() => void saveSettings()}>Save settings</Button>
        </footer>
      )}

      <StatusBar
        left={<><span className="statusbar__ready"><span className="status-dot" aria-hidden="true" />Local settings</span><span>API keys stay on this machine</span></>}
        right={<span>Xuemint Studio</span>}
      />
      {help === null ? null : <HelpDialog kind={help} onClose={() => setHelp(null)} />}
    </div>
  );
}
