import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { exportStill, renderProject, resolveFfmpeg, type FfmpegPaths } from '../src/index.js';

function run(bin: string, args: string[]): Promise<{ stdout: Buffer; stderr: Buffer }> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 32 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve({ stdout, stderr });
    });
  });
}

const W = 320;
const H = 180;

async function frameAt(file: string, at: number): Promise<Buffer> {
  const { stdout } = await run('ffmpeg', ['-ss', String(at), '-i', file, '-frames:v', '1', '-vf', 'format=rgb24', '-f', 'rawvideo', 'pipe:1']);
  expect(stdout.length).toBe(W * H * 3);
  return stdout;
}

async function stillFrame(file: string): Promise<Buffer> {
  const { stdout } = await run('ffmpeg', ['-i', file, '-frames:v', '1', '-vf', 'format=rgb24', '-f', 'rawvideo', 'pipe:1']);
  expect(stdout.length).toBe(W * H * 3);
  return stdout;
}

function rgb(buf: Buffer, x: number, y: number): [number, number, number] {
  const i = (y * W + x) * 3;
  return [buf[i]!, buf[i + 1]!, buf[i + 2]!];
}

function centroidX(buf: Buffer, test: (r: number, g: number, b: number) => boolean): { x: number; count: number } {
  let sum = 0;
  let count = 0;
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const [r, g, b] = rgb(buf, x, y);
      if (test(r, g, b)) {
        sum += x;
        count += 1;
      }
    }
  }
  return { x: count === 0 ? 0 : sum / count, count };
}

let paths: FfmpegPaths;
let dir: string;

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint scene3d '));
  const assets = join(dir, 'assets');
  await mkdir(assets, { recursive: true });
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=320x180', '-frames:v', '1', join(assets, 'ast_red.png')]);
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=320x180', '-frames:v', '1', join(assets, 'ast_blue.png')]);
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=white:s=320x180', '-frames:v', '1', join(assets, 'ast_white.png')]);
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x808080:s=320x180', '-frames:v', '1', join(assets, 'ast_gray.png')]);
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const assets = [
  { id: 'ast_red', kind: 'image' as const, path: 'assets/ast_red.png', duration: 4, width: W, height: H },
  { id: 'ast_blue', kind: 'image' as const, path: 'assets/ast_blue.png', duration: 4, width: W, height: H },
  { id: 'ast_white', kind: 'image' as const, path: 'assets/ast_white.png', duration: 4, width: W, height: H },
  { id: 'ast_gray', kind: 'image' as const, path: 'assets/ast_gray.png', duration: 4, width: W, height: H },
];

function project(extra: Record<string, unknown>): Project {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_scene001',
    name: 'Scene',
    width: W,
    height: H,
    fps: 10,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets,
    ...extra,
  });
}

function twoLayers(camera: Record<string, unknown>): Project {
  return project({
    camera: { enabled: true, ...camera },
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [{ id: 'clp_far', assetId: 'ast_red', start: 0, duration: 1, in: 0, x: 0.5, y: 0.3, scale: 0.4, z: 0 }],
      },
      {
        id: 'trk_v2',
        kind: 'video',
        clips: [{ id: 'clp_near', assetId: 'ast_blue', start: 0, duration: 1, in: 0, x: 0.5, y: 0.7, scale: 0.4, z: 0.5 }],
      },
    ],
  });
}

