import { describe, expect, it } from 'vitest';
import { openAiCompatible } from '../src/openai.js';
import type { ProviderEvent } from '../src/types.js';

const RECORDED = [
  'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n',
  'data: {"choices":[{"delta":{"content":"lo"}}]}\n\n',
  'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"project_apply","arguments":"{\\"ops\\":"}}]}}]}\n\n',
  'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"[]}"}}]},"finish_reason":"tool_calls"}]}\n\n',
  'data: {"usage":{"prompt_tokens":12,"completion_tokens":4}}\n\n',
  'data: [DONE]\n\n',
].join('');

function response(body: string, status = 200): Response {
  return new Response(body, { status, headers: { 'content-type': 'text/event-stream' } });
}

function configWith(body: string, status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fake = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return response(body, status);
  }) as typeof fetch;
  return {
    calls,
    provider: openAiCompatible({ id: 'test', baseUrl: 'https://models.test/v1/', apiKey: 'sk-secret', model: 'gpt-test', fetch: fake }),
  };
}

async function collect(stream: AsyncIterable<ProviderEvent>): Promise<ProviderEvent[]> {
  const events: ProviderEvent[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

describe('openAiCompatible', () => {
  it('maps text and assembles a tool call whose arguments arrive in two deltas', async () => {
    const { calls, provider } = configWith(RECORDED);
    const events = await collect(provider.complete({ messages: [], tools: [] }));
    expect(events.filter((event) => event.type === 'text')).toEqual([
      { type: 'text', delta: 'Hel' },
      { type: 'text', delta: 'lo' },
    ]);
    expect(events.filter((event) => event.type === 'tool-call')).toEqual([
      { type: 'tool-call', call: { id: 'call_1', name: 'project_apply', arguments: '{"ops":[]}' } },
    ]);
    expect(events.at(-1)).toEqual({ type: 'done', reason: 'tool-calls' });
    expect(calls[0]!.url).toBe('https://models.test/v1/chat/completions');
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe('Bearer sk-secret');
    expect(JSON.parse(String(calls[0]!.init.body))).toMatchObject({ model: 'gpt-test', stream: true });
  });

  it('reports an HTTP failure as PROVIDER_ERROR with the status', async () => {
    const { provider } = configWith('{"error":"nope"}', 401);
    await expect(collect(provider.complete({ messages: [], tools: [] }))).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
      details: { status: 401 },
    });
  });
});
