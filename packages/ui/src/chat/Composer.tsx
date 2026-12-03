import { useEffect, useRef, useState } from 'react';

export function Composer({
  busy,
  stopping = false,
  onSend,
  onStop,
}: {
  busy: boolean;
  stopping?: boolean;
  onSend: (message: string) => void;
  onStop: () => void;
}) {
  const [text, setText] = useState('');
  const area = useRef<HTMLTextAreaElement | null>(null);

  /* The field grows with the thought instead of showing a tiny fixed box. */
  useEffect(() => {
    const element = area.current;
    if (element === null) return;
    element.style.height = 'auto';
    element.style.height = `${Math.min(140, element.scrollHeight)}px`;
  }, [text]);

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
          ref={area}
          value={text}
          disabled={busy}
          rows={2}
          placeholder={busy ? 'The editor is working…' : 'Ask for a cut, a grade, a title, a plan…'}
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
        <span className="composer__hint">
          {busy ? 'You can stop at any time.' : 'Enter to send · Shift+Enter for a new line'}
        </span>
        {busy ? (
          <button type="button" className="button button--danger" disabled={stopping} onClick={onStop}>
            {stopping ? 'Stopping…' : 'Stop'}
          </button>
        ) : (
          <button type="button" className="button button--primary" disabled={text.trim() === ''} onClick={submit}>
            Send
          </button>
        )}
      </div>
    </div>
  );
}