import { useEffect, useState, type CSSProperties } from 'react';
import { describeError, type StudioApi } from '../api/client.js';
import { Button } from '../components/Button.js';
import { ExternalLink } from '../components/ExternalLink.js';
import { HelpDialog } from '../components/HelpDialog.js';
import { Icon, type IconName } from '../components/Icon.js';
import { LegalDocumentView } from '../components/LegalDocument.js';
import { LangFlag } from '../components/LangFlag.js';
import { SkipLink } from '../components/SkipLink.js';
import {
  SettingsCard,
  SettingsGroup,
  SettingsPane,
  SettingsPanel,
  SettingsRow,
  SettingsSwitch,
} from '../components/settings/Settings.js';
import { StatusBar } from '../app/StatusBar.js';
import { StudioMenu } from '../app/StudioMenu.js';
import type { Menu } from '../app/menu.js';
import { StudioTitleBar } from '../app/StudioTitleBar.js';
import { useAppearance, type ContentWidth, type FileIcons, type FontStyle, type MonitorTheme, type PaletteId, type TextSize, type ThemeMode } from '../app/theme.js';
import { LOCALE_LIST, LOCALES, useLocale, useT, type Locale, type MessageKey } from '../i18n/index.js';
import { hashForRoute, settingsReturnRoute, type Route, type SettingsSection } from '../app/useHashRoute.js';
import { formatLegalDate } from '../legal/index.js';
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

type SectionId = 'appearance' | 'language' | 'workspace' | 'providers' | 'approval' | 'plugins' | 'agents' | 'about' | 'privacy' | 'terms';

type SectionDefinition = {
  id: SectionId;
  labelKey: MessageKey;
  icon: IconName;
  groupKey: MessageKey;
  keywords: string;
};

const SECTIONS: readonly SectionDefinition[] = [
  {
    id: 'appearance',
    labelKey: 'settings.navAppearance',
    icon: 'sun',
    groupKey: 'settings.groupPersonal',
    keywords: 'appearance theme dark light system palette forest mint bee parchment monitor font style text size content width file icons blur glass language',
  },
  {
    id: 'language',
    labelKey: 'settings.navLanguage',
    icon: 'globe',
    groupKey: 'settings.groupPersonal',
    keywords: 'language locale english chinese spanish russian arabic hindi portuguese french german japanese',
  },
  {
    id: 'workspace',
    labelKey: 'settings.navWorkspace',
    icon: 'folder',
    groupKey: 'settings.groupPersonal',
    keywords: 'projects folder workspace directory path storage location',
  },
  {
    id: 'providers',
    labelKey: 'settings.navProviders',
    icon: 'wire',
    groupKey: 'settings.groupIntegrations',
    keywords: 'providers api key model openai anthropic endpoint service',
  },
  {
    id: 'plugins',
    labelKey: 'settings.navPlugins',
    icon: 'puzzle',
    groupKey: 'settings.groupIntegrations',
    keywords: 'plugins extensions add-ons catalog',
  },
  {
    id: 'agents',
    labelKey: 'settings.navAgents',
    icon: 'chat',
    groupKey: 'settings.groupIntegrations',
    keywords: 'acp agents stdio command coding',
  },
  {
    id: 'approval',
    labelKey: 'settings.navApproval',
    icon: 'lock',
    groupKey: 'settings.groupSystem',
    keywords: 'approval destructive confirm permission safety',
  },
  {
    id: 'about',
    labelKey: 'settings.navAbout',
    icon: 'info',
    groupKey: 'settings.groupSystem',
    keywords: 'about version updates platform release',
  },
  {
    id: 'privacy',
    labelKey: 'legal.privacy',
    icon: 'shield',
    groupKey: 'settings.groupLegal',
    keywords: 'privacy policy data local keys network provider third party tracking telemetry legal',
  },
  {
    id: 'terms',
    labelKey: 'legal.terms',
    icon: 'fileText',
    groupKey: 'settings.groupLegal',
    keywords: 'terms use license eula source available commercial copyright ai content legal',
  },
];

