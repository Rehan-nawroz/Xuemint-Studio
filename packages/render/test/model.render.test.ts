import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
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

const CUBE_OBJ = `v -1 -1 -1
v 1 -1 -1
v 1 1 -1
v -1 1 -1
v -1 -1 1
v 1 -1 1
v 1 1 1
v -1 1 1
f 1 4 3 2
f 5 6 7 8
f 1 2 6 5
f 2 3 7 6
f 3 4 8 7
f 4 1 5 8
`;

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
  dir = await mkdtemp(join(tmpdir(), 'xuemint model render '));
  const assets = join(dir, 'assets');
  await mkdir(assets, { recursive: true });
  await writeFile(join(assets, 'ast_cube.obj'), CUBE_OBJ, 'utf8');
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=320x180', '-frames:v', '1', join(assets, 'ast_red.png')]);
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const assets = [
  { id: 'ast_cube', kind: 'model' as const, path: 'assets/ast_cube.obj', duration: null, width: null, height: null },
  { id: 'ast_red', kind: 'image' as const, path: 'assets/ast_red.png', duration: 4, width: W, height: H },
];

function project(extra: Record<string, unknown>): Project {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_model002',
    name: 'Model',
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

function modelProject(model: Record<string, unknown>, extra: Record<string, unknown> = {}, clipExtra: Record<string, unknown> = {}): Project {
  return project({
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [{ id: 'clp_m', assetId: 'ast_cube', start: 0, duration: 1, model, ...clipExtra }],
      },
    ],
    ...extra,
  });
}

const bright = (r: number, g: number, b: number): boolean => r > 120 && g > 120 && b > 120;

describe('3D model render', () => {
  it('draws a model layer over the background with transparent surroundings', async () => {
    const out = join(dir, 'cube.png');
    await exportStill(modelProject({ size: 0.8 }), { projectDir: dir, outPath: out, at: 0.5, ffmpegPath: paths.ffmpeg });
    const frame = await stillFrame(out);
    expect(rgb(frame, 2, 2)[0]).toBeLessThan(8);
    expect(rgb(frame, 160, 90)[0]).toBeGreaterThan(150);
    expect(litCount(frame, bright)).toBeGreaterThan(2000);
  });

  it('rotates the model over time with spin and keyframes', async () => {
    const spun = modelProject({ size: 0.8, spin: 90 });
    const a = join(dir, 'spin-a.png');
    const b = join(dir, 'spin-b.png');
    await exportStill(spun, { projectDir: dir, outPath: a, at: 0, ffmpegPath: paths.ffmpeg });
    await exportStill(spun, { projectDir: dir, outPath: b, at: 0.5, ffmpegPath: paths.ffmpeg });
    const fa = await stillFrame(a);
    const fb = await stillFrame(b);
    expect(diffCount(fa, fb)).toBeGreaterThan(500);
    const keyed = modelProject({ size: 0.8, keys: [{ at: 0, yaw: 0, ease: 'linear' }, { at: 1, yaw: 90, ease: 'linear' }] });
    const c = join(dir, 'keyed.png');
    await exportStill(keyed, { projectDir: dir, outPath: c, at: 0.5, ffmpegPath: paths.ffmpeg });
    const fc = await stillFrame(c);
    expect(diffCount(fa, fc)).toBeGreaterThan(500);
  });

  it('draws a wireframe and tints the model colour', async () => {
    const filled = join(dir, 'filled.png');
    const wire = join(dir, 'wire.png');
    const red = join(dir, 'red.png');
    await exportStill(modelProject({ size: 0.8 }), { projectDir: dir, outPath: filled, at: 0.5, ffmpegPath: paths.ffmpeg });
    await exportStill(modelProject({ size: 0.8, wireframe: true }), { projectDir: dir, outPath: wire, at: 0.5, ffmpegPath: paths.ffmpeg });
    await exportStill(modelProject({ size: 0.8, color: '#FF0000' }), { projectDir: dir, outPath: red, at: 0.5, ffmpegPath: paths.ffmpeg });
    const f = await stillFrame(filled);
    const w = await stillFrame(wire);
    const r = await stillFrame(red);
    expect(litCount(w, bright)).toBeGreaterThan(100);
    expect(litCount(w, bright)).toBeLessThan(litCount(f, bright) / 2);
    const centre = rgb(r, 160, 90);
    expect(centre[0]).toBeGreaterThan(150);
    expect(centre[1]).toBeLessThan(40);
    expect(centre[2]).toBeLessThan(40);
  });

  it('composites a model over a 2D layer and inside a composition', async () => {
    const mixed = project({
      tracks: [
        { id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_plate', assetId: 'ast_red', start: 0, duration: 1, in: 0 }] },
        { id: 'trk_v2', kind: 'video', clips: [{ id: 'clp_m', assetId: 'ast_cube', start: 0, duration: 1, model: { size: 0.6 } }] },
      ],
    });
    const out = join(dir, 'mixed.png');
    await exportStill(mixed, { projectDir: dir, outPath: out, at: 0.5, ffmpegPath: paths.ffmpeg });
    const frame = await stillFrame(out);
    expect(rgb(frame, 4, 4)[0]).toBeGreaterThan(150);
    expect(rgb(frame, 4, 4)[1]).toBeLessThan(60);
    expect(rgb(frame, 160, 90)[0]).toBeGreaterThan(120);
    expect(rgb(frame, 160, 90)[1]).toBeGreaterThan(120);
    const comp = project({
      compositions: [
        {
          id: 'cmp_1',
          name: 'Model comp',
          tracks: [{ id: 'trk_c1', kind: 'video', clips: [{ id: 'clp_cm', assetId: 'ast_cube', start: 0, duration: 1, model: { size: 0.7 } }] }],
        },
      ],
      tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_comp', compId: 'cmp_1', start: 0, duration: 1 }] }],
    });
    const compOut = join(dir, 'comp.png');
    await exportStill(comp, { projectDir: dir, outPath: compOut, at: 0.5, ffmpegPath: paths.ffmpeg });
    const compFrame = await stillFrame(compOut);
    expect(rgb(compFrame, 160, 90)[0]).toBeGreaterThan(150);
    expect(litCount(compFrame, bright)).toBeGreaterThan(2000);
  });

  it('projects a model layer through the 2.5D camera when it sits in depth', async () => {
    const centred = modelProject({ size: 0.6 }, { camera: { enabled: true } });
    const panned = modelProject({ size: 0.6 }, { camera: { enabled: true, x: 0.4 } }, { z: 0.4 });
    const a = join(dir, 'cam-a.png');
    const b = join(dir, 'cam-b.png');
    await exportStill(centred, { projectDir: dir, outPath: a, at: 0.5, ffmpegPath: paths.ffmpeg });
    await exportStill(panned, { projectDir: dir, outPath: b, at: 0.5, ffmpegPath: paths.ffmpeg });
    const fa = await stillFrame(a);
    const fb = await stillFrame(b);
    const ca = centroidX(fa, bright);
    const cb = centroidX(fb, bright);
    expect(ca.count).toBeGreaterThan(1000);
    expect(Math.abs(ca.x - 160)).toBeLessThan(3);
    expect(cb.x).toBeGreaterThan(160 + 8);
  });

  it('renders the same model frame in a still and in the film', async () => {
    const film = modelProject({ size: 0.8, spin: 90 });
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
