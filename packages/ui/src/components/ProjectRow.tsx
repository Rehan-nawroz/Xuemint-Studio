import type { ProjectSummary } from '@xuemint/schema';
import { DeleteButton } from './DeleteButton.js';
import { Icon } from './Icon.js';
import { KeycapButton } from './KeycapButton.js';

function duration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function updated(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return 'Today';
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function ProjectRow({
  project,
  onOpen,
  onDelete,
}: {
  project: ProjectSummary;
  onOpen: () => void;
  onDelete: () => void;
}) {
  const clips = `${project.clips} ${project.clips === 1 ? 'clip' : 'clips'}`;
  return (
    <tr className="project-row">
      <td className="project-row__film">
        {project.hasCover ? (
          <img
            className="project-row__cover"
            src={`api/projects/${encodeURIComponent(project.dir)}/cover?revision=${project.revision}`}
            alt=""
            loading="lazy"
          />
        ) : (
          <span className="project-row__cover project-row__cover--empty" aria-hidden="true">
            <Icon name="film" size={18} />
          </span>
        )}
        <span className="project-row__text">
          <span className="project-row__name">{project.name}</span>
          <span className="project-row__meta">{clips} · {project.tracks} {project.tracks === 1 ? 'track' : 'tracks'}</span>
        </span>
      </td>
      <td className="project-row__number">{duration(project.duration)}</td>
      <td className="project-row__date">{updated(project.updatedAt)}</td>
      <td className="project-row__actions">
        <div className="project-row__actions-inner">
          <KeycapButton legend="Open" label={`Open ${project.name}`} onClick={onOpen} />
          <DeleteButton label={`Delete ${project.name}`} onClick={onDelete} />
        </div>
      </td>
    </tr>
  );
}
