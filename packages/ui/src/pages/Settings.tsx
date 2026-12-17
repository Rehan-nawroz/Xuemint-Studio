import { useEffect, useState } from 'react';
import { describeError, type StudioApi } from '../api/client.js';
import { Button } from '../components/Button.js';
import { HelpDialog } from '../components/HelpDialog.js';
import { Icon, type IconName } from '../components/Icon.js';
import { LangFlag } from '../components/LangFlag.js';
import { SkipLink } from '../components/SkipLink.js';
import {
  SettingsGroup,
  SettingsPane,
  SettingsPanel,
  SettingsRow,
  SettingsSegmented,
  SettingsSwitch,
} from '../components/settings/Settings.js';
import { StatusBar } from '../app/StatusBar.js';
import { StudioMenu } from '../app/StudioMenu.js';
import type { Menu } from '../app/menu.js';
import { StudioTitleBar } from '../app/StudioTitleBar.js';
import { useTheme } from '../app/theme.js';
import { LOCALE_LIST, LOCALES, useLocale, useT, type MessageKey } from '../i18n/index.js';
import { hashForRoute, settingsReturnRoute, type Route } from '../app/useHashRoute.js';
import { PROVIDER_PRESETS, presetById, uniqueProviderId } from '../app/provider-presets.js';
import { updateActionLabel, updateStatusLine, useUpdates, versionLabel } from '../app/updates.js';
import { PluginsSettings } from './PluginsSettings.js';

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

type SectionId = 'appearance' | 'language' | 'workspace' | 'providers' | 'approval' | 'plugins' | 'agents' | 'about';

