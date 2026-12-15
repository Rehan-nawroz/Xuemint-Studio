import { XuemintError } from '@xuemint/schema';
import { parseSse } from './sse.js';
import type { Message, ModelProvider, ProviderEvent, ToolCall, ToolSpec } from './types.js';

export type OpenAiConfig = {
  id: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  fetch?: typeof fetch;
  /** How long the gateway may stay silent before the request counts as stalled. */
  idleMs?: number;
};

type WireMessage = Record<string, unknown>;
type WireToolCall = { index: number; id: string; name: string; arguments: string; extra?: Record<string, unknown> };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Some OpenAI-compatible gateways sign every function call and refuse a follow-up request
 * that replays the assistant call without it. Older transcripts have no signature, so those
 * tool pairs are left out rather than failing the turn.
 */
function wireMessages(messages: Message[], requireSignatures: boolean): WireMessage[] {
  const output: WireMessage[] = [];
  const skipped = new Set<string>();
  for (const message of messages) {
    if (message.role === 'tool') {
      if (skipped.has(message.toolCallId)) continue;
      output.push({ role: 'tool', tool_call_id: message.toolCallId, name: message.name, content: message.content });
      continue;
    }
    if (message.role === 'assistant' && message.toolCalls !== undefined && message.toolCalls.length > 0) {
      const calls = requireSignatures
        ? message.toolCalls.filter((call) => call.extra !== undefined)
        : message.toolCalls;
      for (const call of message.toolCalls) {
        if (!calls.includes(call)) skipped.add(call.id);
      }
      if (calls.length === 0) {
        if (message.content !== '') output.push({ role: 'assistant', content: message.content });
        continue;
      }
      output.push({
        role: 'assistant',
        content: message.content === '' ? null : message.content,
        tool_calls: calls.map((call) => ({
          id: call.id,
          type: 'function',
          function: { name: call.name, arguments: call.arguments },
          ...(call.extra === undefined ? {} : { extra_content: call.extra }),
        })),
      });
      continue;
    }
    if (message.role === 'user' && message.images !== undefined && message.images.length > 0) {
      /* Chat completions accept a content-part array; the picture travels inline as a data URL. */
      output.push({
        role: 'user',
        content: [
          { type: 'text', text: message.content },
          ...message.images.map((image) => ({
            type: 'image_url',
            image_url: { url: `data:${image.mime};base64,${image.data}` },
          })),
        ],
      });
      continue;
    }
    output.push({ role: message.role, content: message.content });
  }
  return output;
}

function wireTools(tools: ToolSpec[]): WireMessage[] {
  return tools.map((tool) => ({
    type: 'function',
    function: { name: tool.name, description: tool.description, parameters: tool.parameters },
  }));
}

function failure(status: number, body: string): XuemintError {
  let detail = body.slice(0, 4096).trim();
  try {
    const parsed = JSON.parse(detail) as { error?: { message?: unknown } | string };
    if (typeof parsed.error === 'object' && parsed.error !== null && typeof parsed.error.message === 'string') {
      detail = parsed.error.message;
    } else if (typeof parsed.error === 'string') {
      detail = parsed.error;
    }
  } catch {
    // Plain text is already the useful part of the message.
  }
  return new XuemintError(
    'PROVIDER_ERROR',
    `The provider answered ${status}${detail === '' ? '' : `: ${detail}`}`,
    { status },
  );
}

/** OpenAI-compatible chat completions over fetch, with tool calls assembled from deltas. */

/* A busy gateway answers 429 or 503 for a while; a long editing turn outlives that spike. */
const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504]);
const MAX_TRIES = 3;

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason);
    }, { once: true });
  });
}

/** A stream that stops delivering bytes is dead; pass chunks on only while they keep coming. */
async function* watched(body: ReadableStream<Uint8Array>, idleMs: number): AsyncGenerator<Uint8Array> {
  const reader = body.getReader();
  try {
    for (;;) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<'idle'>((resolve) => {
        timer = setTimeout(() => resolve('idle'), idleMs);
      });
      const next = await Promise.race([
        reader.read().then(
          (read) => ({ read }) as const,
          (error: unknown) => ({ failed: error }) as const,
        ),
        timeout.then(() => 'idle' as const),
      ]);
      if (timer !== undefined) clearTimeout(timer);
      if (next === 'idle') {
        /* A dead stream may never settle its pending read; let it go. */
        void reader.cancel().catch(() => undefined);
        throw stalledError(idleMs);
      }
      if ('failed' in next) throw next.failed;
      if (next.read.done) break;
      if (next.read.value !== undefined) yield next.read.value;
    }
  } finally {
    reader.releaseLock();
  }
}

function stalledError(idleMs: number): XuemintError {
  const seconds = Math.round(idleMs / 1000);
  return new XuemintError('PROVIDER_ERROR', `The provider stopped answering for ${seconds}s.`, {});
}

