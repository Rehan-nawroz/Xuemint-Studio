import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { findLibraryItem, libraryItemPath, readLibrary, importLibraryItem } from '@xuemint/core';
import { contentType, parseRange } from './media/serve.js';

export { LibraryCatalogSchema, LibraryItemSchema, findLibraryItem, importLibraryItem, libraryDir, libraryItemPath, readLibrary } from '@xuemint/core';
export type { LibraryFilter, LibraryItem } from '@xuemint/core';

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
