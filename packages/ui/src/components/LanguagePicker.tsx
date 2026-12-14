import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Icon } from './Icon.js';
import { LangFlag } from './LangFlag.js';
import { LOCALE_LIST, LOCALES, useLocale, useT, type Locale } from '../i18n/index.js';

/** Language switcher for the studio title bar: a pill that opens a language menu. */
export function LanguagePicker({ className }: { className?: string }) {
  const { locale, setLocale } = useLocale();
  const t = useT();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const menu = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const selected = menu.current?.querySelector<HTMLButtonElement>('[role="menuitemradio"][aria-checked="true"]');
    selected?.focus();
    const outside = (event: PointerEvent): void => {
      if (event.target instanceof Node && root.current?.contains(event.target) === true) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  function choose(next: Locale): void {
    setLocale(next);
    setOpen(false);
    trigger.current?.focus();
  }

  function onMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
      trigger.current?.focus();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const items = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? []);
    if (items.length === 0) return;
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const step = event.key === 'ArrowDown' ? 1 : -1;
    items[(at + step + items.length) % items.length]?.focus();
  }

  const active = LOCALES[locale];
  const label = `${t('common.language')}: ${active.nativeName}`;

  return (
    <div className={`lang-picker${className === undefined ? '' : ` ${className}`}`} ref={root}>
      <button
        ref={trigger}
        type="button"
        className="lang-picker__trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={() => setOpen((was) => !was)}
      >
        <LangFlag locale={locale} />
        <span className="lang-picker__label" lang={active.code} dir={active.dir}>{active.nativeName}</span>
        <Icon className="lang-picker__chevron" name="chevron" size={12} />
      </button>
      {open ? (
        <div
          ref={menu}
          className="lang-picker__menu"
          role="menu"
          aria-label={t('common.chooseLanguage')}
          onKeyDown={onMenuKeyDown}
        >
          {LOCALE_LIST.map((entry) => (
            <button
              key={entry.code}
              type="button"
              role="menuitemradio"
              aria-checked={entry.code === locale}
              className="lang-picker__option"
              onClick={() => choose(entry.code)}
            >
              <LangFlag locale={entry.code} />
              <span className="lang-picker__names" lang={entry.code} dir={entry.dir}>
                <strong className="lang-picker__native">{entry.nativeName}</strong>
                <span className="lang-picker__english">{entry.englishName}</span>
              </span>
              {entry.code === locale ? <Icon className="lang-picker__check" name="check" size={12} /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
