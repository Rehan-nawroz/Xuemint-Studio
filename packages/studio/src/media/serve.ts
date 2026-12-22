import { extname } from 'node:path';
import { XuemintError } from '@xuemint/schema';

export type ByteRange = { start: number; end: number };

const TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
};

export function contentType(path: string): string {
  return TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream';
}

/** A single `bytes=` range; a missing header means the whole file. */
export function parseRange(size: number, header: string | undefined): ByteRange | undefined {
  if (header === undefined || header === '') return undefined;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (match === null) throw unsatisfiable(size);
  const [, rawStart, rawEnd] = match;
  if (rawStart === '' && rawEnd === '') throw unsatisfiable(size);
  let start: number;
  let end: number;
  if (rawStart === '') {
    const suffix = Number(rawEnd);
    if (!Number.isInteger(suffix) || suffix <= 0) throw unsatisfiable(size);
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd === '' ? size - 1 : Number(rawEnd);
  }
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start >= size || end < start) {
    throw unsatisfiable(size);
  }
  return { start, end: Math.min(end, size - 1) };
}

function unsatisfiable(size: number): XuemintError {
  return new XuemintError('RANGE_NOT_SATISFIABLE', `The requested range is outside the ${size}-byte file.`, { size });
}
