import type { ProjectSummary } from '@xuemint/schema';
import { Button } from './Button.js';

function duration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function updated(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function ProjectCard({
  project,
  onOpen,
  onDelete,
}: {
  project: ProjectSummary;
  onOpen: () => void;
  onDelete: () => void;
}) {
  return (
    <article className="card">
      <button type="button" className="card__open" onClick={onOpen}>
        {project.hasCover ? (
          <img
            className="card__cover"
            src={`api/projects/${encodeURIComponent(project.dir)}/cover?revision=${project.revision}`}
            alt=""
          />
        ) : (
          <span className="card__cover card__cover--placeholder" aria-hidden="true" />
        )}
        <span className="card__name">{project.name}</span>
      </button>
      <div className="card__meta">
        <span>{duration(project.duration)}</span>
        <span>{project.clips} {project.clips === 1 ? 'clip' : 'clips'}</span>
        <span>{project.tracks} tracks</span>
        <span>{updated(project.updatedAt)}</span>
      </div>
      <div className="card__actions">
        <Button variant="danger" onClick={onDelete}>
          Delete
        </Button>
      </div>
    </article>
  );
}
