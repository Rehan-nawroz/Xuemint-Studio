import type { ProjectSummary } from '@xuemint/schema';
import { formatShortDate, useLocale, usePlural, useT } from '../i18n/index.js';
import { DeleteButton } from './DeleteButton.js';
import { Icon } from './Icon.js';
import { OpenButton } from './OpenButton.js';

function duration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

const FRAME_POSITIONS = ['10% 50%', '37% 50%', '64% 50%', '90% 50%'];

export function FilmCard({
  project,
  featured = false,
  onOpen,
  onDelete,
}: {
  project: ProjectSummary;
  featured?: boolean;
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
  const cover = `api/projects/${encodeURIComponent(project.dir)}/cover?revision=${project.revision}`;
  return (
    <article className={`film-card${featured ? ' film-card--featured' : ''}`}>
      <div className="film-card__media">
        <span className="film-strip" aria-hidden="true">
          {FRAME_POSITIONS.map((position) => (
            <span className="film-strip__frame" key={position}>
              {project.hasCover ? (
                <img src={cover} alt="" loading="lazy" style={{ objectPosition: position }} />
              ) : (
                <Icon name="film" size={featured ? 22 : 16} />
              )}
            </span>
          ))}
        </span>
      </div>
      <div className="film-card__info">
        <div className="film-card__body">
          <span className="film-card__eyebrow">
            {featured ? t('home.continueEditing') : updatedText}
          </span>
          <h3 className="film-card__name">{project.name}</h3>
          <p className="film-card__meta">
            <span>{duration(project.duration)}</span>
            <span>{clips}</span>
            <span>{tracks}</span>
            {featured && updatedText !== '' ? <span>{updatedText}</span> : null}
          </p>
        </div>
        <div className="film-card__actions">
          <OpenButton label={t('home.openProjectAria', { name: project.name })} onClick={onOpen} />
          <DeleteButton label={t('home.deleteProjectAria', { name: project.name })} onClick={onDelete} />
        </div>
      </div>
    </article>
  );
}
