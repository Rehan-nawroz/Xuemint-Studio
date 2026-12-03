import { useEffect, useMemo, useState } from 'react';
import type { StudioApi } from '../api/client.js';
import { ApprovalCard } from './ApprovalCard.js';
import { ChatWorking } from './ChatWorking.js';
import { Composer } from './Composer.js';
import { MessageList } from './MessageList.js';
import { ChatModelMenu } from './ModelMenu.js';
import { EDITOR } from './persona.js';
import type { ChatSnapshot } from './state.js';
import { toolTitle } from './tool-label.js';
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
  const [elapsed, setElapsed] = useState(0);
  const attached = transport === undefined;

  /* A reload asks the server what happened while the window was gone. */
  useEffect(() => {
    if (!attached || client === undefined) return;
    let live = true;
    client
      .get<ChatSnapshot>(`api/projects/${encodeURIComponent(dir)}/chat`)
      .then((snapshot) => {
        if (live) chat.restore(snapshot);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [attached, client, dir, chat.restore]);

  /* While a restored turn is still running, ask again until it settles. */
  useEffect(() => {
    if (!attached || client === undefined || !chat.remote) return;
    const timer = window.setInterval(() => {
      void client
        .get<ChatSnapshot>(`api/projects/${encodeURIComponent(dir)}/chat`)
        .then((snapshot) => chat.restore(snapshot))
        .catch(() => undefined);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [attached, client, dir, chat.remote, chat.restore]);

  /* Each film keeps its own model choice; opening another film reads that film's pick. */
  useEffect(() => {
    setChoice(storedChoice(dir));
  }, [dir]);

  /* A second-by-second clock is the simplest proof that a turn is still alive. */
  useEffect(() => {
    if (chat.startedAt === null) {
      setElapsed(0);
      return;
    }
    /* A restored turn is already a few seconds old; the clock starts where it left off. */
    const tick = (): void => setElapsed(Math.max(0, Math.floor((Date.now() - chat.startedAt!) / 1000)));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [chat.startedAt]);

  const choose = (next: ChatModelChoice): void => {
    setChoice(next);
    keepChoice(dir, next);
  };

  const activeTool = [...chat.items].reverse().find((item) => item.kind === 'tool' && item.status === 'running');
  const sawTool = chat.items.some((item) => item.kind === 'tool');
  /* The warning belongs to the turn just finished; an old failure must not haunt every later reply. */
  const lastUser = chat.items.map((item) => item.kind === 'message' && item.role === 'user').lastIndexOf(true);
  const failedSteps = chat.items
    .slice(lastUser + 1)
    .filter((item) => item.kind === 'tool' && item.status === 'failed').length;
  const fromEnd = [...chat.items].reverse();
  const lastText = fromEnd.findIndex((item) => item.kind === 'message' && item.role === 'assistant' && item.content !== '');
  const lastTool = fromEnd.findIndex((item) => item.kind === 'tool');
  const writing = lastText !== -1 && (lastTool === -1 || lastText < lastTool);
  const workingLabel = chat.stopping
    ? 'Stopping…'
    : chat.pending !== null
      ? 'Waiting for your approval'
      : activeTool !== undefined && activeTool.kind === 'tool'
        ? `${toolTitle(activeTool.call.name, true)}…`
        : writing
          ? 'Writing…'
          : sawTool
            ? 'Thinking about the next step…'
            : 'Reading your request…';

  return (
    <section className="chat" aria-label="Chat">
      <header className="chat__header">
        <div className="chat__identity">
          <span className="chat__avatar" aria-hidden="true">M</span>
          <div className="chat__who">
            <h3>{EDITOR.name}</h3>
            <p>{chat.running ? 'Working on your film' : EDITOR.tagline}</p>
          </div>
        </div>
        {chat.revision === null ? null : <span className="chat__revision">rev {chat.revision}</span>}
      </header>
      {client === undefined ? null : (
        <ChatModelMenu client={client} choice={choice} disabled={busy} onChoose={choose} />
      )}
      <MessageList
        items={chat.items}
        running={chat.running}
        onStarter={(prompt) => void chat.send(prompt)}
      />
      {chat.running ? <ChatWorking label={workingLabel} seconds={elapsed} /> : null}
      {!chat.running && failedSteps > 0 ? (
        <p className="chat-warning" role="status">
          {failedSteps === 1 ? '1 step failed' : `${failedSteps} steps failed`} — check the steps above; the film may not match the summary.
        </p>
      ) : null}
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
      <Composer
        busy={busy}
        stopping={chat.stopping}
        onSend={(message) => void chat.send(message)}
        onStop={() => void chat.stop()}
      />
    </section>
  );
}