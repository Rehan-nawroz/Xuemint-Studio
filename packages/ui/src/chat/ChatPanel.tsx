import { useCallback, useEffect, useMemo, useState } from 'react';
import type { SkillId } from '@xuemint/schema';
import type { StudioApi } from '../api/client.js';
import { Icon } from '../components/Icon.js';
import { BrandOrb } from '../components/brand/BrandOrb.js';
import { ApprovalCard } from './ApprovalCard.js';
import { ChatHistory } from './ChatHistory.js';
import { ChatMenu } from './ChatMenu.js';
import { ChatWorking } from './ChatWorking.js';
import { Composer } from './Composer.js';
import { MessageList } from './MessageList.js';
import { ChatModelMenu } from './ModelMenu.js';
import { editorIntro, editorName, starters } from './persona.js';
import { usePlural, useT } from '../i18n/index.js';
import type { ChatSnapshot, ChatSummary } from './state.js';
import { toolTitle } from './tool-label.js';
import { httpChatTransport, type ChatModelChoice, type ChatPicture, type ChatTransport } from './transport.js';
import { useChat } from './useChat.js';
import { skillOf } from './skills.js';

const choiceKey = (dir: string): string => `xuemint.chat.model.${dir}`;
/** `new` means the person asked for an empty chat; absent means "their latest one". */
const chatKey = (dir: string): string => `xuemint.chat.open.${dir}`;
/** The skill stays picked for this film until the person dismisses it. */
const skillKey = (dir: string): string => `xuemint.chat.skill.${dir}`;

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

function storedChat(dir: string): string | null {
  try {
    return window.localStorage.getItem(chatKey(dir));
  } catch {
    return null;
  }
}

function keepChat(dir: string, chat: string): void {
  try {
    window.localStorage.setItem(chatKey(dir), chat);
  } catch {
    // Same as above: the choice lasts for this session.
  }
}

function storedSkill(dir: string): SkillId | null {
  try {
    return skillOf(window.localStorage.getItem(skillKey(dir)))?.id ?? null;
  } catch {
    return null;
  }
}

function keepSkill(dir: string, skill: SkillId | null): void {
  try {
    if (skill === null) window.localStorage.removeItem(skillKey(dir));
    else window.localStorage.setItem(skillKey(dir), skill);
  } catch {
    // Storage refused: the pick still lasts for this session.
  }
}

