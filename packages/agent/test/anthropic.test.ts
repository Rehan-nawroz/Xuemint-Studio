import { describe, expect, it } from 'vitest';
import { anthropic } from '../src/anthropic.js';
import type { ProviderEvent } from '../src/types.js';

const RECORDED = [
  { type: 'message_start', message: { usage: { input_tokens: 9, output_tokens: 0 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hello' } },
  { type: 'content_block_stop', index: 0 },
  { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_1', name: 'project_read', input: {} } },
  { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"project":"' } },
  { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '/tmp/film"}' } },
  { type: 'content_block_stop', index: 1 },
  { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 4 } },
  { type: 'message_stop' },
]
  .map((event) => `data: ${JSON.stringify(event)}\n\n`)
  .join('');

function setup(body = RECORDED, status = 200) {
  const requests: { url: string; body: any; headers: Record<string, string> }[] = [];
  const fake = (async (url: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: String(url), body: JSON.parse(String(init?.body)), headers: init?.headers as Record<string, string> });
    return new Response(body, { status, headers: { 'content-type': 'text/event-stream' } });
  }) as typeof fetch;
  const adapter = anthropic({ id: 'claude', apiKey: 'sk-ant', model: 'claude-test', fetch: fake });
  return { adapter, requests };
}

async function collect(stream: AsyncIterable<ProviderEvent>): Promise<ProviderEvent[]> {
  const events: ProviderEvent[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

describe('anthropic', () => {
  it('maps a text delta and a tool_use block', async () => {
    const { adapter, requests } = setup();
    const events = await collect(adapter.complete({ messages: [{ role: 'user', content: 'hi' }], tools: [] }));
    expect(events).toContainEqual({ type: 'text', delta: 'Hello' });
    expect(events).toContainEqual({
      type: 'tool-call',
      call: { id: 'toolu_1', name: 'project_read', arguments: '{"project":"/tmp/film"}' },
    });
    expect(events).toContainEqual({ type: 'usage', inputTokens: 9, outputTokens: 4 });
    expect(events.at(-1)).toEqual({ type: 'done', reason: 'tool-calls' });
    expect(requests[0]!.url).toBe('https://api.anthropic.com/v1/messages');
    expect(requests[0]!.headers['anthropic-version']).toBe('2023-06-01');
    expect(requests[0]!.body).toMatchObject({ model: 'claude-test', max_tokens: 4096, stream: true });
  });

  it('sends an attached picture as a base64 image block', async () => {
    const { adapter, requests } = setup();
    await collect(
      adapter.complete({
        messages: [{ role: 'user', content: 'look', images: [{ mime: 'image/png', data: 'BBB' }] }],
        tools: [],
      }),
    );
    expect(requests[0]!.body.messages).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: 'look' },
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'BBB' } },
        ],
      },
    ]);
  });

  it('sends a tool result as a user turn with a tool_result block', async () => {
    const { adapter, requests } = setup();
    await collect(adapter.complete({ messages: [{ role: 'tool', toolCallId: 'toolu_1', name: 'project_read', content: '{}' }], tools: [] }));
    expect(requests[0]!.body.messages.at(-1)).toEqual({
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: '{}' }],
    });
  });

  it('reports an HTTP failure as PROVIDER_ERROR with the status', async () => {
    const { adapter } = setup('{"error":{"message":"nope"}}', 401);
    await expect(collect(adapter.complete({ messages: [], tools: [] }))).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
      details: { status: 401 },
    });
  });
});
