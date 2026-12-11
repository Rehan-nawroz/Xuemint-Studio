import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { ProjectSummary } from '@xuemint/schema';
import { describeError, type StudioApi } from '../api/client.js';
import { BrandOrb } from '../components/brand/BrandOrb.js';
import { Button } from '../components/Button.js';
import { GithubButton } from '../components/GithubButton.js';
import { HelpDialog } from '../components/HelpDialog.js';
import { Icon } from '../components/Icon.js';
import { MohairButton } from '../components/MohairButton.js';
import { MorphText } from '../components/MorphText.js';
import { ProjectRow } from '../components/ProjectRow.js';
import { SkipLink } from '../components/SkipLink.js';
import { StatusBar } from '../app/StatusBar.js';
import { StudioMenu } from '../app/StudioMenu.js';
import type { Menu } from '../app/menu.js';
import { StudioTitleBar } from '../app/StudioTitleBar.js';
import { useTheme } from '../app/theme.js';
import {
  createFilm,
  DEFAULT_FILM_FORMAT,
  FILM_FORMATS,
  filmFormatById,
  type FilmFormatId,
} from '../app/film-formats.js';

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
      label: 'File',
      items: [
        { label: 'New film', disabled: creating, onSelect: () => void create() },
        { separator: true },
        { label: 'Settings', onSelect: () => { window.location.hash = '#/settings'; } },
      ],
    },
    {
      id: 'view',
      label: 'View',
      items: [
        {
          label: theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme',
          onSelect: toggle,
        },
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

  const count = projects?.length ?? 0;
  const format = filmFormatById(formatId);

  return (
    <div className="studio studio--home">
      <SkipLink target="main" label="Skip to project library" />
      <StudioTitleBar context="Project library" meta="Local studio" />
      <StudioMenu menus={menus} />
      <div className="toolbar" role="toolbar" aria-label="Project actions">
        <button type="button" className="toolbar__button" disabled={creating} onClick={() => void create()}>
          <Icon name="plus" />
          New film
        </button>
        <a className="toolbar__button" href="#/settings">
          <Icon name="settings" />
          Settings
        </a>
      </div>

      <main className="home" id="main" tabIndex={-1}>
        <section className="start" aria-label="Start a film">
          <h1 className="start__headline">
            Your next{' '}
            <MorphText words={['cut', 'edit', 'film', 'take']} />
            {' '}starts here.
          </h1>
          <p className="start__lede">
            A quiet, local editing room for films, cuts and captions. Everything stays on this machine.
          </p>
          <div className="start__format" ref={formatRoot}>
            <span className="start__format-label" id="film-format-label">Aspect ratio</span>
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
              <span className="start__format-value" id="film-format-value">{format.id} · {format.label}</span>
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
                    <span className="start__format-option-name">{option.id} · {option.label}</span>
                    <span className="start__format-option-size">{option.width}×{option.height}</span>
                    {option.id === format.id ? <Icon name="check" size={12} /> : null}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          <div className="start__actions">
            <MohairButton
              label={creating ? 'Creating' : 'New Film'}
              furColor="#d6336c"
              buttonWidth={760}
              buttonHeight={200}
              radius={100}
              furLength={4.5}
              placement={{ y: -24 }}
              font={{ fontFamily: 'Plus Jakarta Sans', fontWeight: 800, fontSize: '100px' }}
              onClick={() => {
                if (!creating) void create();
              }}
            />
          </div>
          <div className="start__repo">
            <GithubButton />
          </div>
          <div className="start__links">
            <button type="button" onClick={() => setHelp('shortcuts')}>
              <Icon name="keyboard" />
              Keyboard shortcuts
            </button>
            <button type="button" onClick={() => setHelp('about')}>
              <Icon name="info" />
              About this preview
            </button>
          </div>
          <p className="start__note">Projects live in this Studio.<br />Revision-safe · saved locally.</p>
        </section>

        <section className="recent" aria-label="Recent films">
          <header className="recent__head">
            <div>
              <h2>Recent films</h2>
              <p>Pick up where you left off.</p>
            </div>
            <span className="recent__count">{count} {count === 1 ? 'film' : 'films'}</span>
          </header>

          {error !== null ? <p className="home__error" role="alert">{error}</p> : null}

          {projects === null ? (
            <p className="panel-hint">Loading projects…</p>
          ) : projects.length === 0 ? (
            <div className="recent__empty">
              <BrandOrb size={44} animated={false} />
              <p>No films yet. Start one from the left.</p>
            </div>
          ) : (
            <div className="projects__wrap">
              <table className="projects">
                <caption className="sr-only">Recent films</caption>
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">Duration</th>
                    <th scope="col">Modified</th>
                    <th scope="col"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {projects.map((project) => (
                    <ProjectRow
                      key={project.dir}
                      project={project}
                      onOpen={() => openProject(project.dir)}
                      onDelete={() => setPendingDelete(project)}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <p className="recent__note">
            New here? Start a film, then add footage from the Media Pool. Nothing uploads to a cloud.
          </p>
        </section>
      </main>

      <StatusBar
        left={
          <>
            <span className="statusbar__ready"><span className="status-dot" aria-hidden="true" />Studio ready</span>
            <span>{count} {count === 1 ? 'film' : 'films'}</span>
            <span>Local only</span>
          </>
        }
        right={<span>Technical preview</span>}
      />

      {pendingDelete !== null ? (
        <DeleteDialog
          project={pendingDelete}
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => void remove(pendingDelete)}
        />
      ) : null}

      {help === null ? null : <HelpDialog kind={help} onClose={() => setHelp(null)} />}
    </div>
  );
}

function DeleteDialog({
  project,
  onCancel,
  onConfirm,
}: {
  project: ProjectSummary;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  useEffect(() => {
    const escape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onCancel();
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [onCancel]);

  return (
    <div className="scrim" onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
      <div
        className="dialog dialog--confirm"
        role="dialog"
        aria-modal="true"
        aria-label="Delete project"
        aria-describedby="delete-confirm-copy"
      >
        <h2 className="dialog__title">Delete “{project.name}”?</h2>
        <p className="dialog__hint" id="delete-confirm-copy">
          Are you sure you want to delete this film? It moves to the Studio trash, and nothing is erased.
        </p>
        <div className="dialog__actions">
          <Button onClick={onCancel}>Cancel</Button>
          <Button variant="danger" onClick={onConfirm} autoFocus>
            Delete
          </Button>
        </div>
      </div>
    </div>
  );
}
