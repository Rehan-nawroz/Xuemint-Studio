import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { parseProject, type Project, type Track } from '@xuemint/schema';
import { exportStill, renderProject, resolveFfmpeg, type FfmpegPaths } from '../src/index.js';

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

function solidPpm(width: number, height: number, r: number, g: number, b: number): Buffer {
  const header = Buffer.from(`P6\n${width} ${height}\n255\n`, 'ascii');
  const pixels = Buffer.alloc(width * height * 3);
  for (let i = 0; i < width * height; i += 1) {
    pixels[i * 3] = r;
    pixels[i * 3 + 1] = g;
    pixels[i * 3 + 2] = b;
  }
  return Buffer.concat([header, pixels]);
}

const ASSETS = [
  { id: 'ast_patch', kind: 'image', path: 'assets/patch.ppm', duration: null, width: 64, height: 36 },
  { id: 'ast_green', kind: 'image', path: 'assets/green.ppm', duration: null, width: 64, height: 36 },
  { id: 'ast_red', kind: 'image', path: 'assets/red.ppm', duration: null, width: 320, height: 180 },
];

function doc(tracks: Track[], width = 64, height = 36): Project {
  return parseProject({
    schemaVersion: 3,
    id: 'prj_adj00001',
    name: 'Adjustment',
    width,
    height,
    fps: 10,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: ASSETS,
    tracks,
  });
}

/** The base card for 1 s, optionally an adjustment clip above it, optionally a small green box on top. */
function withAdjustment(options: {
  adjustment?: Record<string, unknown>;
  adjustmentClip?: { start: number; duration: number; aboveText?: boolean };
  duration?: number;
  top?: boolean;
}): Project {
  const layer = options.adjustment
    ? {
        id: 'clp_adj',
        assetId: null,
        start: options.adjustmentClip?.start ?? 0,
        duration: options.adjustmentClip?.duration ?? 1,
        in: 0,
        adjustment: true,
        ...options.adjustment,
      }
    : null;
  const tracks: Track[] = [
    {
      id: 'trk_v1',
      kind: 'video',
      clips: [{ id: 'clp_base', assetId: 'ast_patch', start: 0, duration: options.duration ?? 1, in: 0 }],
    },
  ];
  if (layer) {
    tracks.push({ id: 'trk_v2', kind: 'video', clips: [{ ...layer, aboveText: options.adjustmentClip?.aboveText ?? false }] });
  }
  if (options.top) {
    tracks.push({
      id: 'trk_v3',
      kind: 'video',
      clips: [{ id: 'clp_top', assetId: 'ast_green', start: 0, duration: options.duration ?? 1, in: 0, scale: 0.4 }],
    });
  }
  return doc(tracks);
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

async function countColours(ffmpeg: string, file: string): Promise<{ white: number; red: number; cyan: number }> {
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
  let cyan = 0;
  for (let i = 0; i < total; i += 1) {
    const r = stdout[i * 3]!;
    const g = stdout[i * 3 + 1]!;
    const b = stdout[i * 3 + 2]!;
    if (r > 200 && g > 200 && b > 200) white += 1;
    if (r > 200 && g < 60 && b < 60) red += 1;
    if (r < 60 && g > 200 && b > 200) cyan += 1;
  }
  return { white, red, cyan };
}

const isYellow = (p: [number, number, number]): boolean => p[0] > 240 && p[1] > 240 && p[2] < 15;
const isCyan = (p: [number, number, number]): boolean => p[0] < 15 && p[1] > 240 && p[2] > 240;
const isBlue = (p: [number, number, number]): boolean => p[0] < 15 && p[1] < 15 && p[2] > 240;
const isRed = (p: [number, number, number]): boolean => p[0] > 240 && p[1] < 15 && p[2] < 15;

let paths: FfmpegPaths;
let dir: string;

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-adjustment-'));
  await mkdir(join(dir, 'assets'), { recursive: true });
  await writeFile(join(dir, 'assets', 'patch.ppm'), patchPpm());
  await writeFile(join(dir, 'assets', 'green.ppm'), solidPpm(64, 36, 0, 255, 0));
  await writeFile(join(dir, 'assets', 'red.ppm'), solidPpm(320, 180, 255, 0, 0));
});

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

