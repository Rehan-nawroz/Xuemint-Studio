// From Uiverse.io by mahiatlinux - https://uiverse.io/mahiatlinux/ugly-bullfrog-67
// MIT License, Copyright (c) 0xnihilism (0xNihilist ), mahiatlinux (Maheswar Kumar)

import { useEffect } from 'react';
import { useT } from '../i18n/index.js';

/**
 * The warning card that asks before a film goes to the trash.
 *
 * The original is a black card with a white frame, white shadow stack and a
 * blue/grey pair of full-width actions. Here the frame, stack and icon take
 * the studio accent (the logo colour), the card sits on the theme surface, and
 * the labels use the theme text. The filled action keeps the original's red
 * destructive hover. Escape and a click on the backdrop cancel, as before.
 */
export function DeleteConfirmCard({
  name,
  onCancel,
  onConfirm,
}: {
  /** The film's name, shown in the question. */
  name: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const t = useT();
  useEffect(() => {
    const escape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onCancel();
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [onCancel]);

  return (
    <div className="scrim" onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
      <div
        className="delete-card"
        role="dialog"
        aria-modal="true"
        aria-label={t('deleteCard.title')}
        aria-describedby="delete-confirm-copy"
      >
        <div className="delete-card__header">
          <span className="delete-card__icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
              <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z" />
            </svg>
          </span>
          <span className="delete-card__alert">{t('deleteCard.warning')}</span>
        </div>
        <p className="delete-card__message" id="delete-confirm-copy">
          {t('deleteCard.body', { name })}
        </p>
        <div className="delete-card__actions">
          <button type="button" className="delete-card__button delete-card__button--keep" onClick={onCancel}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="delete-card__button delete-card__button--delete"
            onClick={onConfirm}
            autoFocus
          >
            {t('common.delete')}
          </button>
        </div>
      </div>
    </div>
  );
}
