import { spawn } from 'node:child_process';
import { resolveFfmpeg } from '@mintdit/render';

/** A tiny real media file, so probing, ranges and thumbnails have something to read. */
export async function makeClip(path: string, kind: 'video' | 'audio'): Promise<void> {
  const { ffmpeg } = await resolveFfmpeg();
  const args = kind === 'audio'
    ? ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'libmp3lame', path]
    : ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=30:duration=1', '-pix_fmt', 'yuv420p', path];
  await new Promise<void>((resolve, reject) => {
    const child = spawn(ffmpeg, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let error = '';
    child.stderr.on('data', (chunk: Buffer) => { error += chunk.toString('utf8'); });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(error))));
  });
}
