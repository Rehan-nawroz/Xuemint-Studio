import { afterEach, describe, expect, it, vi } from 'vitest';
import { cachedStockPhoto, searchStockPhotos } from '../src/stock/photo-stock.js';
import { boot, call, stop, type Boot } from './helpers.js';

let studio: Boot;

afterEach(async () => {
  if (studio !== undefined) await stop(studio);
});

const reply = {
  photos: [
    {
      id: 42,
      width: 1600,
      height: 900,
      url: 'https://example.com/photo/42',
      photographer: 'Ada Stone',
      alt: 'A quiet street',
      src: { original: 'https://example.com/original.jpg', medium: 'https://example.com/medium.jpg' },
    },
  ],
};

describe('the keyed stock provider', () => {
  it('sends the key, normalizes a reply, and caches it', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(reply), { status: 200, headers: { 'content-type': 'application/json' } }));
    const items = await searchStockPhotos({ key: 'secret-key', query: 'street', fetchImpl: fetchImpl as typeof fetch });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: '42', name: 'A quiet street', width: 1600, credit: 'Photo by Ada Stone' });
    const request = fetchImpl.mock.calls[0]![0] as URL;
    expect(request.searchParams.get('query')).toBe('street');
    expect(fetchImpl.mock.calls[0]![1]).toMatchObject({ headers: { authorization: 'secret-key' } });
    expect(cachedStockPhoto('42').downloadUrl).toBe('https://example.com/original.jpg');
  });

  it('reports a rejected key', async () => {
    const fetchImpl = async () => new Response('{}', { status: 401 });
    await expect(searchStockPhotos({ key: 'bad', query: 'street', fetchImpl: fetchImpl as typeof fetch })).rejects.toThrow(/rejected the API key/i);
  });
});

describe('stock settings', () => {
  it('stores and clears a key without returning it', async () => {
    studio = await boot();
    expect((await call(studio, 'GET', 'api/stock')).body.configured).toBe(false);
    const saved = await call(studio, 'PUT', 'api/stock/key', { key: 'a-long-secret-key' });
    expect(saved.body).toEqual({ configured: true });
    expect(JSON.stringify(saved.body)).not.toContain('a-long-secret-key');
    expect((await call(studio, 'GET', 'api/stock')).body.configured).toBe(true);
    const cleared = await call(studio, 'DELETE', 'api/stock/key');
    expect(cleared.status).toBe(204);
    expect((await call(studio, 'GET', 'api/stock')).body.configured).toBe(false);
  });

  it('asks for a key before searching', async () => {
    studio = await boot();
    const response = await call(studio, 'GET', 'api/stock/search?q=street');
    expect(response.status).toBe(400);
    expect(response.body.error.message).toMatch(/API key/i);
  });
});