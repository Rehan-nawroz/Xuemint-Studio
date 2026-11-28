import { rename, unlink, writeFile } from 'node:fs/promises';
import { MintditError } from '@mintdit/schema';

/** One shape for every filesystem failure, so callers can tell disk trouble from bad input. */
export function ioFailure(action: string, path: string, error: unknown): MintditError {
  const message = error instanceof Error ? error.message : String(error);
  return new MintditError('IO_FAILED', `Could not ${action} ${path}: ${message}`, { path, action });
}

/**
 * Write through a temporary file and rename it into place: a reader either sees the old
 * document or the new one, never half of either.
 */
export async function writeAtomic(path: string, text: string): Promise<void> {
  const temporary = `${path}.tmp`;
  try {
    await writeFile(temporary, text, 'utf8');
    await rename(temporary, path);
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw ioFailure('write', path, error);
  }
}
