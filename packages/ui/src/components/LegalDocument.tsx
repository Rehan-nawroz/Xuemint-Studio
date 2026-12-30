import { useLocale, useT } from '../i18n/index.js';
import { legalFor, type LegalKind } from '../legal/index.js';

export function LegalDocumentView({ kind }: { kind: LegalKind }) {
  const { locale } = useLocale();
  const t = useT();
  const doc = legalFor(locale)[kind];
  return (
    <article className="settings-legal">
      {locale === 'en' ? null : <p className="settings-legal__note">{t('legal.authoritativeNote')}</p>}
      <p className="settings-legal__summary">{doc.summary}</p>
      {doc.sections.map((section) => (
        <section className="settings-legal__section" key={section.title}>
          <h3>{section.title}</h3>
          {section.blocks.map((block, index) =>
            block.kind === 'paragraph' ? (
              <p key={index}>{block.text}</p>
            ) : (
              <ul key={index}>
                {block.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            ),
          )}
        </section>
      ))}
      <footer className="settings-legal__footer">
        <p>{doc.contact}</p>
        <nav aria-label={t('legal.footerAria')}>
          {kind === 'privacy' ? (
            <a href="#/settings/terms">{t('legal.terms')} →</a>
          ) : (
            <a href="#/settings/privacy">{t('legal.privacy')} →</a>
          )}
        </nav>
      </footer>
    </article>
  );
}
