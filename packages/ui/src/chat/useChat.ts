import { useCallback, useRef, useState } from 'react';
import { describeError, StudioError } from '../api/client.js';
import type { ChatCall, ChatEvent, ChatModelChoice, ChatRisk, ChatTransport } from './transport.js';

export type ChatItem =
  | { kind: 'message'; id: string; role: 'user' | 'assistant'; content: string }
  | { kind: 'tool'; id: string; call: ChatCall; summary: string; risk: ChatRisk; status: 'running' | 'done'; revision: number | null };

export type PendingApproval = { id: string; call: ChatCall; summary: string };

let sequence = 0;
const nextId = (prefix: string): string => `${prefix}_${++sequence}`;

function failureOf(error: unknown): { code: string; message: string } {
  if (error instanceof StudioError) return { code: error.code, message: error.message };
  return { code: 'TRANSPORT_ERROR', message: describeError(error) };
}

export type ChatState = {
  items: ChatItem[];
  running: boolean;
  pending: PendingApproval | null;
  error: { code: string; message: string } | null;
  revision: number | null;
  send(message: string): Promise<void>;
  decide(approved: boolean): Promise<void>;
  stop(): Promise<void>;
  retry(): Promise<void>;
};

export function useChat(dir: string, transport: ChatTransport, choice: ChatModelChoice | null = null): ChatState {
  const [items, setItems] = useState<ChatItem[]>([]);
  const [running, setRunning] = useState(false);
  const [pending, setPending] = useState<PendingApproval | null>(null);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [revision, setRevision] = useState<number | null>(null);
  const last = useRef('');

  const onEvent = useCallback((event: ChatEvent) => {
    if (event.type === 'text') {
      setItems((current) => {
        let index = -1;
        for (let at = current.length - 1; at >= 0; at -= 1) {
          const item = current[at];
          if (item !== undefined && item.kind === 'message' && item.role === 'assistant') {
            index = at;
            break;
          }
        }
        if (index < 0) return [...current, { kind: 'message', id: nextId('msg'), role: 'assistant', content: event.delta }];
        return current.map((item, at) => (at === index && item.kind === 'message' ? { ...item, content: item.content + event.delta } : item));
      });
    } else if (event.type === 'tool') {
      setItems((current) => [
        ...current,
        { kind: 'tool', id: event.call.id, call: event.call, summary: event.summary, risk: event.risk, status: 'running', revision: null },
      ]);
    } else if (event.type === 'tool-result') {
      setItems((current) =>
        current.map((item) =>
          item.kind === 'tool' && item.call.id === event.call.id
            ? { ...item, status: 'done', revision: event.revision }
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
    } else {
      setError({ code: event.code, message: event.message });
      setPending(null);
      setRunning(false);
    }
  }, []);

  const send = useCallback(
    async (message: string) => {
      const text = message.trim();
      if (text === '' || running || pending !== null) return;
      last.current = text;
      setItems((current) => [...current, { kind: 'message', id: nextId('msg'), role: 'user', content: text }]);
      setError(null);
      setPending(null);
      setRunning(true);
      try {
        await transport.start(dir, text, onEvent, choice ?? undefined);
      } catch (failure) {
        setError(failureOf(failure));
        setRunning(false);
      }
    },
    [choice, dir, onEvent, pending, running, transport],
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
    try {
      await transport.cancel(dir);
    } catch (failure) {
      setError(failureOf(failure));
      setRunning(false);
    }
  }, [dir, transport]);

  const retry = useCallback(async () => {
    if (last.current === '') return;
    await send(last.current);
  }, [send]);

  return { items, running, pending, error, revision, send, decide, stop, retry };
}