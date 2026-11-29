import { describe, expect, it, vi } from 'vitest';
import { synthesizeSpeech } from '../src/speech.js';

function audio(): Response {
  return new Response(new Uint8Array([0x49, 0x44, 0x33, 0x04]), {
    status: 200,
    headers: { 'content-type': 'audio/mpeg; charset=binary' },
  });
}

describe('speech synthesis', () => {
  it('posts the OpenAI speech request and returns the audio bytes', async () => {
    const fetch = vi.fn(async () => audio());
    const result = await synthesizeSpeech(
      { baseUrl: 'https://example.test/v1/', apiKey: 'sk-test' },
      { text: 'Welcome to Kyoto', voice: 'alloy' },
      { fetch: fetch as unknown as typeof globalThis.fetch },
    );
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://example.test/v1/audio/speech');
    expect(init.headers).toMatchObject({ authorization: 'Bearer sk-test', 'content-type': 'application/json' });
    expect(JSON.parse(String(init.body))).toEqual({
      model: 'tts-1',
      input: 'Welcome to Kyoto',
      voice: 'alloy',
      response_format: 'mp3',
    });
    expect(Array.from(result.bytes)).toEqual([0x49, 0x44, 0x33, 0x04]);
    expect(result.mime).toBe('audio/mpeg');
  });

  it('lets a configured model replace the default', async () => {
    const fetch = vi.fn(async () => audio());
    await synthesizeSpeech(
      { baseUrl: 'https://example.test/v1', apiKey: 'sk-test', model: 'tts-1-hd' },
      { text: 'Hello', voice: 'nova' },
      { fetch: fetch as unknown as typeof globalThis.fetch },
    );
    const init = fetch.mock.calls[0]?.[1] as RequestInit;
    expect(JSON.parse(String(init.body))).toMatchObject({ model: 'tts-1-hd', voice: 'nova' });
  });

  it('turns a provider failure into PROVIDER_ERROR', async () => {
    const fetch = vi.fn(async () =>
      new Response(JSON.stringify({ error: { message: 'quota exhausted' } }), {
        status: 429,
        headers: { 'content-type': 'application/json' },
      }),
    );
    await expect(
      synthesizeSpeech(
        { baseUrl: 'https://example.test/v1', apiKey: 'sk-test' },
        { text: 'Hello', voice: 'alloy' },
        { fetch: fetch as unknown as typeof globalThis.fetch },
      ),
    ).rejects.toMatchObject({ code: 'PROVIDER_ERROR', message: expect.stringContaining('quota exhausted') });
  });

  it('rejects an empty audio response', async () => {
    const fetch = vi.fn(async () => new Response(new Uint8Array(), { status: 200 }));
    await expect(
      synthesizeSpeech(
        { baseUrl: 'https://example.test/v1', apiKey: 'sk-test' },
        { text: 'Hello', voice: 'alloy' },
        { fetch: fetch as unknown as typeof globalThis.fetch },
      ),
    ).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
  });
});
