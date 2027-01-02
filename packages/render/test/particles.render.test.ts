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

async function stillFrame(file: string): Promise<Buffer> {
  const { stdout } = await run('ffmpeg', ['-i', file, '-frames:v', '1', '-vf', 'format=rgb24', '-f', 'rawvideo', 'pipe:1']);
  expect(stdout.length).toBe(W * H * 3);
  return stdout;
}

async function frameAt(file: string, at: number): Promise<Buffer> {
  const { stdout } = await run('ffmpeg', ['-ss', String(at), '-i', file, '-frames:v', '1', '-vf', 'format=rgb24', '-f', 'rawvideo', 'pipe:1']);
  expect(stdout.length).toBe(W * H * 3);
  return stdout;
}

function rgb(buf: Buffer, x: number, y: number): [number, number, number] {
  const i = (y * W + x) * 3;
  return [buf[i]!, buf[i + 1]!, buf[i + 2]!];
}

function litCount(buf: Buffer, test: (r: number, g: number, b: number) => boolean): number {
  let count = 0;
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const [r, g, b] = rgb(buf, x, y);
      if (test(r, g, b)) count += 1;
    }
  }
  return count;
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

function diffCount(a: Buffer, b: Buffer): number {
  let count = 0;
  for (let i = 0; i < a.length; i += 3) {
    if (Math.abs(a[i]! - b[i]!) > 24 || Math.abs(a[i + 1]! - b[i + 1]!) > 24 || Math.abs(a[i + 2]! - b[i + 2]!) > 24) count += 1;
  }
  return count;
}

let paths: FfmpegPaths;
let dir: string;

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint particles render '));
  const assets = join(dir, 'assets');
  await mkdir(assets, { recursive: true });
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=320x180', '-frames:v', '1', join(assets, 'ast_red.png')]);
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=40x20', '-frames:v', '1', join(assets, 'bill.png')]);
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const assets = [
  { id: 'ast_red', kind: 'image' as const, path: 'assets/ast_red.png', duration: 4, width: W, height: H },
  { id: 'ast_bill', kind: 'image' as const, path: 'assets/bill.png', duration: null, width: 40, height: 20 },
];

function project(extra: Record<string, unknown>): Project {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_particle2',
    name: 'Particles',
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

function particleProject(particles: Record<string, unknown>, extra: Record<string, unknown> = {}, clipExtra: Record<string, unknown> = {}): Project {
  return project({
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [{ id: 'clp_p', assetId: null, start: 0, duration: 1, particles, ...clipExtra }],
      },
    ],
    ...extra,
  });
}

const bright = (r: number, g: number, b: number): boolean => r > 120 && g > 120 && b > 120;

const stillDust = {
  preset: 'dust',
  seed: 1,
  count: 40,
  speed: 0,
  gravity: 0,
  wind: 0,
  turbulence: 0,
  fade: 'none',
  size: 0.03,
  color: '#FFFFFF',
  color2: '#FFFFFF',
  opacity: 1,
  blend: 'normal',
  emitter: { x: 0.5, y: 0.5, width: 0.4, height: 0.4 },
};

