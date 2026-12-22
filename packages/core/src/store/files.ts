import { rename, unlink, writeFile } from 'node:fs/promises';
import { XuemintError } from '@xuemint/schema';

/** One shape for every filesystem failure, so callers can tell disk trouble from bad input. */
export function ioFailure(action: string, path: string, error: unknown): XuemintError {
  const message = error instanceof Error ? error.message : String(error);
  return new XuemintError('IO_FAILED', `Could not ${action} ${path}: ${message}`, { path, action });
}

const RENAME_RETRY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);

/**
 * On Windows a rename over a file another process is briefly reading (an indexer, an open
 * reader) fails with EPERM/EBUSY even though the reader shares the file. A few short waits
 * clear that without the caller having to retry the whole operation.
 */
async function renameIntoPlace(from: string, to: string): Promise<void> {
  let wait = 20;
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt >= 5 || code === undefined || !RENAME_RETRY_CODES.has(code)) throw error;
      await new Promise((resolve) => setTimeout(resolve, wait));
      wait *= 2;
    }
  }
}

/**
 * Write through a temporary file and rename it into place: a reader either sees the old
 * document or the new one, never half of either.
 */
export async function writeAtomic(path: string, text: string): Promise<void> {
  const temporary = `${path}.tmp`;
  try {
    await writeFile(temporary, text, 'utf8');
    await renameIntoPlace(temporary, path);
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw ioFailure('write', path, error);
  }
}
