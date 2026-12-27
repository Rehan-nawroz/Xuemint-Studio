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

/* A 64 x 36 test card with fine vertical stripes on the left (alternating blue/yellow every 2 px)
   and on the right alternating red/white every 2 px, so blurring a region visibly changes its
   pixels while flat colours would not. */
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
    id: 'prj_roto0001',
    name: 'Roto',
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

const rectPoints = (x0: number, y0: number, x1: number, y1: number) => [
  { x: x0, y: y0 },
  { x: x1, y: y1 },
];

const BG: [number, number, number] = [15, 31, 27];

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
   outside it. The two-pixel band around the box is excluded because the final composite happens
   in 4:2:0, so chroma from a sharp mask edge bleeds one or two pixels out. */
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

function expectNear(actual: [number, number, number], expected: [number, number, number], tolerance = 6): void {
  actual.forEach((value, index) => expect(Math.abs(value - expected[index]!)).toBeLessThanOrEqual(tolerance));
}

let paths: FfmpegPaths;
let dir: string;
let baselinePng: string;

async function still(name: string, clip: Record<string, unknown>, at = 0.5): Promise<string> {
  const result = await exportStill(projectWith(clip), { projectDir: dir, at, outPath: join(dir, name) });
  return result.outPath;
}

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-roto-'));
  await mkdir(join(dir, 'assets'), { recursive: true });
  await writeFile(join(dir, 'assets', 'patch.ppm'), stripesPpm());
  const base = await exportStill(projectWith({}), { projectDir: dir, at: 0.5, outPath: join(dir, 'baseline.png') });
  baselinePng = base.outPath;
});

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

it('paints an exact solid colour inside a rect shape and leaves the rest untouched', async () => {
  /* Rect x 0.25..0.75, y 0.25..0.75 = columns 16..47, rows 9..26. */
  const out = await still('paint.png', {
    mask: [{ shape: 'rect', points: rectPoints(0.25, 0.25, 0.75, 0.75), feather: 0, mode: 'paint', color: '#112233' }],
  });
  const before = await rawFrame(paths.ffmpeg, baselinePng);
  const after = await rawFrame(paths.ffmpeg, out);
  const diff = diffFrames(before, after, { x: 16, y: 9, w: 32, h: 18 });
  expect(diff.outside).toBe(0);
  expect(diff.inside).toBeGreaterThan(300);
  expectNear(await pixelAt(paths.ffmpeg, out, 32, 18), [0x11, 0x22, 0x33]);
  expectNear(await pixelAt(paths.ffmpeg, out, 20, 12), [0x11, 0x22, 0x33]);
  /* An outside pixel keeps its striped colour. */
  const outside = await pixelAt(paths.ffmpeg, out, 4, 18);
  const outsideBase = await pixelAt(paths.ffmpeg, baselinePng, 4, 18);
  expectNear(outside, outsideBase, 4);
}, 60_000);

it('hides the covered region to the background and shows only the covered region', async () => {
  const hidden = await still('hide.png', {
    mask: [{ shape: 'rect', points: rectPoints(0.25, 0.25, 0.75, 0.75), feather: 0, mode: 'hide', opacity: 1 }],
  });
  expectNear(await pixelAt(paths.ffmpeg, hidden, 32, 18), BG);
  expectNear(await pixelAt(paths.ffmpeg, hidden, 20, 12), BG);
  const hiddenBefore = await pixelAt(paths.ffmpeg, baselinePng, 4, 18);
  expectNear(await pixelAt(paths.ffmpeg, hidden, 4, 18), hiddenBefore, 4);

  const shown = await still('show.png', {
    mask: [{ shape: 'rect', points: rectPoints(0.25, 0.25, 0.75, 0.75), feather: 0, mode: 'show', opacity: 1 }],
  });
  /* Inside the shape the picture survives; outside fades to the canvas background. */
  expectNear(await pixelAt(paths.ffmpeg, shown, 32, 18), await pixelAt(paths.ffmpeg, baselinePng, 32, 18), 4);
  expectNear(await pixelAt(paths.ffmpeg, shown, 4, 18), BG);
  expectNear(await pixelAt(paths.ffmpeg, shown, 60, 30), BG);
}, 60_000);

