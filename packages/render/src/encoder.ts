import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  DEFAULT_EXPORT_FORMAT,
  XuemintError,
  encodersForFormat,
  exrOutputArgs,
  exportFormatSpec,
  exportPixFmt,
  isHardwareEncoder,
  type ExrBitDepth,
  type ExrCompression,
  type ExportFormat,
} from '@xuemint/schema';

export type EncoderChoice = { encoder: string; args: string[] };

const BITRATE = '12M';

/** The GPU-backed encoders this ffmpeg build reports (NVENC, QSV, AMF, Media Foundation, VideoToolbox). */
export function hardwareEncoders(available: readonly string[]): string[] {
  return available.filter((name) => isHardwareEncoder(name));
}

/**
 * Encoder options for one delivery format. H.264/H.265 pick a rate target (or CRF for the
 * libx264/libx265 development encoders), ProRes and DNxHR select their HQ profile, ProRes 4444
 * selects profile 4, WebM VP9 runs constant quality (and turns alt-ref off for alpha), and PNG
 * needs none. libx264/libx265 are development overrides only; they are GPL and never a shipped choice.
 */
export type ExrOptions = { compression?: ExrCompression; bitDepth?: ExrBitDepth };

export function argsForEncoder(
  encoder: string,
  format: ExportFormat = DEFAULT_EXPORT_FORMAT,
  alpha = false,
  exr?: ExrOptions,
): string[] {
  switch (format) {
    case 'h265':
      return encoder === 'libx265' ? ['-crf', '20'] : ['-b:v', BITRATE];
    case 'av1':
      if (encoder === 'libsvtav1') return ['-crf', '32', '-preset', '6'];
      if (encoder === 'libaom-av1') return ['-crf', '32', '-b:v', '0', '-cpu-used', '6'];
      return ['-b:v', BITRATE];
    case 'prores':
      return encoder === 'prores_ks' ? ['-profile:v', '3', '-vendor', 'apl0'] : ['-profile:v', '3'];
    case 'prores4444':
      return encoder === 'prores_ks' ? ['-profile:v', '4', '-vendor', 'apl0'] : ['-profile:v', '4'];
    case 'dnxhr':
      return ['-profile:v', 'dnxhr_hq'];
    case 'webm':
      return [...(alpha ? ['-auto-alt-ref', '0'] : []), '-crf', '32', '-b:v', '0'];
    case 'gif':
      return ['-loop', '0'];
    case 'jpeg':
      return ['-q:v', '2'];
    case 'exr':
      return exrOutputArgs(exr?.compression, exr?.bitDepth);
    case 'png':
    case 'tiff':
    case 'targa':
      return [];
    case 'h264':
    default:
      if (encoder === 'libx264') return ['-crf', '18'];
      return ['-b:v', BITRATE];
  }
}

export type EncoderInput = { platform: NodeJS.Platform; available: string[]; format?: ExportFormat; alpha?: boolean; float?: boolean };

/**
 * Pick a platform encoder from the encoders this ffmpeg reports. A caller may set
 * XUEMINT_ENCODER for a development build; the override must still be available.
 */
export function selectEncoder(input: EncoderInput, env: Record<string, string | undefined> = process.env): EncoderChoice {
  const format = input.format ?? DEFAULT_EXPORT_FORMAT;
  const spec = exportFormatSpec(format);
  const override = env.XUEMINT_ENCODER?.trim();
  if (override !== undefined && override !== '') {
    if (!input.available.includes(override)) {
      throw new XuemintError('ENCODER_MISSING', `The encoder "${override}" is not in this ffmpeg build.`, {
        platform: input.platform,
        tried: [override],
      });
    }
    return { encoder: override, args: argsForEncoder(override, format, input.alpha === true) };
  }
  const tried = encodersForFormat(format, input.platform);
  const encoder = tried.find((name) => input.available.includes(name));
  if (encoder === undefined) {
    throw new XuemintError(
      'ENCODER_MISSING',
      `This ffmpeg has no ${spec.label} encoder Xuemint can ship for ${input.platform}. Install one of: ${tried.join(', ')}.`,
      { platform: input.platform, tried },
    );
  }
  return { encoder, args: argsForEncoder(encoder, format, input.alpha === true) };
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
  resolved.clear();
}

