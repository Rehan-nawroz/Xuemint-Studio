import { useCallback, useRef, useState } from 'react';
import type { SkillId } from '@xuemint/schema';
import { describeError, StudioError } from '../api/client.js';
import type { ChatSnapshot, ChatSnapshotItem } from './state.js';
import type { ChatCall, ChatEvent, ChatModelChoice, ChatPicture, ChatRisk, ChatTransport } from './transport.js';

export type ChatItem =
  | { kind: 'message'; id: string; role: 'user' | 'assistant'; content: string; pictures?: ChatPicture[] }
  | {
      kind: 'tool';
      id: string;
      call: ChatCall;
      summary: string;
      risk: ChatRisk;
      status: 'running' | 'done' | 'failed';
      revision: number | null;
      error?: string;
    };

export type PendingApproval = { id: string; call: ChatCall; summary: string };

let sequence = 0;
const nextId = (prefix: string): string => `${prefix}_${++sequence}`;

function failureOf(error: unknown): { code: string; message: string } {
  if (error instanceof StudioError) return { code: error.code, message: error.message };
  return { code: 'TRANSPORT_ERROR', message: describeError(error) };
}

/** A tool result is JSON; a failure carries the reason the step did not land. */
function toolFailure(content: string): string | null {
  try {
    const value = JSON.parse(content) as { ok?: unknown; message?: unknown; code?: unknown };
    if (value.ok !== false) return null;
    return typeof value.message === 'string' ? value.message : typeof value.code === 'string' ? value.code : 'The step failed.';
  } catch {
    return content.includes('"ok":false') ? 'The step failed.' : null;
  }
}

function toItem(item: ChatSnapshotItem): ChatItem {
  return item.kind === 'message'
    ? {
        kind: 'message',
        id: item.id,
        role: item.role,
        content: item.content,
        ...(item.images === undefined ? {} : { pictures: item.images }),
      }
    : {
        kind: 'tool',
        id: item.id,
        call: item.call,
        summary: item.summary,
        risk: item.risk,
        status: item.status,
        revision: item.revision,
        ...(item.error === undefined ? {} : { error: item.error }),
      };
}

function snapshotItems(snapshot: ChatSnapshot): ChatItem[] {
  const history: ChatSnapshotItem[] = Array.isArray(snapshot.history)
    ? snapshot.history
    : Array.isArray(snapshot.items)
      ? snapshot.items
      : snapshot.messages.map((message, index) => ({
          kind: 'message',
          id: `hist_${index}`,
          role: message.role,
          content: message.content,
          ...(message.images === undefined ? {} : { pictures: message.images }),
        }));
  const items = history.map(toItem);
  if (snapshot.run === undefined || !Array.isArray(snapshot.run.items)) return items;
  return [...items, ...snapshot.run.items.map(toItem)];
}

/** When a restored turn ends, keep the steps already shown and take the final words. */
function finishedItems(previous: ChatItem[], snapshot: ChatSnapshot): ChatItem[] {
  const messages = snapshotItems(snapshot);
  if (Array.isArray(snapshot.history) || Array.isArray(snapshot.items)) return messages;
  const tools = previous.filter((item): item is Extract<ChatItem, { kind: 'tool' }> => item.kind === 'tool');
  if (tools.length === 0) return messages;
  const lastAssistant = [...messages].reverse().findIndex((item) => item.kind === 'message' && item.role === 'assistant');
  if (lastAssistant < 0) return [...messages, ...tools];
  const at = messages.length - 1 - lastAssistant;
  return [...messages.slice(0, at), ...tools, ...messages.slice(at)];
}

export type ChatState = {
  items: ChatItem[];
  running: boolean;
  stopping: boolean;
  /** A turn restored from the server is driving the view; poll until it ends. */
  remote: boolean;
  /** When the current turn started, for the live working clock. */
  startedAt: number | null;
  pending: PendingApproval | null;
  error: { code: string; message: string } | null;
  revision: number | null;
  send(message: string, pictures?: ChatPicture[], skill?: SkillId | null): Promise<string | null>;
  decide(approved: boolean): Promise<void>;
  stop(): Promise<void>;
  retry(): Promise<void>;
  restore(snapshot: ChatSnapshot): void;
  /** Empty the view before another conversation is read. */
  reset(): void;
};

