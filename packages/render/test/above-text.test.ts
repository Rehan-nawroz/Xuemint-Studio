import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { exportStill, resolveFfmpeg, type FfmpegPaths } from '../src/index.js';

function run(bin: string, args: string[]): Promise<{ stdout: Buffer; stderr: Buffer }> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 32 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve({ stdout, stderr });
    });
  });
}

/* A 320 x 180 solid red image: a full-canvas overlay that hides anything under it. */
function redPpm(): Buffer {
  const header = Buffer.from('P6\n320 180\n255\n', 'ascii');
  const pixels = Buffer.alloc(320 * 180 * 3);
  for (let i = 0; i < 320 * 180; i += 1) {
    pixels[i * 3] = 255;
    pixels[i * 3 + 1] = 0;
    pixels[i * 3 + 2] = 0;
  }
  return Buffer.concat([header, pixels]);
}

function projectWith(aboveText: boolean): Project {
  return parseProject({
    schemaVersion: 3,
    id: 'prj_above01',
    name: 'Above text',
    width: 320,
    height: 180,
    fps: 10,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [{ id: 'ast_red', kind: 'image', path: 'assets/red.ppm', duration: null, width: 320, height: 180 }],
    tracks: [
      {
        id: 'trk_v2',
        kind: 'video',
        clips: [{ id: 'clp_red', assetId: 'ast_red', start: 0, duration: 1, in: 0, aboveText }],
      },
      {
        id: 'trk_c1',
        kind: 'caption',
        clips: [
          {
            id: 'clp_txt',
            assetId: null,
            start: 0,
            duration: 1,
            in: 0,
            text: { value: 'TEXT', align: 'center', fontSize: 96, bold: true, color: '#FFFFFF', outlineWidth: 0 },
          },
        ],
      },
    ],
  });
}

async function countPixels(
  ffmpeg: string,
  file: string,
): Promise<{ white: number; red: number; total: number }> {
  const { stdout } = await run(ffmpeg, [
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    file,
    '-vf',
    'format=rgb24',
    '-frames:v',
    '1',
    '-f',
    'rawvideo',
    'pipe:1',
  ]);
  const total = stdout.length / 3;
  let white = 0;
  let red = 0;
  for (let i = 0; i < total; i += 1) {
    const r = stdout[i * 3]!;
    const g = stdout[i * 3 + 1]!;
    const b = stdout[i * 3 + 2]!;
    if (r > 200 && g > 200 && b > 200) white += 1;
    if (r > 200 && g < 60 && b < 60) red += 1;
  }
  return { white, red, total };
}

let paths: FfmpegPaths;
let dir: string;

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-above-text-'));
  await mkdir(join(dir, 'assets'), { recursive: true });
  await writeFile(join(dir, 'assets', 'red.ppm'), redPpm());
});

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

it('draws captions over an ordinary picture layer, and hides them when the layer is marked aboveText', async () => {
  const under = await exportStill(projectWith(false), {
    projectDir: dir,
    at: 0.5,
    outPath: join(dir, 'under.png'),
  });
  const underPixels = await countPixels(paths.ffmpeg, under.outPath);
  expect(underPixels.total).toBe(320 * 180);
  expect(underPixels.white).toBeGreaterThan(100);
  expect(underPixels.red).toBeGreaterThan(20_000);

  const over = await exportStill(projectWith(true), {
    projectDir: dir,
    at: 0.5,
    outPath: join(dir, 'over.png'),
  });
  const overPixels = await countPixels(paths.ffmpeg, over.outPath);
  expect(overPixels.total).toBe(320 * 180);
  expect(overPixels.white).toBe(0);
  expect(overPixels.red).toBeGreaterThan(20_000);
}, 60_000);