it('inverts a mask to keep the shape and hide the outside', async () => {
  const out = await still('invert.png', {
    mask: [{ shape: 'rect', points: rectPoints(0.25, 0.25, 0.75, 0.75), feather: 0, mode: 'hide', invert: true }],
  });
  expectNear(await pixelAt(paths.ffmpeg, out, 32, 18), await pixelAt(paths.ffmpeg, baselinePng, 32, 18), 4);
  expectNear(await pixelAt(paths.ffmpeg, out, 32, 4), BG);
  expectNear(await pixelAt(paths.ffmpeg, out, 4, 30), BG);
}, 60_000);

it('supports ellipse shapes', async () => {
  const out = await still('ellipse.png', {
    mask: [
      {
        shape: 'ellipse',
        points: rectPoints(0.25, 0, 0.75, 1),
        feather: 0,
        mode: 'paint',
        color: '#ff8800',
      },
    ],
  });
  /* Centre of the 32 x 36 ellipse (centre 32,18, rx 16, ry 18); (20,10) is inside, (17,2) is in
     the bounding box corner but outside the ellipse. */
  expectNear(await pixelAt(paths.ffmpeg, out, 32, 18), [255, 136, 0]);
  expectNear(await pixelAt(paths.ffmpeg, out, 20, 10), [255, 136, 0]);
  expectNear(await pixelAt(paths.ffmpeg, out, 17, 2), await pixelAt(paths.ffmpeg, baselinePng, 17, 2), 4);
}, 60_000);

it('supports polygon shapes with the even-odd crossing rule', async () => {
  const out = await still('polygon.png', {
    mask: [
      {
        shape: 'polygon',
        points: [
          { x: 0.25, y: 0.25 },
          { x: 0.75, y: 0.25 },
          { x: 0.5, y: 0.75 },
        ],
        feather: 0,
        mode: 'paint',
        color: '#00cc44',
      },
    ],
  });
  /* Triangle vertices in pixels: (16,9), (48,9), (32,27). */
  expectNear(await pixelAt(paths.ffmpeg, out, 32, 16), [0, 204, 68]);
  expectNear(await pixelAt(paths.ffmpeg, out, 32, 24), [0, 204, 68]);
  /* Points inside the bounding box but outside the triangle keep the picture. */
  expectNear(await pixelAt(paths.ffmpeg, out, 20, 24), await pixelAt(paths.ffmpeg, baselinePng, 20, 24), 4);
  expectNear(await pixelAt(paths.ffmpeg, out, 40, 24), await pixelAt(paths.ffmpeg, baselinePng, 40, 24), 4);
  expectNear(await pixelAt(paths.ffmpeg, out, 24, 26), await pixelAt(paths.ffmpeg, baselinePng, 24, 26), 4);
}, 60_000);

it('feathers shape edges softly and blends by opacity', async () => {
  /* Hide a rect from x 16..48 with a feather of 0.25 (fp = 9 px). Pixel column 15 is 1 px outside
     the left edge: with a hard edge it is untouched, while the soft edge gives it partial
     coverage so the yellow stripe (255,255,0) blends toward the background. */
  const hard = await still('hard.png', {
    mask: [{ shape: 'rect', points: rectPoints(0.25, 0.25, 0.75, 0.75), feather: 0, mode: 'hide' }],
  });
  const soft = await still('soft.png', {
    mask: [{ shape: 'rect', points: rectPoints(0.25, 0.25, 0.75, 0.75), feather: 0.25, mode: 'hide' }],
  });
  expectNear(await pixelAt(paths.ffmpeg, hard, 15, 18), await pixelAt(paths.ffmpeg, baselinePng, 15, 18), 4);
  const blended = await pixelAt(paths.ffmpeg, soft, 15, 18);
  expect(blended[0]).toBeGreaterThan(80);
  expect(blended[0]).toBeLessThan(240);
  expect(blended[1]).toBeGreaterThan(80);
  expect(blended[2]).toBeLessThan(120);
  /* Deep inside the shape the soft edge still reaches full coverage. */
  expectNear(await pixelAt(paths.ffmpeg, soft, 32, 18), BG);
  /* Half opacity leaves the picture half mixed with the background inside the shape. */
  const half = await still('half.png', {
    mask: [{ shape: 'rect', points: rectPoints(0.25, 0.25, 0.75, 0.75), feather: 0, mode: 'hide', opacity: 0.5 }],
  });
  const mid = await pixelAt(paths.ffmpeg, half, 20, 12);
  const base = await pixelAt(paths.ffmpeg, baselinePng, 20, 12);
  expect(Math.abs(mid[0] - (base[0]! + BG[0]) / 2)).toBeLessThan(30);
  expect(Math.abs(mid[2] - (base[2]! + BG[2]) / 2)).toBeLessThan(30);
}, 60_000);

