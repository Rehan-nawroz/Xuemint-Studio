import { spawn } from 'node:child_process';
import { mkdir, rename, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { resolveFfmpeg } from '@xuemint/render';

function run(ffmpeg: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let error = '';
    child.stderr.on('data', (chunk: Buffer) => { error += chunk.toString('utf8'); });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(error))));
  });
}

/** A 320 px JPEG, cached until the source changes; visual media only. */
export async function thumbnail(file: string, cache: string): Promise<string> {
  try {
    const [source, target] = await Promise.all([stat(file), stat(cache)]);
    if (target.mtimeMs >= source.mtimeMs) return cache;
  } catch {
    // No cache yet; make one.
  }
  const { ffmpeg } = await resolveFfmpeg();
  await mkdir(dirname(cache), { recursive: true });
  const temporary = `${cache}.part-${process.pid}`;
  await run(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-i', file,
    '-vf', 'scale=320:-2',
    '-frames:v', '1',
    '-q:v', '3',
    '-f', 'image2',
    temporary,
  ]);
  await rename(temporary, cache);
  return cache;
}
