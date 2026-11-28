import { useEffect, useState } from 'react';
import type { ProjectSummary } from '@mintdit/schema';
import { describeError, type StudioApi } from '../api/client.js';
import { Button } from '../components/Button.js';
import { ProjectCard } from '../components/ProjectCard.js';
import { NewProjectDialog } from './NewProjectDialog.js';

function openProject(dir: string): void {
  window.location.hash = `#/p/${encodeURIComponent(dir)}`;
}

export function Home({ client }: { client: StudioApi }) {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<ProjectSummary | null>(null);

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

  return (
    <main className="home">
      <header className="home__header">
        <div>
          <h1 className="home__title">Projects</h1>
          <p className="home__subtitle">Every film in this Studio.</p>
        </div>
        <div className="home__actions">
          <a className="button" href="#/settings">Settings</a>
          <Button variant="primary" onClick={() => setCreating(true)}>
            New project
          </Button>
        </div>
      </header>

      {error !== null ? (
        <p className="home__error" role="alert">
          {error}
        </p>
      ) : null}

      {projects === null ? (
        <p className="home__empty">Loading projects…</p>
      ) : projects.length === 0 ? (
        <div className="home__empty">
          <div className="home__mark" aria-hidden="true">
            ◆
          </div>
          <p>No films yet. Start one and give it a name.</p>
        </div>
      ) : (
        <div className="home__grid">
          {projects.map((project) => (
            <ProjectCard
              key={project.dir}
              project={project}
              onOpen={() => openProject(project.dir)}
              onDelete={() => setPendingDelete(project)}
            />
          ))}
        </div>
      )}

      {creating ? (
        <NewProjectDialog
          client={client}
          onCreated={(project) => {
            setCreating(false);
            openProject(project.dir);
          }}
          onClose={() => setCreating(false)}
        />
      ) : null}

      {pendingDelete !== null ? (
        <DeleteDialog
          project={pendingDelete}
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => void remove(pendingDelete)}
        />
      ) : null}
    </main>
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
