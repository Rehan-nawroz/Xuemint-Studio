import type { ReactNode } from 'react';
import { Icon, type IconName } from '../components/Icon.js';

/**
 * One titled panel in the preferences page. The heading carries the section
 * anchor so the settings navigation can jump straight to it.
 */
export function SettingsSection({
  id,
  icon,
  title,
  description,
  aside,
  children,
}: {
  id: string;
  icon: IconName;
  title: string;
  description: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  const headingId = `settings-${id}-title`;

  return (
    <section className="settings__section" id={`settings-${id}`} aria-labelledby={headingId}>
      <header className="settings__section-head">
        <span className="settings__section-icon" aria-hidden="true">
          <Icon name={icon} size={16} />
        </span>
        <div className="settings__section-copy">
          <h2 id={headingId}>{title}</h2>
          <p>{description}</p>
        </div>
        {aside}
      </header>
      <div className="settings__section-body">{children}</div>
    </section>
  );
}
