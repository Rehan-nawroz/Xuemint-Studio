import { describe, expect, it } from 'vitest';
import { StudioClient, StudioError } from '../src/api/client.js';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

type Recorded = { url: string; init: RequestInit };

function recorder(response: Response = jsonResponse(200, { ok: true })): { calls: Recorded[]; fetcher: typeof fetch } {
  const calls: Recorded[] = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    return response;
  }) as typeof fetch;
  return { calls, fetcher };
}

describe('StudioClient', () => {
  it('turns an error envelope into a StudioError', async () => {
    const client = new StudioClient('', async () => jsonResponse(409, { error: { code: 'STALE_REVISION', message: 'moved on' } }));
    await expect(client.post('api/x', {})).rejects.toMatchObject({ code: 'STALE_REVISION', status: 409 });
  });

  it('sends JSON and the studio header on a mutation', async () => {
    const { calls, fetcher } = recorder();
    const client = new StudioClient('', fetcher);
    await client.post('api/projects', { name: 'Trip' });
    const call = calls[0]!;
    expect(call.url).toBe('api/projects');
    expect(call.init.credentials).toBe('same-origin');
    expect((call.init.headers as Record<string, string>)['x-xuemint-studio']).toBe('1');
    expect(JSON.parse(String(call.init.body))).toEqual({ name: 'Trip' });
  });

  it('sends no mutation header or body on a GET', async () => {
    const { calls, fetcher } = recorder(jsonResponse(200, { projects: [] }));
    const client = new StudioClient('', fetcher);
    await client.get('api/projects');
    const call = calls[0]!;
    expect(call.init.method).toBe('GET');
    expect((call.init.headers as Record<string, string>)['x-xuemint-studio']).toBeUndefined();
    expect(call.init.body).toBeUndefined();
  });

  it('returns undefined for 204 and treats a plain failure as an error', async () => {
    const client = new StudioClient('', async () => new Response(null, { status: 204 }));
    expect(await client.del('api/projects/trip')).toBeUndefined();

    const failing = new StudioClient('', async () => new Response('nope', { status: 502 }));
    await expect(failing.get('api/health')).rejects.toBeInstanceOf(StudioError);
  });

  it('binds the default fetch to the global receiver', async () => {
    const original = globalThis.fetch;
    const receivers: unknown[] = [];
    globalThis.fetch = function (this: unknown) {
      receivers.push(this);
      return Promise.resolve(jsonResponse(200, { ok: true }));
    } as typeof fetch;
    try {
      await new StudioClient().get('api/health');
      expect(receivers).toEqual([globalThis]);
    } finally {
      globalThis.fetch = original;
    }
  });

  it('closes the event source and forwards each event', () => {
    class FakeSource {
      static last: FakeSource | undefined;
      onmessage: ((event: MessageEvent) => void) | null = null;
      closed = false;
      constructor(readonly url: string) {
        FakeSource.last = this;
      }
      close(): void {
        this.closed = true;
      }
    }
    const client = new StudioClient('', async () => new Response(null, { status: 204 }), FakeSource as unknown as typeof EventSource);
    const events: unknown[] = [];
    const close = client.sse('api/jobs/j1/events', (event) => events.push(event));
    FakeSource.last!.onmessage?.({ data: JSON.stringify({ type: 'progress', frame: 1, outTime: 0.1 }) } as MessageEvent);
    expect(FakeSource.last!.url).toBe('api/jobs/j1/events');
    expect(events).toEqual([{ type: 'progress', frame: 1, outTime: 0.1 }]);
    close();
    expect(FakeSource.last!.closed).toBe(true);
  });
});
