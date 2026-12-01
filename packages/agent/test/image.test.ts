import { describe, expect, it } from 'vitest';
import { generateImages } from '../src/image.js';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

function transport(status: number, body: unknown): { fetch: typeof fetch; calls: Array<{ url: string; body: any; headers: any }> } {
  const calls: Array<{ url: string; body: any; headers: any }> = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(input),
      body: JSON.parse(String(init?.body)),
      headers: init?.headers,
    });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  }) as typeof fetch;
  return { fetch, calls };
}

describe('image generation', () => {
  it('asks for bytes and decodes each result', async () => {
    const net = transport(200, { data: [{ b64_json: PNG }, { b64_json: PNG }] });
    const images = await generateImages(
      { baseUrl: 'https://images.test/v1/', apiKey: 'sk-secret', model: 'image-test' },
      { prompt: 'A quiet valley', size: '1024x1536', count: 2 },
      { fetch: net.fetch },
    );
    expect(images).toHaveLength(2);
    expect(images[0]?.mime).toBe('image/png');
    expect(images[0]?.bytes.subarray(0, 4)).toEqual(new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
    expect(net.calls[0]?.url).toBe('https://images.test/v1/images/generations');
    expect(net.calls[0]?.body).toMatchObject({ model: 'image-test', prompt: 'A quiet valley', size: '1024x1536', n: 2, response_format: 'b64_json' });
    expect(net.calls[0]?.headers).toMatchObject({ authorization: 'Bearer sk-secret' });
  });

  it('reports a provider refusal with its message', async () => {
    const net = transport(400, { error: { message: 'Prompt was refused' } });
    await expect(
      generateImages({ baseUrl: 'https://images.test', apiKey: 'sk', model: 'm' }, { prompt: 'x' }, { fetch: net.fetch }),
    ).rejects.toMatchObject({ code: 'PROVIDER_ERROR', message: expect.stringContaining('Prompt was refused') });
  });

  it('refuses a response without image bytes', async () => {
    const net = transport(200, { data: [{ url: 'https://images.test/a.png' }] });
    await expect(
      generateImages({ baseUrl: 'https://images.test', apiKey: 'sk', model: 'm' }, { prompt: 'x' }, { fetch: net.fetch }),
    ).rejects.toMatchObject({ code: 'PROVIDER_ERROR', message: expect.stringContaining('without image bytes') });
  });

  it('refuses an empty image list', async () => {
    const net = transport(200, { data: [] });
    await expect(
      generateImages({ baseUrl: 'https://images.test', apiKey: 'sk', model: 'm' }, { prompt: 'x' }, { fetch: net.fetch }),
    ).rejects.toMatchObject({ code: 'PROVIDER_ERROR', message: expect.stringContaining('no images') });
  });
});
