import type { Locale } from '../i18n/types.js';
import { arLegal } from './ar.js';
import { deLegal } from './de.js';
import { enLegal } from './en.js';
import { esLegal } from './es.js';
import { frLegal } from './fr.js';
import { hiLegal } from './hi.js';
import { jaLegal } from './ja.js';
import { ptLegal } from './pt.js';
import { ruLegal } from './ru.js';
import { zhLegal } from './zh.js';
import type { LegalBundle, LegalKind } from './types.js';

const BUNDLES: Record<Locale, LegalBundle> = {
  en: enLegal,
  zh: zhLegal,
  es: esLegal,
  ru: ruLegal,
  ar: arLegal,
  hi: hiLegal,
  pt: ptLegal,
  fr: frLegal,
  de: deLegal,
  ja: jaLegal,
};

/** The legal documents take effect on this date; update the copy and date together. */
export const LEGAL_EFFECTIVE_DATE = '2026-12-30T00:00:00Z';

export function legalFor(locale: Locale): LegalBundle {
  return BUNDLES[locale];
}

export function formatLegalDate(locale: Locale): string {
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(LEGAL_EFFECTIVE_DATE));
}

export type { LegalBlock, LegalBundle, LegalDocument, LegalKind, LegalSection } from './types.js';
