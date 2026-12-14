import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { bundleFor, verifyBundle, type FfmpegLockDocument } from '@xuemint/render';
import { prepareBundledFfmpeg } from '../src/ffmpeg.js';

const lockFile = fileURLToPath(new URL('../ffmpeg.lock.json', import.meta.url));
const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function temp(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'xuemint-lock-'));
  dirs.push(dir);
  return dir;
}

async function document(): Promise<FfmpegLockDocument> {
  return JSON.parse(await readFile(lockFile, 'utf8')) as FfmpegLockDocument;
}

describe('ffmpeg.lock.json', () => {
  it('pins only LGPL bundles and verifies every archive', async () => {
    const doc = await document();
    expect(doc.license).toMatch(/LGPL/);
    const entries = Object.values(doc.platforms);
    expect(entries.map((entry) => `${entry.platform}-${entry.arch}`).sort()).toEqual(['darwin-arm64', 'linux-x64', 'win32-x64']);
    for (const entry of entries) {
      expect(entry.license).toMatch(/LGPL/);
      expect(entry.url).toMatch(/^https:\/\//);
      /* A dated archive pins its own hash; a rolling one pins the publisher's list. */
      expect(entry.archiveSha256 ?? entry.checksumsUrl).toBeDefined();
      if (entry.archiveSha256 !== undefined) expect(entry.archiveSha256).toMatch(/^[0-9a-f]{64}$/);
      if (entry.checksumsUrl !== undefined) expect(entry.checksumsUrl).toMatch(/^https:\/\//);
      expect(entry.binaries?.length).toBe(2);
      for (const binary of entry.binaries ?? []) {
        if (binary.sha256 !== undefined) expect(binary.sha256).toMatch(/^[0-9a-f]{64}$/);
      }
    }
  });

  it('checks a rolling bundle for presence when it pins no digest', async () => {
    const dir = await temp();
    await mkdir(join(dir, 'bin'), { recursive: true });
    await writeFile(join(dir, 'bin', 'ffmpeg.exe'), 'any bytes at all');
    await writeFile(join(dir, 'bin', 'ffprobe.exe'), 'any bytes at all');
    await expect(verifyBundle(bundleFor(await document(), 'win32', 'x64'), dir)).resolves.toBeUndefined();
  });

  it('refuses a bundle whose checksum does not match', async () => {
    const dir = await temp();
    await writeFile(join(dir, 'ffmpeg.exe'), 'not the pinned bytes');
    const lock = bundleFor(await document(), 'win32', 'x64');
    await expect(verifyBundle({ ...lock, sha256: '0'.repeat(64) }, dir)).rejects.toMatchObject({ code: 'FFMPEG_MISSING' });
  });
});

describe('prepareBundledFfmpeg', () => {
  it('verifies the bundle and points the renderer at its binaries', async () => {
    const resources = await temp();
    const bytes = Buffer.from('fake ffmpeg binary');
    const probe = Buffer.from('fake ffprobe binary');
    const sha = (value: Buffer): string => createHash('sha256').update(value).digest('hex');
    await mkdir(join(resources, 'ffmpeg', 'bin'), { recursive: true });
    await writeFile(join(resources, 'ffmpeg', 'bin', 'ffmpeg'), bytes);
    await writeFile(join(resources, 'ffmpeg', 'bin', 'ffprobe'), probe);
    const doc: FfmpegLockDocument = {
      version: 1,
      license: 'LGPL-2.1-or-later',
      source: 'https://ffmpeg.org/legal.html',
      platforms: {
        'linux-x64': {
          platform: 'linux',
          arch: 'x64',
          url: 'https://example.test/ffmpeg',
          archiveSha256: '0'.repeat(64),
          license: 'LGPL-2.1-or-later',
          binaries: [
            { name: 'bin/ffmpeg', sha256: sha(bytes) },
            { name: 'bin/ffprobe', sha256: sha(probe) },
          ],
        },
      },
    };
    await writeFile(join(resources, 'ffmpeg.lock.json'), JSON.stringify(doc));
    const env: NodeJS.ProcessEnv = {};
    const prepared = await prepareBundledFfmpeg(resources, 'linux', 'x64', env);
    expect(prepared.ffmpeg).toBe(join(resources, 'ffmpeg', 'bin', 'ffmpeg'));
    expect(env.XUEMINT_FFMPEG).toBe(prepared.ffmpeg);
    expect(env.XUEMINT_FFPROBE).toBe(prepared.ffprobe);
  });

  it('refuses a packaged app without a lock', async () => {
    const resources = await temp();
    await expect(prepareBundledFfmpeg(resources, 'linux', 'x64', {})).rejects.toMatchObject({ code: 'FFMPEG_MISSING' });
  });
});
