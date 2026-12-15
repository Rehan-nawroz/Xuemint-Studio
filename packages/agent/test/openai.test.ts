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

  it('sends an attached picture as an inline image part', async () => {
    const { calls, provider } = configWith(RECORDED);
    await collect(
      provider.complete({
        messages: [{ role: 'user', content: 'what is this?', images: [{ mime: 'image/jpeg', data: 'AAA' }] }],
        tools: [],
      }),
    );
    const body = JSON.parse(String(calls[0]!.init.body)) as { messages: unknown[] };
    expect(body.messages).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: 'what is this?' },
          { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAA' } },
        ],
      },
    ]);
  });

  it('tries again when the provider is briefly unavailable', async () => {
    let calls = 0;
    const fake = (async () => {
      calls += 1;
      return calls === 1 ? response('{"error":"busy"}', 503) : response(RECORDED);
    }) as typeof fetch;
    const provider = openAiCompatible({ id: 'test', baseUrl: 'https://models.test/v1', apiKey: 'sk', model: 'gpt-test', fetch: fake });
    const events = await collect(provider.complete({ messages: [], tools: [] }));
    expect(events.at(-1)).toEqual({ type: 'done', reason: 'tool-calls' });
    expect(calls).toBe(2);
  });

  it('reports an HTTP failure as PROVIDER_ERROR with the status', async () => {
    const { provider } = configWith('{"error":"nope"}', 401);
    await expect(collect(provider.complete({ messages: [], tools: [] }))).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
      details: { status: 401 },
    });
  });

  it('fails the turn when the provider goes silent mid-stream', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n'));
      },
    });
    const fake = (async () => new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })) as typeof fetch;
    const provider = openAiCompatible({ id: 'test', baseUrl: 'https://models.test/v1', apiKey: 'sk', model: 'gpt-test', fetch: fake, idleMs: 40 });
    const events: ProviderEvent[] = [];
    await expect(
      (async () => {
        for await (const event of provider.complete({ messages: [], tools: [] })) events.push(event);
      })(),
    ).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
    expect(events).toEqual([{ type: 'text', delta: 'Hel' }]);
  });

  it('keeps a stream alive while chunks keep arriving, even slowly', async () => {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"a"}}]}\n\n'));
        await new Promise((resolve) => setTimeout(resolve, 15));
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"b"}}]}\n\n'));
        await new Promise((resolve) => setTimeout(resolve, 15));
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"c"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'));
        controller.close();
      },
    });
    const fake = (async () => new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })) as typeof fetch;
    const provider = openAiCompatible({ id: 'test', baseUrl: 'https://models.test/v1', apiKey: 'sk', model: 'gpt-test', fetch: fake, idleMs: 80 });
    const events = await collect(provider.complete({ messages: [], tools: [] }));
    expect(events.filter((event) => event.type === 'text').map((event) => (event as { delta: string }).delta).join('')).toBe('abc');
    expect(events.at(-1)).toEqual({ type: 'done', reason: 'stop' });
  });
});

const SIGNED_CALL = [
  'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"project_read","arguments":"{}"},"extra_content":{"google":{"thought_signature":"SIG"}}}]}}]}\n\n',
  'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\n',
  'data: [DONE]\n\n',
].join('');

const TEXT_ONLY = 'data: {"choices":[{"delta":{"content":"done"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';

function sequenced(...bodies: string[]) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fake = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return response(bodies[Math.min(calls.length - 1, bodies.length - 1)]!);
  }) as typeof fetch;
  return { calls, fake };
}

describe('signed tool calls', () => {
  it('keeps the signature on the call and replays it on the assistant message', async () => {
    const { calls, fake } = sequenced(SIGNED_CALL, TEXT_ONLY);
    const provider = openAiCompatible({
      id: 'signed',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      apiKey: 'key',
      model: 'signed-test',
      fetch: fake,
    });

    const events = await collect(provider.complete({ messages: [{ role: 'user', content: 'read it' }], tools: [] }));
    const call = events.find((event) => event.type === 'tool-call');
    if (call?.type !== 'tool-call') throw new Error('The signed tool call was not reported');
    expect(call.call.extra).toEqual({ google: { thought_signature: 'SIG' } });

    await collect(provider.complete({
      messages: [
        { role: 'user', content: 'read it' },
        { role: 'assistant', content: '', toolCalls: [call.call] },
        { role: 'tool', toolCallId: 'call_1', name: 'project_read', content: '{"ok":true}' },
      ],
      tools: [],
    }));

    const replay = JSON.parse(String(calls[1]!.init.body)) as { messages: Array<{ role: string; tool_calls?: Array<{ extra_content?: unknown }> }> };
    const assistant = replay.messages.find((message) => message.role === 'assistant');
    expect(assistant?.tool_calls?.[0]?.extra_content).toEqual({ google: { thought_signature: 'SIG' } });
  });

  it('leaves an unsigned tool pair out for a signing provider instead of failing the turn', async () => {
    const { calls, fake } = sequenced(TEXT_ONLY);
    const provider = openAiCompatible({
      id: 'signed',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      apiKey: 'key',
      model: 'signed-test',
      fetch: fake,
    });

    await collect(provider.complete({
      messages: [
        { role: 'user', content: 'old question' },
        { role: 'assistant', content: '', toolCalls: [{ id: 'call_old', name: 'project_read', arguments: '{}' }] },
        { role: 'tool', toolCallId: 'call_old', name: 'project_read', content: '{"ok":true}' },
        { role: 'user', content: 'new question' },
      ],
      tools: [],
    }));

    const sent = JSON.parse(String(calls[0]!.init.body)) as { messages: Array<{ role: string; tool_calls?: unknown }> };
    expect(sent.messages.map((message) => message.role)).toEqual(['user', 'user']);
    expect(sent.messages.some((message) => message.tool_calls !== undefined)).toBe(false);
  });

  it('still replays unsigned tool calls to providers that do not sign them', async () => {
    const { calls, provider } = configWith(TEXT_ONLY);
    await collect(provider.complete({
      messages: [
        { role: 'assistant', content: '', toolCalls: [{ id: 'call_plain', name: 'project_read', arguments: '{}' }] },
        { role: 'tool', toolCallId: 'call_plain', name: 'project_read', content: '{"ok":true}' },
      ],
      tools: [],
    }));
    const sent = JSON.parse(String(calls[0]!.init.body)) as { messages: Array<{ role: string; tool_calls?: Array<Record<string, unknown>> }> };
    expect(sent.messages[0]?.tool_calls?.[0]).toMatchObject({ id: 'call_plain', type: 'function' });
    expect(sent.messages[0]?.tool_calls?.[0]).not.toHaveProperty('extra_content');
    expect(sent.messages[1]?.role).toBe('tool');
  });
});
