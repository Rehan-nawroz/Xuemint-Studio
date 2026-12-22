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
    id: 'prj_select1',
    name: 'Selective',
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
  const { stdout } = await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', file, '-vf', `crop=1:1:${x}:${y},format=rgb24`, '-frames:v', '1', '-f', 'rawvideo', 'pipe:1']);
  return [stdout[0]!, stdout[1]!, stdout[2]!];
}

let paths: FfmpegPaths;
let dir: string;

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-selective-'));
  await mkdir(join(dir, 'assets'), { recursive: true });
  await writeFile(join(dir, 'assets', 'patch.ppm'), patchPpm());
});

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

it('keys the blue half green through the real ffmpeg geq while the red half stays red', async () => {
  const key = { target: '#0000ff', tolerance: 0.3, softness: 0.25, hue: -120, saturation: 0.2, amount: 1, region: null };
  const still = await exportStill(projectWith({ selective: key }), { projectDir: dir, at: 0.5, outPath: join(dir, 'keyed.png') });
  const blue = await pixelAt(paths.ffmpeg, still.outPath, 10, 18);
  const red = await pixelAt(paths.ffmpeg, still.outPath, 54, 18);
  expect(blue[0]).toBeLessThan(30);
  expect(blue[1]).toBeGreaterThan(70);
  expect(blue[2]).toBeLessThan(40);
  expect(red[0]).toBeGreaterThan(200);
  expect(red[1]).toBeLessThan(40);
  expect(red[2]).toBeLessThan(40);
}, 60_000);

it('leaves blue outside a region untouched', async () => {
  const key = {
    target: '#0000ff',
    tolerance: 0.3,
    softness: 0.25,
    hue: -120,
    saturation: 0.2,
    amount: 1,
    /* Covers only the right (red) half, so the blue half must stay blue. */
    region: { x: 0.75, y: 0.5, width: 0.4, height: 1, shape: 'ellipse', feather: 0.1 },
  };
  const still = await exportStill(projectWith({ selective: key }), { projectDir: dir, at: 0.5, outPath: join(dir, 'region.png') });
  const blue = await pixelAt(paths.ffmpeg, still.outPath, 10, 18);
  expect(blue[0]).toBeLessThan(30);
  expect(blue[1]).toBeLessThan(30);
  expect(blue[2]).toBeGreaterThan(200);
}, 60_000);

it('inverts through the real ffmpeg lutrgb after the key', async () => {
  const key = { target: '#0000ff', tolerance: 0.3, softness: 0.25, hue: -120, saturation: 0.2, amount: 1, region: null };
  const still = await exportStill(projectWith({ selective: key, invert: 1 }), {
    projectDir: dir,
    at: 0.5,
    outPath: join(dir, 'inverted.png'),
  });
  /* Blue keyed to green (~0,104,0) then inverted becomes magenta (~255,151,255). */
  const left = await pixelAt(paths.ffmpeg, still.outPath, 10, 18);
  const right = await pixelAt(paths.ffmpeg, still.outPath, 54, 18);
  expect(left[0]).toBeGreaterThan(230);
  expect(left[1]).toBeGreaterThan(120);
  expect(left[1]).toBeLessThan(185);
  expect(left[2]).toBeGreaterThan(230);
  /* Pure red inverts to cyan. */
  expect(right[0]).toBeLessThan(30);
  expect(right[1]).toBeGreaterThan(230);
  expect(right[2]).toBeGreaterThan(230);
}, 60_000);
