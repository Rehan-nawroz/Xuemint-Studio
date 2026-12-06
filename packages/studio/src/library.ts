import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ProjectStore } from '@xuemint/core';
import { XuemintError, type Asset } from '@xuemint/schema';
import { z } from 'zod';
import { assertContainedPath } from './net/guard.js';
import { contentType, parseRange } from './media/serve.js';

const LIBRARY_ROOT = fileURLToPath(new URL('../library', import.meta.url));

/** Media probes run outside Electron, so packaged library files must live beside the asar. */
export const LIBRARY_DIR = LIBRARY_ROOT.replace(`${sep}app.asar${sep}`, `${sep}app.asar.unpacked${sep}`);

const LibraryKind = z.enum(['image', 'video', 'audio']);
const Orientation = z.enum(['landscape', 'portrait', 'square', 'none']);

export const LibraryItemSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    name: z.string().min(1).max(80),
    kind: LibraryKind,
    file: z.string().min(1),
    width: z.number().int().positive().nullable(),
    height: z.number().int().positive().nullable(),
    duration: z.number().positive().nullable(),
    orientation: Orientation,
    license: z.string().min(1).max(200),
    credit: z.string().min(1).max(500),
    description: z.string().min(1).max(500),
  })
  .strict();

export const LibraryCatalogSchema = z
  .object({ version: z.literal(1), items: z.array(LibraryItemSchema).min(1).max(200) })
  .strict();

export type LibraryItem = z.infer<typeof LibraryItemSchema>;
export type LibraryFilter = { q?: string; kind?: string; orientation?: string };

export async function readLibrary(filter: LibraryFilter = {}): Promise<LibraryItem[]> {
  const text = await readFile(join(LIBRARY_DIR, 'catalog.json'), 'utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new XuemintError('IO_FAILED', 'The free library catalog is not valid JSON.');
  }
  const catalog = LibraryCatalogSchema.parse(parsed);
  const q = filter.q?.trim().toLowerCase() ?? '';
  return catalog.items.filter((item) => {
    if (filter.kind !== undefined && filter.kind !== '' && item.kind !== filter.kind) return false;
    if (filter.orientation !== undefined && filter.orientation !== '' && item.orientation !== filter.orientation) return false;
    if (q === '') return true;
    return `${item.name} ${item.description} ${item.credit}`.toLowerCase().includes(q);
  });
}

export async function findLibraryItem(id: string): Promise<LibraryItem> {
  const items = await readLibrary();
  const item = items.find((candidate) => candidate.id === id);
  if (item === undefined) throw new XuemintError('INVALID_ARGS', 'No free-library item has that id.', { id });
  return item;
}

export function libraryItemPath(item: LibraryItem): string {
  return assertContainedPath(LIBRARY_DIR, item.file);
}

export async function importLibraryItem(store: ProjectStore, id: string): Promise<Asset> {
  const item = await findLibraryItem(id);
  return store.importAsset(libraryItemPath(item), undefined, {
    origin: 'library',
    license: item.license,
    credit: item.credit,
  });
}

/** Stream one preview through a single byte range so audio and video can seek. */
export async function serveLibraryItem(req: IncomingMessage, res: ServerResponse, id: string): Promise<void> {
  const item = await findLibraryItem(id);
  const file = libraryItemPath(item);
  const info = await stat(file);
  const range = parseRange(info.size, req.headers.range);
  res.writeHead(range === undefined ? 200 : 206, {
    'content-type': contentType(file),
    'content-length': range === undefined ? info.size : range.end - range.start + 1,
    'accept-ranges': 'bytes',
    'cache-control': 'public, max-age=3600',
    'x-content-type-options': 'nosniff',
    ...(range === undefined ? {} : { 'content-range': `bytes ${range.start}-${range.end}/${info.size}` }),
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  const stream = createReadStream(file, range === undefined ? undefined : { start: range.start, end: range.end });
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}