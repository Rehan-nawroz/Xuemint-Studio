import { createWriteStream } from 'node:fs';
import { mkdir, rm, unlink } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { XuemintError } from '@xuemint/schema';
import { MAX_MEDIA_BYTES, MAX_REDIRECTS, assertPublicHttpUrl, sanitizeFilename, type HostResolver } from './guard.js';

const MEDIA_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/x-matroska',
  'audio/mpeg',
  'audio/mp4',
  'audio/wav',
  'audio/x-wav',
  'audio/aac',
  'audio/flac',
  'audio/ogg',
  'audio/opus',
]);

const MEDIA_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif',
  '.mp4', '.mov', '.m4v', '.webm', '.mkv',
  '.mp3', '.m4a', '.wav', '.aac', '.flac', '.ogg', '.opus',
]);

const EXTENSION_BY_TYPE: Record<string, string> = {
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

export type DownloadOptions = {
  url: string;
  directory: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxBytes?: number;
  resolver?: HostResolver;
  fetchImpl?: typeof fetch;
};

export type DownloadedMedia = { path: string; filename: string; size: number; contentType: string; url: string };

function mediaType(header: string | null): string {
  return (header ?? '').split(';')[0]!.trim().toLowerCase();
}

/** Choose a local name from the URL path and the response type, never from a header name. */
function localName(url: URL, contentType: string): string {
  let pathName = url.pathname;
  try {
    pathName = decodeURIComponent(pathName);
  } catch {
    // A malformed escape stays encoded; the sanitizer still produces a safe local name.
  }
  const base = sanitizeFilename(pathName.split('/').filter((part) => part !== '').at(-1) ?? '', 'download');
  const extension = extname(base).toLowerCase();
  if (MEDIA_EXTENSIONS.has(extension)) return base;
  const mapped = EXTENSION_BY_TYPE[contentType];
  if (mapped === undefined) throw new XuemintError('INVALID_ARGS', 'The address does not name a supported media file.');
  const stem = base === 'download' ? 'download' : base.slice(0, Math.max(1, base.length - extension.length));
  return `${stem}${mapped}`;
}

/**
 * Fetch one media file into the project's incoming directory. Every redirect is checked again,
 * redirects never carry credentials, and the byte limit is enforced while the body streams.
 */
export async function downloadMedia(options: DownloadOptions): Promise<DownloadedMedia> {
  const maxBytes = options.maxBytes ?? MAX_MEDIA_BYTES;
  const fetcher = options.fetchImpl ?? fetch;
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 120_000);
  const signal = options.signal === undefined ? timeout : AbortSignal.any([options.signal, timeout]);
  let current = options.url;
  let response: Response | null = null;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const checked = await assertPublicHttpUrl(current, options.resolver);
    try {
      response = await fetcher(checked, {
        redirect: 'manual',
        signal,
        headers: { accept: 'image/*,video/*,audio/*;q=0.9', 'user-agent': 'Xuemint-Studio media import' },
      });
    } catch (error) {
      if (signal.aborted) throw new XuemintError('INVALID_ARGS', 'The download was cancelled or timed out.');
      throw new XuemintError('INVALID_ARGS', `The address could not be read: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (location === null) throw new XuemintError('INVALID_ARGS', 'The address redirected without a destination.');
      if (hop === MAX_REDIRECTS) throw new XuemintError('INVALID_ARGS', 'The address redirected too many times.');
      current = new URL(location, checked).toString();
      continue;
    }
    break;
  }
  if (response === null) throw new XuemintError('INVALID_ARGS', 'The address could not be read.');
  if (response.status !== 200) throw new XuemintError('INVALID_ARGS', `The address answered with ${response.status}.`);
  const contentType = mediaType(response.headers.get('content-type'));
  if (!MEDIA_TYPES.has(contentType)) throw new XuemintError('INVALID_ARGS', 'The address is not a supported image, video, or audio file.');
  const declared = Number(response.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > maxBytes) throw new XuemintError('INVALID_ARGS', 'The file is larger than the import limit.');
  const filename = localName(new URL(current), contentType);
  await mkdir(options.directory, { recursive: true });
  const extension = extname(filename);
  const temporary = join(options.directory, `download-${randomUUID()}${extension}`);
  if (response.body === null) throw new XuemintError('INVALID_ARGS', 'The address returned no content.');
  let size = 0;
  const counter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      size += chunk.length;
      if (size > maxBytes) callback(new XuemintError('INVALID_ARGS', 'The file is larger than the import limit.'));
      else callback(null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(response.body as never), counter, createWriteStream(temporary, { flags: 'wx' }));
    if (size === 0) throw new XuemintError('INVALID_ARGS', 'The address returned an empty file.');
    return { path: temporary, filename, size, contentType, url: current };
  } catch (error) {
    await rm(temporary, { force: true });
    if (error instanceof XuemintError) throw error;
    if (signal.aborted) throw new XuemintError('INVALID_ARGS', 'The download was cancelled or timed out.');
    throw new XuemintError('INVALID_ARGS', `The file could not be downloaded: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Remove a completed download once the project has copied it. */
export async function discardDownload(file: string): Promise<void> {
  await unlink(file).catch(() => undefined);
}