import { useEffect, useRef, useState } from 'react';
import { Icon } from '../components/Icon.js';

/**
 * The panel's "…" menu: the two things a chat can really do here — copy the
 * conversation, or go and change the provider it runs on.
 */
export function ChatMenu({ transcript }: { transcript: string }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const root = useRef<HTMLDivElement | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);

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
    if (note === null) return;
    const timer = window.setTimeout(() => setNote(null), 1600);
    return () => window.clearTimeout(timer);
  }, [note]);

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(transcript);
      setNote('Copied');
    } catch {
      setNote('Could not copy');
    }
    setOpen(false);
  }

  return (
    <div className="chat-menu" ref={root}>
      <button
        ref={trigger}
        type="button"
        className="chat-icon"
        aria-label="Chat options"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name="dots" size={14} />
      </button>
      {open ? (
        <div className="chat-menu__list" role="menu" aria-label="Chat options">
          <button type="button" className="chat-menu__item" role="menuitem" onClick={() => void copy()}>
            <Icon name="import" size={11} /> Copy transcript
          </button>
          <a className="chat-menu__item" role="menuitem" href="#/settings">
            <Icon name="settings" size={11} /> Model and provider
          </a>
        </div>
      ) : null}
      {note === null ? null : <p className="chat-menu__note" role="status">{note}</p>}
    </div>
  );
}
