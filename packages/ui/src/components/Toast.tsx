import type { EditorNotice } from '../store/editor.js';

export function Toast({ notice, onDismiss }: { notice: EditorNotice; onDismiss: () => void }) {
  return (
    <div className={`toast toast--${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'}>
      <span>{notice.message}</span>
      <button type="button" className="toast__close" aria-label="Dismiss" onClick={onDismiss}>
        ×
      </button>
    </div>
  );
}
