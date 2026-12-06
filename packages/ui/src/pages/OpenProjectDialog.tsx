import { useEffect, useMemo, useState } from 'react';
import type { ProjectSummary } from '@xuemint/schema';
import { describeError, type StudioApi } from '../api/client.js';
import { Button } from '../components/Button.js';
import { Icon } from '../components/Icon.js';

function opened(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function OpenProjectDialog({
  client,
  currentDir,
  onOpen,
  onClose,
}: {
  client: StudioApi;
  currentDir: string;
  onOpen: (dir: string) => void;
  onClose: () => void;
}) {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);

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

  useEffect(() => {
    function escape(event: KeyboardEvent): void {
      if (event.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [onClose]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (projects ?? []).filter((project) => needle === '' || project.name.toLowerCase().includes(needle));
  }, [projects, query]);

  return (
    <div className="scrim">
      <div className="dialog dialog--picker" role="dialog" aria-modal="true" aria-label="Open film">
        <header className="dialog__header">
          <h2 className="dialog__title">Open film</h2>
          <Button onClick={onClose}>Close</Button>
        </header>
        <label className="picker__search">
          <Icon name="search" size={14} />
          <input aria-label="Search films" placeholder="Search this studio" value={query} onChange={(event) => setQuery(event.target.value)} autoFocus />
        </label>
        {error !== null ? <p className="dialog__error" role="alert">{error}</p> : null}
        <div className="picker__list" role="listbox" aria-label="Films">
          {projects === null ? <p className="panel-hint">Loading films…</p> : null}
          {projects !== null && filtered.length === 0 ? <p className="panel-hint">No film matches that name.</p> : null}
          {filtered.map((project) => (
            <button
              key={project.dir}
              type="button"
              className="picker__row"
              role="option"
              aria-selected={project.dir === currentDir}
              onClick={() => onOpen(project.dir)}
            >
              <span className="picker__cover" aria-hidden="true">
                {project.hasCover ? (
                  <img src={`api/projects/${encodeURIComponent(project.dir)}/cover?revision=${project.revision}`} alt="" loading="lazy" />
                ) : (
                  <Icon name="film" size={16} />
                )}
              </span>
              <span className="picker__text">
                <span className="picker__name">{project.name}</span>
                <span className="picker__meta">{project.clips} {project.clips === 1 ? 'clip' : 'clips'} · {opened(project.updatedAt)}</span>
              </span>
              {project.dir === currentDir ? <span className="badge">Open</span> : <Icon name="chevron" size={13} className="picker__arrow" />}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
