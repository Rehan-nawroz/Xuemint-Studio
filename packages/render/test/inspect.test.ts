import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inspectFilm, resolveFfmpeg, type FfmpegPaths } from '../src/index.js';

function run(bin: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { maxBuffer: 32 << 20 }, (error, _stdout, stderr) => {
      if (error) reject(new Error(`${bin} failed: ${stderr}`));
      else resolve();
    });
  });
}

let paths: FfmpegPaths;
let dir: string;

/** A clean sine can be loud without an inter-sample overshoot; a square wave stresses the ceiling. */
function clip(name: string, expression: string): string {
  return [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=black:s=64x36:r=10:d=2',
    '-f', 'lavfi', '-i', `aevalsrc='${expression}':s=48000:d=2`,
    '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k',
    join(dir, name),
  ];
}

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-inspect-'));
  await run(paths.ffmpeg, clip('loud-clean.mp4', '0.8*sin(2*PI*440*t)'));
  await run(paths.ffmpeg, clip('quiet.mp4', '0.01*sin(2*PI*440*t)'));
  await run(paths.ffmpeg, clip('peak-violation.mp4', '1.4*sgn(sin(2*PI*440*t))'));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('film inspection headroom', () => {
  it('reports headroomOk true for a loud but peak-safe master and does not hide loudness warnings', async () => {
    const loud = await inspectFilm({ file: join(dir, 'loud-clean.mp4') });
    expect(loud.audio.integratedLufs).not.toBeNull();
    expect(loud.audio.integratedLufs!).toBeGreaterThan(-8);
    expect(loud.audio.truePeakDbtp).not.toBeNull();
    expect(loud.audio.truePeakDbtp!).toBeLessThanOrEqual(-0.5);
    expect(loud.audio.headroomOk).toBe(true);
    expect(loud.warnings.some((warning) => /true peak/i.test(warning))).toBe(false);
    expect(loud.warnings.some((warning) => /too quiet/i.test(warning))).toBe(false);

    const quiet = await inspectFilm({ file: join(dir, 'quiet.mp4') });
    expect(quiet.audio.headroomOk).toBe(true);
    expect(quiet.warnings.some((warning) => /too quiet/i.test(warning))).toBe(true);
  }, 60_000);

  it('reports headroomOk false with a peak warning for a true-peak violation', async () => {
    const hot = await inspectFilm({ file: join(dir, 'peak-violation.mp4') });
    expect(hot.audio.truePeakDbtp).not.toBeNull();
    expect(hot.audio.truePeakDbtp!).toBeGreaterThan(-0.5);
    expect(hot.audio.headroomOk).toBe(false);
    expect(hot.warnings.some((warning) => /true peak/i.test(warning))).toBe(true);
  }, 60_000);
});
