import { useEffect, useRef, useState } from 'react';
import { Icon } from '../components/Icon.js';
import { formatShortDate, getLocale, useT } from '../i18n/index.js';
import type { ChatSummary } from './state.js';

/** A short "when" is enough to tell two conversations apart in a narrow panel. */
function when(iso: string, t: ReturnType<typeof useT>): string {
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return '';
  const minutes = Math.round((Date.now() - time) / 60_000);
  if (minutes < 1) return t('chat.justNow');
  if (minutes < 60) return t('chat.minutesAgo', { n: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 24) return t('chat.hoursAgo', { n: hours });
  const days = Math.round(hours / 24);
  if (days === 1) return t('chat.yesterday');
  if (days < 7) return t('chat.daysAgo', { n: days });
  return formatShortDate(iso, getLocale());
}

/**
 * The chat's name and its arrow: opening it lists this project's conversations, and the
 * first row starts an empty one. Everything here is scoped to the open film.
 */
export function ChatHistory({
  chats,
  active,
  title,
  disabled = false,
  onOpen,
  onNew,
}: {
  chats: ChatSummary[];
  /** The conversation on screen, or `null` while a fresh one is being typed. */
  active: string | null;
  title: string;
  disabled?: boolean;
  onOpen: (id: string) => void;
  onNew: () => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const first = useRef<HTMLButtonElement | null>(null);
  const t = useT();

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent): void => {
      if (!(event.target instanceof Node)) return;
      if (root.current?.contains(event.target) === true) return;
      setOpen(false);
    };
    const escape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  useEffect(() => {
    if (open) first.current?.focus();
  }, [open]);

  /* A turn in flight owns the transcript; switching now would lose sight of it. */
  const choose = (action: () => void): void => {
    if (disabled) return;
    setOpen(false);
    action();
  };

  return (
    <div className="chat-history" ref={root}>
      <button
        ref={trigger}
        type="button"
        className="chat-history__trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${t('chat.historyAria')}: ${title}`}
        title={title}
        onClick={() => setOpen((value) => !value)}
      >
        <span>{title}</span>
        <Icon name="chevron" size={12} />
      </button>

      {open ? (
        <div className="chat-history__menu" role="menu" aria-label={t('chat.historyAria')}>
          <button
            ref={first}
            type="button"
            role="menuitem"
            className="chat-history__new"
            disabled={disabled}
            onClick={() => choose(onNew)}
          >
            <Icon name="plus" size={11} />
            {t('chat.newChat')}
          </button>

          {chats.length === 0 ? null : <span className="chat-history__rule" role="separator" />}

          <div className="chat-history__list">
            {chats.map((chat) => (
              <button
                key={chat.id}
                type="button"
                role="menuitem"
                className="chat-history__row"
                aria-current={chat.id === active ? true : undefined}
                disabled={disabled}
                title={chat.title}
                onClick={() => choose(() => onOpen(chat.id))}
              >
                <span className="chat-history__name">{chat.title}</span>
                <span className="chat-history__when">{when(chat.at, t)}</span>
              </button>
            ))}
            {active === null ? (
              <span className="chat-history__row chat-history__row--fresh" aria-current="true">
                <span className="chat-history__name">{t('chat.newAiChat')}</span>
                <span className="chat-history__when">{t('chat.notSavedYet')}</span>
              </span>
            ) : null}
          </div>

          {disabled ? <p className="chat-history__note">{t('chat.waitForTurn')}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
