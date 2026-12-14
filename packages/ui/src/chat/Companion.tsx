import { BrandOrb } from '../components/brand/BrandOrb.js';
import { useT } from '../i18n/index.js';

/** The orb's motion: it watches the cursor across the whole window, leans, blinks and floats. */
const COMPANION_SPRITE = {
  follow: 'page' as const,
  reach: 9,
  lean: 7,
  blink: 7,
  float: 9,
};

/**
 * The companion is the chat entry point now. The animated orb is the button,
 * and the copy beside it gives the assistant a name instead of a "Chat" label.
 */
export function Companion({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const t = useT();
  return (
    <div className={`companion${open ? ' companion--open' : ''}`}>
      <button
        type="button"
        className="companion__stage"
        aria-label={open ? t('chat.backToLastPanel') : t('chat.chatWithEditor')}
        aria-pressed={open}
        title={open ? t('chat.backToLastPanel') : t('chat.talkToEditor')}
        onClick={onToggle}
      >
        <span className="companion__halo" aria-hidden="true" />
        <BrandOrb size={84} className="companion__orb" sprite={COMPANION_SPRITE} />
      </button>
      <span className="companion__copy">
        <span className="companion__eyebrow">{t('chat.companion')}</span>
        <span className="companion__name">{t('chat.editorName')}</span>
        <span className="companion__status">{open ? t('chat.inConversation') : t('chat.editorTagline')}</span>
      </span>
    </div>
  );
}
