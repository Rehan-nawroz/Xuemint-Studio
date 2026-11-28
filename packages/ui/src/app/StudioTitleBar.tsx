import { Icon } from '../components/Icon.js';
import { ThemeToggle } from '../components/ThemeToggle.js';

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
      <a className="brand" href="#/" aria-label="Mintdit Studio project library">
        <img
          className="brand__mark"
          src="/brand/identity/mintdit-d-symbol-mono-d6336c.svg"
          alt=""
          width="18"
          height="18"
        />
        <span className="brand__name">Mintdit Studio</span>
      </a>
      <span className="titlebar__divider" aria-hidden="true" />
      <span className="titlebar__context" title={context}>{context}</span>
      {badge === undefined ? null : <span className="badge">{badge}</span>}
      <span className="titlebar__spacer" />
      {meta === undefined ? null : <span className="titlebar__meta">{meta}</span>}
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
