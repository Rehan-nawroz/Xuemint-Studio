import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import { argsForEncoder, availableEncoders, probeEncoder, resetEncoderCache, resolveEncoder, selectEncoder, verifyBundle, type FfmpegLock } from '../src/encoder.js';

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

describe('probeEncoder / resolveEncoder', () => {
  it('opens a test encode with a working encoder and refuses one ffmpeg does not have (real ffmpeg)', async () => {
    const available = await availableEncoders('ffmpeg');
    const working = ['libx264', 'h264_mf', 'libopenh264'].find((name) => available.includes(name));
    expect(working).toBeDefined();
    expect((await probeEncoder('ffmpeg', working!)).ok).toBe(true);
    const missing = await probeEncoder('ffmpeg', 'no_such_encoder_xyz');
    expect(missing.ok).toBe(false);
    expect(missing.error).toMatch(/Unknown encoder/i);
  });

  it('skips nothing when the first preferred encoder opens and remembers the choice', async () => {
    resetEncoderCache();
    const probed: string[] = [];
    const choice = await resolveEncoder('ffmpeg', async (_bin, encoder) => {
      probed.push(encoder);
      return { ok: true, error: '' };
    });
    expect(probed).toEqual([choice.encoder]);
    const again = await resolveEncoder('ffmpeg', async () => {
      throw new Error('should not probe an encoder already resolved');
    });
    expect(again).toEqual(choice);
    resetEncoderCache();
  });

  it('fails fast with details when no preferred encoder can open a test encode', async () => {
    resetEncoderCache();
    await expect(resolveEncoder('ffmpeg', async () => ({ ok: false, error: 'driver too old' }))).rejects.toMatchObject({
      code: 'ENCODER_MISSING',
      details: expect.objectContaining({ tried: expect.arrayContaining([expect.objectContaining({ error: 'driver too old' })]) }),
    });
    resetEncoderCache();
  });

  it('reports why a forced XUEMINT_ENCODER override could not encode instead of switching', async () => {
    resetEncoderCache();
    const previous = process.env.XUEMINT_ENCODER;
    try {
      const available = await availableEncoders('ffmpeg');
      const listed = ['h264_mf', 'libx264', 'libopenh264', 'h264_nvenc'].find((name) => available.includes(name));
      expect(listed).toBeDefined();
      process.env.XUEMINT_ENCODER = listed;
      await expect(resolveEncoder('ffmpeg', async () => ({ ok: false, error: 'driver too old' }))).rejects.toMatchObject({
        code: 'ENCODER_MISSING',
        message: expect.stringContaining(`cannot encode on this machine`),
        details: expect.objectContaining({ encoder: listed, error: 'driver too old' }),
      });
    } finally {
      if (previous === undefined) delete process.env.XUEMINT_ENCODER;
      else process.env.XUEMINT_ENCODER = previous;
      resetEncoderCache();
    }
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
