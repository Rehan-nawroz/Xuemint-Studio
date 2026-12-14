export type Locale = 'en' | 'zh' | 'es' | 'ru' | 'ar' | 'hi' | 'pt' | 'fr' | 'de' | 'ja';

export type LocaleInfo = {
  code: Locale;
  /** Language name in its own script, e.g. "简体中文", "Русский", "العربية". */
  nativeName: string;
  /** English name for secondary reference in the picker. */
  englishName: string;
  /** Short badge code shown in the title bar trigger. */
  short: string;
  /** Writing direction. */
  dir: 'ltr' | 'rtl';
};

export const LOCALE_LIST: readonly LocaleInfo[] = [
  { code: 'en', nativeName: 'English', englishName: 'English', short: 'EN', dir: 'ltr' },
  { code: 'zh', nativeName: '简体中文', englishName: 'Chinese (Simplified)', short: '中文', dir: 'ltr' },
  { code: 'es', nativeName: 'Español', englishName: 'Spanish', short: 'ES', dir: 'ltr' },
  { code: 'ru', nativeName: 'Русский', englishName: 'Russian', short: 'RU', dir: 'ltr' },
  { code: 'ar', nativeName: 'العربية', englishName: 'Arabic', short: 'AR', dir: 'rtl' },
  { code: 'hi', nativeName: 'हिन्दी', englishName: 'Hindi', short: 'HI', dir: 'ltr' },
  { code: 'pt', nativeName: 'Português', englishName: 'Portuguese', short: 'PT', dir: 'ltr' },
  { code: 'fr', nativeName: 'Français', englishName: 'French', short: 'FR', dir: 'ltr' },
  { code: 'de', nativeName: 'Deutsch', englishName: 'German', short: 'DE', dir: 'ltr' },
  { code: 'ja', nativeName: '日本語', englishName: 'Japanese', short: 'JA', dir: 'ltr' },
] as const;

export const LOCALES: Record<Locale, LocaleInfo> = Object.fromEntries(
  LOCALE_LIST.map((entry) => [entry.code, entry]),
) as Record<Locale, LocaleInfo>;

export const DEFAULT_LOCALE: Locale = 'en';

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(LOCALES, value);
}

export function isRtl(locale: Locale): boolean {
  return LOCALES[locale].dir === 'rtl';
}
