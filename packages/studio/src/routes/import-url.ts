import { join } from 'node:path';
import type { ProjectStore } from '@mintdit/core';
import { MintditError, type Asset } from '@mintdit/schema';
import { discardDownload, downloadMedia, type DownloadedMedia } from '../net/download.js';

export type ImportUrlOptions = {
  download?: (url: string, directory: string) => Promise<DownloadedMedia>;
};

/** Download a public HTTP(S) file into incoming storage, then import the probe as one asset. */
export async function importFromUrl(
  store: ProjectStore,
  projectDir: string,
  input: unknown,
  options: ImportUrlOptions = {},
): Promise<Asset> {
  const body = (input ?? {}) as { url?: unknown };
  if (typeof body.url !== 'string' || body.url.trim() === '' || body.url.length > 2048) {
    throw new MintditError('INVALID_ARGS', 'Enter a web address to import.', { url: body.url });
  }
  const directory = join(projectDir, '.mintdit', 'incoming');
  const downloaded = await (options.download ?? ((url, dir) => downloadMedia({ url, directory: dir })))(body.url.trim(), directory);
  try {
    return await store.importAsset(downloaded.path, undefined, {
      origin: 'url',
      sourceUrl: downloaded.url,
    });
  } finally {
    await discardDownload(downloaded.path);
  }
}