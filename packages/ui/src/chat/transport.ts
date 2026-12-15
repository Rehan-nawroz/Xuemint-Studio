import type { SkillId } from '@xuemint/schema';
import { StudioError } from '../api/client.js';

export type ChatCall = { id: string; name: string; arguments: string };
export type ChatRisk = 'read' | 'write' | 'destructive';
/** A picture attached to one turn; `data` is base64 without the data-URL prefix. */
export type ChatPicture = { mime: string; data: string };
/** The model a turn runs on; both parts are optional so a missing pick falls back to Settings. */
export type ChatModelChoice = { providerId: string; model: string };

export type ChatEvent =
  | { type: 'text'; delta: string }
  | { type: 'tool'; call: ChatCall; risk: ChatRisk; summary: string }
  | { type: 'tool-result'; call: ChatCall; content: string; revision: number | null }
  | { type: 'approval'; id: string; call: ChatCall; summary: string }
  | { type: 'done'; reason: 'stop' | 'limit' | 'cancelled'; messages: unknown[]; revision: number }
  | { type: 'error'; code: string; message: string };

export interface ChatTransport {
  /**
   * Streams one turn. `chat` names the conversation: an id continues it, `null` opens a new
   * one, and leaving it out continues the latest. Resolves with the id the turn wrote into.
   */
  start(
    dir: string,
    message: string,
    onEvent: (event: ChatEvent) => void,
    choice?: ChatModelChoice,
    chat?: string | null,
    pictures?: ChatPicture[],
    skill?: SkillId | null,
  ): Promise<string | undefined>;
  decide(dir: string, id: string, approved: boolean): Promise<void>;
  cancel(dir: string): Promise<void>;
}

/** SSE frames from a POST body; EventSource cannot POST and would drop the cookie in some browsers. */
export async function* parseChatStream(stream: AsyncIterable<Uint8Array>): AsyncGenerator<ChatEvent> {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of stream) {
    buffer += decoder.decode(chunk, { stream: true });
    let boundary = buffer.indexOf('\n\n');
    while (boundary >= 0) {
      const frame = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      const data = frame
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart())
        .join('\n');
      if (data !== '') {
        try {
          yield JSON.parse(data) as ChatEvent;
        } catch {
          // A malformed frame is dropped; the stream stays open.
        }
      }
      boundary = buffer.indexOf('\n\n');
    }
  }
  buffer += decoder.decode();
  const tail = buffer.trim();
  if (tail.startsWith('data:')) {
    try {
      yield JSON.parse(tail.slice(5).trim()) as ChatEvent;
    } catch {
      // A malformed final frame changes nothing.
    }
  }
}

type ErrorPayload = { error?: { code?: string; message?: string } };

async function failure(response: Response): Promise<StudioError> {
  let payload: ErrorPayload | undefined;
  try {
    payload = (await response.json()) as ErrorPayload;
  } catch {
    payload = undefined;
  }
  return new StudioError(
    payload?.error?.code ?? 'HTTP_ERROR',
    payload?.error?.message ?? `The chat failed with status ${response.status}.`,
    response.status,
  );
}

export function httpChatTransport(base = '', fetcher: typeof fetch = (input, init) => globalThis.fetch(input, init)): ChatTransport {
  const headers = { 'x-xuemint-studio': '1', 'content-type': 'application/json' };
  return {
    async start(dir, message, onEvent, choice, chat, pictures, skill) {
      const response = await fetcher(`${base}api/projects/${encodeURIComponent(dir)}/chat`, {
        method: 'POST',
        credentials: 'same-origin',
        headers,
        body: JSON.stringify({
          message,
          ...(choice === undefined ? {} : { providerId: choice.providerId, model: choice.model }),
          ...(pictures === undefined || pictures.length === 0 ? {} : { images: pictures }),
          ...(chat === undefined ? {} : { chat }),
          ...(skill === undefined || skill === null ? {} : { skill }),
        }),
      });
      if (!response.ok) throw await failure(response);
      if (response.body === null) throw new StudioError('IO_FAILED', 'The chat stream was empty.', 500);
      /* The header names the conversation before the first token, so a new chat learns its id. */
      const conversation = response.headers.get('x-chat-id') ?? undefined;
      for await (const event of parseChatStream(response.body as unknown as AsyncIterable<Uint8Array>)) onEvent(event);
      return conversation;
    },
    async decide(dir, id, approved) {
      const response = await fetcher(`${base}api/projects/${encodeURIComponent(dir)}/chat/approvals/${encodeURIComponent(id)}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers,
        body: JSON.stringify({ approved }),
      });
      if (!response.ok) throw await failure(response);
    },
    async cancel(dir) {
      const response = await fetcher(`${base}api/projects/${encodeURIComponent(dir)}/chat`, {
        method: 'DELETE',
        credentials: 'same-origin',
        headers,
      });
      if (!response.ok) throw await failure(response);
    },
  };
}