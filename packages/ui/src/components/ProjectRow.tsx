import type { ProjectSummary } from '@xuemint/schema';
import { formatShortDate, useLocale, usePlural, useT } from '../i18n/index.js';
import { DeleteButton } from './DeleteButton.js';
import { Icon } from './Icon.js';
import { OpenButton } from './OpenButton.js';

function duration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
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
  const t = useT();
  const plural = usePlural();
  const { locale } = useLocale();
  const clips = plural('common.clip', project.clips);
  const tracks = plural('common.track', project.tracks);
  const date = new Date(project.updatedAt);
  const updatedText = Number.isNaN(date.getTime())
    ? ''
    : date.toDateString() === new Date().toDateString()
      ? t('common.today')
      : formatShortDate(project.updatedAt, locale);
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
          <span className="project-row__meta">{clips} · {tracks}</span>
        </span>
      </td>
      <td className="project-row__number">{duration(project.duration)}</td>
      <td className="project-row__date">{updatedText}</td>
      <td className="project-row__actions">
        <div className="project-row__actions-inner">
          <OpenButton label={t('home.openProjectAria', { name: project.name })} onClick={onOpen} />
          <DeleteButton label={t('home.deleteProjectAria', { name: project.name })} onClick={onDelete} />
        </div>
      </td>
    </tr>
  );
}
