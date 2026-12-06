import { createWriteStream } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { XuemintError, type Asset } from '@xuemint/schema';
import type { IncomingMessage } from 'node:http';
import type { ProjectStore } from '@xuemint/core';

function safeName(name: string): string {
  const base = basename(name).replace(/[^A-Za-z0-9._-]+/g, '_');
  const trimmed = base.replace(/^[.]+/, '');
  return trimmed === '' ? `upload-${randomUUID()}.bin` : trimmed;
}

/** Stream the request to a temporary file inside the project, then import it as one revision. */
export async function receiveAsset(store: ProjectStore, projectDir: string, name: string, req: IncomingMessage): Promise<Asset> {
  const safe = safeName(name);
  const extension = extname(safe) === '' ? '.bin' : extname(safe).toLowerCase();
  const temporaryDir = join(projectDir, '.xuemint', 'incoming');
  await mkdir(temporaryDir, { recursive: true });
  const temporary = join(temporaryDir, `upload-${randomUUID()}${extension}`);
  try {
    await pipeline(req, createWriteStream(temporary, { flags: 'wx' }));
    const size = (await stat(temporary)).size;
    if (size === 0) throw new XuemintError('INVALID_ARGS', 'The upload was empty.', { name: safe });
    return await store.importAsset(temporary);
  } finally {
    await rm(temporary, { force: true });
  }
}

export function assetOf(store: ProjectStore, assetId: string): Asset {
  const asset = store.read().assets.find((candidate) => candidate.id === assetId);
  if (asset === undefined) throw new XuemintError('ASSET_NOT_FOUND', `There is no asset \"${assetId}\".`, { assetId });
  return asset;
}
