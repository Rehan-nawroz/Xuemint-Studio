import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectStore } from '@mintdit/core';
import { importFromUrl } from '../src/routes/import-url.js';

const dirs: string[] = [];
const probe = async () => ({ kind: 'image' as const, duration: null, width: 800, height: 600, fps: null, hasAudio: false });

async function project(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'mintdit-url-'));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('importFromUrl', () => {
  it('imports a downloaded file and removes the incoming copy', async () => {
    const dir = await project();
    const store = await ProjectStore.open(dir, { probe });
    let incoming = '';
    const asset = await importFromUrl(store, dir, { url: 'https://example.com/ref.png' }, {
      download: async (_url, directory) => {
        incoming = join(directory, 'download-test.png');
        await mkdir(directory, { recursive: true });
        await writeFile(incoming, 'image bytes');
        return { path: incoming, filename: 'ref.png', size: 11, contentType: 'image/png', url: 'https://example.com/ref.png' };
      },
    });
    expect(asset).toMatchObject({ origin: 'url', sourceUrl: 'https://example.com/ref.png', kind: 'image' });
    expect(asset.sha256).toMatch(/^[0-9a-f]{64}$/);
    await expect(access(incoming)).rejects.toThrow();
    expect(store.read().assets).toEqual([asset]);
    await store.close();
  });

  it('refuses an empty address before downloading', async () => {
    const dir = await project();
    const store = await ProjectStore.open(dir, { probe });
    const download = vi.fn();
    await expect(importFromUrl(store, dir, { url: '  ' }, { download })).rejects.toThrow(/web address/i);
    expect(download).not.toHaveBeenCalled();
    await store.close();
  });
});