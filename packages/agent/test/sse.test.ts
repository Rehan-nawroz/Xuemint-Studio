import { describe, expect, it } from 'vitest';
import { parseSse } from '../src/sse.js';

async function* chunks(...parts: string[]): AsyncIterable<Uint8Array> {
  const encoder = new TextEncoder();
  for (const part of parts) yield encoder.encode(part);
}

async function collect(stream: AsyncIterable<{ data: string }>): Promise<{ data: string }[]> {
  const events: { data: string }[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

describe('parseSse', () => {
  it('joins a data line split across chunks', async () => {
    const events = await collect(parseSse(chunks('data: {"a":', '1}\n\n')));
    expect(events).toEqual([{ data: '{"a":1}' }]);
  });

  it('keeps multi-line data and ignores comments', async () => {
    const events = await collect(parseSse(chunks(': keep-alive\n\ndata: one\n', 'data: two\n\n')));
    expect(events).toEqual([{ data: 'one\ntwo' }]);
  });

  it('handles carriage returns and flushes the last event', async () => {
    const events = await collect(parseSse(chunks('data: done\r\n\r\n\n\n')));
    expect(events).toEqual([{ data: 'done' }]);
  });
});
