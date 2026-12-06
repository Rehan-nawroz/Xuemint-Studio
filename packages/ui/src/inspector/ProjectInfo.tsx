import { durationOf, type Project } from '@xuemint/schema';
import { Icon } from '../components/Icon.js';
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
  const duration = durationOf(project);
  const rows: Array<[string, string]> = [
    ['Project name', project.name],
    ['Project files location', dir],
    ['Resolution', `${project.width} × ${project.height}`],
    ['Frame rate', `${project.fps} fps`],
    ['Color space', 'SDR · Rec. 709'],
    ['Sample rate', '48 kHz'],
    ['Duration', formatTimecode(duration, project.fps)],
  ];
  return (
    <section className="project-info" aria-label="Project info">
      <header className="project-info__head">
        <h3>Project info</h3>
        {onEdit === undefined ? null : (
          <button type="button" className="icon-button" aria-label="Project settings" title="Project settings" onClick={onEdit}>
            <Icon name="settings" size={13} />
          </button>
        )}
      </header>
      <dl className="project-info__rows">
        {rows.map(([label, value]) => (
          <div className="project-info__row" key={label}>
            <dt>{label}</dt>
            <dd title={value}>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
