import { createWriteStream } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { XuemintError, fontExtension, type Font } from '@xuemint/schema';
import type { IncomingMessage } from 'node:http';
import type { ProjectStore } from '@xuemint/core';

/** Stream a font upload to a temporary file inside the project, then import it as one revision. */
export async function receiveFont(store: ProjectStore, projectDir: string, name: string, req: IncomingMessage): Promise<Font> {
  const base = basename(name);
  const temporaryDir = join(projectDir, '.xuemint', 'incoming');
  await mkdir(temporaryDir, { recursive: true });
  const extension = extname(base).toLowerCase();
  const temporary = join(temporaryDir, `font-${randomUUID()}${extension}`);
  try {
    await pipeline(req, createWriteStream(temporary, { flags: 'wx' }));
    if ((await stat(temporary)).size === 0) {
      throw new XuemintError('INVALID_ARGS', 'The font upload was empty.', { name: base });
    }
    if (fontExtension(temporary) === null) {
      throw new XuemintError('INVALID_ARGS', `${base} is not a .ttf or .otf font file.`, { name: base });
    }
    return await store.importFont(temporary);
  } finally {
    await rm(temporary, { force: true });
  }
}

export function fontOf(store: ProjectStore, fontId: string): Font {
  const font = store.read().fonts.find((candidate) => candidate.id === fontId);
  if (font === undefined) throw new XuemintError('INVALID_ARGS', `There is no font "${fontId}".`, { fontId });
  return font;
}