it('applies one adjustment layer to the composite beneath it while a layer above stays untouched', async () => {
  const still = await exportStill(withAdjustment({ adjustment: { invert: 1 }, top: true }), {
    projectDir: dir,
    at: 0.5,
    outPath: join(dir, 'stack.png'),
  });
  /* The patch beneath both inverts: blue becomes yellow, red becomes cyan. */
  expect(isYellow(await pixelAt(paths.ffmpeg, still.outPath, 6, 18))).toBe(true);
  expect(isCyan(await pixelAt(paths.ffmpeg, still.outPath, 58, 18))).toBe(true);
  /* The small green box sits above the adjustment layer, so it stays green. */
  const centre = await pixelAt(paths.ffmpeg, still.outPath, 32, 18);
  expect(centre[0]).toBeLessThan(15);
  expect(centre[1]).toBeGreaterThan(240);
  expect(centre[2]).toBeLessThan(15);
}, 60_000);

it('only adjusts its own time window and leaves the film before and after untouched', async () => {
  const project = withAdjustment({
    adjustment: { invert: 1 },
    adjustmentClip: { start: 1, duration: 1 },
    duration: 3,
  });
  const at = async (time: number): Promise<[[number, number, number], [number, number, number]]> => {
    const still = await exportStill(project, { projectDir: dir, at: time, outPath: join(dir, `window-${time}.png`) });
    return [await pixelAt(paths.ffmpeg, still.outPath, 6, 18), await pixelAt(paths.ffmpeg, still.outPath, 58, 18)];
  };
  const [beforeL, beforeR] = await at(0.5);
  expect(isBlue(beforeL)).toBe(true);
  expect(isRed(beforeR)).toBe(true);
  const [duringL, duringR] = await at(1.5);
  expect(isYellow(duringL)).toBe(true);
  expect(isCyan(duringR)).toBe(true);
  const [afterL, afterR] = await at(2.5);
  expect(isBlue(afterL)).toBe(true);
  expect(isRed(afterR)).toBe(true);
}, 90_000);

it('renders the same inverted frame from a windowed range render', async () => {
  const project = withAdjustment({
    adjustment: { invert: 1 },
    adjustmentClip: { start: 1, duration: 1 },
    duration: 3,
  });
  const previous = process.env.XUEMINT_ENCODER;
  process.env.XUEMINT_ENCODER = 'libx264';
  const outPath = join(dir, 'range.mp4');
  try {
    await renderProject(project, { projectDir: dir, outPath, range: { start: 1.5, end: 1.8 } });
  } finally {
    if (previous === undefined) delete process.env.XUEMINT_ENCODER;
    else process.env.XUEMINT_ENCODER = previous;
  }
  const frame = join(dir, 'range-frame.png');
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', outPath, '-frames:v', '1', frame]);
  expect(isYellow(await pixelAt(paths.ffmpeg, frame, 6, 18))).toBe(true);
  expect(isCyan(await pixelAt(paths.ffmpeg, frame, 58, 18))).toBe(true);
}, 90_000);

it('leaves the picture untouched when an adjustment layer is bypassed or neutral', async () => {
  const baseline = await exportStill(withAdjustment({}), { projectDir: dir, at: 0.5, outPath: join(dir, 'base.png') });
  const baseL = await pixelAt(paths.ffmpeg, baseline.outPath, 6, 18);
  const baseR = await pixelAt(paths.ffmpeg, baseline.outPath, 58, 18);
  expect(isBlue(baseL)).toBe(true);
  expect(isRed(baseR)).toBe(true);

  /* adjustment: false keeps the clip on the track but turns its look off. */
  for (const [name, adjustment] of [
    ['bypass', { adjustment: false, invert: 1 }],
    ['neutral', {}],
  ] as const) {
    const still = await exportStill(withAdjustment({ adjustment }), {
      projectDir: dir,
      at: 0.5,
      outPath: join(dir, `${name}.png`),
    });
    /* A bypassed clip never reaches the graph; a neutral one is an identity RGBA pass, within rounding. */
    const left = await pixelAt(paths.ffmpeg, still.outPath, 6, 18);
    const right = await pixelAt(paths.ffmpeg, still.outPath, 58, 18);
    for (let channel = 0; channel < 3; channel += 1) {
      expect(Math.abs(left[channel]! - baseL[channel]!)).toBeLessThanOrEqual(4);
      expect(Math.abs(right[channel]! - baseR[channel]!)).toBeLessThanOrEqual(4);
    }
    expect(left[2]).toBeGreaterThan(240);
    expect(right[0]).toBeGreaterThan(240);
  }
}, 60_000);

