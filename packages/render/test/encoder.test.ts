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

  it('picks per-format encoder args: H.265 CRF or bitrate, ProRes HQ, ProRes 4444, DNxHR HQ, WebM VP9, PNG none', () => {
    expect(argsForEncoder('libx265', 'h265')).toEqual(['-crf', '20']);
    expect(argsForEncoder('hevc_nvenc', 'h265')).toEqual(['-b:v', '12M']);
    expect(argsForEncoder('prores_ks', 'prores')).toEqual(['-profile:v', '3', '-vendor', 'apl0']);
    expect(argsForEncoder('prores', 'prores')).toEqual(['-profile:v', '3']);
    expect(argsForEncoder('prores_ks', 'prores4444')).toEqual(['-profile:v', '4', '-vendor', 'apl0']);
    expect(argsForEncoder('prores_ks', 'prores4444', true)).toEqual(['-profile:v', '4', '-vendor', 'apl0']);
    expect(argsForEncoder('dnxhd', 'dnxhr')).toEqual(['-profile:v', 'dnxhr_hq']);
    expect(argsForEncoder('libvpx-vp9', 'webm')).toEqual(['-crf', '32', '-b:v', '0']);
    expect(argsForEncoder('libvpx-vp9', 'webm', true)).toEqual(['-auto-alt-ref', '0', '-crf', '32', '-b:v', '0']);
    expect(argsForEncoder('png', 'png')).toEqual([]);
  });

  it('selects an encoder per requested format from the platform candidates', () => {
    expect(selectEncoder({ platform: 'win32', available: ['h264_mf', 'libx265', 'prores_ks', 'dnxhd', 'png'], format: 'h265' }, {}).encoder).toBe('libx265');
    expect(selectEncoder({ platform: 'darwin', available: ['hevc_videotoolbox', 'libx265'], format: 'h265' }, {}).encoder).toBe('hevc_videotoolbox');
    expect(selectEncoder({ platform: 'win32', available: ['prores_aw', 'prores_ks', 'prores'], format: 'prores' }, {}).encoder).toBe('prores_ks');
    expect(selectEncoder({ platform: 'win32', available: ['prores_aw', 'prores'], format: 'prores' }, {}).encoder).toBe('prores_aw');
    expect(selectEncoder({ platform: 'win32', available: ['dnxhd'], format: 'dnxhr' }, {}).encoder).toBe('dnxhd');
    expect(selectEncoder({ platform: 'linux', available: ['libx264', 'png'], format: 'png' }, {}).encoder).toBe('png');
    expect(selectEncoder({ platform: 'win32', available: ['prores_ks', 'libvpx-vp9'], format: 'prores4444' }, {}).encoder).toBe('prores_ks');
    expect(selectEncoder({ platform: 'win32', available: ['prores_ks', 'libvpx-vp9'], format: 'webm', alpha: true }, {}).args).toEqual(['-auto-alt-ref', '0', '-crf', '32', '-b:v', '0']);
  });

  it('names the format and candidates when no encoder for it is available', () => {
    expect(() => selectEncoder({ platform: 'win32', available: ['h264_mf', 'png'], format: 'h265' }, {})).toThrowError(
      expect.objectContaining({
        code: 'ENCODER_MISSING',
        message: expect.stringContaining('This ffmpeg has no H.265 encoder Xuemint can ship for win32. Install one of: hevc_nvenc, hevc_qsv, hevc_amf, hevc_mf, libx265.'),
        details: expect.objectContaining({ tried: ['hevc_nvenc', 'hevc_qsv', 'hevc_amf', 'hevc_mf', 'libx265'] }),
      }),
    );
    expect(() => selectEncoder({ platform: 'win32', available: ['h264_mf'], format: 'dnxhr' }, {})).toThrowError(
      expect.objectContaining({ message: expect.stringContaining('no DNxHR encoder'), details: expect.objectContaining({ tried: ['dnxhd'] }) }),
    );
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

  it('resolves and remembers each format separately and passes the format to the probe', async () => {
    resetEncoderCache();
    const calls: Array<{ encoder: string; format?: string }> = [];
    const probe = async (_bin: string, encoder: string, format?: string): Promise<{ ok: boolean; error: string }> => {
      calls.push({ encoder, ...(format === undefined ? {} : { format }) });
      return { ok: true, error: '' };
    };
    const png = await resolveEncoder('ffmpeg', probe, 'png');
    expect(png).toEqual({ encoder: 'png', args: [] });
    expect(calls[0]).toEqual({ encoder: 'png', format: 'png' });
    /* A different format is not answered from the PNG cache entry. */
    const prores = await resolveEncoder('ffmpeg', probe, 'prores');
    expect(prores.encoder).toBe('prores_ks');
    expect(prores.args).toEqual(['-profile:v', '3', '-vendor', 'apl0']);
    expect(calls.at(-1)).toEqual({ encoder: 'prores_ks', format: 'prores' });
    const again = await resolveEncoder('ffmpeg', async () => {
      throw new Error('should not probe an encoder already resolved');
    }, 'png');
    expect(again).toEqual(png);
    /* Alpha is part of the cache key: an alpha probe is asked again and gets the alpha args. */
    const alphaCalls: Array<{ encoder: string; format?: string; alpha?: boolean }> = [];
    const alphaProbe = async (_bin: string, encoder: string, format?: string, alpha?: boolean): Promise<{ ok: boolean; error: string }> => {
      alphaCalls.push({ encoder, ...(format === undefined ? {} : { format }), ...(alpha === undefined ? {} : { alpha }) });
      return { ok: true, error: '' };
    };
    const webm = await resolveEncoder('ffmpeg', alphaProbe, 'webm', true);
    expect(webm).toEqual({ encoder: 'libvpx-vp9', args: ['-auto-alt-ref', '0', '-crf', '32', '-b:v', '0'] });
    expect(alphaCalls[0]).toEqual({ encoder: 'libvpx-vp9', format: 'webm', alpha: true });
    const opaque = await resolveEncoder('ffmpeg', alphaProbe, 'webm', false);
    expect(opaque).toEqual({ encoder: 'libvpx-vp9', args: ['-crf', '32', '-b:v', '0'] });
    expect(alphaCalls[1]).toEqual({ encoder: 'libvpx-vp9', format: 'webm', alpha: false });
    resetEncoderCache();
  });

  it('opens a real test encode for ProRes, ProRes 4444, DNxHR, WebM and PNG with this ffmpeg', async () => {
    const available = await availableEncoders('ffmpeg');
    for (const [format, encoder, alpha] of [['prores', 'prores_ks', false], ['prores4444', 'prores_ks', true], ['dnxhr', 'dnxhd', false], ['webm', 'libvpx-vp9', true], ['png', 'png', true]] as const) {
      if (!available.includes(encoder)) continue;
      expect((await probeEncoder('ffmpeg', encoder, format, alpha)).ok).toBe(true);
    }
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