export function openAiCompatible(config: OpenAiConfig): ModelProvider {
  const transport = config.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const endpoint = `${config.baseUrl.replace(/\/$/, '')}/chat/completions`;
  /* A signing gateway refuses function calls replayed without their signature. */
  const requireSignatures = /generativelanguage\.googleapis\.com/i.test(config.baseUrl);
  /* A gateway under load may accept a request and then go silent; the turn must not wait forever. */
  const idleMs = config.idleMs ?? 120_000;

  return {
    id: config.id,
    async *complete(request): AsyncGenerator<ProviderEvent> {
      let response: Response | undefined;
      for (let attempt = 1; ; attempt += 1) {
        const stall = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;
        let stalled = false;
        const arm = () => {
          if (timer !== undefined) clearTimeout(timer);
          timer = setTimeout(() => {
            stalled = true;
            stall.abort();
          }, idleMs);
        };
        const disarm = () => {
          if (timer !== undefined) clearTimeout(timer);
          timer = undefined;
        };
        const signal =
          request.signal === undefined ? stall.signal : AbortSignal.any([request.signal, stall.signal]);
        try {
          arm();
          try {
            response = await transport(endpoint, {
              method: 'POST',
              headers: {
                authorization: `Bearer ${config.apiKey}`,
                'content-type': 'application/json',
                accept: 'text/event-stream',
              },
              body: JSON.stringify({
                model: config.model,
                messages: wireMessages(request.messages, requireSignatures),
                tools: wireTools(request.tools),
                stream: true,
              }),
              signal,
            });
          } catch (error) {
            /* A silent gateway holds nothing worth keeping; retry it like a dropped connection. */
            if (request.signal?.aborted === true) throw error;
            if (attempt >= MAX_TRIES) throw stalled ? stalledError(idleMs) : error;
            await sleep(1500 * attempt, request.signal);
            continue;
          }
          if (response.ok) break;
          const body = await response.text();
          if (!RETRYABLE_STATUS.has(response.status) || attempt >= MAX_TRIES) throw failure(response.status, body);
          await sleep(1500 * attempt, request.signal);
        } finally {
          disarm();
        }
      }
      if (response === undefined) {
        throw new XuemintError('PROVIDER_ERROR', 'The provider never answered.', {});
      }
      if (response.body === null) {
        throw new XuemintError('PROVIDER_ERROR', 'The provider returned an empty stream.', { status: response.status });
      }

      const calls = new Map<number, WireToolCall>();
      let reason: 'stop' | 'tool-calls' | 'length' = 'stop';
      let finished = false;

      /* Text may already have reached the screen; a stall from here on fails the turn instead of retrying. */
      for await (const event of parseSse(watched(response.body, idleMs) as unknown as AsyncIterable<Uint8Array>)) {
        if (event.data === '[DONE]') break;
        let chunk: any;
        try {
          chunk = JSON.parse(event.data);
        } catch {
          throw new XuemintError('PROVIDER_ERROR', 'The provider sent a stream chunk that is not JSON.', { status: response.status });
        }
        const choice = chunk?.choices?.[0];
        const delta = choice?.delta;
        if (typeof delta?.content === 'string' && delta.content !== '') {
          yield { type: 'text', delta: delta.content };
        }
        if (Array.isArray(delta?.tool_calls)) {
          for (const part of delta.tool_calls) {
            const index = typeof part.index === 'number' ? part.index : 0;
            const current = calls.get(index) ?? { index, id: '', name: '', arguments: '', extra: undefined };
            if (typeof part.id === 'string' && part.id !== '') current.id = part.id;
            if (isRecord(part.extra_content)) current.extra = part.extra_content;
            if (typeof part.function?.name === 'string') current.name += part.function.name;
            if (typeof part.function?.arguments === 'string') current.arguments += part.function.arguments;
            calls.set(index, current);
          }
        }
        if (typeof choice?.finish_reason === 'string') {
          if (choice.finish_reason === 'tool_calls') reason = 'tool-calls';
          else if (choice.finish_reason === 'length') reason = 'length';
          else reason = 'stop';
        }
        if (chunk?.usage !== undefined) {
          yield {
            type: 'usage',
            inputTokens: Number(chunk.usage.prompt_tokens ?? 0),
            outputTokens: Number(chunk.usage.completion_tokens ?? 0),
          };
        }
      }

      const ordered = [...calls.values()].sort((left, right) => left.index - right.index);
      for (const call of ordered) {
        const assembled: ToolCall = {
          id: call.id,
          name: call.name,
          arguments: call.arguments,
          ...(call.extra === undefined ? {} : { extra: call.extra }),
        };
        yield { type: 'tool-call', call: assembled };
      }
      if (ordered.length > 0) reason = 'tool-calls';
      if (!finished) {
        finished = true;
        yield { type: 'done', reason };
      }
    },
  };
}
