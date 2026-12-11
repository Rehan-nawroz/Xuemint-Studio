import { XuemintError } from '@xuemint/schema';
import { parseSse } from './sse.js';
import type { Message, ModelProvider, ProviderEvent, ToolCall, ToolSpec } from './types.js';

export type OpenAiConfig = {
  id: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  fetch?: typeof fetch;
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

export function openAiCompatible(config: OpenAiConfig): ModelProvider {
  const transport = config.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const endpoint = `${config.baseUrl.replace(/\/$/, '')}/chat/completions`;
  /* A signing gateway refuses function calls replayed without their signature. */
  const requireSignatures = /generativelanguage\.googleapis\.com/i.test(config.baseUrl);

  return {
    id: config.id,
    async *complete(request): AsyncGenerator<ProviderEvent> {
      let response: Response | undefined;
      for (let attempt = 1; ; attempt += 1) {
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
            ...(request.signal === undefined ? {} : { signal: request.signal }),
          });
        } catch (error) {
          /* A dropped connection is worth one more try; an abort is the person's own. */
          if (attempt >= MAX_TRIES || request.signal?.aborted === true) throw error;
          await sleep(1500 * attempt, request.signal);
          continue;
        }
        if (response.ok) break;
        const body = await response.text();
        if (!RETRYABLE_STATUS.has(response.status) || attempt >= MAX_TRIES) throw failure(response.status, body);
        await sleep(1500 * attempt, request.signal);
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

      for await (const event of parseSse(response.body as unknown as AsyncIterable<Uint8Array>)) {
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
