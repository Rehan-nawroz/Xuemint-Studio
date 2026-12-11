import { Icon } from '../components/Icon.js';
import { ThemeToggle } from '../components/ThemeToggle.js';
import { BrandOrb } from '../components/brand/BrandOrb.js';
import { UpdatePill } from './UpdatePill.js';

export function StudioTitleBar({
  context,
  badge,
  meta,
  settingsCurrent = false,
}: {
  context: string;
  badge?: string;
  meta?: string;
  settingsCurrent?: boolean;
}) {
  return (
    <header className="titlebar">
      <a className="brand" href="#/" aria-label="Xuemint Studio project library">
        <BrandOrb className="brand__mark" size={20} animated={false} />
        <span className="brand__name">Xuemint Studio</span>
      </a>
      <span className="titlebar__divider" aria-hidden="true" />
      <span className="titlebar__context" title={context}>{context}</span>
      {badge === undefined ? null : <span className="badge">{badge}</span>}
      <span className="titlebar__spacer" />
      {meta === undefined ? null : <span className="titlebar__meta">{meta}</span>}
      <UpdatePill />
      <ThemeToggle />
      <a
        className="icon-button"
        href="#/settings"
        aria-label="Settings"
        title="Settings"
        aria-current={settingsCurrent ? 'page' : undefined}
      >
        <Icon name="settings" />
      </a>
    </header>
  );
}