it('keys one colour on an adjustment layer across the composite beneath', async () => {
  const selective = { target: '#0000ff', tolerance: 0.3, softness: 0.25, hue: -120, saturation: 0.2, amount: 1, region: null };
  const still = await exportStill(withAdjustment({ adjustment: { selective } }), {
    projectDir: dir,
    at: 0.5,
    outPath: join(dir, 'key.png'),
  });
  const left = await pixelAt(paths.ffmpeg, still.outPath, 6, 18);
  const right = await pixelAt(paths.ffmpeg, still.outPath, 58, 18);
  expect(left[0]).toBeLessThan(30);
  expect(left[1]).toBeGreaterThan(70);
  expect(left[2]).toBeLessThan(40);
  expect(isRed(right)).toBe(true);
}, 60_000);

it('runs the legacy grade, the advanced grade and the VFX stack on the composite beneath', async () => {
  const baseline = await exportStill(withAdjustment({}), { projectDir: dir, at: 0.5, outPath: join(dir, 'g-base.png') });
  const baseL = await pixelAt(paths.ffmpeg, baseline.outPath, 6, 18);

  const graded = await exportStill(withAdjustment({ adjustment: { brightness: 0.4, grade: { exposure: 1 } } }), {
    projectDir: dir,
    at: 0.5,
    outPath: join(dir, 'graded.png'),
  });
  const lifted = await pixelAt(paths.ffmpeg, graded.outPath, 6, 18);
  /* Blue plus gain/exposure lifts red and green above pure blue. */
  expect(lifted[0]).toBeGreaterThan(baseL[0] + 40);
  expect(lifted[1]).toBeGreaterThan(baseL[1] + 40);

  const vfx = await exportStill(withAdjustment({ adjustment: { effects: [{ id: 'duotone-cyber', strength: 1 }] } }), {
    projectDir: dir,
    at: 0.5,
    outPath: join(dir, 'vfx.png'),
  });
  const vfxL = await pixelAt(paths.ffmpeg, vfx.outPath, 6, 18);
  const delta = Math.abs(vfxL[0] - baseL[0]) + Math.abs(vfxL[1] - baseL[1]) + Math.abs(vfxL[2] - baseL[2]);
  expect(delta).toBeGreaterThan(60);
}, 90_000);

it('grades captions too only when the adjustment layer is marked aboveText', async () => {
  const project = (aboveText: boolean): Project =>
    doc(
      [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [{ id: 'clp_red', assetId: 'ast_red', start: 0, duration: 1, in: 0 }],
        },
        {
          id: 'trk_v2',
          kind: 'video',
          clips: [{ id: 'clp_adj', assetId: null, start: 0, duration: 1, in: 0, adjustment: true, invert: 1, aboveText }],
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
              text: { value: 'ADJ', align: 'center', fontSize: 96, bold: true, color: '#FFFFFF', outlineWidth: 0 },
            },
          ],
        },
      ],
      320,
      180,
    );

  /* Under the text: the red picture inverts to cyan while the white caption stays white. */
  const under = await exportStill(project(false), { projectDir: dir, at: 0.5, outPath: join(dir, 'adj-under.png') });
  const underCounts = await countColours(paths.ffmpeg, under.outPath);
  expect(underCounts.cyan).toBeGreaterThan(20_000);
  expect(underCounts.red).toBe(0);
  expect(underCounts.white).toBeGreaterThan(100);

  /* Above the text: the adjustment inverts the caption too, so no white glyphs remain. */
  const over = await exportStill(project(true), { projectDir: dir, at: 0.5, outPath: join(dir, 'adj-over.png') });
  const overCounts = await countColours(paths.ffmpeg, over.outPath);
  expect(overCounts.cyan).toBeGreaterThan(20_000);
  expect(overCounts.white).toBe(0);
}, 60_000);
