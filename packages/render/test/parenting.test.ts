import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject } from '@xuemint/schema';
import { exportStill, resolveFfmpeg, type FfmpegPaths } from '../src/index.js';

function run(bin: string, args: string[]): Promise<{ stdout: Buffer; stderr: Buffer }> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 32 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve({ stdout, stderr });
    });
  });
}

async function pixelAt(file: string, x: number, y: number): Promise<{ r: number; g: number; b: number }> {
  const { stdout } = await run('ffmpeg', [
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    file,
    '-vf',
    `crop=2:2:${x}:${y},format=rgb24`,
    '-f',
    'rawvideo',
    'pipe:1',
  ]);
  expect(stdout.length).toBeGreaterThanOrEqual(12);
  const sum = [0, 0, 0];
  for (let pixel = 0; pixel < 4; pixel += 1) {
    for (let channel = 0; channel < 3; channel += 1) sum[channel]! += stdout[pixel * 3 + channel]!;
  }
  return { r: sum[0]! / 4, g: sum[1]! / 4, b: sum[2]! / 4 };
}

let paths: FfmpegPaths;
let dir: string;

const asset = (id: string, kind: 'video' | 'image', file: string) => ({
  id,
  kind,
  path: `assets/${file}`,
  duration: kind === 'image' ? null : 2,
  width: 320,
  height: 180,
  hasAudio: false,
});

function baseDoc(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 4,
    id: 'prj_parent_render',
    name: 'Parent render',
    width: 320,
    height: 180,
    fps: 10,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      asset('ast_red', 'video', 'red.mp4'),
      asset('ast_green', 'video', 'green.mp4'),
      asset('ast_white', 'image', 'white.png'),
    ],
    tracks: [],
    ...overrides,
  };
}

const videoTrack = (id: string, clips: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}) => ({
  id,
  kind: 'video',
  clips,
  ...extra,
});

