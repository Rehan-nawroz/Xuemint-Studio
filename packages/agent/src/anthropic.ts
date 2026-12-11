import { XuemintError } from '@xuemint/schema';
import { parseSse } from './sse.js';
import type { Message, ModelProvider, ProviderEvent, ToolCall, ToolSpec } from './types.js';

export type AnthropicConfig = {
  id: string;
  baseUrl?: string;
  apiKey: string;
  model: string;
  fetch?: typeof fetch;
};

type Block = Record<string, unknown>;

function parseArguments(raw: string): unknown {
  if (raw.trim() === '') return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function assistantBlocks(message: Extract<Message, { role: 'assistant' }>): Block[] {
  const blocks: Block[] = [];
  if (message.content !== '') blocks.push({ type: 'text', text: message.content });
  for (const call of message.toolCalls ?? []) {
    blocks.push({ type: 'tool_use', id: call.id, name: call.name, input: parseArguments(call.arguments) });
  }
  return blocks;
}

/** Consecutive tool results share one user turn, as the Messages API expects. */
function wireMessages(messages: Message[]): Block[] {
  const wire: Block[] = [];
  for (const message of messages) {
    if (message.role === 'system') continue;
    if (message.role === 'tool') {
      const block = { type: 'tool_result', tool_use_id: message.toolCallId, content: message.content };
      const previous = wire.at(-1);
      if (previous?.role === 'user' && Array.isArray(previous.content)) {
        (previous.content as Block[]).push(block);
      } else {
        wire.push({ role: 'user', content: [block] });
      }
      continue;
    }
    if (message.role === 'assistant') {
      wire.push({ role: 'assistant', content: assistantBlocks(message) });
      continue;
    }
    if (message.images !== undefined && message.images.length > 0) {
      /* The Messages API takes the picture as a base64 source block beside the words. */
      wire.push({
        role: 'user',
        content: [
          ...(message.content === '' ? [] : [{ type: 'text', text: message.content }]),
          ...message.images.map((image) => ({
            type: 'image',
            source: { type: 'base64', media_type: image.mime, data: image.data },
          })),
        ],
      });
      continue;
    }
    wire.push({ role: 'user', content: message.content });
  }
  return wire;
}

function systemOf(messages: Message[]): string | undefined {
  const parts = messages.filter((message): message is Extract<Message, { role: 'system' }> => message.role === 'system');
  return parts.length === 0 ? undefined : parts.map((message) => message.content).join('\n\n');
}

function wireTools(tools: ToolSpec[]): Block[] {
  return tools.map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.parameters }));
}

function failure(status: number, body: string): XuemintError {
  let detail = body.slice(0, 4096).trim();
  try {
    const parsed = JSON.parse(detail) as { error?: { message?: unknown } };
    if (typeof parsed.error?.message === 'string') detail = parsed.error.message;
  } catch {
    // Plain text is already useful.
  }
  return new XuemintError('PROVIDER_ERROR', `The provider answered ${status}${detail === '' ? '' : `: ${detail}`}`, { status });
}

type Pending = { id: string; name: string; arguments: string };

/** Anthropic Messages API over native fetch, accumulating tool input fragments. */
export function anthropic(config: AnthropicConfig): ModelProvider {
  const transport = config.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const endpoint = `${(config.baseUrl ?? 'https://api.anthropic.com').replace(/\/$/, '')}/v1/messages`;

  return {
    id: config.id,
    async *complete(request): AsyncGenerator<ProviderEvent> {
      const response = await transport(endpoint, {
        method: 'POST',
        headers: {
          'x-api-key': config.apiKey,
          'anthropic-version': '2023-06-01',
          'content-type': 'application/json',
          accept: 'text/event-stream',
        },
        body: JSON.stringify({
          model: config.model,
          max_tokens: 4096,
          ...(systemOf(request.messages) === undefined ? {} : { system: systemOf(request.messages) }),
          messages: wireMessages(request.messages),
          tools: wireTools(request.tools),
          stream: true,
        }),
        ...(request.signal === undefined ? {} : { signal: request.signal }),
      });
      if (!response.ok) throw failure(response.status, await response.text());
      if (response.body === null) {
        throw new XuemintError('PROVIDER_ERROR', 'The provider returned an empty stream.', { status: response.status });
      }

      const pending = new Map<number, Pending>();
      let inputTokens = 0;
      let reason: 'stop' | 'tool-calls' | 'length' = 'stop';
      let sawTool = false;
      let finished = false;

      for await (const event of parseSse(response.body as unknown as AsyncIterable<Uint8Array>)) {
        let chunk: any;
        try {
          chunk = JSON.parse(event.data);
        } catch {
          throw new XuemintError('PROVIDER_ERROR', 'The provider sent a stream chunk that is not JSON.', { status: response.status });
        }
        if (chunk?.type === 'error') {
          throw new XuemintError('PROVIDER_ERROR', String(chunk.error?.message ?? 'The provider reported an error.'), {
            status: response.status,
          });
        }
        if (chunk?.type === 'message_start') {
          inputTokens = Number(chunk.message?.usage?.input_tokens ?? 0);
          continue;
        }
        if (chunk?.type === 'content_block_start') {
          const block = chunk.content_block;
          if (block?.type === 'text' && typeof block.text === 'string' && block.text !== '') {
            yield { type: 'text', delta: block.text };
          }
          if (block?.type === 'tool_use') {
            pending.set(Number(chunk.index ?? 0), {
              id: String(block.id ?? ''),
              name: String(block.name ?? ''),
              arguments: '',
            });
            sawTool = true;
          }
          continue;
        }
        if (chunk?.type === 'content_block_delta') {
          const delta = chunk.delta;
          if (delta?.type === 'text_delta' && typeof delta.text === 'string') {
            yield { type: 'text', delta: delta.text };
          }
          if (delta?.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
            const current = pending.get(Number(chunk.index ?? 0));
            if (current !== undefined) current.arguments += delta.partial_json;
          }
          continue;
        }
        if (chunk?.type === 'content_block_stop') {
          const index = Number(chunk.index ?? 0);
          const current = pending.get(index);
          if (current !== undefined) {
            const call: ToolCall = { id: current.id, name: current.name, arguments: current.arguments };
            yield { type: 'tool-call', call };
            pending.delete(index);
          }
          continue;
        }
        if (chunk?.type === 'message_delta') {
          const stop = chunk.delta?.stop_reason;
          if (stop === 'tool_use') reason = 'tool-calls';
          else if (stop === 'max_tokens') reason = 'length';
          else if (stop === 'end_turn') reason = 'stop';
          if (chunk.usage !== undefined) {
            yield { type: 'usage', inputTokens, outputTokens: Number(chunk.usage.output_tokens ?? 0) };
          }
          continue;
        }
        if (chunk?.type === 'message_stop') break;
      }

      if (sawTool) reason = 'tool-calls';
      if (!finished) {
        finished = true;
        yield { type: 'done', reason };
      }
    },
  };
}
