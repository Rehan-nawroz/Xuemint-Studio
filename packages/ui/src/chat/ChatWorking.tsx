/** A live line that answers "is it working?" without opening anything. */
export function ChatWorking({ label, seconds }: { label: string; seconds: number }) {
  const clock = seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`;
  return (
    <div className="chat-working" role="status" aria-live="polite">
      <span className="chat-working__dots" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      <span className="chat-working__label">{label}</span>
      <span className="chat-working__time" aria-hidden="true">{clock}</span>
    </div>
  );
}