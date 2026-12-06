import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ZipFile } from 'yazl';
import { extractZip } from '../src/index.js';

let base: string;
let destination: string;

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'xuemint plugin archive '));
  destination = join(base, 'unpacked');
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

type Entry = { name: string; data?: string; mode?: number; directory?: boolean };

async function archive(entries: Entry[]): Promise<Buffer> {
  const zip = new ZipFile();
  for (const entry of entries) {
    if (entry.directory === true) {
      zip.addEmptyDirectory(entry.name, { mode: entry.mode ?? 0o40755 });
    } else {
      zip.addBuffer(Buffer.from(entry.data ?? ''), entry.name, { mode: entry.mode ?? 0o100644 });
    }
  }
  zip.end();
  const chunks: Buffer[] = [];
  for await (const chunk of zip.outputStream) chunks.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(chunks);
}

function renameEntry(bytes: Buffer, from: string, to: string): Buffer {
  const source = Buffer.from(from);
  const target = Buffer.from(to);
  if (source.byteLength !== target.byteLength) throw new Error('The renamed entry must keep the same byte length.');
  const copy = Buffer.from(bytes);
  let offset = 0;
  while ((offset = copy.indexOf(source, offset)) !== -1) {
    target.copy(copy, offset);
    offset += target.byteLength;
  }
  return copy;
}

async function unsafeArchive(name: string, source = 'safe/name.txt'): Promise<Buffer> {
  return renameEntry(await archive([{ name: source, data: 'no' }]), source, name);
}

async function missing(path: string): Promise<boolean> {
  try {
    await stat(path);
    return false;
  } catch {
    return true;
  }
}

describe('extracting plugin archives', () => {
  it('writes normal files and nested directories', async () => {
    await extractZip(await archive([
      { name: 'plugins/title-pack/plugin.json', data: '{"id":"title-pack"}' },
      { name: 'plugins/title-pack/lib/', directory: true },
      { name: 'plugins/title-pack/lib/index.mjs', data: 'export default {};' },
    ]), destination);
    expect(await readFile(join(destination, 'plugins/title-pack/plugin.json'), 'utf8')).toContain('title-pack');
    expect(await readFile(join(destination, 'plugins/title-pack/lib/index.mjs'), 'utf8')).toContain('export default');
  });

  it('refuses traversal without writing outside the destination', async () => {
    await expect(extractZip(await unsafeArchive('../outside.txt', 'safe/names.txt'), destination)).rejects.toMatchObject({ code: 'PLUGIN_INVALID' });
    expect(await missing(join(base, 'outside.txt'))).toBe(true);
    expect(await missing(destination)).toBe(true);
  });

  it('refuses absolute paths and backslash separators', async () => {
    for (const entry of [
      { name: '/absolute.txt', source: 'safe/name.txt' },
      { name: 'C:/drive.txt', source: 'safe/nam.txt' },
      { name: 'plugins\\title-pack\\index.mjs', source: 'plugins/title-pack/index.mjs' },
    ]) {
      await expect(extractZip(await unsafeArchive(entry.name, entry.source), destination)).rejects.toMatchObject({ code: 'PLUGIN_INVALID' });
      expect(await missing(destination)).toBe(true);
    }
  });

  it('refuses symbolic links and special files', async () => {
    await expect(extractZip(await archive([{ name: 'link', data: 'target', mode: 0o120777 }]), destination)).rejects.toMatchObject({ code: 'PLUGIN_INVALID' });
    await expect(extractZip(await archive([{ name: 'fifo', data: 'target', mode: 0o010644 }]), destination)).rejects.toMatchObject({ code: 'PLUGIN_INVALID' });
  });

  it('enforces file-count, total-size and per-file limits', async () => {
    const two = await archive([
      { name: 'a.txt', data: 'a' },
      { name: 'b.txt', data: 'b' },
    ]);
    await expect(extractZip(two, destination, { maxFiles: 1 })).rejects.toMatchObject({ code: 'PLUGIN_LIMIT' });
    await expect(extractZip(await archive([{ name: 'big.txt', data: '1234567890' }]), destination, { maxTotalBytes: 5 })).rejects.toMatchObject({ code: 'PLUGIN_LIMIT' });
    await expect(extractZip(await archive([{ name: 'big.txt', data: '1234567890' }]), destination, { maxFileBytes: 5 })).rejects.toMatchObject({ code: 'PLUGIN_LIMIT' });
  });

  it('leaves no partial output after a rejected archive', async () => {
    const zip = new ZipFile();
    zip.addBuffer(Buffer.from('ok'), 'ok.txt');
    zip.addBuffer(Buffer.from('no'), 'safe/name.txt');
    zip.end();
    const chunks: Buffer[] = [];
    for await (const chunk of zip.outputStream) chunks.push(Buffer.from(chunk as Buffer));
    const bytes = renameEntry(Buffer.concat(chunks), 'safe/name.txt', '../escape.txt');
    await expect(extractZip(bytes, destination)).rejects.toBeTruthy();
    expect(await missing(destination)).toBe(true);
    expect(await readdir(base)).not.toContain('escape.txt');
  });
});
