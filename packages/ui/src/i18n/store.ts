import { useSyncExternalStore } from 'react';
import { DEFAULT_LOCALE, isLocale, isRtl, type Locale } from './types.js';
import { en, type MessageKey, type Messages } from './locales/en.js';
import { zh } from './locales/zh.js';
import { es } from './locales/es.js';
import { ru } from './locales/ru.js';
import { ar } from './locales/ar.js';
import { hi } from './locales/hi.js';
import { pt } from './locales/pt.js';
import { fr } from './locales/fr.js';
import { de } from './locales/de.js';
import { ja } from './locales/ja.js';

export const LOCALE_KEY = 'xuemint.locale';

const CATALOGS: Record<Locale, Messages> = {
  en,
  zh,
  es,
  ru,
  ar,
  hi,
  pt,
  fr,
  de,
  ja,
};

const listeners = new Set<() => void>();
let current: Locale | null = null;

function readLocaleCookie(): Locale | null {
  try {
    const match = document.cookie.match(/(?:^|;\s*)xuemint\.locale=([a-z]{2})(?:;|$)/);
    return isLocale(match?.[1]) ? match[1] : null;
  } catch {
    return null;
  }
}

export function readStoredLocale(): Locale | null {
  const cookie = readLocaleCookie();
  if (cookie !== null) return cookie;
  try {
    const value = window.localStorage.getItem(LOCALE_KEY);
    return isLocale(value) ? value : null;
  } catch {
    return null;
  }
}

function writeLocaleCookie(locale: Locale): void {
  try {
    document.cookie = `${LOCALE_KEY}=${locale}; Path=/; Max-Age=31536000; SameSite=Lax`;
  } catch {
    // A blocked cookie API should not stop the language from switching.
  }
}

function applyLocaleToDocument(locale: Locale): void {
  const root = document.documentElement;
  root.lang = locale;
  root.dir = isRtl(locale) ? 'rtl' : 'ltr';
  root.dataset.locale = locale;
}

/** Called once on boot so the saved language and direction apply before the first paint. */
export function initLocale(): Locale {
  current = readStoredLocale() ?? DEFAULT_LOCALE;
  applyLocaleToDocument(current);
  return current;
}

export function getLocale(): Locale {
  return current ?? initLocale();
}

export function setLocale(next: Locale): void {
  if (!isLocale(next)) return;
  current = next;
  applyLocaleToDocument(next);
  writeLocaleCookie(next);
  try {
    window.localStorage.setItem(LOCALE_KEY, next);
  } catch {
    // Private browsing or blocked storage still keeps the in-memory language.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useLocale(): { locale: Locale; setLocale: (next: Locale) => void } {
  const locale = useSyncExternalStore(subscribe, getLocale, () => DEFAULT_LOCALE);
  return { locale, setLocale };
}

export type TranslateVars = Record<string, string | number>;

function interpolate(template: string, vars?: TranslateVars): string {
  if (vars === undefined) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match,
  );
}

export function translate(locale: Locale, key: MessageKey, vars?: TranslateVars): string {
  const catalog = CATALOGS[locale] ?? en;
  /* A key that somehow escaped the catalogue still renders as itself instead of crashing React. */
  const template = catalog[key] ?? en[key] ?? key;
  return interpolate(template, vars);
}

/** Translate a key using the current active locale (for non-React helpers). */
export function t(key: MessageKey, vars?: TranslateVars): string {
  return translate(getLocale(), key, vars);
}

export type Translator = (key: MessageKey, vars?: TranslateVars) => string;

/** React hook returning a locale-reactive translator function. */
export function useT(): Translator {
  const { locale } = useLocale();
  return (key: MessageKey, vars?: TranslateVars) => translate(locale, key, vars);
}

/* Counted nouns need the plural form the language actually uses. English and
   Chinese pick between two; Russian has one/few/many and Arabic six categories. */
export type PluralBase =
  | 'common.clip'
  | 'common.track'
  | 'common.film'
  | 'plugin.offline'
  | 'chat.failedStep'
  | 'track.count';

const PLURAL_SUFFIX: Record<Intl.LDMLPluralRule, string> = {
  zero: 'Zero',
  one: 'One',
  two: 'Two',
  few: 'Few',
  many: 'Many',
  other: 'Other',
};

function pluralCategory(locale: Locale, count: number): Intl.LDMLPluralRule {
  try {
    return new Intl.PluralRules(locale).select(count);
  } catch {
    return count === 1 ? 'one' : 'other';
  }
}

/** Picks the plural variant for a count, falling back to "other" then "one". */
export function translatePlural(locale: Locale, base: PluralBase, count: number, vars?: TranslateVars): string {
  const catalog = CATALOGS[locale] ?? en;
  const suffix = PLURAL_SUFFIX[pluralCategory(locale, count)];
  const candidates = [`${base}${suffix}`, `${base}Other`, `${base}One`] as MessageKey[];
  for (const key of candidates) {
    const template = catalog[key] ?? en[key];
    if (typeof template === 'string' && template !== '') return interpolate(template, { ...vars, count });
  }
  return String(count);
}

export type PluralTranslator = (base: PluralBase, count: number, vars?: TranslateVars) => string;

/** React hook for counted nouns: `plural('common.clip', 3)`. */
export function usePlural(): PluralTranslator {
  const { locale } = useLocale();
  return (base, count, vars) => translatePlural(locale, base, count, vars);
}

export function catalogFor(locale: Locale): Messages {
  return CATALOGS[locale] ?? en;
}

/** Formats a short calendar date using the active UI locale. */
export function formatShortDate(iso: string, locale: Locale = getLocale()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return date.toLocaleDateString(locale, { month: 'short', day: 'numeric' });
  } catch {
    return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }
}