it('blurs inside a shape only and skips shapes with zero opacity', async () => {
  /* Blur the left stripe block: x 0.125..0.375, y 0.25..0.75 (columns 8..23, rows 9..26). */
  const out = await still('blur.png', {
    mask: [
      {
        shape: 'rect',
        points: rectPoints(0.125, 0.25, 0.375, 0.75),
        feather: 0,
        mode: 'blur',
        blurRadius: 100,
      },
    ],
  });
  const before = await rawFrame(paths.ffmpeg, baselinePng);
  const after = await rawFrame(paths.ffmpeg, out);
  const diff = diffFrames(before, after, { x: 8, y: 9, w: 16, h: 18 });
  expect(diff.outside).toBe(0);
  expect(diff.inside).toBeGreaterThan(150);
  /* The blur mixes blue and yellow stripes into intermediate colours inside the shape. */
  const mid = await pixelAt(paths.ffmpeg, out, 12, 18);
  const base = await pixelAt(paths.ffmpeg, baselinePng, 12, 18);
  expect(base[2]).toBeGreaterThan(245);
  expect(mid[0]).toBeGreaterThan(40);
  expect(mid[1]).toBeGreaterThan(40);
  expect(mid[2]).toBeLessThan(230);
  /* Right-hand stripes outside the shape stay untouched. */
  expectNear(await pixelAt(paths.ffmpeg, out, 44, 18), await pixelAt(paths.ffmpeg, baselinePng, 44, 18), 4);

  const skipped = await still('skipped.png', {
    mask: [{ shape: 'rect', points: rectPoints(0.25, 0.25, 0.75, 0.75), feather: 0, mode: 'paint', color: '#ff0000', opacity: 0 }],
  });
  const skippedFrame = await rawFrame(paths.ffmpeg, skipped);
  expect(diffFrames(before, skippedFrame, { x: 16, y: 9, w: 32, h: 18 }).insideMax).toBeLessThanOrEqual(4);
}, 60_000);

it('animates shape points across keyframes', async () => {
  /* A rect sliding from the left (x 0.05..0.35) at t=0 to the right (x 0.65..0.95) at t=1. */
  const clip = {
    mask: [
      {
        shape: 'rect',
        points: rectPoints(0.05, 0.25, 0.35, 0.75),
        feather: 0,
        mode: 'paint',
        color: '#ff0000',
        keyframes: [
          { at: 0, points: rectPoints(0.05, 0.25, 0.35, 0.75) },
          { at: 1, points: rectPoints(0.65, 0.25, 0.95, 0.75) },
        ],
      },
    ],
  };
  const early = await still('anim-early.png', clip, 0.1);
  const middle = await still('anim-mid.png', clip, 0.5);
  const late = await still('anim-late.png', clip, 0.9);
  /* At t=0.1 the rect covers x 0.11..0.41 (pixels 7..26): left painted, right clear. */
  expectNear(await pixelAt(paths.ffmpeg, early, 12, 18), [255, 0, 0]);
  expectNear(await pixelAt(paths.ffmpeg, early, 52, 18), await pixelAt(paths.ffmpeg, baselinePng, 52, 18), 4);
  /* At t=0.5 it spans x 0.35..0.65 (pixels 22..41): the centre column is painted on both times. */
  expectNear(await pixelAt(paths.ffmpeg, middle, 32, 18), [255, 0, 0]);
  expectNear(await pixelAt(paths.ffmpeg, middle, 10, 18), await pixelAt(paths.ffmpeg, baselinePng, 10, 18), 4);
  expectNear(await pixelAt(paths.ffmpeg, middle, 54, 18), await pixelAt(paths.ffmpeg, baselinePng, 54, 18), 4);
  /* At t=0.9 the rect covers x 0.59..0.89 (pixels 37..56): right painted, left clear. */
  expectNear(await pixelAt(paths.ffmpeg, late, 48, 18), [255, 0, 0]);
  expectNear(await pixelAt(paths.ffmpeg, late, 12, 18), await pixelAt(paths.ffmpeg, baselinePng, 12, 18), 4);
}, 90_000);

