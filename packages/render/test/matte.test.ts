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

async function pixelAt(file: string, at: number, x = 159, y = 89): Promise<{ r: number; g: number; b: number }> {
  const { stdout } = await run('ffmpeg', [
    '-ss',
    String(at),
    '-i',
    file,
    '-frames:v',
    '1',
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

async function meanVolume(file: string): Promise<number> {
  const { stderr } = await run('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-map', '0:a:0', '-af', 'volumedetect', '-f', 'null', '-']);
  const match = /mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/.exec(stderr.toString('utf8'));
  return match ? Number(match[1]) : Number.NEGATIVE_INFINITY;
}

let paths: FfmpegPaths;
let dir: string;

const asset = (id: string, kind: 'video' | 'image', file: string, extra: Record<string, unknown> = {}) => ({
  id,
  kind,
  path: `assets/${file}`,
  duration: kind === 'image' ? null : 2,
  width: 320,
  height: 180,
  hasAudio: false,
  ...extra,
});

function baseDoc(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 4,
    id: 'prj_matte_render',
    name: 'Matte render',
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
      asset('ast_gray', 'image', 'gray.png'),
    ],
    tracks: [],
    ...overrides,
  };
}

const videoTrack = (id: string, clips: Array<Record<string, unknown>>) => ({ id, kind: 'video', clips });

