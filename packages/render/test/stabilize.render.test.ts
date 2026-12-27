import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, solveStabilize, type CameraSample, type Project } from '@xuemint/schema';
import { exportStill, prepareStabilize, renderProject, resolveFfmpeg, trackClip, type FfmpegPaths } from '../src/index.js';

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

function whiteCentroid(data: Buffer): { count: number; x: number; y: number } {
  let count = 0;
  let sx = 0;
  let sy = 0;
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const [r, g, b] = pixel(data, x, y);
      if (r > 200 && g > 200 && b > 200) {
        count += 1;
        sx += x;
        sy += y;
      }
    }
  }
  return { count, x: count === 0 ? 0 : sx / count, y: count === 0 ? 0 : sy / count };
}

let paths: FfmpegPaths;
let dir: string;

function baseDoc(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 4,
    id: 'prj_stab_render',
    name: 'Stabilize render',
    width: W,
    height: H,
    fps: 10,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [{ id: 'ast_s', kind: 'video', path: 'assets/shaky.mp4', duration: 2, width: W, height: H }],
    tracks: [{ id: 'trk_v', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_s', start: 0, duration: 2, in: 0 }] }],
    ...overrides,
  };
}

let camera: CameraSample[] = [];
let path: ReturnType<typeof solveStabilize> = [];

function stabilizedProject(crop = 0.2): Project {
  return parseProject(
    baseDoc({
      tracks: [
        {
          id: 'trk_v',
          kind: 'video',
          clips: [
            {
              id: 'clp_a',
              assetId: 'ast_s',
              start: 0,
              duration: 2,
              in: 0,
              stabilize: { smoothness: 0.5, crop, method: 'position', rollingShutter: 0, path: solveStabilize(camera, { smoothness: 0.5, crop, method: 'position', aspect: W / H }) },
            },
          ],
        },
      ],
    }),
  );
}

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-stabilize-render-'));
  const assets = join(dir, 'assets');
  await mkdir(assets, { recursive: true });
  await run(paths.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', `color=c=0x202020:s=${W}x${H}:r=10:d=2`,
    '-f', 'lavfi', '-i', 'color=c=white:s=40x40:r=10:d=2',
    '-filter_complex', "[0:v][1:v]overlay=x='140+40*sin(2*PI*t*0.5)':y='70+15*sin(2*PI*t*0.75)':shortest=1",
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(assets, 'shaky.mp4'),
  ]);
  const project = parseProject(baseDoc());
  const tracked = await trackClip(project, dir, { clipId: 'clp_a', kind: 'camera', ffmpeg: paths.ffmpeg });
  camera = tracked.samples.map((sample) => ({ at: sample.at, x: sample.x, y: sample.y, scale: sample.scale, rotation: sample.rotation }));
  path = solveStabilize(camera, { smoothness: 0.5, crop: 0.2, method: 'position', aspect: W / H });
});

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('stabilize with real ffmpeg (A37)', () => {
  it('measures the shake and solves a correction path', () => {
    expect(camera.length).toBe(20);
    expect(Math.max(...camera.map((sample) => Math.abs(sample.x)))).toBeGreaterThan(0.1);
    expect(path.length).toBe(20);
    expect(path.some((sample) => Math.abs(sample.x) > 0.01)).toBe(true);
    expect(path.every((sample) => sample.scale > 1.5)).toBe(true);
  });

  it('prepareStabilize writes a canvas-sized PNG sequence and cleans up', async () => {
    const project = stabilizedProject();
    const prepared = await prepareStabilize(project, { projectDir: dir, fps: 10, ffmpeg: paths.ffmpeg });
    expect(prepared.files.clp_a).toBeDefined();
    expect(prepared.files.clp_a!.width).toBe(W);
    expect(prepared.files.clp_a!.height).toBe(H);
    const first = join(dir, '.xuemint', 'stabilize', 'clp_a', 'frame-000001.png');
    const last = join(dir, '.xuemint', 'stabilize', 'clp_a', 'frame-000020.png');
    expect((await stat(first)).size).toBeGreaterThan(100);
    expect((await stat(last)).size).toBeGreaterThan(100);
    await prepared.cleanup();
    await expect(stat(join(dir, '.xuemint', 'stabilize', 'clp_a'))).rejects.toThrow();
  });

  it('holds the square steady and covers the edges in stills', async () => {
    const plain = parseProject(baseDoc());
    const shakyCentroids: number[] = [];
    for (const at of [0.25, 0.5, 0.75, 1, 1.25, 1.5]) {
      const out = await exportStill(plain, { projectDir: dir, at, outPath: join(dir, `shaky-${at}.png`), ffmpegPath: paths.ffmpeg });
      shakyCentroids.push(whiteCentroid(await frameRgb(out.outPath)).x);
    }
    const shakyRange = Math.max(...shakyCentroids) - Math.min(...shakyCentroids);
    expect(shakyRange).toBeGreaterThan(50);

    const project = stabilizedProject();
    const steadyCentroids: number[] = [];
    for (const at of [0.25, 0.5, 0.75, 1, 1.25, 1.5]) {
      const out = await exportStill(project, { projectDir: dir, at, outPath: join(dir, `steady-${at}.png`), ffmpegPath: paths.ffmpeg });
      const frame = await frameRgb(out.outPath);
      const centroid = whiteCentroid(frame);
      expect(centroid.count).toBeGreaterThan(500);
      steadyCentroids.push(centroid.x);
      for (const [x, y] of [
        [2, 2],
        [W - 3, 2],
        [2, H - 3],
        [W - 3, H - 3],
      ] as const) {
        const [r, g, b] = pixel(frame, x, y);
        expect(r).toBeGreaterThan(15);
        expect(g).toBeGreaterThan(15);
        expect(b).toBeGreaterThan(15);
      }
    }
    const steadyRange = Math.max(...steadyCentroids) - Math.min(...steadyCentroids);
    expect(steadyRange).toBeLessThan(30);
  });

  it('clamps the correction to identity when crop is 0', async () => {
    const project = stabilizedProject(0);
    const centroids: number[] = [];
    for (const at of [0.25, 0.5, 0.75, 1, 1.25, 1.5]) {
      const out = await exportStill(project, { projectDir: dir, at, outPath: join(dir, `nocrop-${at}.png`), ffmpegPath: paths.ffmpeg });
      centroids.push(whiteCentroid(await frameRgb(out.outPath)).x);
    }
    expect(Math.max(...centroids) - Math.min(...centroids)).toBeGreaterThan(50);
  });

  it('renders the stabilised film matching the stills', async () => {
    const project = stabilizedProject();
    const out = join(dir, 'steady.mp4');
    const result = await renderProject(project, { projectDir: dir, outPath: out, ffmpegPath: paths.ffmpeg });
    expect(result.frames).toBe(20);
    const stillMid = await exportStill(project, { projectDir: dir, at: 0.5, outPath: join(dir, 'steady-mid.png'), ffmpegPath: paths.ffmpeg });
    const stillLate = await exportStill(project, { projectDir: dir, at: 1.5, outPath: join(dir, 'steady-late.png'), ffmpegPath: paths.ffmpeg });
    const mid = whiteCentroid(await frameRgb(stillMid.outPath));
    const late = whiteCentroid(await frameRgb(stillLate.outPath));
    const filmMid = whiteCentroid(await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', '0.5', '-i', out, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']));
    const filmLate = whiteCentroid(await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', '1.5', '-i', out, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']));
    expect(filmMid.count).toBeGreaterThan(500);
    expect(filmLate.count).toBeGreaterThan(500);
    expect(Math.abs(filmMid.x - mid.x)).toBeLessThan(4);
    expect(Math.abs(filmLate.x - late.x)).toBeLessThan(4);
    expect(Math.abs(filmMid.x - filmLate.x)).toBeLessThan(30);
  });
});
