import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { encodePng, exportStill, renderProject, resolveFfmpeg, type FfmpegPaths } from '../src/index.js';

const W = 320;
const H = 180;

function run(bin: string, args: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 64 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve(stdout);
    });
  });
}

async function frameRgb(file: string): Promise<Buffer> {
  return run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
}

function pixel(data: Buffer, x: number, y: number): [number, number, number] {
  const i = (y * W + x) * 3;
  return [data[i]!, data[i + 1]!, data[i + 2]!];
}

function countRed(data: Buffer): number {
  let count = 0;
  for (let i = 0; i < data.length; i += 3) {
    if (data[i]! > 150 && data[i + 1]! < 100 && data[i + 2]! < 100) count += 1;
  }
  return count;
}

let paths: FfmpegPaths;
let dir: string;

function baseDoc(asset: string, mask: unknown[], background = '#0000ff'): Record<string, unknown> {
  return {
    schemaVersion: 4,
    id: 'prj_inpaint_render',
    name: 'Inpaint render',
    width: W,
    height: H,
    fps: 10,
    background,
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [{ id: 'ast_v', kind: 'video', path: `assets/${asset}`, duration: 2, width: W, height: H }],
    tracks: [{ id: 'trk_v', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_v', start: 0, duration: 2, in: 0, mask }] }],
  };
}

function project(asset: string, mask: unknown[], background = '#0000ff'): Project {
  return parseProject(baseDoc(asset, mask, background));
}

const SQUARE_MASK = {
  shape: 'rect',
  points: [{ x: 110 / W, y: 50 / H }, { x: 210 / W, y: 130 / H }],
  feather: 0,
  mode: 'inpaint',
  inpaintRadius: 0.2,
};

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-inpaint-render-'));
  const assets = join(dir, 'assets');
  await mkdir(assets, { recursive: true });
  await run(paths.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', `color=c=0x202020:s=${W}x${H}:r=10:d=2`,
    '-f', 'lavfi', '-i', 'color=c=red:s=80x60:r=10:d=2',
    '-filter_complex', '[0:v][1:v]overlay=x=120:y=60:shortest=1',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(assets, 'static.mp4'),
  ]);
  await run(paths.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', `color=c=0x202020:s=${W}x${H}:r=10:d=2`,
    '-f', 'lavfi', '-i', 'color=c=red:s=40x40:r=10:d=2',
    '-filter_complex', "[0:v][1:v]overlay=x='60+80*t':y='70':shortest=1",
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(assets, 'moving.mp4'),
  ]);
  const stripes = Buffer.alloc(W * H * 4);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const i = (y * W + x) * 4;
      const red = x >= 120 && x < 200 && y >= 60 && y < 120;
      const v = x % 16 < 8 ? 60 : 200;
      stripes[i] = red ? 220 : v;
      stripes[i + 1] = red ? 30 : v;
      stripes[i + 2] = red ? 30 : v;
      stripes[i + 3] = 255;
    }
  }
  await writeFile(join(assets, 'stripes.png'), encodePng(W, H, stripes));
  await run(paths.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-loop', '1', '-framerate', '10', '-i', join(assets, 'stripes.png'),
    '-t', '2', '-r', '10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(assets, 'stripes.mp4'),
  ]);
});

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('content-aware fill with real ffmpeg (A39)', () => {
  it('removes a red square from a still and a rendered film', async () => {
    const film = project('static.mp4', [SQUARE_MASK]);
    const still = await exportStill(film, { projectDir: dir, at: 0.5, outPath: join(dir, 'static-still.png'), ffmpegPath: paths.ffmpeg });
    const frame = await frameRgb(still.outPath);
    expect(countRed(frame)).toBe(0);
    const centre = pixel(frame, 160, 90);
    expect(Math.abs(centre[0] - 32)).toBeLessThan(20);
    expect(Math.abs(centre[1] - 32)).toBeLessThan(20);
    expect(Math.abs(centre[2] - 32)).toBeLessThan(20);
    const corner = pixel(frame, 10, 10);
    expect(Math.abs(corner[0] - 32)).toBeLessThan(20);

    const out = join(dir, 'static.mp4');
    const rendered = await renderProject(film, { projectDir: dir, outPath: out, ffmpegPath: paths.ffmpeg });
    expect(rendered.frames).toBe(20);
    const filmFrame = await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', '0.5', '-i', out, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
    expect(countRed(filmFrame)).toBe(0);
    const filmCentre = pixel(filmFrame, 160, 90);
    expect(Math.abs(filmCentre[0] - 32)).toBeLessThan(20);
  });

  it('fills a striped background with stripes instead of a flat blur', async () => {
    const film = project('stripes.mp4', [SQUARE_MASK]);
    const still = await exportStill(film, { projectDir: dir, at: 0.5, outPath: join(dir, 'stripes-still.png'), ffmpegPath: paths.ffmpeg });
    const frame = await frameRgb(still.outPath);
    expect(countRed(frame)).toBe(0);
    let dark = 0;
    let light = 0;
    for (let y = 60; y < 120; y += 1) {
      for (let x = 120; x < 200; x += 1) {
        const [r] = pixel(frame, x, y);
        if (r < 110) dark += 1;
        if (r > 150) light += 1;
      }
    }
    expect(dark).toBeGreaterThan(400);
    expect(light).toBeGreaterThan(400);
  });

  it('follows a moving object with keyframed inpaint masks', async () => {
    const keyed = {
      shape: 'rect',
      points: [{ x: 0.15, y: 0.35 }, { x: 0.35, y: 0.65 }],
      feather: 0,
      mode: 'inpaint',
      inpaintRadius: 0.2,
      keyframes: [
        { at: 0, points: [{ x: 0.15, y: 0.35 }, { x: 0.35, y: 0.65 }], ease: 'linear' },
        { at: 2, points: [{ x: 0.65, y: 0.35 }, { x: 0.85, y: 0.65 }], ease: 'linear' },
      ],
    };
    const film = project('moving.mp4', [keyed]);
    for (const at of [0.5, 1, 1.5]) {
      const still = await exportStill(film, { projectDir: dir, at, outPath: join(dir, `moving-${at}.png`), ffmpegPath: paths.ffmpeg });
      const frame = await frameRgb(still.outPath);
      expect(countRed(frame)).toBe(0);
    }
  });

  it('keeps a hide mask working alongside an inpaint mask', async () => {
    const hide = {
      shape: 'rect',
      points: [{ x: 0, y: 0 }, { x: 0.15, y: 0.25 }],
      feather: 0,
      mode: 'hide',
    };
    const film = project('static.mp4', [SQUARE_MASK, hide]);
    const still = await exportStill(film, { projectDir: dir, at: 0.5, outPath: join(dir, 'combined.png'), ffmpegPath: paths.ffmpeg });
    const frame = await frameRgb(still.outPath);
    expect(countRed(frame)).toBe(0);
    const centre = pixel(frame, 160, 90);
    expect(Math.abs(centre[0] - 32)).toBeLessThan(20);
    const hidden = pixel(frame, 5, 5);
    expect(hidden[2]).toBeGreaterThan(180);
    expect(hidden[0]).toBeLessThan(80);
    const outside = pixel(frame, 300, 170);
    expect(Math.abs(outside[0] - 32)).toBeLessThan(20);
  });
});
