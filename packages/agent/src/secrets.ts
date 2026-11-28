import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { MintditError } from '@mintdit/schema';

export interface SecretStore {
  get(ref: string): Promise<string | undefined>;
  set(ref: string, value: string): Promise<void>;
  delete(ref: string): Promise<void>;
}

type File = { version: 1; values: Record<string, string> };

function empty(): File {
  return { version: 1, values: {} };
}

async function readFileStore(path: string): Promise<File> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return empty();
    throw new MintditError('IO_FAILED', `Could not read ${path}: ${(error as Error).message}`, { path });
  }
  try {
    const parsed: unknown = JSON.parse(text);
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      (parsed as { version?: unknown }).version !== 1 ||
      typeof (parsed as { values?: unknown }).values !== 'object' ||
      (parsed as { values?: unknown }).values === null ||
      Array.isArray((parsed as { values?: unknown }).values)
    ) {
      throw new Error('unexpected shape');
    }
    const values = (parsed as { values: Record<string, unknown> }).values;
    for (const [key, value] of Object.entries(values)) {
      if (typeof value !== 'string') throw new Error(`secret ${key} is not a string`);
    }
    return { version: 1, values: values as Record<string, string> };
  } catch (error) {
    throw new MintditError('IO_FAILED', `The secrets file ${path} is not valid: ${(error as Error).message}`, { path });
  }
}

async function writeFileStore(path: string, file: File): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = join(dirname(path), `.${process.pid}-${Date.now()}.secrets.tmp`);
  await writeFile(temporary, `${JSON.stringify(file, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  await rename(temporary, path);
}

/** A JSON secret store with private permissions and one writer at a time. */
export function fileSecrets(path: string): SecretStore {
  let tail: Promise<unknown> = Promise.resolve();
  const mutate = (work: () => Promise<void>): Promise<void> => {
    const next = tail.then(work, work);
    tail = next.catch(() => undefined);
    return next;
  };

  return {
    async get(ref) {
      await tail;
      return (await readFileStore(path)).values[ref];
    },
    set(ref, value) {
      return mutate(async () => {
        const file = await readFileStore(path);
        file.values[ref] = value;
        await writeFileStore(path, file);
      });
    },
    delete(ref) {
      return mutate(async () => {
        const file = await readFileStore(path);
        if (!(ref in file.values)) return;
        delete file.values[ref];
        await writeFileStore(path, file);
      });
    },
  };
}
