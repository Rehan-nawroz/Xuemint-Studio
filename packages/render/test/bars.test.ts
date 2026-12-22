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

/* A 64 x 36 test card: left half pure blue, right half pure red. */
function patchPpm(): Buffer {
  const header = Buffer.from('P6\n64 36\n255\n', 'ascii');
  const pixels = Buffer.alloc(64 * 36 * 3);
  for (let y = 0; y < 36; y += 1) {
    for (let x = 0; x < 64; x += 1) {
      const index = (y * 64 + x) * 3;
      if (x < 32) pixels[index + 2] = 255;
      else pixels[index] = 255;
    }
  }
  return Buffer.concat([header, pixels]);
}

function projectWith(clip: Record<string, unknown>): Project {
  return parseProject({
    schemaVersion: 3,
    id: 'prj_bars001',
    name: 'Bars',
    width: 64,
    height: 36,
    fps: 10,
    background: '#0F1F1B',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [{ id: 'ast_p', kind: 'image', path: 'assets/patch.ppm', duration: null, width: 64, height: 36 }],
    tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_p', assetId: 'ast_p', start: 0, duration: 1, in: 0, ...clip }] }],
  });
}

async function pixelAt(ffmpeg: string, file: string, x: number, y: number): Promise<[number, number, number]> {
  const { stdout } = await run(ffmpeg, [
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    file,
    '-vf',
    `crop=1:1:${x}:${y},format=rgb24`,
    '-frames:v',
    '1',
    '-f',
    'rawvideo',
    'pipe:1',
  ]);
  return [stdout[0]!, stdout[1]!, stdout[2]!];
}

let paths: FfmpegPaths;
let dir: string;

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-bars-'));
  await mkdir(join(dir, 'assets'), { recursive: true });
  await writeFile(join(dir, 'assets', 'patch.ppm'), patchPpm());
});

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

it('draws exact white letterbox bars through the real ffmpeg drawbox and keeps the picture untouched', async () => {
  const bars = { top: 0.2, right: 0, bottom: 0.2, left: 0, color: '#ffffff' };
  const still = await exportStill(projectWith({ bars }), { projectDir: dir, at: 0.5, outPath: join(dir, 'letterbox.png') });
  /* Rows 0..6 and 29..35 are bars; rows 8..27 show the blue|red picture. */
  expect(await pixelAt(paths.ffmpeg, still.outPath, 10, 2)).toEqual([255, 255, 255]);
  expect(await pixelAt(paths.ffmpeg, still.outPath, 54, 2)).toEqual([255, 255, 255]);
  expect(await pixelAt(paths.ffmpeg, still.outPath, 10, 33)).toEqual([255, 255, 255]);
  const blue = await pixelAt(paths.ffmpeg, still.outPath, 10, 18);
  const red = await pixelAt(paths.ffmpeg, still.outPath, 54, 18);
  expect(blue[2]).toBeGreaterThan(240);
  expect(blue[0]).toBeLessThan(10);
  expect(red[0]).toBeGreaterThan(240);
  expect(red[2]).toBeLessThan(10);
}, 60_000);

it('draws black pillarbox bars on the left and right and a coloured edge on one side', async () => {
  const still = await exportStill(
    projectWith({ bars: { top: 0, right: 0.2, bottom: 0, left: 0.2, color: '#000000' } }),
    { projectDir: dir, at: 0.5, outPath: join(dir, 'pillarbox.png') },
  );
  /* Columns 0..12 and 51..63 are bars; columns 16..47 show the picture. */
  expect(await pixelAt(paths.ffmpeg, still.outPath, 3, 18)).toEqual([0, 0, 0]);
  expect(await pixelAt(paths.ffmpeg, still.outPath, 60, 18)).toEqual([0, 0, 0]);
  expect((await pixelAt(paths.ffmpeg, still.outPath, 16, 18))[2]).toBeGreaterThan(240);
  expect((await pixelAt(paths.ffmpeg, still.outPath, 46, 18))[0]).toBeGreaterThan(240);

  const coloured = await exportStill(
    projectWith({ bars: { top: 0.2, right: 0, bottom: 0, left: 0, color: '#336699' } }),
    { projectDir: dir, at: 0.5, outPath: join(dir, 'coloured.png') },
  );
  const top = await pixelAt(paths.ffmpeg, coloured.outPath, 10, 2);
  expect(top[0]).toBeGreaterThanOrEqual(48);
  expect(top[0]).toBeLessThanOrEqual(56);
  expect(top[1]).toBeGreaterThanOrEqual(98);
  expect(top[1]).toBeLessThanOrEqual(106);
  expect(top[2]).toBeGreaterThanOrEqual(150);
  expect(top[2]).toBeLessThanOrEqual(158);
}, 60_000);

it('keeps bars above an invert so the framed picture inverts underneath them', async () => {
  const bars = { top: 0.2, right: 0, bottom: 0.2, left: 0, color: '#ffffff' };
  const still = await exportStill(projectWith({ bars, invert: 1 }), {
    projectDir: dir,
    at: 0.5,
    outPath: join(dir, 'bars-invert.png'),
  });
  /* White bars stay white (an invert after them would make them black). */
  expect(await pixelAt(paths.ffmpeg, still.outPath, 10, 2)).toEqual([255, 255, 255]);
  expect(await pixelAt(paths.ffmpeg, still.outPath, 54, 2)).toEqual([255, 255, 255]);
  /* Pure blue inverts to yellow (255,255,0); pure red inverts to cyan (0,255,255). */
  const left = await pixelAt(paths.ffmpeg, still.outPath, 10, 18);
  const right = await pixelAt(paths.ffmpeg, still.outPath, 54, 18);
  expect(left[0]).toBeGreaterThan(240);
  expect(left[1]).toBeGreaterThan(240);
  expect(left[2]).toBeLessThan(10);
  expect(right[0]).toBeLessThan(10);
  expect(right[1]).toBeGreaterThan(240);
  expect(right[2]).toBeGreaterThan(240);
}, 60_000);
