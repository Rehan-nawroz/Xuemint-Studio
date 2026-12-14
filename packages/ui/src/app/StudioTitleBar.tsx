import { Icon } from '../components/Icon.js';
import { LanguagePicker } from '../components/LanguagePicker.js';
import { ThemeToggle } from '../components/ThemeToggle.js';
import { BrandOrb } from '../components/brand/BrandOrb.js';
import { useT } from '../i18n/index.js';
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
  const t = useT();
  const settingsLabel = t('common.settings');
  return (
    <header className="titlebar">
      <a className="brand" href="#/" aria-label={t('app.libraryAria')}>
        <BrandOrb className="brand__mark" size={20} animated={false} />
        <span className="brand__name">{t('app.name')}</span>
      </a>
      <span className="titlebar__divider" aria-hidden="true" />
      <span className="titlebar__context" title={context}>{context}</span>
      {badge === undefined ? null : <span className="badge">{badge}</span>}
      <span className="titlebar__spacer" />
      {meta === undefined ? null : <span className="titlebar__meta"><bdi>{meta}</bdi></span>}
      <UpdatePill />
      <LanguagePicker />
      <ThemeToggle />
      <a
        className="icon-button"
        href="#/settings"
        aria-label={settingsLabel}
        title={settingsLabel}
        aria-current={settingsCurrent ? 'page' : undefined}
      >
        <Icon name="settings" />
      </a>
    </header>
  );
}
