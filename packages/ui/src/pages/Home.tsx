import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { ProjectSummary } from '@xuemint/schema';
import { describeError, type StudioApi } from '../api/client.js';
import { BrandOrb } from '../components/brand/BrandOrb.js';
import { DeleteConfirmCard } from '../components/DeleteConfirmCard.js';
import { FilmCard } from '../components/FilmCard.js';
import { GithubButton } from '../components/GithubButton.js';
import { HelpDialog } from '../components/HelpDialog.js';
import { Icon } from '../components/Icon.js';
import { MorphText } from '../components/MorphText.js';
import { SkipLink } from '../components/SkipLink.js';
import { StatusBar } from '../app/StatusBar.js';
import { StudioMenu } from '../app/StudioMenu.js';
import type { Menu } from '../app/menu.js';
import { StudioTitleBar } from '../app/StudioTitleBar.js';
import { useTheme } from '../app/theme.js';
import { useLocale, usePlural, useT, type MessageKey } from '../i18n/index.js';
import {
  createFilm,
  DEFAULT_FILM_FORMAT,
  FILM_FORMATS,
  filmFormatById,
  type FilmFormatId,
} from '../app/film-formats.js';

const FORMAT_KEYS: Record<FilmFormatId, MessageKey> = {
  '16:9': 'format.widescreen',
  '9:16': 'format.vertical',
  '1:1': 'format.square',
  '4:3': 'format.standard',
  '4:5': 'format.portrait',
  '21:9': 'format.ultrawide',
  '3:4': 'format.tall',
};

function openProject(dir: string): void {
  window.location.hash = `#/p/${encodeURIComponent(dir)}`;
}

/** The little frame preview shown beside each format, drawn inside an 18px box. */
function frameMark(width: number, height: number): { width: number; height: number } {
  const ratio = width / height;
  return ratio >= 1 ? { width: 18, height: 18 / ratio } : { width: 18 * ratio, height: 18 };
}

