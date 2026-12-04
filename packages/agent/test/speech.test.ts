import { describe, expect, it, vi } from 'vitest';
import { synthesizeSpeech } from '../src/speech.js';

function audio(): Response {
  return new Response(new Uint8Array([0x49, 0x44, 0x33, 0x04]), {
    status: 200,
    headers: { 'content-type': 'audio/mpeg; charset=binary' },
  });
}

describe('gemini speech synthesis', () => {
  function pcm(): Response {
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  inlineData: {
                    mimeType: 'audio/L16;codec=pcm;rate=24000',
                    data: Buffer.from([0x01, 0x02, 0x03, 0x04]).toString('base64'),
                  },
                },
              ],
            },
          },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }

  it('asks generateContent for audio and wraps the PCM in a WAV', async () => {
    const fetch = vi.fn(async () => pcm());
    const result = await synthesizeSpeech(
      { baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', apiKey: 'k' },
      { text: 'Time to race', voice: 'alloy' },
      { fetch: fetch as unknown as typeof globalThis.fetch },
    );
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent');
    expect(init.headers).toMatchObject({ 'x-goog-api-key': 'k' });
    const body = JSON.parse(String(init.body));
    expect(body.generationConfig.responseModalities).toEqual(['AUDIO']);
    expect(body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe('Kore');
    expect(result.mime).toBe('audio/wav');
    /* A WAV header in front of the four PCM bytes the provider sent. */
    expect(result.bytes.byteLength).toBe(48);
    expect(String.fromCharCode(...result.bytes.slice(0, 4))).toBe('RIFF');
    expect(String.fromCharCode(...result.bytes.slice(8, 12))).toBe('WAVE');
  });

  it('passes a Google voice name through and honors a configured model', async () => {
    const fetch = vi.fn(async () => pcm());
    await synthesizeSpeech(
      { kind: 'gemini', baseUrl: 'https://example.test/v1beta', apiKey: 'k', model: 'models/gemini-3.5-flash' },
      { text: 'Hello', voice: 'Fenrir' },
      { fetch: fetch as unknown as typeof globalThis.fetch },
    );
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://example.test/v1beta/models/gemini-3.5-flash:generateContent');
    expect(JSON.parse(String(init.body)).generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe('Fenrir');
  });

  it('turns a provider failure into PROVIDER_ERROR', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ error: { message: 'quota exhausted' } }), { status: 429 }));
    await expect(
      synthesizeSpeech(
        { baseUrl: 'https://generativelanguage.googleapis.com/v1beta', apiKey: 'k' },
        { text: 'Hello', voice: 'alloy' },
        { fetch: fetch as unknown as typeof globalThis.fetch },
      ),
    ).rejects.toMatchObject({ code: 'PROVIDER_ERROR', message: expect.stringContaining('quota exhausted') });
  });

  it('rejects an answer that carries no audio', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [] } }] }), { status: 200 }));
    await expect(
      synthesizeSpeech(
        { baseUrl: 'https://generativelanguage.googleapis.com/v1beta', apiKey: 'k' },
        { text: 'Hello', voice: 'alloy' },
        { fetch: fetch as unknown as typeof globalThis.fetch },
      ),
    ).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
  });
});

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