describe('2.5D scene render', () => {
  it('pans a nearer layer further than a far one when the camera moves', async () => {
    const moved = twoLayers({ x: 0.4 });
    const still = join(dir, 'pan.png');
    await exportStill(moved, { projectDir: dir, outPath: still, at: 0.5, ffmpegPath: paths.ffmpeg });
    const frame = await stillFrame(still);
    const red = centroidX(frame, (r, g, b) => r > 150 && g < 80 && b < 80);
    const blue = centroidX(frame, (r, g, b) => b > 150 && r < 80 && g < 80);
    expect(red.count).toBeGreaterThan(500);
    expect(blue.count).toBeGreaterThan(500);
    /* Camera moved left: both layers shift right of centre, the near layer further. */
    expect(red.x).toBeGreaterThan(160 + 8);
    expect(blue.x - 160).toBeGreaterThan(red.x - 160 + 8);
    const centred = join(dir, 'centred.png');
    await exportStill(twoLayers({}), { projectDir: dir, outPath: centred, at: 0.5, ffmpegPath: paths.ffmpeg });
    const centredFrame = await stillFrame(centred);
    expect(Math.abs(centroidX(centredFrame, (r, g, b) => r > 150 && g < 80 && b < 80).x - 160)).toBeLessThan(2);
    expect(Math.abs(centroidX(centredFrame, (r, g, b) => b > 150 && r < 80 && g < 80).x - 160)).toBeLessThan(2);
  });

  it('blurs a layer away from the focus plane with depth of field', async () => {
    const make = (aperture: number): Project =>
      project({
        camera: { enabled: true, aperture, focus: 1 },
        tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_w', assetId: 'ast_white', start: 0, duration: 1, in: 0, scale: 0.5, z: -0.5 }] }],
      });
    const sharpPath = join(dir, 'sharp.png');
    const blurPath = join(dir, 'blur.png');
    await exportStill(make(0), { projectDir: dir, outPath: sharpPath, at: 0.5, ffmpegPath: paths.ffmpeg });
    await exportStill(make(1), { projectDir: dir, outPath: blurPath, at: 0.5, ffmpegPath: paths.ffmpeg });
    const sharp = await stillFrame(sharpPath);
    const blurred = await stillFrame(blurPath);
    /* At depth 1.5 the half-scale layer spans x 107..213, y 60..120: the blur spreads its edge. */
    expect(rgb(sharp, 103, 90)[0]).toBeLessThan(8);
    expect(rgb(sharp, 108, 90)[0]).toBeGreaterThan(240);
    expect(rgb(blurred, 103, 90)[0]).toBeGreaterThan(10);
    expect(rgb(blurred, 108, 90)[0]).toBeLessThan(240);
  });

  it('shades a layer with a point light and leaves it flat with no lights', async () => {
    const make = (lights: unknown[]): Project =>
      project({
        camera: { enabled: true },
        lights,
        tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_g', assetId: 'ast_gray', start: 0, duration: 1, in: 0 }] }],
      });
    const flatPath = join(dir, 'flat.png');
    const litPath = join(dir, 'lit.png');
    await exportStill(make([]), { projectDir: dir, outPath: flatPath, at: 0.5, ffmpegPath: paths.ffmpeg });
    await exportStill(make([{ id: 'key', x: 0.5, y: 0.5, z: 1, color: '#FFFFFF', intensity: 1, radius: 4 }]), {
      projectDir: dir,
      outPath: litPath,
      at: 0.5,
      ffmpegPath: paths.ffmpeg,
    });
    const flat = await stillFrame(flatPath);
    const lit = await stillFrame(litPath);
    expect(Math.abs(rgb(flat, 160, 90)[0] - 128)).toBeLessThan(6);
    expect(rgb(lit, 160, 90)[0]).toBeGreaterThan(200);
    expect(rgb(lit, 4, 4)[0]).toBeLessThan(rgb(lit, 160, 90)[0]);
    expect(rgb(lit, 4, 4)[0]).toBeGreaterThan(128);
  });

  it('foreshortens a tilted layer and keeps its grade and opacity', async () => {
    const tilted = project({
      camera: { enabled: true },
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [{ id: 'clp_w', assetId: 'ast_white', start: 0, duration: 1, in: 0, scale: 0.8, rotateY: 30, opacity: 0.5 }],
        },
      ],
    });
    const out = join(dir, 'tilt.png');
    await exportStill(tilted, { projectDir: dir, outPath: out, at: 0.5, ffmpegPath: paths.ffmpeg });
    const frame = await stillFrame(out);
    /* The right edge turns away and pulls inward from x=288 to about x=242. */
    expect(rgb(frame, 270, 90)[0]).toBeLessThan(10);
    expect(rgb(frame, 200, 90)[0]).toBeGreaterThan(100);
    /* Opacity 0.5 over black halves the white layer. */
    expect(rgb(frame, 200, 90)[0]).toBeLessThan(160);
    expect(rgb(frame, 200, 90)[0]).toBeGreaterThan(100);
  });

  it('renders the same 3D frame in a still and in the film', async () => {
    const film = twoLayers({ x: 0.4 });
    const stillPath = join(dir, 'parity.png');
    await exportStill(film, { projectDir: dir, outPath: stillPath, at: 0.5, ffmpegPath: paths.ffmpeg });
    const outPath = join(dir, 'film.mp4');
    await renderProject(film, { projectDir: dir, outPath, ffmpegPath: paths.ffmpeg });
    const still = await stillFrame(stillPath);
    const video = await frameAt(outPath, 0.5);
    let total = 0;
    for (let i = 0; i < still.length; i += 1) total += Math.abs(still[i]! - video[i]!);
    const mean = total / still.length;
    expect(mean).toBeLessThan(8);
  });
});
