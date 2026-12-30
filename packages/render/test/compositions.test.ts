import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { exportStill, prepareCompositions, renderProject, resolveFfmpeg, type FfmpegPaths } from '../src/index.js';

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

async function whitePixels(file: string, at: number): Promise<number> {
  const { stdout } = await run('ffmpeg', [
    '-ss',
    String(at),
    '-i',
    file,
    '-frames:v',
    '1',
    '-vf',
    'format=rgb24',
    '-f',
    'rawvideo',
    'pipe:1',
  ]);
  let white = 0;
  for (let i = 0; i + 2 < stdout.length; i += 3) {
    if (stdout[i]! > 200 && stdout[i + 1]! > 200 && stdout[i + 2]! > 200) white += 1;
  }
  return white;
}

async function meanVolume(file: string): Promise<number> {
  const { stderr } = await run('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-map', '0:a:0', '-af', 'volumedetect', '-f', 'null', '-']);
  const match = /mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/.exec(stderr.toString('utf8'));
  return match ? Number(match[1]) : Number.NEGATIVE_INFINITY;
}

let paths: FfmpegPaths;
let dir: string;

const asset = (id: string, kind: 'video' | 'audio' | 'image', file: string, extra: Record<string, unknown> = {}) => ({
  id,
  kind,
  path: `assets/${file}`,
  duration: kind === 'image' ? null : 2,
  width: kind === 'audio' ? null : 320,
  height: kind === 'audio' ? null : 180,
  hasAudio: kind === 'audio',
  ...extra,
});

