import { useEffect, useState } from 'react';
import type { ProjectSummary } from '@mintdit/schema';
import { describeError, type StudioApi } from '../api/client.js';
import { Button } from '../components/Button.js';
import { HelpDialog } from '../components/HelpDialog.js';
import { Icon } from '../components/Icon.js';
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

export function Home({ client }: { client: StudioApi }) {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [formatId, setFormatId] = useState<FilmFormatId>(DEFAULT_FILM_FORMAT.id);
  const [pendingDelete, setPendingDelete] = useState<ProjectSummary | null>(null);
  const [help, setHelp] = useState<'shortcuts' | 'about' | null>(null);
  const { theme, toggle } = useTheme();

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
        { label: 'About Mintdit Studio', onSelect: () => setHelp('about') },
      ],
    },
  ];

  const count = projects?.length ?? 0;
  const format = filmFormatById(formatId);
  const ratio = format.width / format.height;
  const mark = ratio >= 1 ? { width: 18, height: 18 / ratio } : { width: 18 * ratio, height: 18 };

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
          <div className="start__wordmark">
            <img src="/brand/identity/mintdit-d-symbol-mono-d6336c.svg" alt="" width="26" height="26" />
            <span>mintdit</span>
          </div>
          <h1 className="start__headline">Your next cut starts here.</h1>
          <p className="start__lede">
            A quiet, local editing room for films, cuts and captions. Everything stays on this machine.
          </p>
          <label className="start__format" htmlFor="film-format">
            <span className="start__format-label">Aspect ratio</span>
            <span className="start__format-control">
              <span className="start__format-mark" aria-hidden="true">
                <span style={mark} />
              </span>
              <select
                id="film-format"
                value={formatId}
                disabled={creating}
                onChange={(event) => setFormatId(filmFormatById(event.target.value).id)}
              >
                {FILM_FORMATS.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.id} · {option.label}
                  </option>
                ))}
              </select>
              <Icon className="start__format-chevron" name="chevron" size={13} />
            </span>
          </label>
          <div className="start__actions">
            <button
              type="button"
              className="button button--primary button--block"
              disabled={creating}
              onClick={() => void create()}
            >
              <Icon name="plus" />
              {creating ? 'Creating…' : 'New film'}
            </button>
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
              <img src="/brand/identity/mintdit-d-symbol-mono-d6336c.svg" alt="" width="34" height="34" />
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
  const [typed, setTyped] = useState('');
  return (
    <div className="scrim">
      <div className="dialog" role="dialog" aria-modal="true" aria-label="Delete project">
        <h2 className="dialog__title">Delete “{project.name}”?</h2>
        <p className="dialog__hint">The film moves to the Studio trash; nothing is erased.</p>
        <label className="field" htmlFor="confirm-name">
          <span>Type {project.name} to confirm</span>
          <input id="confirm-name" value={typed} onChange={(event) => setTyped(event.target.value)} autoFocus />
        </label>
        <div className="dialog__actions">
          <Button onClick={onCancel}>Cancel</Button>
          <Button variant="danger" disabled={typed !== project.name} onClick={onConfirm}>
            Delete
          </Button>
        </div>
      </div>
    </div>
  );
}
