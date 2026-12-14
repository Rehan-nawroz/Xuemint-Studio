import { useEffect, useRef, useState } from 'react';
import { describeError, type StudioApi } from '../api/client.js';
import { Button } from '../components/Button.js';
import { HelpDialog } from '../components/HelpDialog.js';
import { Icon, type IconName } from '../components/Icon.js';
import { LangFlag } from '../components/LangFlag.js';
import { SkipLink } from '../components/SkipLink.js';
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

type SectionId = 'appearance' | 'language' | 'providers' | 'approval' | 'plugins' | 'agents' | 'about';

const SECTIONS: ReadonlyArray<{ id: SectionId; labelKey: MessageKey; icon: IconName }> = [
  { id: 'appearance', labelKey: 'settings.navAppearance', icon: 'sun' },
  { id: 'language', labelKey: 'settings.navLanguage', icon: 'globe' },
  { id: 'providers', labelKey: 'settings.navProviders', icon: 'globe' },
  { id: 'approval', labelKey: 'settings.navApproval', icon: 'lock' },
  { id: 'plugins', labelKey: 'settings.navPlugins', icon: 'puzzle' },
  { id: 'agents', labelKey: 'settings.navAgents', icon: 'wire' },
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

  return (
    <div className="studio">
      <SkipLink target="main" label={t('settings.skip')} />
      <StudioTitleBar context={t('settings.title')} settingsCurrent />
      <StudioMenu menus={menus} />
      <main className="settings" id="main" tabIndex={-1} ref={scroller} onScroll={trackSection}>
        <header className="settings__header">
          <div>
            <span className="settings__eyebrow">{t('settings.eyebrow')}</span>
            <h1>{t('settings.title')}</h1>
            <p>{t('settings.subtitle')}</p>
          </div>
          <a
            className="settings__close"
            href={hashForRoute(returnRoute)}
            aria-label={t('settings.closeAria')}
            title={closeSettingsTitle(returnRoute)}
          >
            <Icon name="close" size={15} />
          </a>
        </header>

        <div className="settings__layout">
          <nav className="settings__nav" aria-label={t('settings.navAria')}>
            <span className="settings__nav-label">{t('settings.onThisPage')}</span>
            {SECTIONS.map((section) => (
              <button
                key={section.id}
                type="button"
                className="settings__nav-item"
                aria-current={activeSection === section.id ? 'true' : undefined}
                onClick={() => showSection(section.id)}
              >
                <Icon name={section.icon} size={14} />
                <span>{t(section.labelKey)}</span>
                {section.id === 'language' ? <span className="settings__nav-count">{LOCALES[locale].short}</span> : null}
                {section.id === 'providers' && drafts.length > 0 ? <span className="settings__nav-count">{drafts.length}</span> : null}
                {section.id === 'agents' && acp.length > 0 ? <span className="settings__nav-count">{acp.length}</span> : null}
              </button>
            ))}
            <p className="settings__nav-note"><Icon name="lock" size={11} /> {t('settings.keysNote')}</p>
          </nav>

          <div className="settings__content">
            {settings === null && error !== null ? <p className="settings__error" role="alert">{error}</p> : null}

            {settings === null && error === null ? (
              <p className="settings__empty">{t('settings.loading')}</p>
            ) : null}

            {settings === null ? null : (
              <>
                <SettingsSection
                  id="appearance"
                  icon="sun"
                  title={t('settings.appearanceTitle')}
                  description={t('settings.appearanceDesc')}
                >
                  <div className="theme-choice" role="group" aria-label={t('settings.themeAria')}>
                    <button type="button" className="theme-choice__option" aria-pressed={theme === 'dark'} onClick={() => setTheme('dark')}>
                      <span className="theme-choice__swatch theme-choice__swatch--dark" aria-hidden="true" />
                      <span className="theme-choice__copy">
                        <strong>{t('theme.dark')}</strong>
                        <span>{t('theme.darkDesc')}</span>
                      </span>
                      {theme === 'dark' ? <Icon name="check" size={13} /> : null}
                    </button>
                    <button type="button" className="theme-choice__option" aria-pressed={theme === 'light'} onClick={() => setTheme('light')}>
                      <span className="theme-choice__swatch theme-choice__swatch--light" aria-hidden="true" />
                      <span className="theme-choice__copy">
                        <strong>{t('theme.light')}</strong>
                        <span>{t('theme.lightDesc')}</span>
                      </span>
                      {theme === 'light' ? <Icon name="check" size={13} /> : null}
                    </button>
                  </div>
                </SettingsSection>

                <SettingsSection
                  id="language"
                  icon="globe"
                  title={t('settings.languageTitle')}
                  description={t('settings.languageDesc')}
                  aside={<span className="settings__count">{LOCALES[locale].nativeName}</span>}
                >
                  <div className="lang-grid" role="group" aria-label={t('settings.languageAria')}>
                    {LOCALE_LIST.map((entry) => (
                      <button
                        key={entry.code}
                        type="button"
                        className="lang-card"
                        aria-pressed={locale === entry.code}
                        onClick={() => setLocale(entry.code)}
                      >
                        <LangFlag locale={entry.code} />
                        <span className="lang-card__copy" lang={entry.code} dir={entry.dir}>
                          <strong>{entry.nativeName}</strong>
                          <span>{entry.englishName}</span>
                        </span>
                        <span className="lang-card__badge">{entry.short}</span>
                      </button>
                    ))}
                  </div>
                </SettingsSection>

                <SettingsSection
                  id="providers"
                  icon="globe"
                  title={t('settings.providersTitle')}
                  description={t('settings.providersDesc')}
                  aside={<span className="settings__count">{drafts.length === 0 ? t('settings.noneConfigured') : t('settings.countConfigured', { count: drafts.length })}</span>}
                >
                  {drafts.length === 0 ? (
                    <p className="settings__empty"><Icon name="info" size={14} /> {t('settings.noProviderEmpty')}</p>
                  ) : null}

                  {drafts.length === 0 ? null : (
                    <label className="field settings__default">
                      <span>{t('settings.defaultProvider')}</span>
                      <select value={settings.defaultProvider ?? drafts[0]!.id} onChange={(event) => setSettings({ ...settings, defaultProvider: event.target.value })}>
                        {drafts.map((draft) => <option key={draft.id} value={draft.id}>{draft.label}</option>)}
                      </select>
                      <span className="field__hint">{t('settings.defaultProviderHint')}</span>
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
                                <span>{draft.kind === 'anthropic' ? t('settings.anthropic') : t('settings.openaiCompatible')}</span>
                              </p>
                            </div>
                          </div>
                          {draft.hasSecret ? <span className="badge">{t('settings.keySaved')}</span> : <span className="settings__key-missing">{t('settings.noKey')}</span>}
                        </header>

                        <div className="settings__fields">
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

                        <div className="settings__group-actions">
                          <Button onClick={() => void saveProvider(draft)}>{t('settings.saveProvider')}</Button>
                        </div>
                      </article>
                    ))}
                  </div>

                  <div className="settings__add">
                    <div className="settings__add-head">
                      <span className="settings__add-icon" aria-hidden="true"><Icon name="plus" size={14} /></span>
                      <div>
                        <h3>{t('settings.addProviderTitle')}</h3>
                        <p>{t('settings.addProviderDesc')}</p>
                      </div>
                    </div>

                    <div className="settings__fields">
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

                    <div className="settings__group-actions">
                      <Button
                        disabled={fresh.id.trim() === '' || fresh.label.trim() === '' || fresh.model.trim() === '' || fresh.baseUrl.trim() === ''}
                        onClick={() => void addProvider()}
                      >
                        <Icon name="plus" size={12} /> {t('settings.addProvider')}
                      </Button>
                    </div>
                  </div>
                </SettingsSection>

                <SettingsSection
                  id="approval"
                  icon="lock"
                  title={t('settings.approvalTitle')}
                  description={t('settings.approvalDesc')}
                >
                  <label className="settings__switch">
                    <span className="settings__switch-copy">
                      <strong>{t('settings.approveDestructive')}</strong>
                      <span>{t('settings.approveDestructiveHint')}</span>
                    </span>
                    <input
                      type="checkbox"
                      checked={settings.approveDestructive}
                      onChange={(event) => setSettings({ ...settings, approveDestructive: event.target.checked })}
                    />
                    <span className="settings__switch-track" aria-hidden="true" />
                  </label>
                  <p className="settings__hint">{t('settings.approvalHint')}</p>
                </SettingsSection>

                <PluginsSettings />

                <SettingsSection
                  id="agents"
                  icon="wire"
                  title={t('settings.agentsTitle')}
                  description={t('settings.agentsDescLong')}
                  aside={<span className="settings__count">{acp.length === 0 ? t('settings.noneRegistered') : t('settings.registeredCount', { count: acp.length })}</span>}
                >
                  {acp.length === 0 ? <p className="settings__empty"><Icon name="info" size={14} /> {t('settings.noAgent')}</p> : null}

                  <div className="settings__list">
                    {acp.map((agent, index) => (
                      <article className="settings__group" key={index}>
                        <header className="settings__group-head">
                          <div className="settings__group-title">
                            <span className="settings__mark" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
                            <div>
                              <h3>{agent.name.trim() === '' ? t('settings.agentN', { n: String(index + 1).padStart(2, '0') }) : agent.name}</h3>
                              <p className="settings__group-meta">{t('settings.agentProtocol')}</p>
                            </div>
                          </div>
                          <Button variant="danger" onClick={() => setAcp((current) => current.filter((_, at) => at !== index))}>{t('settings.removeAgent')}</Button>
                        </header>

                        <div className="settings__fields">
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

                  <div className="settings__group-actions settings__group-actions--start">
                    <Button onClick={() => setAcp((current) => [...current, { name: '', command: '', args: [] }])}><Icon name="plus" size={12} /> {t('settings.addAgent')}</Button>
                  </div>
                </SettingsSection>

                <SettingsSection
                  id="about"
                  icon="info"
                  title={t('settings.aboutTitle')}
                  description={t('settings.aboutDesc')}
                  aside={<span className="settings__count">{versionLabel(version)}</span>}
                >
                  <dl className="about-build">
                    <div className="about-build__row">
                      <dt>{t('settings.version')}</dt>
                      <dd><code>{versionLabel(version)}</code></dd>
                    </div>
                    <div className="about-build__row">
                      <dt>{t('settings.platform')}</dt>
                      <dd>{platformLabel()}</dd>
                    </div>
                    <div className="about-build__row">
                      <dt>{t('settings.updates')}</dt>
                      <dd className="about-build__status">{updateStatusLine(update.state)}</dd>
                    </div>
                  </dl>

                  <p className="settings__hint">
                    {t('settings.updatesHint')}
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
                      <span className="about-build__note">{t('settings.installedOnly')}</span>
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
