import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MintditError } from '@mintdit/schema';
import { bundleFor, verifyBundle, type FfmpegLockDocument } from '@mintdit/render';

export * from '@mintdit/render';

export type PreparedFfmpeg = { dir: string; ffmpeg: string; ffprobe: string };

/**
 * Verify the packaged LGPL bundle before the first window opens and point the
 * renderer at its binaries. Development builds keep using PATH.
 */
export async function prepareBundledFfmpeg(
  resources: string,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
  env: NodeJS.ProcessEnv = process.env,
): Promise<PreparedFfmpeg> {
  const lockPath = join(resources, 'ffmpeg.lock.json');
  let doc: FfmpegLockDocument;
  try {
    doc = JSON.parse(await readFile(lockPath, 'utf8')) as FfmpegLockDocument;
  } catch (error) {
    throw new MintditError('FFMPEG_MISSING', 'The packaged ffmpeg lock is missing or unreadable.', {
      path: lockPath,
      cause: String(error),
    });
  }
  const lock = bundleFor(doc, platform, arch);
  const dir = join(resources, 'ffmpeg');
  await verifyBundle(lock, dir);
  const suffix = platform === 'win32' ? '.exe' : '';
  const ffmpeg = join(dir, 'bin', `ffmpeg${suffix}`);
  const ffprobe = join(dir, 'bin', `ffprobe${suffix}`);
  env.MINTDIT_FFMPEG = ffmpeg;
  env.MINTDIT_FFPROBE = ffprobe;
  return { dir, ffmpeg, ffprobe };
}
