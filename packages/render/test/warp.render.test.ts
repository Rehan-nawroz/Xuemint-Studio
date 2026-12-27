import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, regularMeshPoints, type Project } from '@xuemint/schema';
import { exportStill, renderProject, resolveFfmpeg, type FfmpegPaths } from '../src/index.js';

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

async function frameRgb(file: string, at?: number): Promise<Buffer> {
  const args = ['-hide_banner', '-loglevel', 'error'];
  if (at !== undefined) args.push('-ss', String(at));
  args.push('-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1');
  return run('ffmpeg', args);
}

function pixel(data: Buffer, x: number, y: number): [number, number, number] {
  const i = (y * W + x) * 3;
  return [data[i]!, data[i + 1]!, data[i + 2]!];
}

function isRed(data: Buffer, x: number, y: number): boolean {
  const [r, g, b] = pixel(data, x, y);
  return r > 150 && g < 100 && b < 100;
}

function isGrey(data: Buffer, x: number, y: number): boolean {
  const [r, g, b] = pixel(data, x, y);
  return Math.abs(r - 32) < 24 && Math.abs(g - 32) < 24 && Math.abs(b - 32) < 24;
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

function project(warp: unknown, mask: unknown[] = []): Project {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_warp_render',
    name: 'Warp render',
    width: W,
    height: H,
    fps: 10,
    background: '#0000ff',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [{ id: 'ast_v', kind: 'video', path: 'assets/static.mp4', duration: 2, width: W, height: H }],
    tracks: [{ id: 'trk_v', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_v', start: 0, duration: 2, in: 0, warp, mask }] }],
  });
}

async function stillOf(film: Project, name: string, at = 0.5): Promise<Buffer> {
  const still = await exportStill(film, { projectDir: dir, at, outPath: join(dir, name), ffmpegPath: paths.ffmpeg });
  return frameRgb(still.outPath);
}

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-warp-render-'));
  const assets = join(dir, 'assets');
  await mkdir(assets, { recursive: true });
  await run(paths.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', `color=c=0x202020:s=${W}x${H}:r=10:d=2`,
    '-f', 'lavfi', '-i', 'color=c=red:s=80x60:r=10:d=2',
    '-filter_complex', '[0:v][1:v]overlay=x=120:y=60:shortest=1',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(assets, 'static.mp4'),
  ]);
});

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('control-point warp with real ffmpeg (A40)', () => {
  it('bends the picture with puppet pins and renders the same film', async () => {
    const pins = [
      { x: 0.25, y: 0.5, keyframes: [] },
      { x: 0.5, y: 0.5, keyframes: [{ at: 0, x: 0.65, y: 0.5 }] },
    ];
    const film = project({ pins, mesh: null, liquify: [] });
    const frame = await stillOf(film, 'pins-still.png');
    expect(isRed(frame, 250, 90)).toBe(true);
    expect(isGrey(frame, 130, 90)).toBe(true);
    expect(isGrey(frame, 80, 90)).toBe(true);
    const out = join(dir, 'pins.mp4');
    const rendered = await renderProject(film, { projectDir: dir, outPath: out, ffmpegPath: paths.ffmpeg });
    expect(rendered.frames).toBe(20);
    const filmFrame = await frameRgb(out, 0.5);
    expect(isRed(filmFrame, 250, 90)).toBe(true);
    expect(isGrey(filmFrame, 130, 90)).toBe(true);
  });

  it('warps the picture through a control mesh', async () => {
    const rest = regularMeshPoints(3, 3);
    const moved = rest.map((point, index) => (index === 4 ? { x: 0.65, y: 0.5 } : point));
    const film = project({ pins: [], mesh: { cols: 3, rows: 3, points: rest, keyframes: [{ at: 0, points: moved }] }, liquify: [] });
    const frame = await stillOf(film, 'mesh-still.png');
    expect(isRed(frame, 230, 90)).toBe(true);
    expect(isGrey(frame, 130, 90)).toBe(true);
  });

  it('applies liquify push, pinch, bulge and twirl strokes', async () => {
    const push = await stillOf(project({ pins: [], mesh: null, liquify: [{ mode: 'push', x: 0.5, y: 0.5, radius: 0.5, strength: 1, dx: 0.15, dy: 0 }] }), 'push.png');
    expect(isGrey(push, 160, 90)).toBe(true);
    expect(isRed(push, 208, 90)).toBe(true);
    const pinch = await stillOf(project({ pins: [], mesh: null, liquify: [{ mode: 'pinch', x: 0.5, y: 0.5, radius: 0.5, strength: 0.8 }] }), 'pinch.png');
    expect(isGrey(pinch, 190, 90)).toBe(true);
    expect(isRed(pinch, 170, 90)).toBe(true);
    const bulge = await stillOf(project({ pins: [], mesh: null, liquify: [{ mode: 'bulge', x: 0.5, y: 0.5, radius: 0.5, strength: 0.8 }] }), 'bulge.png');
    expect(isRed(bulge, 210, 90)).toBe(true);
    const twirl = await stillOf(project({ pins: [], mesh: null, liquify: [{ mode: 'twirl', x: 0.5, y: 0.5, radius: 0.5, strength: 0.8 }] }), 'twirl.png');
    expect(isGrey(twirl, 195, 90)).toBe(true);
  });

  it('follows keyframed pins over time', async () => {
    const pins = [{ x: 0.5, y: 0.5, keyframes: [{ at: 0, x: 0.5, y: 0.5 }, { at: 2, x: 0.65, y: 0.5 }] }];
    const film = project({ pins, mesh: null, liquify: [] });
    const early = await stillOf(film, 'pin-early.png', 0.2);
    expect(isGrey(early, 208, 90)).toBe(true);
    expect(isRed(early, 160, 90)).toBe(true);
    const late = await stillOf(film, 'pin-late.png', 1.8);
    expect(isRed(late, 208, 90)).toBe(true);
    expect(isGrey(late, 130, 90)).toBe(true);
  });

  it('bakes an inpaint fill into the warped picture', async () => {
    const mask = {
      shape: 'rect',
      points: [{ x: 110 / W, y: 50 / H }, { x: 210 / W, y: 130 / H }],
      feather: 0,
      mode: 'inpaint',
      inpaintRadius: 0.2,
    };
    const film = project({ pins: [], mesh: null, liquify: [{ mode: 'push', x: 0.5, y: 0.5, radius: 0.5, strength: 1, dx: 0.15, dy: 0 }] }, [mask]);
    const frame = await stillOf(film, 'inpaint-warp.png');
    expect(countRed(frame)).toBe(0);
    expect(isGrey(frame, 160, 90)).toBe(true);
    expect(isGrey(frame, 208, 90)).toBe(true);
  });
});
