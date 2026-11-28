import { useMemo } from 'react';
import { ApprovalCard } from './ApprovalCard.js';
import { Composer } from './Composer.js';
import { MessageList } from './MessageList.js';
import { httpChatTransport, type ChatTransport } from './transport.js';
import { useChat } from './useChat.js';

export function ChatPanel({ dir, transport }: { dir: string; transport?: ChatTransport }) {
  const fallback = useMemo(() => httpChatTransport(), []);
  const chat = useChat(dir, transport ?? fallback);
  const busy = chat.running || chat.pending !== null;
  return (
    <section className="chat" aria-label="Chat">
      <header className="chat__header">
        <h3>Chat</h3>
        {chat.revision === null ? null : <span className="chat__revision">rev {chat.revision}</span>}
      </header>
      <MessageList items={chat.items} />
      {chat.pending === null ? null : (
        <ApprovalCard
          summary={chat.pending.summary}
          call={chat.pending.call}
          onApply={() => void chat.decide(true)}
          onCancel={() => void chat.decide(false)}
        />
      )}
      {chat.error === null ? null : (
        <div className="chat__error" role="alert">
          <strong>{chat.error.code}</strong>
          <span>{chat.error.message}</span>
          <button type="button" onClick={() => void chat.retry()}>Retry</button>
        </div>
      )}
      <Composer busy={busy} onSend={(message) => void chat.send(message)} onStop={() => void chat.stop()} />
    </section>
  );
}