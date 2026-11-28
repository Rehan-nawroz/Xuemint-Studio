import { MintditError } from '@mintdit/schema';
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
type WireToolCall = { index: number; id: string; name: string; arguments: string };

function wireMessages(messages: Message[]): WireMessage[] {
  return messages.map((message) => {
    if (message.role === 'tool') {
      return { role: 'tool', tool_call_id: message.toolCallId, name: message.name, content: message.content };
    }
    if (message.role === 'assistant' && message.toolCalls !== undefined && message.toolCalls.length > 0) {
      return {
        role: 'assistant',
        content: message.content === '' ? null : message.content,
        tool_calls: message.toolCalls.map((call) => ({
          id: call.id,
          type: 'function',
          function: { name: call.name, arguments: call.arguments },
        })),
      };
    }
    return { role: message.role, content: message.content };
  });
}

function wireTools(tools: ToolSpec[]): WireMessage[] {
  return tools.map((tool) => ({
    type: 'function',
    function: { name: tool.name, description: tool.description, parameters: tool.parameters },
  }));
}

function failure(status: number, body: string): MintditError {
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
  return new MintditError(
    'PROVIDER_ERROR',
    `The provider answered ${status}${detail === '' ? '' : `: ${detail}`}`,
    { status },
  );
}

/** OpenAI-compatible chat completions over fetch, with tool calls assembled from deltas. */
export function openAiCompatible(config: OpenAiConfig): ModelProvider {
  const transport = config.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const endpoint = `${config.baseUrl.replace(/\/$/, '')}/chat/completions`;

  return {
    id: config.id,
    async *complete(request): AsyncGenerator<ProviderEvent> {
      const response = await transport(endpoint, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${config.apiKey}`,
          'content-type': 'application/json',
          accept: 'text/event-stream',
        },
        body: JSON.stringify({
          model: config.model,
          messages: wireMessages(request.messages),
          tools: wireTools(request.tools),
          stream: true,
        }),
        ...(request.signal === undefined ? {} : { signal: request.signal }),
      });
      if (!response.ok) throw failure(response.status, await response.text());
      if (response.body === null) {
        throw new MintditError('PROVIDER_ERROR', 'The provider returned an empty stream.', { status: response.status });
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
          throw new MintditError('PROVIDER_ERROR', 'The provider sent a stream chunk that is not JSON.', { status: response.status });
        }
        const choice = chunk?.choices?.[0];
        const delta = choice?.delta;
        if (typeof delta?.content === 'string' && delta.content !== '') {
          yield { type: 'text', delta: delta.content };
        }
        if (Array.isArray(delta?.tool_calls)) {
          for (const part of delta.tool_calls) {
            const index = typeof part.index === 'number' ? part.index : 0;
            const current = calls.get(index) ?? { index, id: '', name: '', arguments: '' };
            if (typeof part.id === 'string' && part.id !== '') current.id = part.id;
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
        const assembled: ToolCall = { id: call.id, name: call.name, arguments: call.arguments };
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
