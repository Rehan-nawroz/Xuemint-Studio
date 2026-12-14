import { durationOf, type Project } from '@xuemint/schema';
import { Icon } from '../components/Icon.js';
import { useT } from '../i18n/index.js';
import { formatTimecode } from '../preview/timecode.js';

export function ProjectInfo({
  project,
  dir,
  onEdit,
}: {
  project: Project;
  dir: string;
  onEdit?: () => void;
}) {
  const t = useT();
  const duration = durationOf(project);
  const rows: Array<[string, string]> = [
    [t('inspector.projectName'), project.name],
    [t('inspector.projectLocation'), dir],
    [t('inspector.resolution'), `${project.width} × ${project.height}`],
    [t('inspector.frameRate'), t('common.fps', { fps: project.fps })],
    [t('inspector.colorSpace'), 'SDR · Rec. 709'],
    [t('inspector.sampleRate'), '48 kHz'],
    [t('inspector.duration'), formatTimecode(duration, project.fps)],
  ];
  return (
    <section className="project-info" aria-label={t('inspector.projectInfo')}>
      <header className="project-info__head">
        <h3>{t('inspector.projectInfo')}</h3>
        {onEdit === undefined ? null : (
          <button type="button" className="icon-button" aria-label={t('projectSettings.title')} title={t('projectSettings.title')} onClick={onEdit}>
            <Icon name="settings" size={13} />
          </button>
        )}
      </header>
      <dl className="project-info__rows">
        {rows.map(([label, value]) => (
          <div className="project-info__row" key={label}>
            <dt>{label}</dt>
            <dd title={value}><bdi>{value}</bdi></dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