const SECTIONS: ReadonlyArray<{ id: SectionId; labelKey: MessageKey; icon: IconName }> = [
  { id: 'appearance', labelKey: 'settings.navAppearance', icon: 'sun' },
  { id: 'language', labelKey: 'settings.navLanguage', icon: 'globe' },
  { id: 'workspace', labelKey: 'settings.navWorkspace', icon: 'folder' },
  { id: 'providers', labelKey: 'settings.navProviders', icon: 'wire' },
  { id: 'approval', labelKey: 'settings.navApproval', icon: 'lock' },
  { id: 'plugins', labelKey: 'settings.navPlugins', icon: 'puzzle' },
  { id: 'agents', labelKey: 'settings.navAgents', icon: 'chat' },
  { id: 'about', labelKey: 'settings.navAbout', icon: 'info' },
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
  const [workspaceRoot, setWorkspaceRoot] = useState<string | null>(null);
  const [workspaceBusy, setWorkspaceBusy] = useState(false);
  const [workspaceNote, setWorkspaceNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [help, setHelp] = useState<'shortcuts' | 'about' | null>(null);
  const [activeSection, setActiveSection] = useState<SectionId>('appearance');
  const [returnRoute] = useState<Route>(settingsReturnRoute);
  const { locale, setLocale } = useLocale();
  const t = useT();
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
  const [fresh, setFresh] = useState<ProviderDraft>({ id: '', label: '', kind: 'openai', baseUrl: 'https://api.openai.com/v1', model: '', imageModel: '', hasSecret: false, apiKey: '' });
  const [service, setService] = useState('custom');
  const preset = presetById(service);

  useEffect(() => {
    const workspace = typeof window === 'undefined' ? undefined : window.xuemint?.workspace;
    if (workspace === undefined) return;
    let live = true;
    workspace
      .root()
      .then((info) => {
        if (live) setWorkspaceRoot(info.root);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  /** Opens the native folder picker; the shell confirms and restarts to adopt the new folder. */
  async function changeWorkspace(): Promise<void> {
    const workspace = typeof window === 'undefined' ? undefined : window.xuemint?.workspace;
    if (workspace === undefined || workspaceBusy) return;
    setError(null);
    setSaved(null);
    setWorkspaceNote(null);
    setWorkspaceBusy(true);
    try {
      const result = await workspace.choose();
      setWorkspaceRoot(result.root);
      if (result.changed) setWorkspaceNote(t('settings.workspaceRestarting'));
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setWorkspaceBusy(false);
    }
  }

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
      setSaved(t('settings.savedProvider', { label: draft.label }));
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
      setSaved(t('settings.addedProvider', { label: added.label }));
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
      setSaved(t('settings.savedSettings'));
    } catch (failure) {
      setError(describeError(failure));
    }
  }

  const menus: Menu[] = [
    {
      id: 'file',
      label: t('menu.file'),
      items: [
        { label: t('menu.projectLibrary'), onSelect: () => { window.location.hash = '#/'; } },
      ],
    },
    {
      id: 'view',
      label: t('menu.view'),
      items: [
        { label: theme === 'dark' ? t('theme.switchToLight') : t('theme.switchToDark'), onSelect: () => setTheme(theme === 'dark' ? 'light' : 'dark') },
      ],
    },
    {
      id: 'help',
      label: t('menu.help'),
      items: [
        { label: t('menu.keyboardShortcuts'), onSelect: () => setHelp('shortcuts') },
        { label: t('menu.about'), onSelect: () => setHelp('about') },
      ],
    },
  ];

  const navSections = SECTIONS.map((section) => ({
    id: section.id,
    label: t(section.labelKey),
    icon: <Icon name={section.icon} size={15} />,
    meta:
      section.id === 'language'
        ? <span lang={locale}>{LOCALES[locale].short}</span>
        : section.id === 'providers' && drafts.length > 0
          ? <span>{drafts.length}</span>
          : section.id === 'agents' && acp.length > 0
            ? <span>{acp.length}</span>
            : undefined,
  }));

  return (
    <div className="studio">
      <SkipLink target="main" label={t('settings.skip')} />
      <StudioTitleBar context={t('settings.title')} settingsCurrent />
      <StudioMenu menus={menus} />
      <main className="settings" id="main" tabIndex={-1}>
        <SettingsPanel
          sections={navSections}
          value={activeSection}
          onValueChange={(id) => setActiveSection(id as SectionId)}
          label={t('settings.navAria')}
          heading={
            <>
              <div>
                <span className="settings-panel__eyebrow">{t('settings.eyebrow')}</span>
                <h1 id="settings-title">{t('settings.title')}</h1>
              </div>
              <a
                className="settings-panel__close"
                href={hashForRoute(returnRoute)}
                aria-label={t('settings.closeAria')}
                title={closeSettingsTitle(returnRoute)}
              >
                <Icon name="close" size={15} />
              </a>
            </>
          }
          note={<><Icon name="lock" size={11} /> {t('settings.keysNote')}</>}
        >
          {settings === null ? (
            <div className="settings-pane" role="status">
              <div className="settings-pane__inner">
                {error === null ? (
                  <p className="settings-empty">{t('settings.loading')}</p>
                ) : (
                  <p className="settings-empty" role="alert">{error}</p>
                )}
              </div>
            </div>
          ) : null}

          {settings === null ? null : activeSection === 'appearance' ? (
            <SettingsPane
              id="appearance"
              title={t('settings.appearanceTitle')}
              description={t('settings.appearanceDesc')}
            >
              <SettingsGroup>
                <SettingsRow
                  label={t('settings.themeAria')}
                  description={theme === 'dark' ? t('theme.darkDesc') : t('theme.lightDesc')}
                >
                  <SettingsSegmented
                    value={theme}
                    onChange={(next) => setTheme(next === 'light' ? 'light' : 'dark')}
                    options={[
                      { value: 'dark', label: t('theme.dark'), icon: <Icon name="moon" size={13} /> },
                      { value: 'light', label: t('theme.light'), icon: <Icon name="sun" size={13} /> },
                    ]}
                  />
                </SettingsRow>
              </SettingsGroup>
            </SettingsPane>
          ) : null}

          {settings === null ? null : activeSection === 'language' ? (
            <SettingsPane
              id="language"
              title={t('settings.languageTitle')}
              description={t('settings.languageDesc')}
              actions={<span className="settings-pane__count" lang={locale} dir={LOCALES[locale].dir}>{LOCALES[locale].nativeName}</span>}
            >
              <SettingsGroup title={t('settings.languageAria')}>
                <div className="settings-langs" role="radiogroup" aria-label={t('settings.languageAria')}>
                  {LOCALE_LIST.map((entry) => (
                    <label
                      key={entry.code}
                      className="settings-lang"
                      data-active={locale === entry.code ? '' : undefined}
                    >
                      <input
                        type="radio"
                        className="sr-only"
                        name="settings-locale"
                        value={entry.code}
                        checked={locale === entry.code}
                        onChange={() => setLocale(entry.code)}
                      />
                      <LangFlag locale={entry.code} />
                      <span className="settings-lang__names">
                        <strong lang={entry.code}>{entry.nativeName}</strong>
                        <span>{entry.englishName}</span>
                      </span>
                      <span className="settings-lang__code" lang={entry.code}>{entry.short}</span>
                      {locale === entry.code ? <Icon className="settings-lang__check" name="check" size={13} /> : null}
                    </label>
                  ))}
                </div>
              </SettingsGroup>
            </SettingsPane>
          ) : null}

          {settings === null ? null : activeSection === 'workspace' ? (
            <SettingsPane
              id="workspace"
              title={t('settings.workspaceTitle')}
              description={t('settings.workspaceDesc')}
            >
              <SettingsGroup>
                <SettingsRow
                  label={t('settings.workspaceRootLabel')}
                  description={
                    workspaceRoot === null
                      ? t('settings.workspaceDesktopOnly')
                      : <code>{workspaceRoot}</code>
                  }
                  note={t('settings.workspaceRootHint')}
                  stacked
                >
                  <Button
                    disabled={workspaceBusy || (typeof window === 'undefined' ? undefined : window.xuemint?.workspace) === undefined}
                    onClick={() => void changeWorkspace()}
                  >
                    <Icon name="folder" size={12} /> {t('settings.workspaceChange')}
                  </Button>
                </SettingsRow>
              </SettingsGroup>
              {workspaceNote === null ? null : (
                <p className="settings-facts__hint" role="status">{workspaceNote}</p>
              )}
            </SettingsPane>
          ) : null}

          {settings === null ? null : activeSection === 'providers' ? (
            <SettingsPane
              id="providers"
              title={t('settings.providersTitle')}
              description={t('settings.providersDesc')}
              actions={
                <span className="settings-pane__count">
                  {drafts.length === 0 ? t('settings.noneConfigured') : t('settings.countConfigured', { count: drafts.length })}
                </span>
              }
            >
              {drafts.length === 0 ? (
                <p className="settings-empty"><Icon name="info" size={14} /> {t('settings.noProviderEmpty')}</p>
              ) : (
                <SettingsGroup>
                  <SettingsRow label={t('settings.defaultProvider')} description={t('settings.defaultProviderHint')}>
                    <select
                      className="settings-select"
                      aria-label={t('settings.defaultProvider')}
                      value={settings.defaultProvider ?? drafts[0]!.id}
                      onChange={(event) => setSettings({ ...settings, defaultProvider: event.target.value })}
                    >
                      {drafts.map((draft) => <option key={draft.id} value={draft.id}>{draft.label}</option>)}
                    </select>
                  </SettingsRow>
                </SettingsGroup>
              )}

              <div className="settings-providers">
                {drafts.map((draft) => (
                  <article className="settings-provider" key={draft.id}>
                    <header className="settings-provider__head">
                      <div className="settings-provider__title">
                        <span className="settings-provider__mark" aria-hidden="true">{providerInitials(draft)}</span>
                        <div>
                          <h4>{draft.label.trim() === '' ? draft.id : draft.label}</h4>
                          <p className="settings-provider__meta">
                            <code>{draft.id}</code>
                            <span className="settings-provider__dot" aria-hidden="true" />
                            <span>{draft.kind === 'anthropic' ? t('settings.anthropic') : t('settings.openaiCompatible')}</span>
                          </p>
                        </div>
                      </div>
                      {draft.hasSecret ? <span className="badge">{t('settings.keySaved')}</span> : <span className="settings-provider__nokey">{t('settings.noKey')}</span>}
                    </header>

                    <div className="settings-fields">
                      <label className="field">
                        <span>{t('settings.label')}</span>
                        <input value={draft.label} onChange={(event) => setDrafts((current) => current.map((entry) => entry.id === draft.id ? { ...entry, label: event.target.value } : entry))} />
                      </label>
                      <label className="field">
                        <span>{t('settings.kind')}</span>
                        <select value={draft.kind} onChange={(event) => setDrafts((current) => current.map((entry) => entry.id === draft.id ? { ...entry, kind: event.target.value as ProviderView['kind'] } : entry))}>
                          <option value="openai">{t('settings.openaiCompatible')}</option>
                          <option value="anthropic">{t('settings.anthropic')}</option>
                        </select>
                      </label>
                      <label className="field">
                        <span>{t('settings.model')}</span>
                        <input value={draft.model} onChange={(event) => setDrafts((current) => current.map((entry) => entry.id === draft.id ? { ...entry, model: event.target.value } : entry))} />
                      </label>
                      <label className="field">
                        <span>{t('settings.imageModel')}</span>
                        <input
                          placeholder={t('settings.imageModelPlaceholder')}
                          value={draft.imageModel ?? ''}
                          onChange={(event) => setDrafts((current) => current.map((entry) => entry.id === draft.id ? { ...entry, imageModel: event.target.value } : entry))}
                        />
                      </label>
                      <label className="field field--wide">
                        <span>{t('settings.baseUrl')}</span>
                        <input value={draft.baseUrl} onChange={(event) => setDrafts((current) => current.map((entry) => entry.id === draft.id ? { ...entry, baseUrl: event.target.value } : entry))} />
                      </label>
                      <label className="field field--wide">
                        <span>{t('settings.apiKey')}</span>
                        <input
                          type="password"
                          autoComplete="off"
                          placeholder={draft.hasSecret ? t('settings.savedKeyPlaceholder') : t('settings.pasteKey')}
                          value={draft.apiKey}
                          onChange={(event) => setDrafts((current) => current.map((entry) => entry.id === draft.id ? { ...entry, apiKey: event.target.value } : entry))}
                        />
                      </label>
                    </div>

                    <div className="settings-provider__actions">
                      <Button onClick={() => void saveProvider(draft)}>{t('settings.saveProvider')}</Button>
                    </div>
                  </article>
                ))}
              </div>

              <div className="settings-add">
                <div className="settings-add__head">
                  <span className="settings-add__icon" aria-hidden="true"><Icon name="plus" size={14} /></span>
                  <div>
                    <h4>{t('settings.addProviderTitle')}</h4>
                    <p>{t('settings.addProviderDesc')}</p>
                  </div>
                </div>

                <div className="settings-fields">
                  <div className="field field--wide">
                    <span>{t('settings.servicePreset')}</span>
                    <select aria-label={t('settings.servicePreset')} value={service} onChange={(event) => chooseService(event.target.value)}>
                      {PROVIDER_PRESETS.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
                      <option value="custom">{t('settings.customEndpoint')}</option>
                    </select>
                    <span className="field__hint">
                      {preset === undefined
                        ? t('settings.anyEndpoint')
                        : <>{preset.note} <a href={preset.keyUrl} target="_blank" rel="noreferrer">{t('settings.getKey')}</a></>}
                    </span>
                  </div>
                  <label className="field">
                    <span>{t('settings.providerId')}</span>
                    <input value={fresh.id} onChange={(event) => setFresh({ ...fresh, id: event.target.value })} />
                    <span className="field__hint">{t('settings.providerIdHint')}</span>
                  </label>
                  <label className="field"><span>{t('settings.label')}</span><input value={fresh.label} onChange={(event) => setFresh({ ...fresh, label: event.target.value })} /></label>
                  <label className="field">
                    <span>{t('settings.kind')}</span>
                    <select value={fresh.kind} onChange={(event) => setFresh({ ...fresh, kind: event.target.value as ProviderView['kind'], baseUrl: event.target.value === 'anthropic' ? 'https://api.anthropic.com' : 'https://api.openai.com/v1' })}>
                      <option value="openai">{t('settings.openaiCompatible')}</option>
                      <option value="anthropic">{t('settings.anthropic')}</option>
                    </select>
                  </label>
                  <label className="field">
                    <span>{t('settings.model')}</span>
                    <input value={fresh.model} onChange={(event) => setFresh({ ...fresh, model: event.target.value })} />
                    <span className="field__hint">{t('settings.modelHint')}</span>
                  </label>
                  <label className="field"><span>{t('settings.imageModel')}</span><input placeholder={t('settings.optional')} value={fresh.imageModel ?? ''} onChange={(event) => setFresh({ ...fresh, imageModel: event.target.value })} /></label>
                  <label className="field field--wide"><span>{t('settings.baseUrl')}</span><input value={fresh.baseUrl} onChange={(event) => setFresh({ ...fresh, baseUrl: event.target.value })} /></label>
                  <label className="field field--wide"><span>{t('settings.newApiKey')}</span><input type="password" autoComplete="off" value={fresh.apiKey} onChange={(event) => setFresh({ ...fresh, apiKey: event.target.value })} /></label>
                </div>

                <div className="settings-provider__actions">
                  <Button
                    disabled={fresh.id.trim() === '' || fresh.label.trim() === '' || fresh.model.trim() === '' || fresh.baseUrl.trim() === ''}
                    onClick={() => void addProvider()}
                  >
                    <Icon name="plus" size={12} /> {t('settings.addProvider')}
                  </Button>
                </div>
              </div>
            </SettingsPane>
          ) : null}

          {settings === null ? null : activeSection === 'approval' ? (
            <SettingsPane
              id="approval"
              title={t('settings.approvalTitle')}
              description={t('settings.approvalDesc')}
            >
              <SettingsGroup>
                <SettingsRow
                  label={t('settings.approveDestructive')}
                  description={t('settings.approveDestructiveHint')}
                  note={t('settings.approvalHint')}
                >
                  <SettingsSwitch
                    checked={settings.approveDestructive}
                    onChange={(checked) => setSettings({ ...settings, approveDestructive: checked })}
                  />
                </SettingsRow>
              </SettingsGroup>
            </SettingsPane>
          ) : null}

          {settings === null ? null : activeSection === 'plugins' ? (
            <SettingsPane
              id="plugins"
              title={t('rail.plugins')}
              description={t('plugin.settingsDesc')}
            >
              <PluginsSettings />
            </SettingsPane>
          ) : null}

          {settings === null ? null : activeSection === 'agents' ? (
            <SettingsPane
              id="agents"
              title={t('settings.agentsTitle')}
              description={t('settings.agentsDescLong')}
              actions={
                <span className="settings-pane__count">
                  {acp.length === 0 ? t('settings.noneRegistered') : t('settings.registeredCount', { count: acp.length })}
                </span>
              }
            >
              {acp.length === 0 ? <p className="settings-empty"><Icon name="info" size={14} /> {t('settings.noAgent')}</p> : null}

              <div className="settings-providers">
                {acp.map((agent, index) => (
                  <article className="settings-provider" key={index}>
                    <header className="settings-provider__head">
                      <div className="settings-provider__title">
                        <span className="settings-provider__mark" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
                        <div>
                          <h4>{agent.name.trim() === '' ? t('settings.agentN', { n: String(index + 1).padStart(2, '0') }) : agent.name}</h4>
                          <p className="settings-provider__meta">{t('settings.agentProtocol')}</p>
                        </div>
                      </div>
                      <Button variant="danger" onClick={() => setAcp((current) => current.filter((_, at) => at !== index))}>{t('settings.removeAgent')}</Button>
                    </header>

                    <div className="settings-fields">
                      <label className="field">
                        <span>{t('settings.agentName')}</span>
                        <input value={agent.name} onChange={(event) => setAcp((current) => current.map((entry, at) => at === index ? { ...entry, name: event.target.value } : entry))} />
                      </label>
                      <label className="field">
                        <span>{t('settings.agentCommand')}</span>
                        <input value={agent.command} onChange={(event) => setAcp((current) => current.map((entry, at) => at === index ? { ...entry, command: event.target.value } : entry))} />
                      </label>
                      <label className="field field--wide">
                        <span>{t('settings.agentArgs')}</span>
                        <input
                          value={agent.args.join(' ')}
                          onChange={(event) => setAcp((current) => current.map((entry, at) => at === index ? { ...entry, args: event.target.value.split(/\s+/).filter(Boolean) } : entry))}
                        />
                      </label>
                    </div>
                  </article>
                ))}
              </div>

              <div className="settings-actions">
                <Button onClick={() => setAcp((current) => [...current, { name: '', command: '', args: [] }])}><Icon name="plus" size={12} /> {t('settings.addAgent')}</Button>
              </div>
            </SettingsPane>
          ) : null}

          {settings === null ? null : activeSection === 'about' ? (
            <SettingsPane
              id="about"
              title={t('settings.aboutTitle')}
              description={t('settings.aboutDesc')}
              actions={<span className="settings-pane__count">{versionLabel(version)}</span>}
            >
              <dl className="settings-facts">
                <div className="settings-facts__row">
                  <dt>{t('settings.version')}</dt>
                  <dd><code>{versionLabel(version)}</code></dd>
                </div>
                <div className="settings-facts__row">
                  <dt>{t('settings.platform')}</dt>
                  <dd>{platformLabel()}</dd>
                </div>
                <div className="settings-facts__row">
                  <dt>{t('settings.updates')}</dt>
                  <dd className="settings-facts__status">{updateStatusLine(update.state)}</dd>
                </div>
              </dl>

              <p className="settings-facts__hint">{t('settings.updatesHint')}</p>

              <div className="settings-actions">
                <Button
                  variant={updateStatus === 'ready' ? 'primary' : undefined}
                  disabled={!update.supported || updateBusy}
                  onClick={runUpdateAction}
                >
                  <Icon name={updateStatus === 'ready' ? 'refresh' : 'import'} size={12} />
                  {updateActionLabel(update.state)}
                </Button>
                {update.supported ? null : (
                  <span className="settings-facts__note">{t('settings.installedOnly')}</span>
                )}
              </div>
            </SettingsPane>
          ) : null}
        </SettingsPanel>
      </main>
      {settings === null ? null : (
        <footer className="settings__footer">
          <p
            className={`settings__footer-status${error === null ? '' : ' settings__footer-status--error'}${saved === null ? '' : ' settings__footer-status--saved'}`}
            role={error === null ? 'status' : 'alert'}
            aria-live="polite"
          >
            {error ?? saved ?? t('settings.footerHint')}
          </p>
          <Button variant="primary" onClick={() => void saveSettings()}>{t('settings.saveSettings')}</Button>
        </footer>
      )}

      <StatusBar
        left={<><span className="statusbar__ready"><span className="status-dot" aria-hidden="true" />{t('app.localSettings')}</span><span>{t('settings.statusKeysLocal')}</span></>}
        right={<span>{t('app.name')}</span>}
      />
      {help === null ? null : <HelpDialog kind={help} onClose={() => setHelp(null)} />}
    </div>
  );
}