const ellipse = (extra: Record<string, unknown> = {}) => ({
  shape: 'ellipse',
  points: [
    { x: 0.25, y: 0.25 },
    { x: 0.75, y: 0.75 },
  ],
  feather: 0.01,
  mode: 'show',
  ...extra,
});

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-matte-'));
  const assets = join(dir, 'assets');
  await mkdir(assets, { recursive: true });
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=10:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(assets, 'red.mp4')]);
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x00FF00:s=320x180:r=10:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(assets, 'green.mp4')]);
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=white:s=320x180', '-frames:v', '1', join(assets, 'white.png')]);
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=gray:s=320x180', '-frames:v', '1', join(assets, 'gray.png')]);
});

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('matte render', () => {
  it('masks a target with the alpha of a roto-cut matte layer and hides the matte layer', async () => {
    const project = parseProject(
      baseDoc({
        tracks: [
          videoTrack('trk_src', [{ id: 'clp_src', assetId: 'ast_white', start: 0, duration: 2, mask: [ellipse()] }]),
          videoTrack('trk_tgt', [
            { id: 'clp_tgt', assetId: 'ast_red', start: 0, duration: 2, matte: { clipId: 'clp_src', mode: 'alpha' } },
          ]),
        ],
      }),
    );
    const still = await exportStill(project, { projectDir: dir, at: 0.5, outPath: join(dir, 'alpha.png') });
    const center = await pixelAt(still.outPath, 0);
    const corner = await pixelAt(still.outPath, 0, 5, 5);
    expect(center.r).toBeGreaterThan(180);
    expect(center.g).toBeLessThan(80);
    expect(corner.r).toBeLessThan(30);
    expect(corner.g).toBeLessThan(30);
    expect(corner.b).toBeLessThan(30);
  }, 60_000);

  it('supports alpha-inverted, luma and luma-inverted mattes', async () => {
    const inverted = parseProject(
      baseDoc({
        tracks: [
          videoTrack('trk_src', [{ id: 'clp_src', assetId: 'ast_white', start: 0, duration: 2, mask: [ellipse()] }]),
          videoTrack('trk_tgt', [
            { id: 'clp_tgt', assetId: 'ast_red', start: 0, duration: 2, matte: { clipId: 'clp_src', mode: 'alpha-inverted' } },
          ]),
        ],
      }),
    );
    const inv = await exportStill(inverted, { projectDir: dir, at: 0.5, outPath: join(dir, 'alpha-inv.png') });
    expect((await pixelAt(inv.outPath, 0)).r).toBeLessThan(30);
    expect((await pixelAt(inv.outPath, 0, 5, 5)).r).toBeGreaterThan(180);

    const luma = parseProject(
      baseDoc({
        tracks: [
          videoTrack('trk_src', [{ id: 'clp_src', assetId: 'ast_white', start: 0, duration: 2, mask: [ellipse()] }]),
          videoTrack('trk_tgt', [
            { id: 'clp_tgt', assetId: 'ast_red', start: 0, duration: 2, matte: { clipId: 'clp_src', mode: 'luma' } },
          ]),
        ],
      }),
    );
    const lum = await exportStill(luma, { projectDir: dir, at: 0.5, outPath: join(dir, 'luma.png') });
    expect((await pixelAt(lum.outPath, 0)).r).toBeGreaterThan(180);
    expect((await pixelAt(lum.outPath, 0, 5, 5)).r).toBeLessThan(30);

    const lumaInv = parseProject(
      baseDoc({
        tracks: [
          videoTrack('trk_src', [{ id: 'clp_src', assetId: 'ast_white', start: 0, duration: 2, mask: [ellipse()] }]),
          videoTrack('trk_tgt', [
            { id: 'clp_tgt', assetId: 'ast_red', start: 0, duration: 2, matte: { clipId: 'clp_src', mode: 'luma-inverted' } },
          ]),
        ],
      }),
    );
    const lumInv = await exportStill(lumaInv, { projectDir: dir, at: 0.5, outPath: join(dir, 'luma-inv.png') });
    expect((await pixelAt(lumInv.outPath, 0)).r).toBeLessThan(30);
    expect((await pixelAt(lumInv.outPath, 0, 5, 5)).r).toBeGreaterThan(180);

    /* A mid-gray matte halves the target's alpha: red over black lands near 128. */
    const gray = parseProject(
      baseDoc({
        tracks: [
          videoTrack('trk_src', [{ id: 'clp_src', assetId: 'ast_gray', start: 0, duration: 2 }]),
          videoTrack('trk_tgt', [
            { id: 'clp_tgt', assetId: 'ast_red', start: 0, duration: 2, matte: { clipId: 'clp_src', mode: 'luma' } },
          ]),
        ],
      }),
    );
    const half = await exportStill(gray, { projectDir: dir, at: 0.5, outPath: join(dir, 'luma-gray.png') });
    const mid = await pixelAt(half.outPath, 0);
    expect(mid.r).toBeGreaterThan(90);
    expect(mid.r).toBeLessThan(170);
  }, 60_000);

  it('reveals the incoming clip under the outgoing cutout with a subject-reveal transition', async () => {
    const project = parseProject(
      baseDoc({
        tracks: [
          videoTrack('trk_a', [
            { id: 'clp_a', assetId: 'ast_red', start: 0, duration: 1, mask: [ellipse()] },
            {
              id: 'clp_b',
              assetId: 'ast_green',
              start: 1,
              duration: 1,
              transition: { kind: 'subject-reveal', duration: 0.6 },
            },
          ]),
        ],
      }),
    );
    const before = await exportStill(project, { projectDir: dir, at: 0.5, outPath: join(dir, 'sr-before.png') });
    expect((await pixelAt(before.outPath, 0)).r).toBeGreaterThan(180);
    expect((await pixelAt(before.outPath, 0, 5, 5)).r).toBeLessThan(30);

    const hold = await exportStill(project, { projectDir: dir, at: 1.1, outPath: join(dir, 'sr-hold.png') });
    const holdCenter = await pixelAt(hold.outPath, 0);
    const holdCorner = await pixelAt(hold.outPath, 0, 5, 5);
    expect(holdCenter.r).toBeGreaterThan(170);
    expect(holdCenter.g).toBeLessThan(90);
    expect(holdCorner.g).toBeGreaterThan(150);
    expect(holdCorner.r).toBeLessThan(80);

    const mid = await exportStill(project, { projectDir: dir, at: 1.45, outPath: join(dir, 'sr-mid.png') });
    const midCenter = await pixelAt(mid.outPath, 0);
    expect(midCenter.r).toBeGreaterThan(50);
    expect(midCenter.r).toBeLessThan(190);
    expect(midCenter.g).toBeGreaterThan(60);

    const after = await exportStill(project, { projectDir: dir, at: 1.8, outPath: join(dir, 'sr-after.png') });
    const afterCenter = await pixelAt(after.outPath, 0);
    expect(afterCenter.g).toBeGreaterThan(150);
    expect(afterCenter.r).toBeLessThan(80);
  }, 60_000);

  it('keeps the matte layer sound in the mix and renders a matte target inside a composition', async () => {
    const tone = join(dir, 'assets', 'tone.mp4');
    await run(paths.ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'color=c=white:s=320x180:r=10:d=2',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', tone,
    ]);
    const project = parseProject(
      baseDoc({
        assets: [
          asset('ast_red', 'video', 'red.mp4'),
          asset('ast_tone', 'video', 'tone.mp4', { hasAudio: true }),
        ],
        compositions: [
          {
            id: 'cmp_m',
            name: 'Matte comp',
            tracks: [
              videoTrack('trk_cs', [{ id: 'clp_cs', assetId: 'ast_tone', start: 0, duration: 2, mask: [ellipse()] }]),
              videoTrack('trk_ct', [
                { id: 'clp_ct', assetId: 'ast_red', start: 0, duration: 2, matte: { clipId: 'clp_cs', mode: 'alpha' } },
              ]),
            ],
          },
        ],
        tracks: [videoTrack('trk_root', [{ id: 'clp_comp', compId: 'cmp_m', start: 0, duration: 2 }])],
      }),
    );
    const out = join(dir, 'comp-matte.mp4');
    await renderProject(project, { projectDir: dir, outPath: out });
    const center = await pixelAt(out, 0.5);
    const corner = await pixelAt(out, 0.5, 5, 5);
    expect(center.r).toBeGreaterThan(180);
    expect(corner.r).toBeLessThan(30);
    expect(await meanVolume(out)).toBeGreaterThan(-40);
  }, 120000);
});
