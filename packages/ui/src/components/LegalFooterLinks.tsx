import { useT } from '../i18n/index.js';

export function LegalFooterLinks() {
  const t = useT();
  return (
    <nav className="statusbar__legal" aria-label={t('legal.footerAria')}>
      <a href="#/settings/privacy">{t('legal.privacy')}</a>
      <span className="statusbar__legal-sep" aria-hidden="true">·</span>
      <a href="#/settings/terms">{t('legal.terms')}</a>
    </nav>
  );
}