it('keeps keyframed masks accurate when a preview window slices the clip head', async () => {
  /* A 2 s clip whose rect slides from x 0.1..0.3 at t=0 to x 0.7..0.9 at t=2. Requesting a still
     at t=1.5 compiles a windowed graph with the clip's head sliced off; the shape must still land
     where full-film time 1.5 puts it: x 0.55..0.75 (pixels 35..48). */
  const clip = {
    duration: 2,
    mask: [
      {
        shape: 'rect',
        points: rectPoints(0.1, 0.25, 0.3, 0.75),
        feather: 0,
        mode: 'paint',
        color: '#00aaff',
        keyframes: [
          { at: 0, points: rectPoints(0.1, 0.25, 0.3, 0.75) },
          { at: 2, points: rectPoints(0.7, 0.25, 0.9, 0.75) },
        ],
      },
    ],
  };
  const mid = await still('window-mid.png', clip, 1.5);
  expectNear(await pixelAt(paths.ffmpeg, mid, 41, 18), [0, 170, 255]);
  expectNear(await pixelAt(paths.ffmpeg, mid, 10, 18), await pixelAt(paths.ffmpeg, baselinePng, 10, 18), 4);
  expectNear(await pixelAt(paths.ffmpeg, mid, 58, 18), await pixelAt(paths.ffmpeg, baselinePng, 58, 18), 4);
}, 90_000);

it('stacks multiple shapes bottom to top and composes with rectangular masks', async () => {
  const out = await still('stack.png', {
    mask: [
      { shape: 'rect', points: rectPoints(0.125, 0.25, 0.5, 0.75), feather: 0, mode: 'paint', color: '#ff0000' },
      { shape: 'ellipse', points: rectPoints(0.375, 0.1, 0.875, 0.9), feather: 0, mode: 'paint', color: '#0000ff' },
    ],
  });
  /* Where the ellipse overlaps the rect it is drawn on top (blue); the rect shows left of it. */
  expectNear(await pixelAt(paths.ffmpeg, out, 12, 18), [255, 0, 0]);
  expectNear(await pixelAt(paths.ffmpeg, out, 40, 18), [0, 0, 255]);
  expectNear(await pixelAt(paths.ffmpeg, out, 54, 18), [0, 0, 255]);
  /* Inside the first rect where the ellipse corner falls outside, the rect colour shows through. */
  expectNear(await pixelAt(paths.ffmpeg, out, 22, 11), [255, 0, 0]);
}, 60_000);

it('evaluates a keyframed polygon at a capped mask resolution and tracks it across keys', async () => {
  const wide = Buffer.concat([Buffer.from('P6\n640 360\n255\n', 'ascii'), Buffer.alloc(640 * 360 * 3, 255)]);
  await writeFile(join(dir, 'assets', 'wide.ppm'), wide);
  const square = (x0: number, y0: number, x1: number, y1: number) => [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
  const project = parseProject({
    schemaVersion: 3,
    id: 'prj_roto_wide',
    name: 'Roto wide',
    width: 640,
    height: 360,
    fps: 10,
    background: '#0F1F1B',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [{ id: 'ast_w', kind: 'image', path: 'assets/wide.ppm', duration: null, width: 640, height: 360 }],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [
          {
            id: 'clp_w',
            assetId: 'ast_w',
            start: 0,
            duration: 1,
            in: 0,
            mask: [
              {
                shape: 'polygon',
                points: square(0.05, 0.3, 0.25, 0.7),
                feather: 0,
                mode: 'show',
                keyframes: [
                  { at: 0, points: square(0.05, 0.3, 0.25, 0.7), feather: 0, ease: 'linear' },
                  { at: 1, points: square(0.7, 0.3, 0.9, 0.7), feather: 0, ease: 'linear' },
                ],
              },
            ],
          },
        ],
      },
    ],
  });
  const early = await exportStill(project, { projectDir: dir, at: 0.1, outPath: join(dir, 'wide-early.png') });
  const late = await exportStill(project, { projectDir: dir, at: 0.9, outPath: join(dir, 'wide-late.png') });
  const at = (buf: Buffer, x: number, y: number): [number, number, number] => {
    const i = (y * 640 + x) * 3;
    return [buf[i]!, buf[i + 1]!, buf[i + 2]!];
  };
  const e = await rawFrame(paths.ffmpeg, early.outPath);
  const l = await rawFrame(paths.ffmpeg, late.outPath);
  expectNear(at(e, 138, 180), [255, 255, 255], 6);
  expectNear(at(e, 500, 180), BG, 6);
  expectNear(at(l, 470, 180), [255, 255, 255], 6);
  expectNear(at(l, 138, 180), BG, 6);
}, 60_000);