const isRed = (p: { r: number; g: number; b: number }): boolean => p.r > 170 && p.g < 70 && p.b < 70;
const isGreen = (p: { r: number; g: number; b: number }): boolean => p.g > 150 && p.r < 80 && p.b < 80;
const isBlack = (p: { r: number; g: number; b: number }): boolean => p.r < 30 && p.g < 30 && p.b < 30;

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-parent-'));
  const assets = join(dir, 'assets');
  await mkdir(assets, { recursive: true });
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=10:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(assets, 'red.mp4')]);
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x00FF00:s=320x180:r=10:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(assets, 'green.mp4')]);
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=white:s=320x180', '-frames:v', '1', join(assets, 'white.png')]);
});

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('parenting render', () => {
  it('moves a child with a keyframed null object controller and draws nothing for the null itself', async () => {
    const project = parseProject(
      baseDoc({
        tracks: [
          videoTrack('trk_null', [
            {
              id: 'clp_null',
              nullObject: true,
              start: 0,
              duration: 2,
              x: 0.3,
              y: 0.5,
              keyframes: { x: [{ at: 0, value: 0.3 }, { at: 2, value: 0.7 }] },
            },
          ]),
          videoTrack('trk_child', [
            { id: 'clp_child', assetId: 'ast_red', start: 0, duration: 2, x: 0.5, y: 0.5, scale: 0.25, parentId: 'clp_null' },
          ]),
        ],
      }),
    );
    const start = await exportStill(project, { projectDir: dir, at: 0.1, outPath: join(dir, 'move-start.png') });
    /* Child box is 80x45 centred on the null's x: 0.3*320 = 96 at the start. */
    expect(isRed(await pixelAt(start.outPath, 96, 90))).toBe(true);
    expect(isBlack(await pixelAt(start.outPath, 224, 90))).toBe(true);
    const end = await exportStill(project, { projectDir: dir, at: 1.9, outPath: join(dir, 'move-end.png') });
    expect(isRed(await pixelAt(end.outPath, 224, 90))).toBe(true);
    expect(isBlack(await pixelAt(end.outPath, 96, 90))).toBe(true);

    /* A null object alone draws no picture at all. */
    const onlyNull = parseProject(
      baseDoc({
        tracks: [videoTrack('trk_null', [{ id: 'clp_null', nullObject: true, start: 0, duration: 2, x: 0.5, y: 0.5 }])],
      }),
    );
    const empty = await exportStill(onlyNull, { projectDir: dir, at: 0.5, outPath: join(dir, 'only-null.png') });
    expect(isBlack(await pixelAt(empty.outPath, 160, 90))).toBe(true);
  });

  it('inherits the parent scale and rotation around the parent centre', async () => {
    const project = parseProject(
      baseDoc({
        tracks: [
          videoTrack('trk_null', [
            { id: 'clp_null', nullObject: true, start: 0, duration: 2, x: 0.5, y: 0.5, scale: 2, rotation: 90 },
          ]),
          videoTrack('trk_child', [
            { id: 'clp_child', assetId: 'ast_red', start: 0, duration: 2, x: 0.6, y: 0.5, scale: 0.125, parentId: 'clp_null' },
          ]),
        ],
      }),
    );
    const still = await exportStill(project, { projectDir: dir, at: 0.5, outPath: join(dir, 'scale-rot.png') });
    /* Child centre: (0.5, 0.5 + 2*0.1*320/180) = (160, 154); world scale 0.25 -> 80x45 box turned 90deg -> 45x80. */
    expect(isRed(await pixelAt(still.outPath, 160, 154))).toBe(true);
    expect(isRed(await pixelAt(still.outPath, 160, 125))).toBe(true);
    expect(isRed(await pixelAt(still.outPath, 160, 175))).toBe(true);
    expect(isBlack(await pixelAt(still.outPath, 160, 105))).toBe(true);
    expect(isBlack(await pixelAt(still.outPath, 120, 154))).toBe(true);
  });

  it('composes a chain of parents root-ward and keeps a hidden parent driving its child', async () => {
    const project = parseProject(
      baseDoc({
        tracks: [
          videoTrack('trk_root', [{ id: 'clp_root', nullObject: true, start: 0, duration: 2, x: 0.5, y: 0.5, scale: 2 }]),
          videoTrack('trk_mid', [{ id: 'clp_mid', nullObject: true, start: 0, duration: 2, x: 0.6, y: 0.5, parentId: 'clp_root' }]),
          videoTrack('trk_child', [
            { id: 'clp_child', assetId: 'ast_red', start: 0, duration: 2, x: 0.6, y: 0.5, scale: 0.125, parentId: 'clp_mid' },
          ]),
        ],
      }),
    );
    const still = await exportStill(project, { projectDir: dir, at: 0.5, outPath: join(dir, 'chain.png') });
    /* mid maps the child 0.1 right of the anchor to 0.7; root scale 2 turns that offset into 0.9 (288px). */
    expect(isRed(await pixelAt(still.outPath, 288, 90))).toBe(true);
    expect(isBlack(await pixelAt(still.outPath, 96, 90))).toBe(true);

    const hiddenParent = parseProject(
      baseDoc({
        tracks: [
          videoTrack('trk_null', [{ id: 'clp_null', nullObject: true, start: 0, duration: 2, x: 0.3, y: 0.5 }], { hidden: true }),
          videoTrack('trk_child', [
            { id: 'clp_child', assetId: 'ast_red', start: 0, duration: 2, x: 0.5, y: 0.5, scale: 0.25, parentId: 'clp_null' },
          ]),
        ],
      }),
    );
    const hidden = await exportStill(hiddenParent, { projectDir: dir, at: 0.5, outPath: join(dir, 'hidden-parent.png') });
    expect(isRed(await pixelAt(hidden.outPath, 96, 90))).toBe(true);
    expect(isBlack(await pixelAt(hidden.outPath, 224, 90))).toBe(true);
  });

  it('follows a parent motion and keeps a child roto mask aligned under a rotating parent', async () => {
    const pan = parseProject(
      baseDoc({
        tracks: [
          videoTrack('trk_null', [{ id: 'clp_null', nullObject: true, start: 0, duration: 2, x: 0.5, y: 0.5, motion: 'pan-right' }]),
          videoTrack('trk_child', [
            { id: 'clp_child', assetId: 'ast_red', start: 0, duration: 2, x: 0.5, y: 0.5, scale: 0.25, parentId: 'clp_null' },
          ]),
        ],
      }),
    );
    const early = await exportStill(pan, { projectDir: dir, at: 0.1, outPath: join(dir, 'pan-early.png') });
    expect(isRed(await pixelAt(early.outPath, 130, 90))).toBe(true);
    const late = await exportStill(pan, { projectDir: dir, at: 1.9, outPath: join(dir, 'pan-late.png') });
    /* pan-right shifts the null by 0.06*0.95 = 0.057 -> centre 178; the 80px box starts at 138. */
    expect(isRed(await pixelAt(late.outPath, 178, 90))).toBe(true);
    expect(isBlack(await pixelAt(late.outPath, 130, 90))).toBe(true);

    const roto = parseProject(
      baseDoc({
        tracks: [
          videoTrack('trk_null', [{ id: 'clp_null', nullObject: true, start: 0, duration: 2, x: 0.5, y: 0.5, rotation: 90 }]),
          videoTrack('trk_child', [
            {
              id: 'clp_child',
              assetId: 'ast_red',
              start: 0,
              duration: 2,
              x: 0.5,
              y: 0.5,
              scale: 0.25,
              parentId: 'clp_null',
              mask: [{ shape: 'rect', points: [{ x: 0, y: 0 }, { x: 0.5, y: 1 }], feather: 0.01, mode: 'show' }],
            },
          ]),
        ],
      }),
    );
    const masked = await exportStill(roto, { projectDir: dir, at: 0.5, outPath: join(dir, 'roto-parent.png') });
    /* The left half of the 80x45 box turned 90deg clockwise lands on the top half of the 45x80 frame. */
    expect(isRed(await pixelAt(masked.outPath, 160, 70))).toBe(true);
    expect(isBlack(await pixelAt(masked.outPath, 160, 110))).toBe(true);
  });

  it('moves a matte layer with its parent so the matte follows the controller', async () => {
    const project = parseProject(
      baseDoc({
        tracks: [
          videoTrack('trk_null', [{ id: 'clp_null', nullObject: true, start: 0, duration: 2, x: 0.3, y: 0.5 }]),
          videoTrack('trk_src', [
            {
              id: 'clp_src',
              assetId: 'ast_white',
              start: 0,
              duration: 2,
              x: 0.5,
              y: 0.5,
              scale: 0.25,
              parentId: 'clp_null',
              mask: [{ shape: 'rect', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }], feather: 0.01, mode: 'show' }],
            },
          ]),
          videoTrack('trk_tgt', [
            { id: 'clp_tgt', assetId: 'ast_red', start: 0, duration: 2, matte: { clipId: 'clp_src', mode: 'alpha' } },
          ]),
        ],
      }),
    );
    const still = await exportStill(project, { projectDir: dir, at: 0.5, outPath: join(dir, 'matte-parent.png') });
    /* The matte box is 80x45 centred at 0.3*320 = 96: red inside, black outside. */
    expect(isRed(await pixelAt(still.outPath, 96, 90))).toBe(true);
    expect(isBlack(await pixelAt(still.outPath, 224, 90))).toBe(true);
  });
});
