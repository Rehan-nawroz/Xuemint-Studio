import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileSecrets } from '@mintdit/agent';
import type { ProjectStore } from '@mintdit/core';
import { MintditError } from '@mintdit/schema';
import { z } from 'zod';
import { sendJson } from '../body.js';
import { discardDownload, downloadMedia } from '../net/download.js';
import type { Router } from '../router.js';
import { cachedStockPhoto, searchStockPhotos } from '../stock/photo-stock.js';

const KEY_REF = 'stock-api';
const KEY_BODY = z.object({ key: z.string().trim().min(8).max(500) }).strict();

function secretsFor(root: string): ReturnType<typeof fileSecrets> {
  return fileSecrets(join(root, '.mintdit', 'secrets.json'));
}

export function addStockRoutes(
  router: Router,
  root: string,
  openStore: (dir: string) => Promise<ProjectStore>,
  projectDir: (dir: string) => string,
): void {
  router.add('GET', '/api/stock', async ({ res }) => {
    sendJson(res, 200, { configured: (await secretsFor(root).get(KEY_REF)) !== undefined });
  });
  router.add('PUT', '/api/stock/key', async ({ res, body }) => {
    const parsed = KEY_BODY.safeParse(await body());
    if (!parsed.success) throw new MintditError('INVALID_ARGS', 'Enter the stock API key.');
    await secretsFor(root).set(KEY_REF, parsed.data.key);
    sendJson(res, 200, { configured: true });
  });
  router.add('DELETE', '/api/stock/key', async ({ res }) => {
    await secretsFor(root).delete(KEY_REF);
    res.writeHead(204, { 'cache-control': 'no-store' });
    res.end();
  });
  router.add('GET', '/api/stock/search', async ({ res, url }) => {
    const key = await secretsFor(root).get(KEY_REF);
    if (key === undefined) throw new MintditError('INVALID_ARGS', 'Add a stock API key in Connected sources first.');
    const page = Number(url.searchParams.get('page') ?? '1');
    const items = await searchStockPhotos({ key, query: url.searchParams.get('q') ?? '', page });
    sendJson(res, 200, { items });
  });
  router.add('GET', '/api/projects/:dir/stock/preview/:id', async ({ res, params }) => {
    const photo = cachedStockPhoto(params.id!);
    const directory = join(projectDir(params.dir!), '.mintdit', 'cache', 'stock');
    const downloaded = await downloadMedia({ url: photo.thumbnailUrl, directory, maxBytes: 8 * 1024 * 1024, timeoutMs: 20_000 });
    try {
      const data = await readFile(downloaded.path);
      res.writeHead(200, {
        'content-type': downloaded.contentType,
        'content-length': data.length,
        'cache-control': 'private, max-age=600',
        'x-content-type-options': 'nosniff',
      });
      res.end(data);
    } finally {
      await discardDownload(downloaded.path);
    }
  });
  router.add('POST', '/api/projects/:dir/stock/:id', async ({ res, params }) => {
    const photo = cachedStockPhoto(params.id!);
    const store = await openStore(params.dir!);
    const directory = join(projectDir(params.dir!), '.mintdit', 'incoming');
    const downloaded = await downloadMedia({ url: photo.downloadUrl, directory, timeoutMs: 90_000 });
    try {
      const asset = await store.importAsset(downloaded.path, undefined, {
        origin: 'stock',
        sourceUrl: photo.sourceUrl,
        license: photo.license,
        credit: photo.credit,
      });
      sendJson(res, 201, { asset });
    } finally {
      await discardDownload(downloaded.path);
    }
  });
}