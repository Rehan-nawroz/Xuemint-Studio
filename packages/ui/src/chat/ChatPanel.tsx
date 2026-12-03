import { useEffect, useMemo, useState } from 'react';
import type { StudioApi } from '../api/client.js';
import { ApprovalCard } from './ApprovalCard.js';
import { Composer } from './Composer.js';
import { MessageList } from './MessageList.js';
import { ChatModelMenu } from './ModelMenu.js';
import { httpChatTransport, type ChatModelChoice, type ChatTransport } from './transport.js';
import { useChat } from './useChat.js';

const choiceKey = (dir: string): string => `mintdit.chat.model.${dir}`;

function storedChoice(dir: string): ChatModelChoice | null {
  try {
    const raw = window.localStorage.getItem(choiceKey(dir));
    if (raw === null) return null;
    const value = JSON.parse(raw) as { providerId?: unknown; model?: unknown };
    return typeof value.providerId === 'string' && typeof value.model === 'string'
      ? { providerId: value.providerId, model: value.model }
      : null;
  } catch {
    return null;
  }
}

function keepChoice(dir: string, choice: ChatModelChoice): void {
  try {
    window.localStorage.setItem(choiceKey(dir), JSON.stringify(choice));
  } catch {
    // A machine that refuses storage still keeps the pick for this session.
  }
}

export function ChatPanel({ dir, transport, client }: { dir: string; transport?: ChatTransport; client?: StudioApi }) {
  const fallback = useMemo(() => httpChatTransport(), []);
  const [choice, setChoice] = useState<ChatModelChoice | null>(() => storedChoice(dir));
  const chat = useChat(dir, transport ?? fallback, choice);
  const busy = chat.running || chat.pending !== null;

  /* Each film keeps its own model choice; opening another film reads that film's pick. */
  useEffect(() => {
    setChoice(storedChoice(dir));
  }, [dir]);

  const choose = (next: ChatModelChoice): void => {
    setChoice(next);
    keepChoice(dir, next);
  };

  return (
    <section className="chat" aria-label="Chat">
      <header className="chat__header">
        <h3>Chat</h3>
        {chat.revision === null ? null : <span className="chat__revision">rev {chat.revision}</span>}
      </header>
      {client === undefined ? null : (
        <ChatModelMenu client={client} choice={choice} disabled={busy} onChoose={choose} />
      )}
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