export type EncoderProbe = (
  ffmpegPath: string,
  encoder: string,
  format?: ExportFormat,
  alpha?: boolean,
  float?: boolean,
) => Promise<{ ok: boolean; error: string }>;

/**
 * Many encoders appear in `ffmpeg -encoders` yet refuse to open on a given machine — an
 * h264_nvenc build that needs a newer driver than the one installed, for example. A build
 * that fails to open is only reported when the first frame reaches the encoder, which for a
 * long graded timeline is minutes into the render. A two-frame test encode tells us now.
 */
export function probeEncoder(
  ffmpegPath: string,
  encoder: string,
  format: ExportFormat = DEFAULT_EXPORT_FORMAT,
  alpha = false,
  float = false,
): Promise<{ ok: boolean; error: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      ffmpegPath,
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=black:s=256x144:r=30',
        '-frames:v',
        '2',
        '-c:v',
        encoder,
        ...argsForEncoder(encoder, format, alpha),
        '-pix_fmt',
        exportPixFmt(format, alpha, float),
        '-f',
        'null',
        '-',
      ],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    );
    let err = '';
    child.stderr.on('data', (chunk: Buffer) => {
      err += chunk.toString('utf8');
      if (err.length > 4000) err = err.slice(-2000);
    });
    child.on('error', (error) =>
      reject(new XuemintError('FFMPEG_MISSING', `Could not start ffmpeg at "${ffmpegPath}".`, { bin: ffmpegPath, cause: String(error) })),
    );
    child.on('close', (code) => resolve({ ok: code === 0, error: err.trim().split(/\r?\n/).slice(0, 3).join(' ') }));
  });
}

/**
 * Pick the encoder to use, trying the explicit override first (when set) and then the platform
 * preference list, skipping any encoder that cannot open a test encode. The chosen encoder is
 * remembered per ffmpeg path; tests clear it with resetEncoderCache.
 */
const resolved = new Map<string, EncoderChoice>();

export async function resolveEncoder(
  ffmpegPath = 'ffmpeg',
  probe: EncoderProbe = probeEncoder,
  format: ExportFormat = DEFAULT_EXPORT_FORMAT,
  alpha = false,
  float = false,
): Promise<EncoderChoice> {
  const spec = exportFormatSpec(format);
  const key = `${ffmpegPath}\u0000${format}\u0000${alpha ? 'alpha' : 'opaque'}\u0000${float ? 'float' : '8bit'}\u0000${process.env.XUEMINT_ENCODER?.trim() ?? ''}`;
  const remembered = resolved.get(key);
  if (remembered !== undefined) return remembered;
  const available = await availableEncoders(ffmpegPath);
  const override = process.env.XUEMINT_ENCODER?.trim();
  let candidates: string[];
  if (override !== undefined && override !== '') {
    if (!available.includes(override)) return selectEncoder({ platform: process.platform, available, format, alpha, float });
    candidates = [override];
  } else {
    candidates = encodersForFormat(format, process.platform).filter((name) => available.includes(name));
    if (candidates.length === 0) return selectEncoder({ platform: process.platform, available, format, alpha, float });
  }
  const failures: { encoder: string; error: string }[] = [];
  for (const encoder of candidates) {
    const result = await probe(ffmpegPath, encoder, format, alpha, float);
    if (result.ok) {
      const choice: EncoderChoice = { encoder, args: argsForEncoder(encoder, format, alpha) };
      resolved.set(key, choice);
      return choice;
    }
    failures.push({ encoder, error: result.error });
    /* An explicit override is the person's choice: say why it did not work rather than silently changing it. */
    if (override !== undefined && override !== '') break;
  }
  if (override !== undefined && override !== '') {
    throw new XuemintError('ENCODER_MISSING', `The encoder "${override}" cannot encode on this machine.`, {
      encoder: override,
      error: failures[0]?.error ?? '',
    });
  }
  throw new XuemintError('ENCODER_MISSING', `None of the ${spec.label} encoders this ffmpeg lists could open a test encode.`, {
    platform: process.platform,
    tried: failures,
  });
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
