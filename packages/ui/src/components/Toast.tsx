import type { EditorNotice } from '../store/editor.js';
import { useT } from '../i18n/index.js';

export function Toast({ notice, onDismiss }: { notice: EditorNotice; onDismiss: () => void }) {
  const t = useT();
  return (
    <div className={`toast toast--${notice.kind}`} role="status" aria-live="polite" aria-atomic="true">
      <span>{notice.message}</span>
      <button type="button" className="toast__close" aria-label={t('common.dismiss')} onClick={onDismiss}>
        ×
      </button>
    </div>
  );
}