export function ChatPanel({
  dir,
  transport,
  client,
  onClose,
}: {
  dir: string;
  transport?: ChatTransport;
  client?: StudioApi;
  onClose?: () => void;
}) {
  const fallback = useMemo(() => httpChatTransport(), []);
  const [choice, setChoice] = useState<ChatModelChoice | null>(() => storedChoice(dir));
  const [skill, setSkill] = useState<SkillId | null>(() => storedSkill(dir));
  const [conversation, setConversation] = useState<string | null>(() => storedChat(dir));
  const [chats, setChats] = useState<ChatSummary[]>([]);
  /* The title the server reports, so a fresh conversation names itself before the list reloads. */
  const [snapshotTitle, setSnapshotTitle] = useState<string | null>(null);
  /* While a saved transcript is on its way, keep the thread frame instead of flashing the hero. */
  const [restoring, setRestoring] = useState(transport === undefined && storedChat(dir) !== 'new');
  const chat = useChat(dir, transport ?? fallback, choice, conversation === 'new' ? null : conversation ?? undefined);
  const busy = chat.running || chat.pending !== null;
  const [elapsed, setElapsed] = useState(0);
  const attached = transport === undefined;
  const t = useT();
  const plural = usePlural();

  const loadChats = useCallback(async (): Promise<ChatSummary[] | null> => {
    if (client === undefined) return null;
    try {
      const body = await client.get<{ chats?: ChatSummary[] }>(`api/projects/${encodeURIComponent(dir)}/chats`);
      /* An older Studio has no list: the panel then keeps the single-transcript path. */
      if (!Array.isArray(body.chats)) return null;
      setChats(body.chats);
      return body.chats;
    } catch {
      return null;
    }
  }, [client, dir]);

  /* Opening a film lands on the conversation the person left, or that film's newest one. */
  useEffect(() => {
    let live = true;
    setChats([]);
    setSnapshotTitle(null);
    setConversation(storedChat(dir));
    chat.reset();
    if (client === undefined) return;
    void loadChats().then((list) => {
      if (!live || list === null) return;
      setConversation((current) => {
        if (current === 'new') return current;
        if (current !== null && list.some((entry) => entry.id === current)) return current;
        return list[0]?.id ?? 'new';
      });
    });
    return () => {
      live = false;
    };
  }, [chat.reset, client, dir, loadChats]);

  /* A reload asks the server what happened while the window was gone. */
  useEffect(() => {
    if (!attached || client === undefined || conversation === 'new') {
      setRestoring(false);
      return;
    }
    const path =
      conversation === null
        ? `api/projects/${encodeURIComponent(dir)}/chat`
        : `api/projects/${encodeURIComponent(dir)}/chat?chat=${encodeURIComponent(conversation)}`;
    let live = true;
    setRestoring(true);
    client
      .get<ChatSnapshot>(path)
      .then((snapshot) => {
        if (!live) return;
        if (snapshot.chat !== undefined) setSnapshotTitle(snapshot.chat.title);
        chat.restore(snapshot);
      })
      .catch(() => undefined)
      .finally(() => {
        if (live) setRestoring(false);
      });
    return () => {
      live = false;
    };
  }, [attached, client, dir, conversation, chat.restore]);

  /* While a restored turn is still running, ask again until it settles. */
  useEffect(() => {
    if (!attached || client === undefined || !chat.remote || conversation === 'new') return;
    const path =
      conversation === null
        ? `api/projects/${encodeURIComponent(dir)}/chat`
        : `api/projects/${encodeURIComponent(dir)}/chat?chat=${encodeURIComponent(conversation)}`;
    const timer = window.setInterval(() => {
      void client
        .get<ChatSnapshot>(path)
        .then((snapshot) => {
          if (snapshot.chat !== undefined) setSnapshotTitle(snapshot.chat.title);
          chat.restore(snapshot);
        })
        .catch(() => undefined);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [attached, client, dir, conversation, chat.remote, chat.restore]);

  /* Each film keeps its own model choice and skill; opening another film reads that film's picks. */
  useEffect(() => {
    setChoice(storedChoice(dir));
    setSkill(storedSkill(dir));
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

  const chooseSkill = (next: SkillId | null): void => {
    setSkill(next);
    keepSkill(dir, next);
  };

  const openConversation = (id: string): void => {
    if (id === conversation) return;
    setConversation(id);
    setRestoring(true);
    setSnapshotTitle(null);
    keepChat(dir, id);
    chat.reset();
  };

  const startConversation = (): void => {
    if (conversation === 'new') return;
    setConversation('new');
    setRestoring(false);
    setSnapshotTitle(null);
    keepChat(dir, 'new');
    chat.reset();
  };

  /* A turn may open a conversation; its id arrives with the stream, then the list catches up. */
  const send = (message: string, pictures?: ChatPicture[]): void => {
    void chat.send(message, pictures, skill).then((created) => {
      if (created !== null) {
        setConversation(created);
        setSnapshotTitle(null);
        keepChat(dir, created);
      }
      void loadChats();
    });
  };

  const current = conversation !== null && conversation !== 'new' ? chats.find((entry) => entry.id === conversation) : undefined;
  const title = current?.title ?? snapshotTitle ?? t('chat.newAiChat');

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
    ? t('chat.stopping')
    : chat.pending !== null
      ? t('chat.waitingApproval')
      : activeTool !== undefined && activeTool.kind === 'tool'
        ? `${toolTitle(activeTool.call.name, true)}…`
        : writing
          ? t('chat.writing')
          : sawTool
            ? t('chat.thinking')
            : t('chat.readingRequest');

  /* The "…" menu can hand the whole conversation over as text. */
  const transcript = chat.items
    .map((item) =>
      item.kind === 'message'
        ? `${item.role === 'user' ? t('chat.you') : editorName(t)}: ${item.content}`
        : `${t('chat.step')} (${toolTitle(item.call.name, false)}): ${item.summary}`,
    )
    .join('\n\n');

  /* A fresh chat opens like an IDE prompt screen: the mark and the composer in the
     middle, with the conversation bar only dropping in once a turn exists. */
  const empty = chat.items.length === 0 && !chat.running && chat.pending === null && chat.error === null && !restoring;

  const composer = (
    <Composer
      busy={busy}
      stopping={chat.stopping}
      onSend={send}
      onStop={() => void chat.stop()}
      onStarter={send}
      starters={starters(t)}
      skill={skill}
      onSkillChange={chooseSkill}
      model={
        client === undefined ? undefined : (
          <ChatModelMenu client={client} choice={choice} disabled={busy} onChoose={choose} variant="pill" />
        )
      }
    />
  );

  const history = (
    <ChatHistory
      chats={chats}
      active={current?.id ?? null}
      title={title}
      disabled={busy}
      onOpen={openConversation}
      onNew={startConversation}
    />
  );

  if (empty) {
    return (
      <section className="chat-panel chat-panel--empty" aria-label={t('sidePanel.chat')}>
        <div className="chat-fresh">
          <div className="chat-fresh__controls">
            {chats.length === 0 ? null : history}
            {onClose === undefined ? null : (
              <button
                type="button"
                className="chat-icon"
                aria-label={t('chat.closeChat')}
                title={t('chat.closeChat')}
                onClick={onClose}
              >
                <Icon name="close" size={13} />
              </button>
            )}
          </div>

          <div className="chat-fresh__body">
            <div className="chat-hero">
              <span className="chat-hero__halo" aria-hidden="true" />
              <BrandOrb className="chat-hero__orb" size={76} />
              <h4 className="chat-hero__name">{editorName(t)}</h4>
              <p className="chat-hero__copy">{editorIntro(t)}</p>
            </div>

            {composer}

            <div className="chat-fresh__starters">
              {starters(t).map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  className="chat-suggest chat-suggest--pill"
                  onClick={() => send(prompt)}
                  disabled={busy}
                >
                  <span>{prompt}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
        <p className="chat-panel__foot">{t('chat.disclaimer', { name: editorName(t) })}</p>
      </section>
    );
  }

  return (
    <section className="chat-panel" aria-label={t('sidePanel.chat')}>
      <header className="chat-panel__bar">
        {history}
        <span
          className="chat-chip"
          title={t('chat.privateTitle')}
        >
          <Icon name="lock" size={9} /> {t('chat.private')}
        </span>
        {chat.revision === null ? null : <span className="chat-chip chat-chip--mono">{t('common.revShort', { rev: chat.revision })}</span>}
        <div className="chat-panel__tools">
          <ChatMenu transcript={transcript} />
          {onClose === undefined ? null : (
            <button type="button" className="chat-icon" aria-label={t('chat.closeChat')} onClick={onClose}>
              <Icon name="close" size={13} />
            </button>
          )}
        </div>
      </header>

      <MessageList items={chat.items} running={chat.running} />
      {chat.running ? <ChatWorking label={workingLabel} seconds={elapsed} /> : null}
      {!chat.running && failedSteps > 0 ? (
        <p className="chat-warning" role="status">
          {plural('chat.failedStep', failedSteps)}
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
        <div className="chat-error" role="alert">
          <strong>{chat.error.code}</strong>
          <span>{chat.error.message}</span>
          <button type="button" onClick={() => void chat.retry()}>{t('common.retry')}</button>
        </div>
      )}

      {composer}
      <p className="chat-panel__foot">{t('chat.disclaimer', { name: editorName(t) })}</p>
    </section>
  );
}
