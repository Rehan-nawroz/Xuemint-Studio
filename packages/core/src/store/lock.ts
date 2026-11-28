import { open, readFile, unlink } from 'node:fs/promises';
import { MintditError } from '@mintdit/schema';
import { ioFailure } from './files.js';

export type LockInfo = { pid: number; at: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/* A lock file that cannot be read or parsed is treated as stale: its owner cannot prove it is alive. */
export async function readLock(path: string): Promise<LockInfo | null> {
  try {
    const parsed: unknown = JSON.parse(await readFile(path, 'utf8'));
    if (!isRecord(parsed) || typeof parsed.pid !== 'number') return null;
    return { pid: parsed.pid, at: typeof parsed.at === 'string' ? parsed.at : '' };
  } catch {
    return null;
  }
}

/* Signal 0 asks the system whether the process exists without touching it. */
function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * `wx` is the part that matters: the operating system lets exactly one process create the
 * file, so two writers cannot both win. A lock left by a process that is gone is replaced.
 */
export async function acquireLock(path: string): Promise<void> {
  const info: LockInfo = { pid: process.pid, at: new Date().toISOString() };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const handle = await open(path, 'wx');
      try {
        await handle.writeFile(JSON.stringify(info), 'utf8');
      } finally {
        await handle.close();
      }
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw ioFailure('lock', path, error);
      const holder = await readLock(path);
      if (holder && isAlive(holder.pid)) {
        throw new MintditError(
          'PROJECT_LOCKED',
          `Another writer (pid ${holder.pid}) is editing this project since ${holder.at}.`,
          { path, pid: holder.pid, at: holder.at },
        );
      }
      await unlink(path).catch(() => undefined);
    }
  }
  throw new MintditError('PROJECT_LOCKED', 'Could not take the project lock; another writer keeps winning the race.', {
    path,
  });
}

/** Called before every write: a store that lost its lock must not touch the files. */
export async function assertLockHeld(path: string): Promise<void> {
  const holder = await readLock(path);
  if (!holder) {
    throw new MintditError('PROJECT_LOCKED', 'The project lock is gone; another process may be writing. Open the project again.', {
      path,
    });
  }
  if (holder.pid !== process.pid) {
    throw new MintditError(
      'PROJECT_LOCKED',
      `Another writer (pid ${holder.pid}) took this project over. Open it again to continue.`,
      { path, pid: holder.pid },
    );
  }
}

/** Only the owner removes the lock; a store that lost it leaves the new owner alone. */
export async function releaseLock(path: string): Promise<void> {
  const holder = await readLock(path);
  if (holder && holder.pid !== process.pid) return;
  await unlink(path).catch(() => undefined);
}
