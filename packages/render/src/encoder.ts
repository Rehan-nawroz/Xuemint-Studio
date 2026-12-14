import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { XuemintError } from '@xuemint/schema';

/** The per-platform encoders we trust for a shipped film, in preference order. */
const PREFERENCE: Partial<Record<NodeJS.Platform, string[]>> = {
  darwin: ['h264_videotoolbox', 'libopenh264'],
  win32: ['h264_mf', 'libopenh264'],
  linux: ['libopenh264'],
};

export type EncoderChoice = { encoder: string; args: string[] };

const BITRATE = '12M';

/** libx264 is a development override only; it is GPL and never a shipped choice. */
export function argsForEncoder(encoder: string): string[] {
  if (encoder === 'libx264') return ['-crf', '18'];
  return ['-b:v', BITRATE];
}

export type EncoderInput = { platform: NodeJS.Platform; available: string[] };

/**
 * Pick a platform encoder from the encoders this ffmpeg reports. A caller may set
 * XUEMINT_ENCODER for a development build; the override must still be available.
 */
export function selectEncoder(input: EncoderInput, env: Record<string, string | undefined> = process.env): EncoderChoice {
  const override = env.XUEMINT_ENCODER?.trim();
  if (override !== undefined && override !== '') {
    if (!input.available.includes(override)) {
      throw new XuemintError('ENCODER_MISSING', `The encoder "${override}" is not in this ffmpeg build.`, {
        platform: input.platform,
        tried: [override],
      });
    }
    return { encoder: override, args: argsForEncoder(override) };
  }
  const tried = PREFERENCE[input.platform] ?? [];
  const encoder = tried.find((name) => input.available.includes(name));
  if (encoder === undefined) {
    throw new XuemintError(
      'ENCODER_MISSING',
      `This ffmpeg has no H.264 encoder Xuemint can ship for ${input.platform}. Install one of: ${tried.join(', ')}.`,
      { platform: input.platform, tried },
    );
  }
  return { encoder, args: argsForEncoder(encoder) };
}

let cache: Promise<string[]> | undefined;

/** Probe `ffmpeg -encoders` once per process; a failed probe is retried next time. */
export function availableEncoders(ffmpegPath = 'ffmpeg'): Promise<string[]> {
  cache ??= new Promise<string[]>((resolve, reject) => {
    const child = spawn(ffmpegPath, ['-hide_banner', '-encoders'], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk: Buffer) => { out += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk: Buffer) => { err += chunk.toString('utf8'); });
    child.on('error', (error) => reject(new XuemintError('FFMPEG_MISSING', `Could not start ffmpeg at "${ffmpegPath}".`, { bin: ffmpegPath, cause: String(error) })));
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new XuemintError('FFMPEG_MISSING', `ffmpeg could not list encoders.`, { bin: ffmpegPath, stderr: err.trim() }));
        return;
      }
      const names: string[] = [];
      for (const line of out.split(/\r?\n/)) {
        const match = /^\s*V[A-Z.]{5}\s+(\S+)/.exec(line);
        if (match?.[1] !== undefined) names.push(match[1]);
      }
      resolve(names);
    });
  }).catch((error: unknown) => {
    cache = undefined;
    throw error;
  });
  return cache;
}

/** Tests switch ffmpeg builds; production probes only once. */
export function resetEncoderCache(): void {
  cache = undefined;
}

export async function resolveEncoder(ffmpegPath?: string): Promise<EncoderChoice> {
  return selectEncoder({ platform: process.platform, available: await availableEncoders(ffmpegPath) });
}

/** One executable in an LGPL bundle, with the digest its lock pins when it pins one. */
export type FfmpegBinary = { name: string; sha256?: string };

/** The lock entry for one platform and architecture. */
export type FfmpegLock = {
  platform: string;
  arch: string;
  url: string;
  /**
   * SHA-256 of the downloaded archive, before extraction. Present only while the
   * URL is a dated build; a rolling release pins through `checksumsUrl` instead,
   * because the publisher rebuilds the archive in place.
   */
  archiveSha256?: string;
  /** The publisher's checksum list for the same release, fetched at build time. */
  checksumsUrl?: string;
  license: string;
  binaries?: FfmpegBinary[];
  /** A single-binary lock, and a top-level digest that overrides the per-file list. */
  file?: string;
  sha256?: string;
};

export type FfmpegLockDocument = {
  version: number;
  license: string;
  source: string;
  platforms: Record<string, FfmpegLock>;
};

export function bundleFor(doc: FfmpegLockDocument, platform: NodeJS.Platform, arch: string): FfmpegLock {
  const key = `${platform}-${arch}`;
  const lock = doc.platforms[key];
  if (lock === undefined) {
    throw new XuemintError('FFMPEG_MISSING', `The ffmpeg lock has no ${key} bundle.`, { platform, arch });
  }
  return lock;
}

function defaultBinaries(platform: string): string[] {
  return platform === 'win32' ? ['ffmpeg.exe', 'ffprobe.exe'] : ['ffmpeg', 'ffprobe'];
}

/**
 * Fail closed unless every binary is present and, when the lock pins a digest,
 * has exactly that digest. A modified lock (the checksum test) cannot pass
 * because the digest comes from the lock. A rolling bundle carries no digest,
 * so there the check is presence only.
 */
export async function verifyBundle(lock: FfmpegLock, dir: string): Promise<void> {
  const binaries = lock.binaries?.length
    ? lock.binaries
    : lock.file !== undefined
      ? [{ name: lock.file, sha256: lock.sha256 ?? '' }]
      : defaultBinaries(lock.platform).map((name) => ({ name, sha256: lock.sha256 ?? '' }));
  for (const binary of binaries) {
    let bytes: Buffer;
    try {
      bytes = await readFile(join(dir, binary.name));
    } catch {
      throw new XuemintError('FFMPEG_MISSING', `The bundled ${binary.name} is missing.`, { file: binary.name });
    }
    const expected = lock.sha256 ?? binary.sha256;
    if (expected === undefined || expected === '') continue;
    const actual = createHash('sha256').update(bytes).digest('hex');
    if (actual !== expected) {
      throw new XuemintError('FFMPEG_MISSING', `The bundled ${binary.name} does not match its locked checksum.`, {
        file: binary.name,
        expected,
        actual,
      });
    }
  }
}
