import { useState } from 'react';

export function Composer({
  busy,
  onSend,
  onStop,
}: {
  busy: boolean;
  onSend: (message: string) => void;
  onStop: () => void;
}) {
  const [text, setText] = useState('');
  function submit(): void {
    const value = text.trim();
    if (value === '' || busy) return;
    setText('');
    onSend(value);
  }
  return (
    <div className="composer">
      <label className="composer__field" htmlFor="chat-message">
        <span>Message</span>
        <textarea
          id="chat-message"
          value={text}
          disabled={busy}
          rows={3}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              submit();
            }
          }}
        />
      </label>
      <div className="composer__actions">
        {busy ? (
          <button type="button" className="button button--danger" onClick={onStop}>Stop</button>
        ) : (
          <button type="button" className="button button--primary" disabled={text.trim() === ''} onClick={submit}>Send</button>
        )}
      </div>
    </div>
  );
}