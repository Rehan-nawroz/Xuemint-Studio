import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { ChatImage, Message } from './types.js';

export type ChatRecord =
  | { at: string; role: 'user' | 'assistant'; content: string; images?: ChatImage[] }
  | {
      at: string;
      role: 'tool';
      callId: string;
      name: string;
      arguments: string;
      content: string;
      /** Provider metadata the call must be replayed with, such as a signed tool-call signature. */
      extra?: Record<string, unknown>;
    };

export type ChatLog = {
  append(record: ChatRecord): Promise<void>;
  load(limit: number): Promise<ChatRecord[]>;
  clear(): Promise<void>;
};

/** A saved picture must still be a picture: a torn or hand-edited line is dropped, not trusted. */
function imagesOf(value: unknown): ChatImage[] | undefined {
  if (!Array.isArray(value) || value.length === 0 || value.length > 4) return undefined;
  const images: ChatImage[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) return undefined;
    const image = entry as Record<string, unknown>;
    if (typeof image.mime !== 'string' || typeof image.data !== 'string' || image.data === '') return undefined;
    images.push({ mime: image.mime, data: image.data });
  }
  return images;
}

function recordOf(value: unknown): ChatRecord | null {  if (typeof value !== 'object' || value === null) return null;
  const entry = value as Record<string, unknown>;
  if (typeof entry.at !== 'string' || typeof entry.content !== 'string') return null;
  if (entry.role === 'user' || entry.role === 'assistant') {
    const images = imagesOf(entry.images);
    return {
      at: entry.at,
      role: entry.role,
      content: entry.content,
      ...(images === undefined ? {} : { images }),
    };
  }
  if (entry.role === 'tool' && typeof entry.callId === 'string' && typeof entry.name === 'string' && typeof entry.arguments === 'string') {
    const extra = entry.extra;
    return {
      at: entry.at,
      role: 'tool',
      callId: entry.callId,
      name: entry.name,
      arguments: entry.arguments,
      content: entry.content,
      ...(typeof extra === 'object' && extra !== null && !Array.isArray(extra)
        ? { extra: extra as Record<string, unknown> }
        : {}),
    };
  }
  return null;
}

/** Append-only JSONL beside the project; a torn or old line never stops the next turn. */
export function chatLog(path: string): ChatLog {
  let queue: Promise<void> = Promise.resolve();
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const run = queue.then(work);
    queue = run.then(() => undefined, () => undefined);
    return run;
  };
  return {
    append(record) {
      return serial(async () => {
        await mkdir(dirname(path), { recursive: true, mode: 0o700 });
        await appendFile(path, `${JSON.stringify(record)}\n`, { encoding: 'utf8', mode: 0o600 });
      });
    },
    load(limit) {
      return serial(async () => {
        if (limit <= 0) return [];
        let raw: string;
        try {
          raw = await readFile(path, 'utf8');
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
          throw error;
        }
        const records: ChatRecord[] = [];
        for (const line of raw.split('\n')) {
          if (line.trim() === '') continue;
          try {
            const record = recordOf(JSON.parse(line) as unknown);
            if (record !== null) records.push(record);
          } catch {
            // Skip the torn line and keep reading.
          }
        }
        return records.slice(-limit);
      });
    },
    clear() {
      return serial(async () => {
        await mkdir(dirname(path), { recursive: true, mode: 0o700 });
        await writeFile(path, '', { encoding: 'utf8', mode: 0o600 });
      });
    },
  };
}

const TRUNCATED = '{"truncated":true}';

function sizeOf(message: Message): number {
  return JSON.stringify(message).length;
}

function total(messages: Message[]): number {
  return messages.reduce((sum, message) => sum + sizeOf(message), 0);
}

function lastUserIndex(messages: Message[]): number {
  for (let at = messages.length - 1; at >= 0; at -= 1) {
    if (messages[at]?.role === 'user') return at;
  }
  return -1;
}

function nextUserIndex(messages: Message[], from: number, stop: number): number {
  for (let at = from; at < stop; at += 1) {
    if (messages[at]?.role === 'user') return at;
  }
  return stop;
}

/** Keep the system prompt and latest user turn; shed tool output, then whole old turns. */
export function trimMessages(messages: Message[], options: { maxChars: number }): { messages: Message[]; dropped: number } {
  let kept = messages.map((message) => ({ ...message }));
  const system = kept.filter((message) => message.role === 'system');
  const body = kept.filter((message) => message.role !== 'system');
  if (total(kept) <= options.maxChars) return { messages: kept, dropped: 0 };

  const boundary = lastUserIndex(body);
  const mutable = body.map((message) => ({ ...message }));
  const toolLimit = boundary < 0 ? mutable.length : boundary;
  for (let at = 0; at < toolLimit; at += 1) {
    const message = mutable[at];
    if (message?.role === 'tool' && message.content !== TRUNCATED) {
      mutable[at] = { ...message, content: TRUNCATED };
    }
  }
  if (total([...system, ...mutable]) <= options.maxChars) return { messages: [...system, ...mutable], dropped: 0 };

  let dropped = 0;
  while (true) {
    const latest = lastUserIndex(mutable);
    if (latest <= 0) break;
    const first = mutable[0]?.role === 'user' ? 1 : 0;
    const cut = nextUserIndex(mutable, first, latest);
    if (cut >= latest || cut === 0) break;
    mutable.splice(0, cut);
    dropped += cut;
    if (total([...system, ...mutable]) <= options.maxChars) break;
  }
  return { messages: [...system, ...mutable], dropped };
}