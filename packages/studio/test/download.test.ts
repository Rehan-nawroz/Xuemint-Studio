import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { downloadMedia } from '../src/net/download.js';

const publicResolver = async (): Promise<string[]> => ['93.184.216.34'];
const dirs: string[] = [];

async function incoming(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'xuemint-download-'));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('downloadMedia', () => {
  it('streams a supported file under a local name', async () => {
    const directory = await incoming();
    const fetchImpl = vi.fn(async () => new Response('picture', { status: 200, headers: { 'content-type': 'image/png' } }));
    const result = await downloadMedia({
      url: 'https://example.com/reference/still.png?token=secret',
      directory,
      resolver: publicResolver,
      fetchImpl: fetchImpl as typeof fetch,
    });
    expect(result.filename).toBe('still.png');
    expect(result.contentType).toBe('image/png');
    expect(await readFile(result.path, 'utf8')).toBe('picture');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('rechecks a redirect and refuses to enter the local network', async () => {
    const directory = await incoming();
    const fetchImpl = vi.fn(async () =>
      new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/secret.mp4' } }),
    );
    await expect(
      downloadMedia({ url: 'https://example.com/movie.mp4', directory, resolver: publicResolver, fetchImpl: fetchImpl as typeof fetch }),
    ).rejects.toThrow(/private and local/i);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('refuses a body past the byte limit and leaves no partial file', async () => {
    const directory = await incoming();
    const fetchImpl = async () => new Response('too many bytes', { status: 200, headers: { 'content-type': 'audio/mpeg' } });
    await expect(
      downloadMedia({ url: 'https://example.com/theme.mp3', directory, resolver: publicResolver, fetchImpl: fetchImpl as typeof fetch, maxBytes: 4 }),
    ).rejects.toThrow(/larger than the import limit/i);
    expect(await readdir(directory)).toEqual([]);
  });

  it('refuses a page that is not media', async () => {
    const directory = await incoming();
    const fetchImpl = async () => new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } });
    await expect(
      downloadMedia({ url: 'https://example.com/page', directory, resolver: publicResolver, fetchImpl: fetchImpl as typeof fetch }),
    ).rejects.toThrow(/not a supported/i);
  });
});