export function useChat(
  dir: string,
  transport: ChatTransport,
  choice: ChatModelChoice | null = null,
  chat: string | null | undefined = undefined,
): ChatState {
  const [items, setItems] = useState<ChatItem[]>([]);
  const [running, setRunning] = useState(false);
  const [pending, setPending] = useState<PendingApproval | null>(null);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [revision, setRevision] = useState<number | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [stopping, setStopping] = useState(false);
  const [remote, setRemote] = useState(false);
  const remoteRef = useRef(false);
  const localRef = useRef(false);
  const last = useRef('');
  /* Retrying a turn that never answered sends the same picture and skill along again. */
  const lastPictures = useRef<ChatPicture[]>([]);
  const lastSkill = useRef<SkillId | null>(null);

  const onEvent = useCallback((event: ChatEvent) => {
    if (event.type === 'text') {
      setItems((current) => {
        const last = current[current.length - 1];
        /* A tool step ends the paragraph: the next words open a fresh reply. */
        if (last !== undefined && last.kind === 'message' && last.role === 'assistant') {
          return current.map((item, at) =>
            at === current.length - 1 && item.kind === 'message' ? { ...item, content: item.content + event.delta } : item,
          );
        }
        return [...current, { kind: 'message', id: nextId('msg'), role: 'assistant', content: event.delta }];
      });
    } else if (event.type === 'tool') {
      setItems((current) => [
        ...current,
        { kind: 'tool', id: event.call.id, call: event.call, summary: event.summary, risk: event.risk, status: 'running', revision: null },
      ]);
    } else if (event.type === 'tool-result') {
      const error = toolFailure(event.content);
      setItems((current) =>
        current.map((item) =>
          item.kind === 'tool' && item.call.id === event.call.id
            ? {
                ...item,
                status: error === null ? 'done' : 'failed',
                revision: event.revision,
                ...(error === null ? {} : { error }),
              }
            : item,
        ),
      );
      if (event.revision !== null) setRevision(event.revision);
    } else if (event.type === 'approval') {
      setPending({ id: event.id, call: event.call, summary: event.summary });
      setRunning(true);
    } else if (event.type === 'done') {
      setRevision(event.revision);
      setPending(null);
      setRunning(false);
      setStartedAt(null);
      setStopping(false);
    } else {
      setError({ code: event.code, message: event.message });
      setPending(null);
      setRunning(false);
      setStartedAt(null);
      setStopping(false);
    }
  }, []);

  /** Rebuild the view from the server: a live turn, or the transcript when nothing is running. */
  const restore = useCallback((snapshot: ChatSnapshot) => {
    if (!Array.isArray(snapshot.messages)) return;
    if (localRef.current && !remoteRef.current) return;
    if (snapshot.run !== undefined) {
      remoteRef.current = true;
      setRemote(true);
      setItems(snapshotItems(snapshot));
      setRunning(true);
      setStartedAt(snapshot.run.startedAt);
      setStopping(false);
      setPending(snapshot.pendingApproval ?? null);
      setRevision(typeof snapshot.revision === 'number' ? snapshot.revision : null);
      setError(null);
      return;
    }
    if (localRef.current) return;
    const wasRemote = remoteRef.current;
    remoteRef.current = false;
    setRemote(false);
    setRunning(false);
    setStartedAt(null);
    setStopping(false);
    setPending(null);
    setRevision(typeof snapshot.revision === 'number' ? snapshot.revision : null);
    setItems((current) => (wasRemote ? finishedItems(current, snapshot) : snapshotItems(snapshot)));
  }, []);

  const runTurn = useCallback(
    async (message: string, pictures: ChatPicture[], skill: SkillId | null, appendUser: boolean): Promise<string | null> => {
      const text = message.trim();
      if ((text === '' && pictures.length === 0) || running || pending !== null) return null;
      localRef.current = true;
      last.current = text;
      lastPictures.current = pictures;
      lastSkill.current = skill;
      if (appendUser) {
        setItems((current) => [
          ...current,
          {
            kind: 'message',
            id: nextId('msg'),
            role: 'user',
            content: text,
            ...(pictures.length === 0 ? {} : { pictures }),
          },
        ]);
      }
      setError(null);
      setPending(null);
      setRunning(true);
      setStopping(false);
      setStartedAt(Date.now());
      try {
        const created = await transport.start(dir, text, onEvent, choice ?? undefined, chat, pictures, skill);
        return created ?? null;
      } catch (failure) {
        setError(failureOf(failure));
        return null;
      } finally {
        /* The stream is the turn: when it closes, work has stopped even if no done event arrived. */
        localRef.current = false;
        setRunning(false);
        setStartedAt(null);
        setStopping(false);
      }
    },
    [chat, choice, dir, onEvent, pending, running, transport],
  );

  const send = useCallback(
    (message: string, pictures: ChatPicture[] = [], skill: SkillId | null = null): Promise<string | null> =>
      runTurn(message, pictures, skill, true),
    [runTurn],
  );

  const decide = useCallback(
    async (approved: boolean) => {
      if (pending === null) return;
      const { id } = pending;
      setPending(null);
      try {
        await transport.decide(dir, id, approved);
      } catch (failure) {
        setError(failureOf(failure));
        setRunning(false);
      }
    },
    [dir, pending, transport],
  );

  const stop = useCallback(async () => {
    setStopping(true);
    try {
      await transport.cancel(dir);
    } catch (failure) {
      setError(failureOf(failure));
      setRunning(false);
      setStartedAt(null);
      setStopping(false);
    }
  }, [dir, transport]);

  /* Retrying re-sends the same turn; the message the person wrote stays on screen once. */
  const retry = useCallback(async () => {
    if (last.current === '' && lastPictures.current.length === 0) return;
    await runTurn(last.current, lastPictures.current, lastSkill.current, false);
  }, [runTurn]);

  /** Switching conversations must not leave the last one's turns on screen. */
  const reset = useCallback(() => {
    localRef.current = false;
    remoteRef.current = false;
    setItems([]);
    setRunning(false);
    setStopping(false);
    setRemote(false);
    setStartedAt(null);
    setPending(null);
    setError(null);
    setRevision(null);
  }, []);

  return { items, running, stopping, remote, startedAt, pending, error, revision, send, decide, stop, retry, restore, reset };
}