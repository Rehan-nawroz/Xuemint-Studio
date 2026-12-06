import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import { argsForEncoder, selectEncoder, verifyBundle, type FfmpegLock } from '../src/encoder.js';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function temp(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'xuemint-ffmpeg-'));
  dirs.push(dir);
  return dir;
}

function lock(sha256: string): FfmpegLock {
  return {
    platform: 'win32',
    arch: 'x64',
    url: 'https://example.invalid/ffmpeg.zip',
    archiveSha256: 'a'.repeat(64),
    license: 'LGPL-2.1-or-later',
    binaries: [{ name: 'ffmpeg.exe', sha256 }],
  };
}

describe('selectEncoder', () => {
  it('prefers the platform encoder and never picks libx264 for a shipped build', () => {
    expect(selectEncoder({ platform: 'win32', available: ['libx264', 'h264_mf'] }, {}).encoder).toBe('h264_mf');
    expect(selectEncoder({ platform: 'darwin', available: ['libx264', 'h264_videotoolbox'] }, {}).encoder).toBe('h264_videotoolbox');
    expect(selectEncoder({ platform: 'linux', available: ['libx264', 'libopenh264'] }, {}).encoder).toBe('libopenh264');
    expect(() => selectEncoder({ platform: 'win32', available: ['libx264'] }, {})).toThrow(/ENCODER_MISSING|no .* encoder/i);
  });

  it('honours an explicit development override and still requires it', () => {
    expect(selectEncoder({ platform: 'win32', available: ['libx264', 'h264_mf'] }, { XUEMINT_ENCODER: 'libx264' }).encoder).toBe('libx264');
    expect(() => selectEncoder({ platform: 'win32', available: ['h264_mf'] }, { XUEMINT_ENCODER: 'libx264' }))
      .toThrowError(expect.objectContaining({ code: 'ENCODER_MISSING' }));
  });

  it('uses a bitrate for platform encoders and CRF only for a development libx264', () => {
    expect(argsForEncoder('h264_mf')).toEqual(['-b:v', '12M']);
    expect(argsForEncoder('libx264')).toEqual(['-crf', '18']);
  });
});

describe('verifyBundle', () => {
  it('accepts an exact digest and refuses a mismatch', async () => {
    const dir = await temp();
    const bytes = Buffer.from('not really ffmpeg', 'utf8');
    await writeFile(join(dir, 'ffmpeg.exe'), bytes);
    const digest = createHash('sha256').update(bytes).digest('hex');
    await expect(verifyBundle(lock(digest), dir)).resolves.toBeUndefined();
    await expect(verifyBundle(lock('0'.repeat(64)), dir)).rejects.toMatchObject({ code: 'FFMPEG_MISSING' });
  });

  it('refuses a missing binary', async () => {
    const dir = await temp();
    await expect(verifyBundle(lock('0'.repeat(64)), dir)).rejects.toMatchObject({ code: 'FFMPEG_MISSING' });
  });
});