export function Home({ client }: { client: StudioApi }) {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [formatId, setFormatId] = useState<FilmFormatId>(DEFAULT_FILM_FORMAT.id);
  const [pendingDelete, setPendingDelete] = useState<ProjectSummary | null>(null);
  const [help, setHelp] = useState<'shortcuts' | 'about' | null>(null);
  const [formatOpen, setFormatOpen] = useState(false);
  const formatRoot = useRef<HTMLDivElement | null>(null);
  const formatTrigger = useRef<HTMLButtonElement | null>(null);
  const formatList = useRef<HTMLDivElement | null>(null);
  const { theme, toggle } = useTheme();
  const t = useT();
  const plural = usePlural();
  const { locale } = useLocale();

  useEffect(() => {
    if (!formatOpen) return;
    const selected = formatList.current?.querySelector<HTMLButtonElement>('[role="option"][aria-selected="true"]');
    selected?.focus();
    const outside = (event: PointerEvent): void => {
      if (event.target instanceof Node && formatRoot.current?.contains(event.target) === true) return;
      setFormatOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => {
      document.removeEventListener('pointerdown', outside);
    };
  }, [formatOpen]);

  useEffect(() => {
    let live = true;
    client
      .get<{ projects: ProjectSummary[] }>('api/projects')
      .then((body) => {
        if (live) setProjects(body.projects);
      })
      .catch((failure: unknown) => {
        if (live) {
          setProjects([]);
          setError(describeError(failure));
        }
      });
    return () => {
      live = false;
    };
  }, [client]);

  async function create(): Promise<void> {
    if (creating) return;
    setCreating(true);
    setError(null);
    try {
      const project = await createFilm(
        client,
        filmFormatById(formatId),
        projects?.map((candidate) => candidate.name),
      );
      openProject(project.dir);
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setCreating(false);
    }
  }

  async function remove(project: ProjectSummary): Promise<void> {
    try {
      await client.del(`api/projects/${encodeURIComponent(project.dir)}`);
      setProjects((list) => list?.filter((candidate) => candidate.dir !== project.dir) ?? []);
      setPendingDelete(null);
    } catch (failure) {
      setError(describeError(failure));
      setPendingDelete(null);
    }
  }

  function chooseFormat(id: FilmFormatId): void {
    setFormatId(id);
    setFormatOpen(false);
    formatTrigger.current?.focus();
  }

  function formatKeys(event: ReactKeyboardEvent<HTMLDivElement>): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      setFormatOpen(false);
      formatTrigger.current?.focus();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const options = Array.from(formatList.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? []);
    if (options.length === 0) return;
    const at = options.indexOf(document.activeElement as HTMLButtonElement);
    const step = event.key === 'ArrowDown' ? 1 : -1;
    options[(at + step + options.length) % options.length]?.focus();
  }

  const menus: Menu[] = [
    {
      id: 'file',
      label: t('menu.file'),
      items: [
        { label: t('menu.newFilm'), disabled: creating, onSelect: () => void create() },
        { separator: true },
        { label: t('common.settings'), onSelect: () => { window.location.hash = '#/settings'; } },
      ],
    },
    {
      id: 'view',
      label: t('menu.view'),
      items: [
        {
          label: theme === 'dark' ? t('theme.switchToLight') : t('theme.switchToDark'),
          onSelect: toggle,
        },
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

  const count = projects?.length ?? 0;
  const ordered = projects === null
    ? null
    : [...projects].sort((a, b) => {
        const aTime = Date.parse(a.updatedAt);
        const bTime = Date.parse(b.updatedAt);
        return Number.isFinite(aTime) && Number.isFinite(bTime) ? bTime - aTime : 0;
      });
  const featuredProject = ordered?.[0];
  const otherProjects = ordered === null ? [] : ordered.slice(1);
  const format = filmFormatById(formatId);
  const morphWords = [t('home.morphCut'), t('home.morphEdit'), t('home.morphFilm'), t('home.morphTake')];
  /* Chinese and Japanese build the headline without word spaces; the rest need one. */
  const join = locale === 'zh' || locale === 'ja' ? '' : ' ';

  return (
    <div className="studio studio--home">
      <SkipLink target="main" label={t('home.skipToLibrary')} />
      <StudioTitleBar context={t('home.context')} meta={t('app.localStudio')} />
      <StudioMenu menus={menus} />
      <div className="toolbar" role="toolbar" aria-label={t('home.actionsAria')}>
        <button type="button" className="toolbar__button" disabled={creating} onClick={() => void create()}>
          <Icon name="plus" />
          {t('menu.newFilm')}
        </button>
        <a className="toolbar__button" href="#/settings">
          <Icon name="settings" />
          {t('common.settings')}
        </a>
      </div>

      <main className="home" id="main" tabIndex={-1}>
        <section className="start" aria-label={t('home.startAria')}>
          <h1 className="start__headline">
            {t('home.headlinePrefix')}{join}
            <MorphText words={morphWords} />
            {join}{t('home.headlineSuffix')}
          </h1>
          <p className="start__lede">
            {t('home.lede')}
          </p>
          <div className="start__format" ref={formatRoot}>
            <span className="start__format-label" id="film-format-label">{t('home.aspectRatio')}</span>
            <button
              type="button"
              className="start__format-control"
              aria-haspopup="listbox"
              aria-expanded={formatOpen}
              aria-labelledby="film-format-label film-format-value"
              disabled={creating}
              ref={formatTrigger}
              onClick={() => setFormatOpen((open) => !open)}
              onKeyDown={(event) => {
                if (event.key !== 'ArrowDown' || formatOpen) return;
                event.preventDefault();
                setFormatOpen(true);
              }}
            >
              <span className="start__format-mark" aria-hidden="true">
                <span style={frameMark(format.width, format.height)} />
              </span>
              <span className="start__format-value" id="film-format-value">{format.id} · {t(FORMAT_KEYS[format.id])}</span>
              <Icon className="start__format-chevron" name="chevron" size={13} />
            </button>
            {formatOpen ? (
              <div className="start__format-menu" role="listbox" aria-labelledby="film-format-label" ref={formatList} onKeyDown={formatKeys}>
                {FILM_FORMATS.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    role="option"
                    aria-selected={option.id === format.id}
                    className="start__format-option"
                    onClick={() => chooseFormat(option.id)}
                  >
                    <span className="start__format-mark" aria-hidden="true">
                      <span style={frameMark(option.width, option.height)} />
                    </span>
                    <span className="start__format-option-name">{option.id} · {t(FORMAT_KEYS[option.id])}</span>
                    <span className="start__format-option-size"><bdi>{option.width}×{option.height}</bdi></span>
                    {option.id === format.id ? <Icon name="check" size={12} /> : null}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          <div className="start__actions">
            <button
              type="button"
              className="start__cta"
              disabled={creating}
              aria-label={creating ? t('home.creatingCta') : t('home.newFilmCta')}
              onClick={() => {
                if (!creating) void create();
              }}
            >
              <span className="start__cta-icon" aria-hidden="true">
                <Icon name={creating ? 'clock' : 'film'} size={18} />
              </span>
              <span className="start__cta-label" aria-hidden="true">
                {creating ? t('home.creatingCta') : t('home.newFilmCta')}
              </span>
              <span className="start__cta-arrow" aria-hidden="true">
                <Icon name="chevron" size={16} />
              </span>
            </button>
          </div>
          <div className="start__repo">
            <GithubButton />
          </div>
          <div className="start__links">
            <button type="button" onClick={() => setHelp('shortcuts')}>
              <Icon name="keyboard" />
              {t('menu.keyboardShortcuts')}
            </button>
            <button type="button" onClick={() => setHelp('about')}>
              <Icon name="info" />
              {t('home.aboutPreview')}
            </button>
          </div>
          <p className="start__note">{t('home.noteLine1')}<br />{t('home.noteLine2')}</p>
        </section>

        <section className="recent" aria-label={t('home.recentFilms')}>
          <header className="recent__head">
            <div>
              <h2>{t('home.recentFilms')}</h2>
              <p>{t('home.recentSubtitle')}</p>
            </div>
            <span className="recent__count">{plural('common.film', count)}</span>
          </header>

          {error !== null ? <p className="home__error" role="alert">{error}</p> : null}

          {ordered === null ? (
            <p className="panel-hint">{t('home.loadingProjects')}</p>
          ) : ordered.length === 0 ? (
            <div className="recent__empty">
              <BrandOrb size={44} animated={false} />
              <p>{t('home.emptyProjects')}</p>
            </div>
          ) : featuredProject === undefined ? null : (
            <div className="recent__list">
              <FilmCard
                project={featuredProject}
                featured
                onOpen={() => openProject(featuredProject.dir)}
                onDelete={() => setPendingDelete(featuredProject)}
              />
              {otherProjects.length === 0 ? null : (
                <div className="film-grid">
                  {otherProjects.map((project) => (
                    <FilmCard
                      key={project.dir}
                      project={project}
                      onOpen={() => openProject(project.dir)}
                      onDelete={() => setPendingDelete(project)}
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          <p className="recent__note">
            {t('home.statusLocal')}
          </p>
        </section>
      </main>

      <StatusBar
        left={
          <>
            <span className="statusbar__ready"><span className="status-dot" aria-hidden="true" />{t('home.statusReady')}</span>
            <span>{plural('common.film', count)}</span>
            <span>{t('app.localStudio')}</span>
          </>
        }
        right={<span>{t('app.name')}</span>}
      />

      {pendingDelete !== null ? (
        <DeleteConfirmCard
          name={pendingDelete.name}
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => void remove(pendingDelete)}
        />
      ) : null}

      {help === null ? null : <HelpDialog kind={help} onClose={() => setHelp(null)} />}
    </div>
  );
}

