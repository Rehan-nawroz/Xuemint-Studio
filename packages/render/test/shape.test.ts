import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, type Project, type ShapeItem, type ShapeLayer } from '@xuemint/schema';
import { exportStill, renderProject, resolveFfmpeg, type FfmpegPaths } from '../src/index.js';

function run(bin: string, args: string[]): Promise<{ stdout: Buffer; stderr: Buffer }> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 32 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve({ stdout, stderr });
    });
  });
}

type Rgb = [number, number, number];

async function rgbAt(file: string, x: number, y: number, at?: number): Promise<Rgb> {
  const { stdout } = await run('ffmpeg', [
    '-v', 'error',
    ...(at === undefined ? [] : ['-ss', String(at)]),
    '-i', file,
    '-frames:v', '1',
    '-vf', `crop=1:1:${x}:${y},format=rgb24`,
    '-f', 'rawvideo',
    'pipe:1',
  ]);
  expect(stdout.length).toBeGreaterThanOrEqual(3);
  return [stdout[0]!, stdout[1]!, stdout[2]!];
}

async function frameBytes(file: string, at: number): Promise<Buffer> {
  const { stdout } = await run('ffmpeg', [
    '-v', 'error', '-ss', String(at), '-i', file, '-frames:v', '1', '-vf', 'format=rgb24', '-f', 'rawvideo', 'pipe:1',
  ]);
  return stdout;
}

function near(actual: Rgb, expected: Rgb, tolerance = 24): boolean {
  return actual.every((value, index) => Math.abs(value - expected[index]!) <= tolerance);
}

function rect(extra: Partial<ShapeItem> = {}): ShapeItem {
  return {
    kind: 'rect',
    center: { x: 0.5, y: 0.5 },
    size: { w: 0.5, h: 0.5 },
    roundness: 0,
    closed: true,
    fill: { enabled: true, color: '#FF0000', opacity: 1, gradient: null },
    stroke: { enabled: false, color: '#FFFFFF', width: 0.01, opacity: 1, cap: 'round' },
    operators: [],
    keys: [],
    ...extra,
  };
}

function shapeProject(
  shapes: ShapeItem[],
  opts: { duration?: number; fps?: number; clip?: Record<string, unknown>; extraTracks?: unknown[]; assets?: unknown[]; compositions?: unknown[] } = {},
): Project {
  return parseProject({
    schemaVersion: 1,
    id: 'prj_shape001',
    name: 'Shapes',
    width: 320,
    height: 180,
    fps: opts.fps ?? 20,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: opts.assets ?? [],
    compositions: opts.compositions ?? [],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [
          {
            id: 'clp_shape',
            assetId: null,
            start: 0,
            duration: opts.duration ?? 1,
            in: 0,
            speed: 1,
            volume: 1,
            text: null,
            shape: { shapes },
            ...(opts.clip ?? {}),
          },
        ],
      },
      ...((opts.extraTracks ?? []) as never[]),
    ],
  });
}

let paths: FfmpegPaths;
let dir: string;

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-shape-'));
  await mkdir(join(dir, 'assets'), { recursive: true });
  await run(paths.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=20:d=2',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
    join(dir, 'assets', 'ast_red.mp4'),
  ]);
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function stillOf(project: Project, at: number, name: string): Promise<string> {
  const outPath = join(dir, `${name}.png`);
  await exportStill(project, { projectDir: dir, outPath, at, ffmpegPath: paths.ffmpeg });
  return outPath;
}

