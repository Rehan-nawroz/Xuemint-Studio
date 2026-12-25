import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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

/* A 64 x 36 test card with fine vertical stripes on the left (alternating blue/yellow every 2 px)
   and on the right alternating red/white every 2 px, so blurring or pixelating a region visibly
   changes its pixels while flat colours would not. */
function stripesPpm(): Buffer {
  const header = Buffer.from('P6\n64 36\n255\n', 'ascii');
  const pixels = Buffer.alloc(64 * 36 * 3);
  for (let y = 0; y < 36; y += 1) {
    for (let x = 0; x < 64; x += 1) {
      const index = (y * 64 + x) * 3;
      const stripe = Math.floor(x / 2) % 2 === 0;
      if (x < 32) {
        if (stripe) pixels[index + 2] = 255;
        else {
          pixels[index] = 255;
          pixels[index + 1] = 255;
        }
      } else if (stripe) pixels[index] = 255;
      else {
        pixels[index] = 255;
        pixels[index + 1] = 255;
        pixels[index + 2] = 255;
      }
    }
  }
  return Buffer.concat([header, pixels]);
}

function projectWith(clip: Record<string, unknown>): Project {
  return parseProject({
    schemaVersion: 3,
    id: 'prj_mask0001',
    name: 'Masks',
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

async function rawFrame(ffmpeg: string, file: string): Promise<Buffer> {
  const { stdout } = await run(ffmpeg, [
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    file,
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgb24',
    'pipe:1',
  ]);
  return stdout;
}

type Box = { x: number; y: number; w: number; h: number };

/* Compare two 64 x 36 RGB frames: count pixels clearly changed (beyond the ±2 rounding of the
   RGBA round-trip and the ±8 of the final 4:2:0 composite) inside `box` (pixel bounds) and
   outside it. The two-pixel band around the region is excluded because the final overlay
   composites in 4:2:0, so chroma from a sharp mask edge bleeds one or two pixels out. */
function diffFrames(a: Buffer, b: Buffer, box: Box, threshold = 4): { inside: number; outside: number; insideMax: number } {
  let inside = 0;
  let outside = 0;
  let insideMax = 0;
  for (let y = 0; y < 36; y += 1) {
    for (let x = 0; x < 64; x += 1) {
      const i = (y * 64 + x) * 3;
      const d = Math.max(Math.abs(a[i]! - b[i]!), Math.abs(a[i + 1]! - b[i + 1]!), Math.abs(a[i + 2]! - b[i + 2]!));
      const inBox = x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h;
      if (inBox) {
        if (d > threshold) inside += 1;
        insideMax = Math.max(insideMax, d);
        continue;
      }
      const distX = x < box.x ? box.x - x : x >= box.x + box.w ? x - (box.x + box.w - 1) : 0;
      const distY = y < box.y ? box.y - y : y >= box.y + box.h ? y - (box.y + box.h - 1) : 0;
      if (Math.max(distX, distY) > 2 && d > 8) outside += 1;
    }
  }
  return { inside, outside, insideMax };
}

async function pixelAt(ffmpeg: string, file: string, x: number, y: number): Promise<[number, number, number]> {
  const frame = await rawFrame(ffmpeg, file);
  const i = (y * 64 + x) * 3;
  return [frame[i]!, frame[i + 1]!, frame[i + 2]!];
}

function expectNear(actual: [number, number, number], expected: [number, number, number], tolerance = 4): void {
  actual.forEach((value, index) => expect(Math.abs(value - expected[index]!)).toBeLessThanOrEqual(tolerance));
}

let paths: FfmpegPaths;
let dir: string;

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-masks-'));
  await mkdir(join(dir, 'assets'), { recursive: true });
  await writeFile(join(dir, 'assets', 'patch.ppm'), stripesPpm());
});

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

it('paints an exact solid colour inside a mask region and leaves every outside pixel untouched', async () => {
  /* Region x 0.75..1.0, y 0.75..1.0 of 64 x 36 = columns 48..63, rows 27..35. */
  const baseline = await exportStill(projectWith({}), {
    projectDir: dir,
    at: 0.5,
    outPath: join(dir, 'baseline.png'),
  });
  const still = await exportStill(
    projectWith({ masks: [{ x: 0.75, y: 0.75, width: 0.25, height: 0.25, mode: 'paint', color: '#112233' }] }),
    { projectDir: dir, at: 0.5, outPath: join(dir, 'paint.png') },
  );
  const before = await rawFrame(paths.ffmpeg, baseline.outPath);
  const after = await rawFrame(paths.ffmpeg, still.outPath);
  const diff = diffFrames(before, after, { x: 48, y: 27, w: 16, h: 9 });
  expect(diff.outside).toBe(0);
  expect(diff.inside).toBeGreaterThan(100);
  /* Interior pixels of the region are the requested paint colour (within the overlay's ±2 rounding;
     the 16 x 9 px region's outer two pixels take the final 4:2:0 chroma blend with the stripes). */
  for (const [x, y] of [
    [52, 30],
    [56, 32],
    [58, 31],
    [60, 33],
  ] as const) {
    expectNear(await pixelAt(paths.ffmpeg, still.outPath, x, y), [0x11, 0x22, 0x33]);
  }
}, 60_000);

it('blurs a mask region, flattening the stripes inside only', async () => {
  const baseline = await exportStill(projectWith({}), {
    projectDir: dir,
    at: 0.5,
    outPath: join(dir, 'blur-base.png'),
  });
  const still = await exportStill(
    projectWith({ masks: [{ x: 0.125, y: 0.25, width: 0.375, height: 0.5, mode: 'blur', strength: 100 }] }),
    { projectDir: dir, at: 0.5, outPath: join(dir, 'blur.png') },
  );
  const before = await rawFrame(paths.ffmpeg, baseline.outPath);
  const after = await rawFrame(paths.ffmpeg, still.outPath);
  /* Region columns 8..31, rows 9..26. */
  const diff = diffFrames(before, after, { x: 8, y: 9, w: 24, h: 18 });
  expect(diff.outside).toBe(0);
  expect(diff.inside).toBeGreaterThan(200);
  /* The blur mixes blue and yellow stripes into intermediate colours: the blue channel at a
     former pure-blue pixel drops and the red/green channels rise. */
  const mid = await pixelAt(paths.ffmpeg, still.outPath, 12, 18);
  const base = await pixelAt(paths.ffmpeg, baseline.outPath, 12, 18);
  expect(base[0]).toBeLessThan(10);
  expect(base[2]).toBeGreaterThan(245);
  expect(mid[0]).toBeGreaterThan(40);
  expect(mid[1]).toBeGreaterThan(40);
  expect(mid[2]).toBeLessThan(230);
}, 60_000);

it('pixelates a mask region into blocks and keeps the outside intact', async () => {
  const baseline = await exportStill(projectWith({}), {
    projectDir: dir,
    at: 0.5,
    outPath: join(dir, 'pix-base.png'),
  });
  /* strength 100 at 64 wide -> 5.93 px -> 6 px blocks. */
  const still = await exportStill(
    projectWith({ masks: [{ x: 0.5, y: 0.25, width: 0.375, height: 0.5, mode: 'pixelate', strength: 100 }] }),
    { projectDir: dir, at: 0.5, outPath: join(dir, 'pix.png') },
  );
  const before = await rawFrame(paths.ffmpeg, baseline.outPath);
  const after = await rawFrame(paths.ffmpeg, still.outPath);
  /* Region columns 32..55, rows 9..26. */
  const diff = diffFrames(before, after, { x: 32, y: 9, w: 24, h: 18 });
  expect(diff.outside).toBe(0);
  expect(diff.inside).toBeGreaterThan(100);
  /* Pixels inside each 6 px block share one colour: compare two x positions in the same block. */
  const a = await pixelAt(paths.ffmpeg, still.outPath, 32, 12);
  const b = await pixelAt(paths.ffmpeg, still.outPath, 36, 12);
  expect(Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])).toBeLessThan(20);
}, 60_000);

it('keeps masks above invert and under the frame bars', async () => {
  const still = await exportStill(
    projectWith({
      invert: 1,
      masks: [{ x: 0.25, y: 0.25, width: 0.5, height: 0.5, mode: 'paint', color: '#ff0000' }],
      bars: { top: 0.25, right: 0, bottom: 0, left: 0, color: '#ffffff' },
    }),
    { projectDir: dir, at: 0.5, outPath: join(dir, 'layered.png') },
  );
  /* The painted red stays red (an invert above the mask would make it cyan). */
  expectNear(await pixelAt(paths.ffmpeg, still.outPath, 32, 14), [255, 0, 0]);
  /* The white top bar sits above both the mask and the invert. */
  expectNear(await pixelAt(paths.ffmpeg, still.outPath, 5, 2), [255, 255, 255]);
  /* Outside the mask and under the bar, blue stripes invert to yellow and white stripes to black. */
  const left = await pixelAt(paths.ffmpeg, still.outPath, 1, 30);
  expect(left[0]).toBeGreaterThan(240);
  expect(left[1]).toBeGreaterThan(240);
  expect(left[2]).toBeLessThan(10);
}, 60_000);