describe('particle render', () => {
  it('draws a particle layer over the background with transparent surroundings', async () => {
    const out = join(dir, 'dust.png');
    await exportStill(particleProject(stillDust), { projectDir: dir, outPath: out, at: 0.5, ffmpegPath: paths.ffmpeg });
    const frame = await stillFrame(out);
    expect(rgb(frame, 2, 2)[0]).toBeLessThan(8);
    expect(litCount(frame, bright)).toBeGreaterThan(100);
    expect(litCount(frame, bright)).toBeLessThan(W * H * 0.5);
  });

  it('animates particles over time and loops exactly after one lifetime', async () => {
    const burst = particleProject({ preset: 'sparks', seed: 2, count: 80, lifetime: 1, loop: false });
    const a = join(dir, 'burst-a.png');
    const b = join(dir, 'burst-b.png');
    await exportStill(burst, { projectDir: dir, outPath: a, at: 0.2, ffmpegPath: paths.ffmpeg });
    await exportStill(burst, { projectDir: dir, outPath: b, at: 0.8, ffmpegPath: paths.ffmpeg });
    const fa = await stillFrame(a);
    const fb = await stillFrame(b);
    expect(litCount(fa, (r, g, b) => r > 100 && g > 40)).toBeGreaterThan(20);
    expect(diffCount(fa, fb)).toBeGreaterThan(100);
    const loop = particleProject({ preset: 'sparks', seed: 2, count: 80, lifetime: 1, loop: true }, {}, { duration: 2 });
    const c = join(dir, 'loop-a.png');
    const d = join(dir, 'loop-b.png');
    await exportStill(loop, { projectDir: dir, outPath: c, at: 0.2, ffmpegPath: paths.ffmpeg });
    await exportStill(loop, { projectDir: dir, outPath: d, at: 1.2, ffmpegPath: paths.ffmpeg });
    const fc = await stillFrame(c);
    const fd = await stillFrame(d);
    expect(diffCount(fc, fd)).toBeLessThan(50);
  });

  it('composites a particle layer over a 2D layer and inside a composition', async () => {
    const mixed = project({
      tracks: [
        { id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_plate', assetId: 'ast_red', start: 0, duration: 1, in: 0 }] },
        { id: 'trk_v2', kind: 'video', clips: [{ id: 'clp_p', assetId: null, start: 0, duration: 1, particles: stillDust }] },
      ],
    });
    const out = join(dir, 'mixed.png');
    await exportStill(mixed, { projectDir: dir, outPath: out, at: 0.5, ffmpegPath: paths.ffmpeg });
    const frame = await stillFrame(out);
    expect(rgb(frame, 4, 4)[0]).toBeGreaterThan(150);
    expect(rgb(frame, 4, 4)[1]).toBeLessThan(60);
    expect(litCount(frame, bright)).toBeGreaterThan(100);
    const comp = project({
      compositions: [
        {
          id: 'cmp_1',
          name: 'Particle comp',
          tracks: [{ id: 'trk_c1', kind: 'video', clips: [{ id: 'clp_cp', assetId: null, start: 0, duration: 1, particles: stillDust }] }],
        },
      ],
      tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_comp', compId: 'cmp_1', start: 0, duration: 1 }] }],
    });
    const compOut = join(dir, 'comp.png');
    await exportStill(comp, { projectDir: dir, outPath: compOut, at: 0.5, ffmpegPath: paths.ffmpeg });
    const compFrame = await stillFrame(compOut);
    expect(litCount(compFrame, bright)).toBeGreaterThan(100);
  });

  it('draws custom sprite artwork for particles instead of the built-in shape colour', async () => {
    const out = join(dir, 'sprite.png');
    const layer = {
      preset: 'dust',
      seed: 1,
      count: 1,
      sprite: 'ast_bill',
      speed: 0,
      gravity: 0,
      wind: 0,
      turbulence: 0,
      fade: 'none',
      size: 0.2,
      opacity: 1,
      blend: 'normal',
      color: '#00FF00',
      color2: '#00FF00',
      emitter: { x: 0.5, y: 0.5, width: 0, height: 0 },
      lifetime: 4,
      loop: true,
    };
    await exportStill(particleProject(layer), { projectDir: dir, outPath: out, at: 0.5, ffmpegPath: paths.ffmpeg });
    const frame = await stillFrame(out);
    expect(rgb(frame, 160, 90)[2]).toBeGreaterThan(150);
    expect(rgb(frame, 160, 90)[0]).toBeLessThan(80);
    expect(litCount(frame, (r, g, b) => b > 120 && r < 100 && g < 100)).toBeGreaterThan(100);
    expect(rgb(frame, 2, 2)[2]).toBeLessThan(20);
  });

  it('projects a particle layer through the 2.5D camera when it sits in depth', async () => {
    const centred = particleProject(stillDust, { camera: { enabled: true } });
    const panned = particleProject(stillDust, { camera: { enabled: true, x: 0.4 } }, { z: 0.4 });
    const a = join(dir, 'cam-a.png');
    const b = join(dir, 'cam-b.png');
    await exportStill(centred, { projectDir: dir, outPath: a, at: 0.5, ffmpegPath: paths.ffmpeg });
    await exportStill(panned, { projectDir: dir, outPath: b, at: 0.5, ffmpegPath: paths.ffmpeg });
    const fa = await stillFrame(a);
    const fb = await stillFrame(b);
    const ca = centroidX(fa, bright);
    const cb = centroidX(fb, bright);
    expect(ca.count).toBeGreaterThan(100);
    expect(cb.x).toBeGreaterThan(ca.x + 8);
  });

  it('projects a custom sprite particle through the 2.5D camera', async () => {
    const out = join(dir, 'cam-sprite.png');
    const layer = {
      preset: 'dust',
      seed: 1,
      count: 1,
      sprite: 'ast_bill',
      speed: 0,
      gravity: 0,
      wind: 0,
      turbulence: 0,
      fade: 'none',
      size: 0.2,
      opacity: 1,
      blend: 'normal',
      emitter: { x: 0.5, y: 0.5, width: 0, height: 0 },
      lifetime: 4,
      loop: true,
    };
    await exportStill(particleProject(layer, { camera: { enabled: true } }), { projectDir: dir, outPath: out, at: 0.5, ffmpegPath: paths.ffmpeg });
    const frame = await stillFrame(out);
    expect(rgb(frame, 160, 90)[2]).toBeGreaterThan(150);
    expect(rgb(frame, 160, 90)[0]).toBeLessThan(80);
  });

  it('renders the same particle frame in a still and in the film', async () => {
    const film = particleProject({ preset: 'snow', seed: 4, count: 60 });
    const stillPath = join(dir, 'parity.png');
    await exportStill(film, { projectDir: dir, outPath: stillPath, at: 0.5, ffmpegPath: paths.ffmpeg });
    const out = join(dir, 'film.mp4');
    await renderProject(film, { projectDir: dir, outPath: out, ffmpegPath: paths.ffmpeg });
    const probe = await run(paths.ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,nb_frames,r_frame_rate', '-of', 'csv=p=0', out]);
    expect(probe.stdout.toString('utf8').trim()).toBe('320,180,10/1,10');
    const still = await stillFrame(stillPath);
    const filmFrame = await frameAt(out, 0.5);
    expect(diffCount(still, filmFrame)).toBeLessThan(200);
  });
});

describe('bokeh, light-leak and streak render presets (BP9)', () => {
  it('renders drifting soft bokeh orbs that animate over time', async () => {
    const bokeh = particleProject({ preset: 'bokeh', seed: 2 });
    const a = join(dir, 'bokeh-a.png');
    const b = join(dir, 'bokeh-b.png');
    await exportStill(bokeh, { projectDir: dir, outPath: a, at: 0.5, ffmpegPath: paths.ffmpeg });
    await exportStill(bokeh, { projectDir: dir, outPath: b, at: 2.5, ffmpegPath: paths.ffmpeg });
    const fa = await stillFrame(a);
    const fb = await stillFrame(b);
    const warm = (r: number, g: number, b: number): boolean => r > 90 && g > 70 && b > 40;
    expect(litCount(fa, warm)).toBeGreaterThan(150);
    expect(litCount(fa, warm)).toBeLessThan(W * H * 0.85);
    expect(diffCount(fa, fb)).toBeGreaterThan(100);
  });

  it('renders a warm light leak hugging the left edge', async () => {
    const leak = particleProject({ preset: 'light-leak', seed: 3 });
    const out = join(dir, 'leak.png');
    await exportStill(leak, { projectDir: dir, outPath: out, at: 1, ffmpegPath: paths.ffmpeg });
    const frame = await stillFrame(out);
    const warm = (r: number, g: number, b: number): boolean => r > 50 && r > g && g > b;
    let left = 0;
    let right = 0;
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        const [r, g, b] = rgb(frame, x, y);
        if (!warm(r, g, b)) continue;
        if (x < W / 3) left += 1;
        else if (x > (W * 2) / 3) right += 1;
      }
    }
    expect(left).toBeGreaterThan(300);
    expect(left).toBeGreaterThan(right * 2);
    expect(rgb(frame, W - 3, H / 2)[0]).toBeLessThan(60);
  });

  it('renders a horizontal anamorphic streak on black', async () => {
    const streak = particleProject({ preset: 'streak', seed: 1, color: '#FFFFFF', color2: '#FFFFFF' });
    const out = join(dir, 'streak.png');
    await exportStill(streak, { projectDir: dir, outPath: out, at: 0.5, ffmpegPath: paths.ffmpeg });
    const frame = await stillFrame(out);
    const white = (r: number, g: number, b: number): boolean => r > 150 && g > 150 && b > 150;
    expect(rgb(frame, W / 2, H / 2)[0]).toBeGreaterThan(200);
    expect(litCount(frame, white)).toBeGreaterThan(150);
    expect(rgb(frame, W / 2, 2)[0]).toBeLessThan(20);
    let row = 0;
    let column = 0;
    for (let x = 0; x < W; x += 1) if (white(...rgb(frame, x, H / 2))) row += 1;
    for (let y = 0; y < H; y += 1) if (white(...rgb(frame, W / 2, y))) column += 1;
    expect(row).toBeGreaterThan(W * 0.5);
    expect(row).toBeGreaterThan(column * 4);
  });
});
