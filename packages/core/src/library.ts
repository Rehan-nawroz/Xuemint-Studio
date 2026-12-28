import { readFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { XuemintError, type Asset } from '@xuemint/schema';
import { z } from 'zod';
import type { ProjectStore } from './store/project-store.js';

/**
 * The free library ships beside the studio package (packages/studio/library); the same relative
 * path resolves inside a packaged app's node_modules/@xuemint/studio/library. Resolved on demand
 * so UI bundles (which import core in a browser-like environment) never touch the filesystem.
 * Media probes run outside Electron, so packaged library files must live beside the asar.
 */
export function libraryDir(): string {
  const root = fileURLToPath(new URL('../../studio/library', import.meta.url));
  return root.replace(`${sep}app.asar${sep}`, `${sep}app.asar.unpacked${sep}`);
}

const LibraryKind = z.enum(['image', 'video', 'audio']);
const Orientation = z.enum(['landscape', 'portrait', 'square', 'none']);
const TAG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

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
    /** Lowercase search words: kind, mood, use (whoosh, impact, loop, bpm, ...). */
    tags: z.array(z.string().regex(TAG).max(24)).max(16).default([]),
    /** Tempo in BPM for beat loops and music beds, null for everything else. */
    bpm: z.number().finite().min(20).max(400).nullable().default(null),
    /** One-word family: whoosh, impact, riser, foley, ambience, drums, music, tone, still or clip. */
    category: z.string().regex(TAG).max(24).nullable().default(null),
    /** True when the item is built to loop end to end (drum loops, music beds, ambience). */
    loop: z.boolean().default(false),
  })
  .strict();

export const LibraryCatalogSchema = z
  .object({ version: z.literal(1), items: z.array(LibraryItemSchema).min(1).max(200) })
  .strict();

export type LibraryItem = z.infer<typeof LibraryItemSchema>;
export type LibraryFilter = { q?: string; kind?: string; orientation?: string; tag?: string; category?: string; bpm?: number; bpmMin?: number; bpmMax?: number };

export async function readLibrary(filter: LibraryFilter = {}): Promise<LibraryItem[]> {
  const text = await readFile(join(libraryDir(), 'catalog.json'), 'utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new XuemintError('IO_FAILED', 'The free library catalog is not valid JSON.');
  }
  const catalog = LibraryCatalogSchema.parse(parsed);
  const q = filter.q?.trim().toLowerCase() ?? '';
  const tag = filter.tag?.trim().toLowerCase() ?? '';
  const category = filter.category?.trim().toLowerCase() ?? '';
  return catalog.items.filter((item) => {
    if (filter.kind !== undefined && filter.kind !== '' && item.kind !== filter.kind) return false;
    if (filter.orientation !== undefined && filter.orientation !== '' && item.orientation !== filter.orientation) return false;
    if (tag !== '' && !item.tags.includes(tag)) return false;
    if (category !== '' && item.category !== category) return false;
    if (filter.bpm !== undefined && item.bpm !== filter.bpm) return false;
    if (filter.bpmMin !== undefined && (item.bpm === null || item.bpm < filter.bpmMin)) return false;
    if (filter.bpmMax !== undefined && (item.bpm === null || item.bpm > filter.bpmMax)) return false;
    if (q === '') return true;
    return `${item.name} ${item.description} ${item.credit} ${item.tags.join(' ')} ${item.category ?? ''}`.toLowerCase().includes(q);
  });
}

export async function findLibraryItem(id: string): Promise<LibraryItem> {
  const items = await readLibrary();
  const item = items.find((candidate) => candidate.id === id);
  if (item === undefined) throw new XuemintError('INVALID_ARGS', 'No free-library item has that id.', { id });
  return item;
}

export function libraryItemPath(item: LibraryItem): string {
  const base = resolve(libraryDir());
  const target = resolve(base, item.file);
  const rel = relative(base, target);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
    throw new XuemintError('INVALID_ARGS', 'The library item path must point inside the library.');
  }
  return target;
}

export async function importLibraryItem(store: ProjectStore, id: string): Promise<Asset> {
  const item = await findLibraryItem(id);
  return store.importAsset(libraryItemPath(item), undefined, {
    origin: 'library',
    license: item.license,
    credit: item.credit,
  });
}
