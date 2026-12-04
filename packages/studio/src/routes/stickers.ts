import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ServerResponse } from 'node:http';
import { MintditError } from '@mintdit/schema';
import type { ProjectStore } from '@mintdit/core';
import { sendJson } from '../body.js';
import type { Router } from '../router.js';
import { STICKER_IDS, stickerPng } from '../sticker-art.js';

/** The two pieces of the project service the sticker routes touch. */
export type StickerOptions = {
  openStore: (dir: string) => Promise<ProjectStore>;
  projectDir: (dir: string) => string | Promise<string>;
};

function pngFor(rawId: string): Buffer {
  const id = rawId.replace(/\.png$/i, '');
  const png = stickerPng(id);
  if (png === null) {
    throw new MintditError('INVALID_ARGS', `No sticker named ${id}.`, { available: STICKER_IDS });
  }
  return png;
}

function sendPng(res: ServerResponse, png: Buffer): void {
  res.statusCode = 200;
  res.setHeader('content-type', 'image/png');
  res.setHeader('cache-control', 'public, max-age=86400, immutable');
  res.setHeader('content-length', String(png.length));
  res.end(png);
}

/** Bring a sticker into the project as an ordinary image asset so every edit path works on it. */
async function importSticker(options: StickerOptions, dir: string, rawId: string, res: ServerResponse): Promise<void> {
  const id = rawId.replace(/\.png$/i, '');
  const png = pngFor(id);
  const store = await options.openStore(dir);
  const projectDir = await options.projectDir(dir);
  const assets = join(projectDir, 'assets');
  await mkdir(assets, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const temporary = join(assets, `sticker-${id}-${stamp}.png`);
  await writeFile(temporary, png, { flag: 'wx', mode: 0o600 });
  try {
    const asset = await store.importAsset(temporary, { kind: 'user', name: id.replace(/^sticker-/, '') });
    sendJson(res, 201, { asset });
  } finally {
    await rm(temporary, { force: true });
  }
}

export function addStickerRoutes(router: Router, options: StickerOptions): void {
  router.add('GET', '/api/stickers/:id', async ({ res, params }) => {
    sendPng(res, pngFor(params.id!));
  });
  router.add('POST', '/api/projects/:dir/stickers/:id', async ({ res, params }) => {
    await importSticker(options, params.dir!, params.id!, res);
  });
}