describe('vector shape layers render', () => {
  it('fills a rect and leaves the background outside it', async () => {
    const still = await stillOf(shapeProject([rect()]), 0.5, 'rect');
    expect(near(await rgbAt(still, 160, 90), [255, 0, 0])).toBe(true);
    expect(near(await rgbAt(still, 10, 10), [0, 0, 0])).toBe(true);
  });

  it('fills an ellipse with a linear gradient and clips its corners', async () => {
    const ellipse: ShapeItem = {
      ...rect({
        kind: 'ellipse',
        size: { w: 0.6, h: 0.6 },
        fill: {
          enabled: true,
          color: '#FF0000',
          opacity: 1,
          gradient: { type: 'linear', from: { x: 0, y: 0 }, to: { x: 1, y: 1 }, color2: '#0000FF' },
        },
      }),
    };
    const still = await stillOf(shapeProject([ellipse]), 0.5, 'ellipse');
    const center = await rgbAt(still, 160, 90);
    expect(center[0]).toBeGreaterThan(70);
    expect(center[0]).toBeLessThan(190);
    expect(center[2]).toBeGreaterThan(70);
    expect(center[2]).toBeLessThan(190);
    expect(near(await rgbAt(still, 70, 40), [0, 0, 0])).toBe(true);
    expect(near(await rgbAt(still, 5, 5), [0, 0, 0])).toBe(true);
  });

  it('strokes a ring without filling it', async () => {
    const ring: ShapeItem = {
      ...rect({
        kind: 'ellipse',
        size: { w: 0.6, h: 0.6 },
        fill: { enabled: false, color: '#FF0000', opacity: 1, gradient: null },
        stroke: { enabled: true, color: '#00FF00', width: 0.04, opacity: 1, cap: 'round' },
      }),
    };
    const still = await stillOf(shapeProject([ring]), 0.5, 'ring');
    expect(near(await rgbAt(still, 160, 90), [0, 0, 0])).toBe(true);
    const edge = await rgbAt(still, 256, 90);
    expect(edge[1]).toBeGreaterThan(200);
    expect(edge[0]).toBeLessThan(60);
  });

  it('trims a stroked rect to the first half of its path', async () => {
    const trimmed = rect({
      size: { w: 0.6, h: 0.6 },
      fill: { enabled: false, color: '#FF0000', opacity: 1, gradient: null },
      stroke: { enabled: true, color: '#FFFFFF', width: 0.04, opacity: 1, cap: 'butt' },
      operators: [{ kind: 'trim', start: 0, end: 50, offset: 0, keys: [] }],
    });
    const still = await stillOf(shapeProject([trimmed]), 0.5, 'trim');
    expect(near(await rgbAt(still, 160, 36), [255, 255, 255])).toBe(true);
    expect(near(await rgbAt(still, 256, 90), [255, 255, 255])).toBe(true);
    expect(near(await rgbAt(still, 160, 144), [0, 0, 0])).toBe(true);
    expect(near(await rgbAt(still, 64, 90), [0, 0, 0])).toBe(true);
  });

  it('repeats a shape with the repeater operator', async () => {
    const repeated = rect({
      center: { x: 0.25, y: 0.5 },
      size: { w: 0.15, h: 0.3 },
      operators: [{ kind: 'repeater', copies: 3, offsetX: 0.25, offsetY: 0, rotation: 0, scale: 1, opacity: 1 }],
    });
    const still = await stillOf(shapeProject([repeated]), 0.5, 'repeater');
    for (const x of [80, 160, 240]) expect(near(await rgbAt(still, x, 90), [255, 0, 0])).toBe(true);
    expect(near(await rgbAt(still, 120, 90), [0, 0, 0])).toBe(true);
  });

  it('rounds rect corners and grows a shape with the offset operator', async () => {
    const rounded = rect({ size: { w: 0.6, h: 0.6 }, roundness: 0.5 });
    const roundStill = await stillOf(shapeProject([rounded]), 0.5, 'round');
    expect(near(await rgbAt(roundStill, 160, 90), [255, 0, 0])).toBe(true);
    expect(near(await rgbAt(roundStill, 67, 39), [0, 0, 0])).toBe(true);
    expect(near(await rgbAt(roundStill, 160, 40), [255, 0, 0])).toBe(true);

    const grown = rect({
      size: { w: 0.3, h: 0.3 },
      operators: [{ kind: 'offset', distance: 0.1 }],
    });
    const grownStill = await stillOf(shapeProject([grown]), 0.5, 'offset');
    expect(near(await rgbAt(grownStill, 100, 90), [255, 0, 0])).toBe(true);
    expect(near(await rgbAt(grownStill, 160, 90), [255, 0, 0])).toBe(true);
    expect(near(await rgbAt(grownStill, 88, 90), [0, 0, 0])).toBe(true);
  });

  it('subtracts a second shape with a boolean merge', async () => {
    const hole: ShapeItem = {
      ...rect({
        kind: 'ellipse',
        size: { w: 0.3, h: 0.3 },
        fill: { enabled: true, color: '#0000FF', opacity: 1, gradient: null },
        operators: [{ kind: 'merge', mode: 'subtract' }],
      }),
    };
    const still = await stillOf(shapeProject([rect({ size: { w: 0.6, h: 0.6 } }), hole]), 0.5, 'merge');
    expect(near(await rgbAt(still, 160, 90), [0, 0, 0])).toBe(true);
    expect(near(await rgbAt(still, 160, 50), [255, 0, 0])).toBe(true);
  });

  it('animates a polygon through path keys and renders the right frame at each time', async () => {
    const triangle: ShapeItem = {
      ...rect({
        kind: 'polygon',
        center: undefined,
        size: undefined,
        points: [
          { x: 0.2, y: 0.3 },
          { x: 0.3, y: 0.3 },
          { x: 0.25, y: 0.5 },
        ],
        fill: { enabled: true, color: '#00FF00', opacity: 1, gradient: null },
        keys: [
          {
            at: 0,
            ease: 'linear',
            nodes: [
              { x: 0.2, y: 0.3 },
              { x: 0.3, y: 0.3 },
              { x: 0.25, y: 0.5 },
            ],
          },
          {
            at: 1,
            ease: 'linear',
            nodes: [
              { x: 0.7, y: 0.3 },
              { x: 0.8, y: 0.3 },
              { x: 0.75, y: 0.5 },
            ],
          },
        ],
      }),
    };
    const project = shapeProject([triangle], { duration: 1 });
    const at0 = await stillOf(project, 0, 'keys-0');
    const atHalf = await stillOf(project, 0.5, 'keys-half');
    const at1 = await stillOf(project, 1, 'keys-1');
    expect(near(await rgbAt(at0, 80, 63), [0, 255, 0])).toBe(true);
    expect(near(await rgbAt(at0, 240, 63), [0, 0, 0])).toBe(true);
    expect(near(await rgbAt(atHalf, 160, 63), [0, 255, 0])).toBe(true);
    expect(near(await rgbAt(at1, 240, 63), [0, 255, 0])).toBe(true);
    expect(near(await rgbAt(at1, 80, 63), [0, 0, 0])).toBe(true);
  });

  it('renders a windowed range of an animated shape on the same frames as a full render', async () => {
    const triangle: ShapeItem = {
      ...rect({
        kind: 'polygon',
        center: undefined,
        size: undefined,
        points: [
          { x: 0.2, y: 0.3 },
          { x: 0.3, y: 0.3 },
          { x: 0.25, y: 0.5 },
        ],
        fill: { enabled: true, color: '#00FF00', opacity: 1, gradient: null },
        keys: [
          { at: 0, ease: 'linear', nodes: [{ x: 0.2, y: 0.3 }, { x: 0.3, y: 0.3 }, { x: 0.25, y: 0.5 }] },
          { at: 1, ease: 'linear', nodes: [{ x: 0.7, y: 0.3 }, { x: 0.8, y: 0.3 }, { x: 0.75, y: 0.5 }] },
        ],
      }),
    };
    const project = shapeProject([triangle], { duration: 1 });
    const full = join(dir, 'keys-full.mp4');
    await renderProject(project, { projectDir: dir, outPath: full, ffmpegPath: paths.ffmpeg });
    const windowed = join(dir, 'keys-window.mp4');
    await renderProject(project, {
      projectDir: dir,
      outPath: windowed,
      ffmpegPath: paths.ffmpeg,
      range: { start: 0.5, end: 1 },
    });
    const stillHalf = await stillOf(project, 0.5, 'keys-window-still');
    const fullFrame = await rgbAt(full, 160, 63, 0.5);
    const windowFrame = await rgbAt(windowed, 160, 63, 0);
    const stillFrame = await rgbAt(stillHalf, 160, 63);
    expect(near(fullFrame, [0, 255, 0])).toBe(true);
    expect(near(windowFrame, [0, 255, 0])).toBe(true);
    expect(near(stillFrame, [0, 255, 0])).toBe(true);
    expect(near(await rgbAt(windowed, 80, 63, 0), [0, 0, 0])).toBe(true);
  });

  it('animates a wiggle so two frames differ', async () => {
    const wiggled = rect({
      size: { w: 0.4, h: 0.4 },
      operators: [{ kind: 'wiggle', frequency: 4, amplitude: 0.05, seed: 1 }],
    });
    const project = shapeProject([wiggled], { duration: 1 });
    const first = await stillOf(project, 0, 'wiggle-0');
    const second = await stillOf(project, 0.5, 'wiggle-half');
    const a = await frameBytes(first, 0);
    const b = await frameBytes(second, 0);
    expect(a.equals(b)).toBe(false);
  });

  it('applies clip features (opacity) and matches a rendered frame', async () => {
    const project = shapeProject([rect()], { clip: { opacity: 0.5 } });
    const still = await stillOf(project, 0.5, 'opacity');
    const stillPixel = await rgbAt(still, 160, 90);
    expect(stillPixel[0]).toBeGreaterThan(95);
    expect(stillPixel[0]).toBeLessThan(165);
    const out = join(dir, 'opacity.mp4');
    await renderProject(project, { projectDir: dir, outPath: out, ffmpegPath: paths.ffmpeg });
    const framePixel = await rgbAt(out, 160, 90, 0.5);
    expect(near(framePixel, stillPixel, 20)).toBe(true);
  });

  it('renders a shape clip inside a composition', async () => {
    const project = parseProject({
      schemaVersion: 1,
      id: 'prj_shape002',
      name: 'CompShapes',
      width: 320,
      height: 180,
      fps: 20,
      background: '#000000',
      revision: 0,
      updatedAt: '2026-01-01T00:00:00.000Z',
      assets: [],
      compositions: [
        {
          id: 'cmp_shape',
          name: 'Shape comp',
          tracks: [
            {
              id: 'trk_cs',
              kind: 'video',
              clips: [
                {
                  id: 'clp_inner',
                  assetId: null,
                  start: 0,
                  duration: 1,
                  in: 0,
                  speed: 1,
                  volume: 1,
                  text: null,
                  shape: { shapes: [rect({ fill: { enabled: true, color: '#00FF00', opacity: 1, gradient: null } })] },
                },
              ],
            },
          ],
        },
      ],
      tracks: [
        {
          id: 'trk_root',
          kind: 'video',
          clips: [
            { id: 'clp_comp', assetId: null, compId: 'cmp_shape', start: 0, duration: 1, in: 0, speed: 1, volume: 1, text: null },
          ],
        },
      ],
    });
    const still = await stillOf(project, 0.5, 'comp');
    expect(near(await rgbAt(still, 160, 90), [0, 255, 0])).toBe(true);
    expect(near(await rgbAt(still, 10, 10), [0, 0, 0])).toBe(true);
  });

  it('uses a shape clip as a track matte source', async () => {
    const project = parseProject({
      schemaVersion: 1,
      id: 'prj_shape003',
      name: 'MatteShapes',
      width: 320,
      height: 180,
      fps: 20,
      background: '#000000',
      revision: 0,
      updatedAt: '2026-01-01T00:00:00.000Z',
      assets: [{ id: 'ast_red', kind: 'video', path: 'assets/ast_red.mp4', duration: 2, width: 320, height: 180 }],
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            {
              id: 'clp_red',
              assetId: 'ast_red',
              start: 0,
              duration: 1,
              in: 0,
              speed: 1,
              volume: 1,
              text: null,
              matte: { clipId: 'clp_matte', mode: 'alpha' },
            },
          ],
        },
        {
          id: 'trk_v2',
          kind: 'video',
          clips: [
            {
              id: 'clp_matte',
              assetId: null,
              start: 0,
              duration: 1,
              in: 0,
              speed: 1,
              volume: 1,
              text: null,
              shape: {
                shapes: [
                  rect({
                    size: { w: 0.4, h: 0.4 },
                    fill: { enabled: true, color: '#FFFFFF', opacity: 1, gradient: null },
                  }),
                ],
              },
            },
          ],
        },
      ],
    });
    const still = await stillOf(project, 0.5, 'matte');
    expect(near(await rgbAt(still, 160, 90), [255, 0, 0])).toBe(true);
    expect(near(await rgbAt(still, 10, 10), [0, 0, 0])).toBe(true);
  });
});
