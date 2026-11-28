import { spawn } from 'node:child_process';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { resolveFfmpeg } from '@mintdit/render';

/** The loudest absolute sample in each bucket, so the waveform keeps transients. */
export function peaks(samples: Int16Array, buckets: number): number[] {
  if (buckets <= 0 || samples.length === 0) return [];
  const count = Math.min(buckets, samples.length);
  const perBucket = samples.length / count;
  const result: number[] = [];
  for (let bucket = 0; bucket < count; bucket += 1) {
    const from = Math.floor(bucket * perBucket);
    const to = Math.max(from + 1, Math.floor((bucket + 1) * perBucket));
    let maximum = 0;
    for (let index = from; index < Math.min(to, samples.length); index += 1) {
      maximum = Math.max(maximum, Math.abs(samples[index] ?? 0));
    }
    result.push(maximum);
  }
  return result;
}

function decode(file: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    void (async () => {
      try {
        const { ffmpeg } = await resolveFfmpeg();
        const child = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', file, '-t', '600', '-vn', '-f', 's16le', '-ac', '1', '-ar', '8000', '-'], {
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        const chunks: Buffer[] = [];
        let error = '';
        child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
        child.stderr.on('data', (chunk: Buffer) => { error += chunk.toString('utf8'); });
        child.on('error', reject);
        child.on('close', (code) => (code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(error))));
      } catch (failure) {
        reject(failure);
      }
    })();
  });
}

export async function waveform(file: string, buckets: number): Promise<number[]> {
  try {
    const buffer = await decode(file);
    const samples = new Int16Array(buffer.buffer, buffer.byteOffset, Math.floor(buffer.length / 2));
    return peaks(samples, buckets);
  } catch {
    return [];
  }
}

export async function cachedWaveform(file: string, cache: string, buckets: number): Promise<number[]> {
  try {
    return JSON.parse(await readFile(cache, 'utf8')) as number[];
  } catch {
    const result = await waveform(file, buckets);
    try {
      await mkdir(dirname(cache), { recursive: true });
      const temporary = `${cache}.part-${process.pid}`;
      await writeFile(temporary, JSON.stringify(result), 'utf8');
      await rename(temporary, cache);
    } catch {
      // A cache that cannot be written only costs a second decode.
    }
    return result;
  }
}
