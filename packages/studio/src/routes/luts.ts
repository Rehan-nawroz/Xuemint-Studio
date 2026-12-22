import { createWriteStream } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { XuemintError, cubeExtension, type Lut } from '@xuemint/schema';
import type { IncomingMessage } from 'node:http';
import type { ProjectStore } from '@xuemint/core';

/** Stream a `.cube` LUT upload to a temporary file inside the project, then import it as one revision. */
export async function receiveLut(store: ProjectStore, projectDir: string, name: string, req: IncomingMessage): Promise<Lut> {
  const base = basename(name);
  const temporaryDir = join(projectDir, '.xuemint', 'incoming');
  await mkdir(temporaryDir, { recursive: true });
  const extension = extname(base).toLowerCase();
  const temporary = join(temporaryDir, `lut-${randomUUID()}${extension}`);
  try {
    await pipeline(req, createWriteStream(temporary, { flags: 'wx' }));
    if ((await stat(temporary)).size === 0) {
      throw new XuemintError('INVALID_ARGS', 'The LUT upload was empty.', { name: base });
    }
    if (cubeExtension(temporary) === null) {
      throw new XuemintError('INVALID_ARGS', `${base} is not a .cube LUT file.`, { name: base });
    }
    return await store.importLut(temporary, undefined, basename(base, extname(base)));
  } finally {
    await rm(temporary, { force: true });
  }
}

export function lutOf(store: ProjectStore, lutId: string): Lut {
  const lut = store.read().luts.find((candidate) => candidate.id === lutId);
  if (lut === undefined) throw new XuemintError('INVALID_ARGS', `There is no LUT "${lutId}".`, { lutId });
  return lut;
}
