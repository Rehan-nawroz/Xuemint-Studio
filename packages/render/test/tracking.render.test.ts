import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { exportStill, resolveFfmpeg, trackClip, type FfmpegPaths } from '../src/index.js';

function run(bin: string, args: string[]): Promise<{ stdout: Buffer; stderr: Buffer }> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 32 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve({ stdout, stderr });
    });
  });
}

async function pixelAt(file: string, x: number, y: number): Promise<{ r: number; g: number; b: number }> {
  const { stdout } = await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file, '-vf', `crop=2:2:${x}:${y},format=rgb24`, '-f', 'rawvideo', 'pipe:1']);
  expect(stdout.length).toBeGreaterThanOrEqual(12);
  const sum = [0, 0, 0];
  for (let pixel = 0; pixel < 4; pixel += 1) {
    for (let channel = 0; channel < 3; channel += 1) sum[channel]! += stdout[pixel * 3 + channel]!;
  }
  return { r: sum[0]! / 4, g: sum[1]! / 4, b: sum[2]! / 4 };
}

const isRed = (p: { r: number; g: number; b: number }): boolean => p.r > 170 && p.g < 70 && p.b < 70;

let paths: FfmpegPaths;
let dir: string;

function baseDoc(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 4,
    id: 'prj_track_render',
    name: 'Track render',
    width: 320,
    height: 180,
    fps: 10,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      { id: 'ast_m', kind: 'video', path: 'assets/moving.mp4', duration: 2, width: 320, height: 180 },
      { id: 'ast_p', kind: 'video', path: 'assets/pan.mp4', duration: 2, width: 320, height: 180 },
      { id: 'ast_f', kind: 'video', path: 'assets/face.mp4', duration: 2, width: 320, height: 180 },
      { id: 'ast_red', kind: 'image', path: 'assets/red.png', duration: null, width: 40, height: 40 },
    ],
    tracks: [
      {
        id: 'trk_v',
        kind: 'video',
        clips: [
          { id: 'clp_m', assetId: 'ast_m', start: 0, duration: 2, in: 0 },
          { id: 'clp_p', assetId: 'ast_p', start: 0, duration: 2, in: 0 },
          { id: 'clp_f', assetId: 'ast_f', start: 0, duration: 2, in: 0 },
        ],
      },
    ],
    ...overrides,
  };
}

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-track-render-'));
  const assets = join(dir, 'assets');
  await mkdir(assets, { recursive: true });
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=40x40:d=1', '-frames:v', '1', join(assets, 'square.png')]);
  await run(paths.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=black:s=320x180:r=10:d=2',
    '-loop', '1', '-framerate', '10', '-i', join(assets, 'square.png'),
    '-filter_complex', "[0:v][1:v]overlay=x='100+t*40':y=60:shortest=1",
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(assets, 'moving.mp4'),
  ]);
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=480x180:d=1', '-frames:v', '1', join(assets, 'big.png')]);
  await run(paths.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-loop', '1', '-framerate', '10', '-i', join(assets, 'big.png'),
    '-vf', "crop=320:180:x='t*40':y=0", '-t', '2', '-r', '10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(assets, 'pan.mp4'),
  ]);
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0xE0AC69:s=40x40', '-frames:v', '1', join(assets, 'skin.png')]);
  await run(paths.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=black:s=320x180:r=10:d=2',
    '-loop', '1', '-framerate', '10', '-i', join(assets, 'skin.png'),
    '-filter_complex', "[0:v][1:v]overlay=x='80+t*30':y=50:shortest=1",
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(assets, 'face.mp4'),
  ]);
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=40x40', '-frames:v', '1', join(assets, 'red.png')]);
});

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('trackClip with real ffmpeg (A36)', () => {
  it('tracks a moving square with a point track on the source clock', async () => {
    const project = parseProject(baseDoc());
    const result = await trackClip(project, dir, {
      clipId: 'clp_m',
      kind: 'point',
      region: { x: 100 / 320, y: 60 / 180, width: 40 / 320, height: 40 / 180 },
      ffmpeg: paths.ffmpeg,
    });
    expect(result.assetId).toBe('ast_m');
    expect(result.kind).toBe('point');
    expect(result.samples).toHaveLength(20);
    expect(result.samples[0]!.at).toBe(0);
    expect(result.samples[0]!.x).toBeCloseTo(120 / 320, 2);
    expect(result.samples[0]!.y).toBeCloseTo(80 / 180, 2);
    const atOne = result.samples.find((sample) => Math.abs(sample.at - 1) < 1e-6)!;
    expect(atOne.x).toBeCloseTo(160 / 320, 2);
    expect(atOne.y).toBeCloseTo(80 / 180, 2);
    expect(result.samples[19]!.x).toBeCloseTo(196 / 320, 2);
    expect(result.samples[19]!.confidence).toBeGreaterThan(0.8);
    expect(result.samples[19]!.scale).toBe(1);
  });

  it('tracks whole-frame camera motion relative to the first sample', async () => {
    const project = parseProject(baseDoc());
    const result = await trackClip(project, dir, { clipId: 'clp_p', kind: 'camera', ffmpeg: paths.ffmpeg });
    expect(result.region).toEqual({ x: 0, y: 0, width: 1, height: 1 });
    expect(result.samples).toHaveLength(20);
    expect(result.samples[0]!.x).toBe(0);
    expect(result.samples[0]!.y).toBe(0);
    const atOne = result.samples.find((sample) => Math.abs(sample.at - 1) < 1e-6)!;
    expect(atOne.x).toBeCloseTo(-40 / 320, 2);
    expect(Math.abs(atOne.y)).toBeLessThan(0.03);
    expect(result.samples[19]!.x).toBeCloseTo(-76 / 320, 2);
    expect(result.samples[19]!.confidence).toBeGreaterThan(0.8);
  });

  it('detects a skin-tone face box and follows it', async () => {
    const project = parseProject(baseDoc());
    const result = await trackClip(project, dir, { clipId: 'clp_f', kind: 'face', ffmpeg: paths.ffmpeg });
    expect(result.region.x).toBeGreaterThan(0.2);
    expect(result.region.x).toBeLessThan(0.27);
    expect(result.region.width).toBeGreaterThan(0.12);
    expect(result.region.width).toBeLessThan(0.18);
    expect(result.samples).toHaveLength(20);
    expect(result.samples[0]!.x).toBeCloseTo(100 / 320, 2);
    expect(result.samples[0]!.y).toBeCloseTo(70 / 180, 2);
    expect(result.samples[19]!.x).toBeCloseTo(157 / 320, 1);
    expect(result.samples[19]!.y).toBeCloseTo(70 / 180, 2);
    expect(result.samples[19]!.confidence).toBeGreaterThan(0.8);
  });

  it('drives a clip from a track link in the renderer', async () => {
    const project = parseProject(baseDoc());
    const tracked = await trackClip(project, dir, {
      clipId: 'clp_m',
      kind: 'point',
      region: { x: 100 / 320, y: 60 / 180, width: 40 / 320, height: 40 / 180 },
      ffmpeg: paths.ffmpeg,
    });
    const linked: Project = parseProject(
      baseDoc({
        tracks: [
          { id: 'trk_v', kind: 'video', clips: [{ id: 'clp_m', assetId: 'ast_m', start: 0, duration: 2, in: 0 }] },
          { id: 'trk_over', kind: 'video', clips: [{ id: 'clp_red', assetId: 'ast_red', start: 0, duration: 2, in: 0, x: 0.5, y: 0.5, scale: 0.125 }] },
        ],
        motionTracks: [
          {
            id: 'mtr_1',
            name: 'Point 1',
            kind: 'point',
            assetId: tracked.assetId,
            start: tracked.start,
            duration: tracked.duration,
            region: tracked.region,
            samples: tracked.samples,
          },
        ],
        links: [
          { id: 'lnk_x', target: { kind: 'clip', clipId: 'clp_red', property: 'x' }, source: { kind: 'track', trackId: 'mtr_1', property: 'x' } },
          { id: 'lnk_y', target: { kind: 'clip', clipId: 'clp_red', property: 'y' }, source: { kind: 'track', trackId: 'mtr_1', property: 'y' } },
        ],
      }),
    );
    const early = await exportStill(linked, { projectDir: dir, at: 0, outPath: join(dir, 'track-early.png') });
    expect(isRed(await pixelAt(early.outPath, 120, 80))).toBe(true);
    expect(isRed(await pixelAt(early.outPath, 180, 80))).toBe(false);
    const late = await exportStill(linked, { projectDir: dir, at: 1.5, outPath: join(dir, 'track-late.png') });
    expect(isRed(await pixelAt(late.outPath, 180, 80))).toBe(true);
    expect(isRed(await pixelAt(late.outPath, 120, 80))).toBe(false);
  });
});
