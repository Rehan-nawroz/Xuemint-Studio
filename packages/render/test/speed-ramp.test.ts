import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, speedSourceSpan, type Keyframe, type Project } from '@xuemint/schema';
import { exportStill, resolveFfmpeg, type FfmpegPaths } from '../src/index.js';

function run(bin: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 64 << 20 }, (error, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve();
    });
  });
}

async function row(file: string, y: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-frames:v', '1', '-vf', `format=rgb24,crop=640:1:0:${y}`, '-f', 'rawvideo', 'pipe:1'], { encoding: 'buffer', maxBuffer: 1 << 20 }, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout);
    });
  });
}

function brightSpan(buffer: Buffer): { first: number; last: number } {
  let first = -1;
  let last = -1;
  for (let x = 0; x < 640; x += 1) {
    if (buffer[x * 3]! > 128) {
      if (first < 0) first = x;
      last = x;
    }
  }
  return { first, last };
}

let paths: FfmpegPaths;
let dir: string;

const CURVE: [number, number, number, number] = [0.42, 0, 0.58, 1];

function rampClip(keys: Keyframe[]): Project {
  return parseProject({
    schemaVersion: 1,
    id: 'prj_ramp',
    name: 'Ramp',
    width: 640,
    height: 360,
    fps: 30,
    background: '#000000',
    revision: 1,
    updatedAt: '2026-12-28T00:00:00.000Z',
    assets: [{ id: 'ast_bar', kind: 'video', path: 'assets/ast_bar.mp4', duration: 4, width: 640, height: 360, hasAudio: false }],
    tracks: [
      {
        id: 'trk_v',
        kind: 'video',
        clips: [{ id: 'clp_bar', assetId: 'ast_bar', start: 0, duration: 2, in: 0, speed: 1, keyframes: { speed: keys } }],
      },
    ],
  });
}

/** The bar's left edge at source time s: it slides at 500 px/s and wraps every 560 px. */
function barAt(sourceTime: number): number {
  return (((sourceTime * 500) % 560) + 560) % 560;
}

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-ramp-'));
  await mkdir(join(dir, 'assets'), { recursive: true });
  await run(paths.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=black:s=640x360:r=30:d=4',
    '-f', 'lavfi', '-i', 'color=c=white:s=80x160:r=30:d=4',
    '-filter_complex', "[0][1]overlay=x='mod(t*500,560)':y=100:shortest=1,format=yuv420p",
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '12', join(dir, 'assets', 'ast_bar.mp4'),
  ]);
});

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('bezier speed ramps', () => {
  it('lands on the source frame the eased ramp integrates to', async () => {
    const keys: Keyframe[] = [
      { at: 0, value: 1, ease: 'linear' },
      { at: 2, value: 4, ease: 'linear', bezier: CURVE },
    ];
    const project = rampClip(keys);
    for (const at of [0.5, 1.0, 1.5]) {
      const still = await exportStill(project, { projectDir: dir, at, outPath: join(dir, `bezier-${at}.png`) });
      const span = brightSpan(await row(still.outPath, 180));
      const expected = barAt(speedSourceSpan(1, keys, 0, at));
      /* The source frame is quantised to 30 fps: at 500 px/s one frame is 16.7 px. */
      expect(Math.abs(span.first - expected)).toBeLessThanOrEqual(17);
    }
  });

  it('differs from the linear ramp at the same key values', async () => {
    const bezierKeys: Keyframe[] = [
      { at: 0, value: 1, ease: 'linear' },
      { at: 2, value: 4, ease: 'linear', bezier: CURVE },
    ];
    const linearKeys: Keyframe[] = [
      { at: 0, value: 1, ease: 'linear' },
      { at: 2, value: 4, ease: 'linear' },
    ];
    const bezier = await exportStill(rampClip(bezierKeys), { projectDir: dir, at: 0.5, outPath: join(dir, 'cmp-bezier.png') });
    const linear = await exportStill(rampClip(linearKeys), { projectDir: dir, at: 0.5, outPath: join(dir, 'cmp-linear.png') });
    const bezierSpan = brightSpan(await row(bezier.outPath, 180));
    const linearSpan = brightSpan(await row(linear.outPath, 180));
    expect(Math.abs(bezierSpan.first - barAt(speedSourceSpan(1, bezierKeys, 0, 0.5)))).toBeLessThanOrEqual(17);
    expect(Math.abs(linearSpan.first - barAt(speedSourceSpan(1, linearKeys, 0, 0.5)))).toBeLessThanOrEqual(17);
    expect(Math.abs(bezierSpan.first - linearSpan.first)).toBeGreaterThan(20);
  });
});
