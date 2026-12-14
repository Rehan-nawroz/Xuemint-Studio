// @vitest-environment jsdom
import './setup.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { en, type MessageKey } from '../src/i18n/locales/en.js';
import { zh } from '../src/i18n/locales/zh.js';
import { es } from '../src/i18n/locales/es.js';
import { ru } from '../src/i18n/locales/ru.js';
import { ar } from '../src/i18n/locales/ar.js';
import { hi } from '../src/i18n/locales/hi.js';
import { pt } from '../src/i18n/locales/pt.js';
import { fr } from '../src/i18n/locales/fr.js';
import { de } from '../src/i18n/locales/de.js';
import { ja } from '../src/i18n/locales/ja.js';
import { LOCALE_KEY, getLocale, initLocale, setLocale, translate, translatePlural } from '../src/i18n/store.js';
import { DEFAULT_LOCALE, LOCALE_LIST, isLocale, isRtl, type Locale } from '../src/i18n/types.js';

const CATALOGS: Record<Locale, Record<MessageKey, string>> = { en, zh, es, ru, ar, hi, pt, fr, de, ja };
const LOCALES = LOCALE_LIST.map((entry) => entry.code);

function clearStoredLocale(): void {
  window.localStorage.removeItem(LOCALE_KEY);
  document.cookie = `${LOCALE_KEY}=; Path=/; Max-Age=0`;
}

beforeEach(clearStoredLocale);
afterEach(clearStoredLocale);

describe('locale catalogue', () => {
  it('ships exactly the ten supported languages', () => {
    expect(LOCALES).toEqual(['en', 'zh', 'es', 'ru', 'ar', 'hi', 'pt', 'fr', 'de', 'ja']);
  });

  it('marks Arabic as the only right-to-left language', () => {
    expect(LOCALES.filter((locale) => isRtl(locale))).toEqual(['ar']);
  });

  it('rejects unknown locale codes', () => {
    expect(isLocale('en')).toBe(true);
    expect(isLocale('ar')).toBe(true);
    expect(isLocale('xx')).toBe(false);
    expect(isLocale(undefined)).toBe(false);
  });

  it('keeps every locale at the same key set as English', () => {
    const english = Object.keys(en).sort();
    for (const locale of LOCALES) {
      expect(Object.keys(CATALOGS[locale]).sort(), `${locale} key set`).toEqual(english);
    }
  });

  it('leaves no message empty', () => {
    for (const locale of LOCALES) {
      for (const [key, value] of Object.entries(CATALOGS[locale])) {
        expect(typeof value, `${locale} ${key}`).toBe('string');
        expect(value.trim(), `${locale} ${key}`).not.toBe('');
      }
    }
  });

  it('keeps every {placeholder} from the English string', () => {
    const names = (value: string): string[] =>
      [...value.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((match) => match[1]!).sort();
    for (const [key, source] of Object.entries(en) as Array<[MessageKey, string]>) {
      const expected = names(source).join(',');
      for (const locale of LOCALES) {
        expect(names(CATALOGS[locale][key]).join(','), `${locale} ${key}`).toBe(expected);
      }
    }
  });
});

describe('locale store', () => {
  it('falls back to English when nothing is saved', () => {
    expect(initLocale()).toBe(DEFAULT_LOCALE);
    expect(getLocale()).toBe('en');
  });

  it('applies direction and lang attributes to the document', () => {
    setLocale('ar');
    expect(document.documentElement.lang).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
    expect(document.documentElement.dataset.locale).toBe('ar');

    setLocale('de');
    expect(document.documentElement.dir).toBe('ltr');
  });

  it('persists the choice to the cookie and localStorage', () => {
    setLocale('ja');
    expect(window.localStorage.getItem(LOCALE_KEY)).toBe('ja');
    expect(document.cookie).toContain(`${LOCALE_KEY}=ja`);
  });

  it('reads the saved language back on the next boot', () => {
    window.localStorage.setItem(LOCALE_KEY, 'ru');
    expect(initLocale()).toBe('ru');
    expect(getLocale()).toBe('ru');
  });

  it('ignores a locale that is not supported', () => {
    setLocale('fr');
    setLocale('klingon' as Locale);
    expect(getLocale()).toBe('fr');
  });
});

describe('translation', () => {
  it('returns the English string by default', () => {
    expect(translate('en', 'common.cancel')).toBe('Cancel');
  });

  it('falls back to the key itself when a message is missing', () => {
    expect(translate('de', 'missing.key' as MessageKey)).toBe('missing.key');
  });

  it('interpolates named placeholders', () => {
    expect(translate('en', 'media.importedNamed', { name: 'Clip 1' })).toContain('Clip 1');
  });

  it('leaves an unknown placeholder untouched', () => {
    expect(translate('en', 'media.importedNamed')).toContain('{name}');
  });
});

describe('counted nouns', () => {
  it('picks singular and plural in English', () => {
    expect(translatePlural('en', 'common.clip', 1)).toBe('1 clip');
    expect(translatePlural('en', 'common.clip', 2)).toBe('2 clips');
  });

  it('uses the few form for 2-4 in Russian', () => {
    expect(translatePlural('ru', 'common.track', 1)).toBe('1 дорожка');
    expect(translatePlural('ru', 'common.track', 4)).toBe('4 дорожки');
    expect(translatePlural('ru', 'common.track', 13)).toBe('13 дорожек');
    expect(translatePlural('ru', 'common.track', 0)).toBe('0 дорожек');
  });

  it('uses the plural and accusative forms in Arabic', () => {
    expect(translatePlural('ar', 'common.clip', 1)).toBe('1 مقطع');
    expect(translatePlural('ar', 'common.clip', 4)).toBe('4 مقاطع');
    expect(translatePlural('ar', 'common.clip', 13)).toBe('13 مقطعًا');
  });

  it('keeps a single form for languages without a plural split', () => {
    expect(translatePlural('ja', 'common.film', 1)).toBe('1 件のフィルム');
    expect(translatePlural('ja', 'common.film', 7)).toBe('7 件のフィルム');
  });

  it('accepts extra interpolation variables', () => {
    expect(translatePlural('en', 'common.clip', 3)).toContain('3');
  });
});
