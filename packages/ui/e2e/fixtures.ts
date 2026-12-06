import { existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const TONE = fileURLToPath(new URL('./fixtures/tone.mp4', import.meta.url));
export const TONE_AUDIO = fileURLToPath(new URL('./fixtures/tone.m4a', import.meta.url));
export const MISSING = fileURLToPath(new URL('./fixtures/.missing', import.meta.url));
export const baseUrlWithToken = 'http://127.0.0.1:4173/?token=e2e-token';

function run(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.once('error', reject);
    child.once('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || `ffmpeg exited with ${String(code)}`));
    });
  });
}

/** Generate the two-second clip once so every run uses the same fixture. */
export default async function globalSetup(): Promise<void> {
  await mkdir(dirname(TONE), { recursive: true });
  try {
    const ffmpeg = process.env.XUEMINT_FFMPEG ?? 'ffmpeg';
    await run(ffmpeg, ['-version']);
    if (!existsSync(TONE)) {
      await run(ffmpeg, [
        '-y',
        '-f', 'lavfi', '-i', 'color=c=#224466:s=320x180:d=2:r=30',
        '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
        '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
        '-movflags', '+faststart', TONE,
      ]);
    }
    if (!existsSync(TONE_AUDIO)) {
      await run(ffmpeg, ['-y', '-i', TONE, '-vn', '-c:a', 'aac', TONE_AUDIO]);
    }
    await rm(MISSING, { force: true });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    await writeFile(MISSING, `The end-to-end suite needs ffmpeg to build its tone clip: ${reason}\n`);
  }
}
