import { createWriteStream } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { XuemintError } from '@xuemint/schema';
import { MAX_MEDIA_BYTES } from '../net/guard.js';
import { cloudExtension } from './media.js';

const TYPE_EXTENSION: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/avif': '.avif',
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
  'video/webm': '.webm',
  'video/x-matroska': '.mkv',
  'audio/mpeg': '.mp3',
  'audio/mp4': '.m4a',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/aac': '.aac',
  'audio/flac': '.flac',
  'audio/ogg': '.ogg',
  'audio/opus': '.opus',
};

function extensionFor(response: Response, name: string): string {
  const named = cloudExtension(name);
  if (named !== null) return named;
  const type = (response.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
  const mapped = TYPE_EXTENSION[type];
  if (mapped !== undefined) return mapped;
  throw new XuemintError('INVALID_ARGS', 'That file is not an image, video, or audio file the Studio can import.');
}

/** Write a provider response into the project's incoming folder, stopping at the media limit. */
export async function receiveCloudFile(
  response: Response,
  directory: string,
  name: string,
): Promise<{ path: string; size: number; contentType: string }> {
  if (!response.ok) throw new XuemintError('INVALID_ARGS', `The drive could not send that file (status ${response.status}).`);
  if (response.body === null) throw new XuemintError('INVALID_ARGS', 'The drive returned an empty file.');
  const declared = Number(response.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > MAX_MEDIA_BYTES) {
    throw new XuemintError('INVALID_ARGS', 'The file is larger than the import limit.');
  }
  const contentType = (response.headers.get('content-type') ?? 'application/octet-stream').split(';')[0]!.trim().toLowerCase();
  const extension = extensionFor(response, name);
  await mkdir(directory, { recursive: true });
  const path = join(directory, `cloud-${randomUUID()}${extension}`);
  let size = 0;
  const counter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      size += chunk.length;
      if (size > MAX_MEDIA_BYTES) callback(new XuemintError('INVALID_ARGS', 'The file is larger than the import limit.'));
      else callback(null, chunk);
    },
  });
  try {
    await pipeline(
      Readable.fromWeb(response.body as never),
      counter,
      createWriteStream(path, { flags: 'wx' }),
    );
    if (size === 0) throw new XuemintError('INVALID_ARGS', 'The drive returned an empty file.');
    return { path, size, contentType };
  } catch (error) {
    await rm(path, { force: true });
    if (error instanceof XuemintError) throw error;
    throw new XuemintError('INVALID_ARGS', `The file could not be downloaded: ${error instanceof Error ? error.message : String(error)}`);
  }
}