function baseDoc(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 4,
    id: 'prj_comp_render',
    name: 'Comp render',
    width: 320,
    height: 180,
    fps: 10,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      asset('ast_red', 'video', 'red.mp4'),
      asset('ast_green', 'image', 'green.png'),
      asset('ast_tone', 'audio', 'tone.m4a'),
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

const audioTrack = (id: string, clips: Array<Record<string, unknown>>) => ({ id, kind: 'audio', clips });

const captionTrack = (id: string, clips: Array<Record<string, unknown>>) => ({ id, kind: 'caption', clips });

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-comp-'));
  const assets = join(dir, 'assets');
  await mkdir(assets, { recursive: true });
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=10:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(assets, 'red.mp4')]);
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x00FF00:s=320x180', '-frames:v', '1', join(assets, 'green.png')]);
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:a', 'aac', join(assets, 'tone.m4a')]);
});

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('compositions render', () => {
  it('renders a two-cut comp and shows the right cut at each time', async () => {
    const project = parseProject(
      baseDoc({
        compositions: [
          {
            id: 'cmp_cuts',
            name: 'Cuts',
            tracks: [
              videoTrack('trk_cuts', [
                { id: 'clp_red', assetId: 'ast_red', start: 0, duration: 1 },
                { id: 'clp_green', assetId: 'ast_green', start: 1, duration: 1 },
              ]),
            ],
          },
        ],
        tracks: [videoTrack('trk_root', [{ id: 'clp_comp', compId: 'cmp_cuts', start: 0, duration: 2 }])],
      }),
    );
    const first = await exportStill(project, { projectDir: dir, at: 0.5, outPath: join(dir, 'cuts-0.png') });
    const second = await exportStill(project, { projectDir: dir, at: 1.5, outPath: join(dir, 'cuts-1.png') });
    const red = await pixelAt(first.outPath, 0);
    expect(red.r).toBeGreaterThan(180);
    expect(red.g).toBeLessThan(80);
    const green = await pixelAt(second.outPath, 0);
    expect(green.g).toBeGreaterThan(150);
    expect(green.r).toBeLessThan(80);
  });

  it('mixes comp audio into the film and renders comp captions inside the comp', async () => {
    const project = parseProject(
      baseDoc({
        compositions: [
          {
            id: 'cmp_av',
            name: 'AV',
            tracks: [
              videoTrack('trk_av_v', [{ id: 'clp_red', assetId: 'ast_red', start: 0, duration: 2 }]),
              audioTrack('trk_av_a', [{ id: 'clp_tone', assetId: 'ast_tone', start: 0, duration: 2 }]),
              captionTrack('trk_av_c', [
                {
                  id: 'clp_cap',
                  start: 0,
                  duration: 2,
                  text: { value: 'HI', align: 'center', fontSize: 96, bold: true, color: '#FFFFFF', outlineWidth: 0 },
                },
              ]),
            ],
          },
        ],
        tracks: [videoTrack('trk_root', [{ id: 'clp_comp', compId: 'cmp_av', start: 0, duration: 2 }])],
      }),
    );
    const still = await exportStill(project, { projectDir: dir, at: 0.5, outPath: join(dir, 'av.png') });
    expect(await whitePixels(still.outPath, 0)).toBeGreaterThan(100);
    const out = join(dir, 'av.mp4');
    const result = await renderProject(project, { projectDir: dir, outPath: out });
    expect(result.frames).toBe(20);
    expect(await meanVolume(out)).toBeGreaterThan(-40);
    const red = await pixelAt(out, 0.5);
    expect(red.r).toBeGreaterThan(180);
  });

  it('applies grade, speed, keyframes and transitions to a comp clip like any picture clip', async () => {
    const project = parseProject(
      baseDoc({
        compositions: [
          {
            id: 'cmp_src',
            name: 'Src',
            tracks: [
              videoTrack('trk_src', [
                { id: 'clp_red', assetId: 'ast_red', start: 0, duration: 1 },
                { id: 'clp_green', assetId: 'ast_green', start: 1, duration: 1 },
              ]),
            ],
          },
        ],
        tracks: [
          videoTrack('trk_root', [
            { id: 'clp_inv', compId: 'cmp_src', start: 0, duration: 1, invert: 1 },
            { id: 'clp_fast', compId: 'cmp_src', start: 1, duration: 1, speed: 2 },
            {
              id: 'clp_keys',
              compId: 'cmp_src',
              start: 2,
              duration: 1,
              keyframes: { opacity: [{ at: 0, value: 0 }, { at: 1, value: 1 }] },
            },
            { id: 'clp_a', compId: 'cmp_src', start: 3, duration: 1, in: 1 },
            { id: 'clp_b', compId: 'cmp_src', start: 4, duration: 1, transition: { kind: 'dissolve', duration: 0.4 } },
          ]),
        ],
      }),
    );
    const inverted = await exportStill(project, { projectDir: dir, at: 0.5, outPath: join(dir, 'inv.png') });
    const inv = await pixelAt(inverted.outPath, 0);
    expect(inv.r).toBeLessThan(80);
    expect(inv.g).toBeGreaterThan(150);
    expect(inv.b).toBeGreaterThan(150);

    const fast = await exportStill(project, { projectDir: dir, at: 1.75, outPath: join(dir, 'fast.png') });
    const fastPixel = await pixelAt(fast.outPath, 0);
    expect(fastPixel.g).toBeGreaterThan(150);
    expect(fastPixel.r).toBeLessThan(80);

    const dark = await exportStill(project, { projectDir: dir, at: 2.1, outPath: join(dir, 'key-dark.png') });
    const bright = await exportStill(project, { projectDir: dir, at: 2.9, outPath: join(dir, 'key-bright.png') });
    expect((await pixelAt(dark.outPath, 0)).r).toBeLessThan(90);
    expect((await pixelAt(bright.outPath, 0)).r).toBeGreaterThan(180);

    const mid = await exportStill(project, { projectDir: dir, at: 4.2, outPath: join(dir, 'dissolve.png') });
    const blend = await pixelAt(mid.outPath, 0);
    expect(blend.r).toBeGreaterThan(40);
    expect(blend.g).toBeGreaterThan(40);
  }, 60_000);

  it('renders a nested comp two levels deep and caches the mezzanines', async () => {
    const project = parseProject(
      baseDoc({
        compositions: [
          {
            id: 'cmp_inner',
            name: 'Inner',
            tracks: [videoTrack('trk_inner', [{ id: 'clp_red', assetId: 'ast_red', start: 0, duration: 1 }])],
          },
          {
            id: 'cmp_outer',
            name: 'Outer',
            tracks: [videoTrack('trk_outer', [{ id: 'clp_inner', compId: 'cmp_inner', start: 0, duration: 1 }])],
          },
        ],
        tracks: [videoTrack('trk_root', [{ id: 'clp_outer', compId: 'cmp_outer', start: 0, duration: 1 }])],
      }),
    );
    const still = await exportStill(project, { projectDir: dir, at: 0.5, outPath: join(dir, 'nested.png') });
    const pixel = await pixelAt(still.outPath, 0);
    expect(pixel.r).toBeGreaterThan(180);
    expect(pixel.g).toBeLessThan(80);

    const first = await prepareCompositions(project, { projectDir: dir, ffmpeg: paths.ffmpeg });
    expect(Object.keys(first.files).sort()).toEqual(['cmp_inner', 'cmp_outer']);
    const before = await Promise.all(Object.values(first.files).map((entry) => stat(entry.file)));
    const second = await prepareCompositions(project, { projectDir: dir, ffmpeg: paths.ffmpeg });
    const after = await Promise.all(Object.values(second.files).map((entry) => stat(entry.file)));
    expect(after.map((info) => info.mtimeMs)).toEqual(before.map((info) => info.mtimeMs));
    const cached = await readdir(join(dir, '.xuemint', 'comps'));
    expect(cached.filter((name) => name.endsWith('.mkv')).length).toBeGreaterThanOrEqual(2);
  });

  it('keeps windowed stills and range renders in step with the full render', async () => {
    const project = parseProject(
      baseDoc({
        compositions: [
          {
            id: 'cmp_range',
            name: 'Range',
            tracks: [
              videoTrack('trk_range', [
                { id: 'clp_red', assetId: 'ast_red', start: 0, duration: 1 },
                { id: 'clp_green', assetId: 'ast_green', start: 1, duration: 1 },
              ]),
            ],
          },
        ],
        tracks: [videoTrack('trk_root', [{ id: 'clp_comp', compId: 'cmp_range', start: 0, duration: 2 }])],
      }),
    );
    const full = join(dir, 'range-full.mp4');
    await renderProject(project, { projectDir: dir, outPath: full });
    const range = join(dir, 'range-part.mp4');
    const part = await renderProject(project, { projectDir: dir, outPath: range, range: { start: 1, end: 2 } });
    expect(part.duration).toBe(1);
    const still = await exportStill(project, { projectDir: dir, at: 1.5, outPath: join(dir, 'range.png') });
    const fullPixel = await pixelAt(full, 1.5);
    const rangePixel = await pixelAt(range, 0.5);
    const stillPixel = await pixelAt(still.outPath, 0);
    for (const pixel of [fullPixel, rangePixel, stillPixel]) {
      expect(pixel.g).toBeGreaterThan(150);
      expect(pixel.r).toBeLessThan(80);
    }
  });

  it('renders an empty or shortened comp as background after its content ends', async () => {
    const project = parseProject(
      baseDoc({
        compositions: [
          { id: 'cmp_empty', name: 'Empty', tracks: [] },
          {
            id: 'cmp_short',
            name: 'Short',
            tracks: [videoTrack('trk_short', [{ id: 'clp_red', assetId: 'ast_red', start: 0, duration: 1 }])],
          },
        ],
        tracks: [
          videoTrack('trk_root', [
            { id: 'clp_empty', compId: 'cmp_empty', start: 0, duration: 1 },
            { id: 'clp_short', compId: 'cmp_short', start: 1, duration: 2 },
          ]),
        ],
      }),
    );
    const empty = await exportStill(project, { projectDir: dir, at: 0.5, outPath: join(dir, 'empty.png') });
    const emptyPixel = await pixelAt(empty.outPath, 0);
    expect(emptyPixel.r).toBeLessThan(40);
    expect(emptyPixel.g).toBeLessThan(40);
    const short = await exportStill(project, { projectDir: dir, at: 2.5, outPath: join(dir, 'short.png') });
    const shortPixel = await pixelAt(short.outPath, 0);
    expect(shortPixel.r).toBeLessThan(40);
    expect(shortPixel.g).toBeLessThan(40);
  });

  it('reports a missing comp asset with the comp name', async () => {
    const project = parseProject(
      baseDoc({
        assets: [asset('ast_red', 'video', 'red.mp4'), asset('ast_gone', 'video', 'gone.mp4')],
        compositions: [
          {
            id: 'cmp_broken',
            name: 'Broken',
            tracks: [videoTrack('trk_broken', [{ id: 'clp_gone', assetId: 'ast_gone', start: 0, duration: 1 }])],
          },
        ],
        tracks: [videoTrack('trk_root', [{ id: 'clp_comp', compId: 'cmp_broken', start: 0, duration: 1 }])],
      }),
    );
    await expect(exportStill(project, { projectDir: dir, at: 0.5, outPath: join(dir, 'broken.png') })).rejects.toMatchObject({
      code: 'ASSET_UNREADABLE',
    });
  });
});
