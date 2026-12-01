import { createWriteStream } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { dirname, relative, resolve, sep } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { MintditError } from '@mintdit/schema';
import yauzl, { type Entry, type ZipFile } from 'yauzl';

const DEFAULT_LIMITS = {
  maxArchiveBytes: 50 * 1024 * 1024,
  maxFiles: 5000,
  maxTotalBytes: 100 * 1024 * 1024,
  maxFileBytes: 20 * 1024 * 1024,
  maxDepth: 32,
};

export type ArchiveLimits = Partial<typeof DEFAULT_LIMITS>;

const RESERVED_WINDOWS = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

function entryParts(name: string): string[] {
  if (name === '' || name.includes('\0') || name.includes('\\') || name.startsWith('/') || /^[A-Za-z]:/.test(name)) {
    throw new MintditError('PLUGIN_INVALID', 'The archive contains an absolute or invalid path.', { entry: name });
  }
  const trimmed = name.endsWith('/') ? name.slice(0, -1) : name;
  const parts = trimmed.split('/');
  if (parts.length === 0 || parts.some((part) => part === '' || part === '.' || part === '..')) {
    throw new MintditError('PLUGIN_INVALID', 'The archive contains a path escape.', { entry: name });
  }
  for (const part of parts) {
    if (part.endsWith('.') || part.endsWith(' ') || RESERVED_WINDOWS.test(part)) {
      throw new MintditError('PLUGIN_INVALID', 'The archive contains a name Windows cannot create.', { entry: name });
    }
  }
  return parts;
}

function isInside(parent: string, child: string): boolean {
  const relation = relative(parent, child);
  return relation !== '' && !relation.startsWith('..') && !relation.startsWith(`..${sep}`) && !relation.startsWith(sep);
}

function fail(entry: Entry, message: string): never {
  throw new MintditError('PLUGIN_INVALID', message, { entry: entry.fileName });
}

function limitsOf(value: ArchiveLimits): typeof DEFAULT_LIMITS {
  return { ...DEFAULT_LIMITS, ...value };
}

export async function extractZip(buffer: Buffer, destination: string, limits: ArchiveLimits = {}): Promise<void> {
  const max = limitsOf(limits);
  if (buffer.byteLength > max.maxArchiveBytes) {
    throw new MintditError('PLUGIN_LIMIT', 'The plugin archive is larger than 50 MB.', { maxBytes: max.maxArchiveBytes });
  }
  const root = resolve(destination);
  await rm(root, { recursive: true, force: true });
  await mkdir(root, { recursive: true, mode: 0o700 });
  try {
    await new Promise<void>((resolvePromise, rejectPromise) => {
      yauzl.fromBuffer(buffer, { lazyEntries: true, strictFileNames: true }, (openError, zip) => {
        if (openError !== null || zip === undefined) {
          rejectPromise(new MintditError('PLUGIN_INVALID', 'The plugin archive is not a readable ZIP file.', {}));
          return;
        }
        const archive: ZipFile = zip;
        let files = 0;
        let total = 0;
        let settled = false;

        const stop = (error: unknown): void => {
          if (settled) return;
          settled = true;
          archive.close();
          rejectPromise(
            error instanceof MintditError
              ? error
              : new MintditError('PLUGIN_INVALID', 'The archive contains an unsafe path or cannot be read.', {
                  cause: error instanceof Error ? error.message : String(error),
                }),
          );
        };

        archive.on('error', stop);
        archive.on('end', () => {
          if (settled) return;
          settled = true;
          resolvePromise();
        });
        archive.on('entry', (entry: Entry) => {
          void (async () => {
            try {
              if ((entry.generalPurposeBitFlag & 0x1) !== 0) fail(entry, 'Encrypted plugin archives are not supported.');
              const parts = entryParts(entry.fileName);
              if (parts.length > max.maxDepth) {
                throw new MintditError('PLUGIN_LIMIT', 'The plugin archive is nested too deeply.', { entry: entry.fileName });
              }
              const mode = (entry.externalFileAttributes >>> 16) & 0o170000;
              const isDirectory = entry.fileName.endsWith('/') || mode === 0o040000;
              if (mode === 0o120000) fail(entry, 'Plugin archives cannot contain symbolic links.');
              if (mode !== 0 && mode !== 0o040000 && mode !== 0o100000) {
                fail(entry, 'The archive contains a special file.');
              }
              const target = resolve(root, ...parts);
              if (!isInside(root, target)) fail(entry, 'The archive contains a path escape.');
              if (isDirectory) {
                await mkdir(target, { recursive: true, mode: 0o700 });
                archive.readEntry();
                return;
              }
              files += 1;
              if (files > max.maxFiles) {
                throw new MintditError('PLUGIN_LIMIT', `A plugin archive may contain at most ${String(max.maxFiles)} files.`, { entry: entry.fileName });
              }
              if (entry.uncompressedSize > max.maxFileBytes) {
                throw new MintditError('PLUGIN_LIMIT', 'A file in the plugin archive is larger than 20 MB.', { entry: entry.fileName });
              }
              if (total + entry.uncompressedSize > max.maxTotalBytes) {
                throw new MintditError('PLUGIN_LIMIT', 'The plugin archive expands to more than 100 MB.', { entry: entry.fileName });
              }
              await mkdir(dirname(target), { recursive: true, mode: 0o700 });
              const input = await new Promise<NodeJS.ReadableStream>((resolveStream, rejectStream) => {
                archive.openReadStream(entry, (streamError, stream) => {
                  if (streamError !== null || stream === undefined) {
                    rejectStream(new MintditError('PLUGIN_INVALID', 'An archive entry could not be read.', { entry: entry.fileName }));
                    return;
                  }
                  resolveStream(stream);
                });
              });
              let fileBytes = 0;
              const limiter = new Transform({
                transform(chunk: Buffer, _encoding, callback) {
                  fileBytes += chunk.byteLength;
                  total += chunk.byteLength;
                  if (fileBytes > max.maxFileBytes) {
                    callback(new MintditError('PLUGIN_LIMIT', 'A file in the plugin archive is larger than 20 MB.', { entry: entry.fileName }));
                    return;
                  }
                  if (total > max.maxTotalBytes) {
                    callback(new MintditError('PLUGIN_LIMIT', 'The plugin archive expands to more than 100 MB.', { entry: entry.fileName }));
                    return;
                  }
                  callback(null, chunk);
                },
              });
              await pipeline(input, limiter, createWriteStream(target, { flags: 'wx', mode: 0o600 }));
              archive.readEntry();
            } catch (error) {
              stop(error);
            }
          })();
        });
        archive.readEntry();
      });
    });
  } catch (error) {
    await rm(root, { recursive: true, force: true });
    throw error;
  }
}