const PALETTES: ReadonlyArray<{
  id: PaletteId;
  labelKey: MessageKey;
  preview: { bg: string; side: string; surface: string; accent: string };
}> = [
  {
    id: 'forest',
    labelKey: 'settings.paletteForest',
    preview: { bg: '#10221a', side: '#0b1912', surface: '#1b3428', accent: '#58d39a' },
  },
  {
    id: 'mint',
    labelKey: 'settings.paletteMint',
    preview: { bg: '#e7f5f2', side: '#d7ede9', surface: '#ffffff', accent: '#2aa89a' },
  },
  {
    id: 'bee',
    labelKey: 'settings.paletteBee',
    preview: { bg: '#f7edcf', side: '#eee0b5', surface: '#fff9e8', accent: '#d09a2a' },
  },
  {
    id: 'parchment',
    labelKey: 'settings.paletteParchment',
    preview: { bg: '#f3ece0', side: '#e8dece', surface: '#fffaf2', accent: '#d6336c' },
  },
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

export function Settings({ client, initialSection }: { client: StudioApi; initialSection?: SettingsSection }) {
  const [settings, setSettings] = useState<SettingsBody | null>(null);
  const [drafts, setDrafts] = useState<ProviderDraft[]>([]);
  const [acp, setAcp] = useState<AcpAgent[]>([]);
  const [workspaceRoot, setWorkspaceRoot] = useState<string | null>(null);
  const [workspaceBusy, setWorkspaceBusy] = useState(false);
  const [workspaceNote, setWorkspaceNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [help, setHelp] = useState<'shortcuts' | 'about' | null>(null);
  const [activeSection, setActiveSection] = useState<SectionId>(initialSection ?? 'appearance');
  const [query, setQuery] = useState('');
  const [returnRoute] = useState<Route>(settingsReturnRoute);
  const { locale, setLocale } = useLocale();
  const t = useT();
  const { appearance, theme, setAppearance } = useAppearance();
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
    if (initialSection !== undefined) setActiveSection(initialSection);
  }, [initialSection]);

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
      id: 'help',
      label: t('menu.help'),
      items: [
        { label: t('menu.keyboardShortcuts'), onSelect: () => setHelp('shortcuts') },
        { label: t('menu.about'), onSelect: () => setHelp('about') },
      ],
    },
  ];

  const normalizedQuery = query.trim().toLowerCase();
  const visibleSections = normalizedQuery === ''
    ? SECTIONS
    : SECTIONS.filter((section) =>
        [t(section.labelKey), t(section.groupKey), section.keywords]
          .join(' ')
          .toLowerCase()
          .includes(normalizedQuery));
  const visibleSection = visibleSections.some((section) => section.id === activeSection)
    ? activeSection
    : visibleSections[0]?.id ?? null;
  const showFooter = visibleSection === 'providers' || visibleSection === 'approval' || visibleSection === 'agents';

  const navSections = visibleSections.map((section) => ({
    id: section.id,
    label: t(section.labelKey),
    icon: <Icon name={section.icon} size={15} />,
    group: t(section.groupKey),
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
          value={visibleSection ?? ''}
          onValueChange={(id) => setActiveSection(id as SectionId)}
          label={t('settings.navAria')}
          heading={
            <div className="settings-panel__top">
              <a className="settings-panel__back" href={hashForRoute(returnRoute)} title={closeSettingsTitle(returnRoute)}>
                <Icon name="arrowLeft" size={14} />
                <span>{t('settings.backToApp')}</span>
              </a>
              <a
                className="settings-panel__close"
                href={hashForRoute(returnRoute)}
                aria-label={t('settings.closeAria')}
                title={closeSettingsTitle(returnRoute)}
              >
                <Icon name="close" size={14} />
              </a>
              <h1 id="settings-title" className="sr-only">{t('settings.title')}</h1>
            </div>
          }
          note={<><Icon name="lock" size={11} /> {t('settings.keysNote')}</>}
          searchValue={query}
          onSearchChange={setQuery}
          searchLabel={t('settings.searchAria')}
          searchPlaceholder={t('settings.searchAria')}
          searchClearLabel={t('settings.searchClear')}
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

          {settings === null ? null : visibleSection === 'appearance' ? (
            <SettingsPane
              id="appearance"
              title={t('settings.appearanceTitle')}
              description={t('settings.appearanceDesc')}
            >
              <SettingsCard label={t('settings.interfaceStyle')}>
                <SettingsRow
                  label={t('settings.themeMode')}
                  description={t('settings.themeModeDesc')}
                >
                  <select
                    className="settings-select"
                    aria-label={t('settings.themeMode')}
                    value={appearance.themeMode}
                    onChange={(event) => setAppearance({ themeMode: event.target.value as ThemeMode })}
                  >
                    <option value="dark">{t('theme.dark')}</option>
                    <option value="light">{t('theme.light')}</option>
                    <option value="system">{t('settings.themeSystem')}</option>
                  </select>
                  <button
                    type="button"
                    className="settings-icon-button"
                    aria-label={theme === 'dark' ? t('theme.switchToLight') : t('theme.switchToDark')}
                    title={theme === 'dark' ? t('theme.switchToLight') : t('theme.switchToDark')}
                    onClick={() => setAppearance({ themeMode: theme === 'dark' ? 'light' : 'dark' })}
                  >
                    <Icon name={theme === 'dark' ? 'moon' : 'sun'} size={14} />
                  </button>
                </SettingsRow>

                <div className="settings-palette">
                  <span className="settings-palette__label" id="settings-palette-label">{t('settings.palette')}</span>
                  <div className="settings-palette__grid" role="radiogroup" aria-labelledby="settings-palette-label">
                    {PALETTES.map((palette) => (
                      <label
                        key={palette.id}
                        className="settings-palette__card"
                        data-selected={appearance.palette === palette.id ? '' : undefined}
                      >
                        <input
                          type="radio"
                          className="sr-only"
                          name="settings-palette"
                          value={palette.id}
                          checked={appearance.palette === palette.id}
                          onChange={() => setAppearance({ palette: palette.id })}
                        />
                        <span
                          className="settings-palette__preview"
                          style={{
                            '--preview-bg': palette.preview.bg,
                            '--preview-side': palette.preview.side,
                            '--preview-surface': palette.preview.surface,
                            '--preview-accent': palette.preview.accent,
                          } as CSSProperties}
                          aria-hidden="true"
                        >
                          <span className="settings-palette__preview-side" />
                          <span className="settings-palette__preview-main">
                            <span className="settings-palette__preview-line" />
                            <span className="settings-palette__preview-line settings-palette__preview-line--short" />
                            <span className="settings-palette__preview-pill" />
                          </span>
                        </span>
                        <span className="settings-palette__name">{t(palette.labelKey)}</span>
                        {appearance.palette === palette.id ? (
                          <Icon className="settings-palette__check" name="check" size={11} />
                        ) : null}
                      </label>
                    ))}
                  </div>
                </div>

                <SettingsRow
                  label={t('settings.monitorTheme')}
                  description={t('settings.monitorThemeDesc')}
                >
                  <select
                    className="settings-select"
                    aria-label={t('settings.monitorTheme')}
                    value={appearance.monitorTheme}
                    onChange={(event) => setAppearance({ monitorTheme: event.target.value as MonitorTheme })}
                  >
                    <option value="follow">{t('settings.monitorFollow')}</option>
                    <option value="dark">{t('theme.dark')}</option>
                    <option value="light">{t('theme.light')}</option>
                  </select>
                </SettingsRow>

                <SettingsRow
                  label={t('settings.builtinBrowser')}
                  description={t('settings.builtinBrowserDesc')}
                >
                  <SettingsSwitch
                    checked={appearance.builtinBrowser}
                    onChange={(checked) => setAppearance({ builtinBrowser: checked })}
                  />
                </SettingsRow>

                <SettingsRow
                  label={t('settings.languageTitle')}
                  description={t('settings.languageDesc')}
                >
                  <select
                    className="settings-select"
                    aria-label={t('settings.languageTitle')}
                    value={locale}
                    onChange={(event) => setLocale(event.target.value as Locale)}
                  >
                    {LOCALE_LIST.map((entry) => (
                      <option key={entry.code} value={entry.code} lang={entry.code}>
                        {entry.nativeName}
                      </option>
                    ))}
                  </select>
                </SettingsRow>

                <SettingsRow
                  label={t('settings.fontStyle')}
                  description={t('settings.fontStyleDesc')}
                >
                  <select
                    className="settings-select"
                    aria-label={t('settings.fontStyle')}
                    value={appearance.fontStyle}
                    onChange={(event) => setAppearance({ fontStyle: event.target.value as FontStyle })}
                  >
                    <option value="sans">{t('settings.fontSans')}</option>
                    <option value="serif">{t('settings.fontSerif')}</option>
                  </select>
                </SettingsRow>

                <SettingsRow
                  label={t('settings.textSize')}
                  description={t('settings.textSizeDesc')}
                >
                  <select
                    className="settings-select"
                    aria-label={t('settings.textSize')}
                    value={appearance.textSize}
                    onChange={(event) => setAppearance({ textSize: event.target.value as TextSize })}
                  >
                    <option value="small">{t('settings.textSmall')}</option>
                    <option value="medium">{t('settings.textMedium')}</option>
                    <option value="large">{t('settings.textLarge')}</option>
                  </select>
                </SettingsRow>

                <SettingsRow
                  label={t('settings.contentWidth')}
                  description={t('settings.contentWidthDesc')}
                >
                  <select
                    className="settings-select"
                    aria-label={t('settings.contentWidth')}
                    value={appearance.contentWidth}
                    onChange={(event) => setAppearance({ contentWidth: event.target.value as ContentWidth })}
                  >
                    <option value="standard">{t('settings.widthStandard')}</option>
                    <option value="wide">{t('settings.widthWide')}</option>
                    <option value="full">{t('settings.widthFull')}</option>
                  </select>
                </SettingsRow>

                <SettingsRow
                  label={t('settings.fileIcons')}
                  description={t('settings.fileIconsDesc')}
                >
                  <select
                    className="settings-select"
                    aria-label={t('settings.fileIcons')}
                    value={appearance.fileIcons}
                    onChange={(event) => setAppearance({ fileIcons: event.target.value as FileIcons })}
                  >
                    <option value="studio">{t('settings.fileIconsStudio')}</option>
                    <option value="rounded">{t('settings.fileIconsRounded')}</option>
                    <option value="minimal">{t('settings.fileIconsMinimal')}</option>
                  </select>
                </SettingsRow>

                <SettingsRow
                  label={t('settings.blurEffects')}
                  description={t('settings.blurEffectsDesc')}
                >
                  <SettingsSwitch
                    checked={appearance.blurEffects}
                    onChange={(checked) => setAppearance({ blurEffects: checked })}
                  />
                </SettingsRow>
              </SettingsCard>
            </SettingsPane>
          ) : null}

          {settings === null ? null : visibleSection === null ? (
            <div className="settings-pane" role="status">
              <div className="settings-pane__inner">
                <div className="settings-no-results">
                  <Icon name="search" size={22} />
                  <p>{t('settings.noResults')}</p>
                </div>
              </div>
            </div>
          ) : null}

          {settings === null ? null : visibleSection === 'language' ? (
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

          {settings === null ? null : visibleSection === 'workspace' ? (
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

          {settings === null ? null : visibleSection === 'providers' ? (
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
                        : <>{preset.note} <ExternalLink href={preset.keyUrl}>{t('settings.getKey')}</ExternalLink></>}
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

          {settings === null ? null : visibleSection === 'approval' ? (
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

          {settings === null ? null : visibleSection === 'plugins' ? (
            <SettingsPane
              id="plugins"
              title={t('rail.plugins')}
              description={t('plugin.settingsDesc')}
            >
              <PluginsSettings />
            </SettingsPane>
          ) : null}

          {settings === null ? null : visibleSection === 'agents' ? (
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

          {settings === null ? null : visibleSection === 'about' ? (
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

          {settings === null ? null : visibleSection === 'privacy' ? (
            <SettingsPane
              id="privacy"
              title={t('legal.privacy')}
              description={t('settings.privacyDesc')}
              actions={<span className="settings-pane__count">{t('legal.lastUpdated', { date: formatLegalDate(locale) })}</span>}
            >
              <LegalDocumentView kind="privacy" />
            </SettingsPane>
          ) : null}

          {settings === null ? null : visibleSection === 'terms' ? (
            <SettingsPane
              id="terms"
              title={t('legal.terms')}
              description={t('settings.termsDesc')}
              actions={<span className="settings-pane__count">{t('legal.lastUpdated', { date: formatLegalDate(locale) })}</span>}
            >
              <LegalDocumentView kind="terms" />
            </SettingsPane>
          ) : null}
        </SettingsPanel>
      </main>
      {settings === null || !showFooter ? null : (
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
