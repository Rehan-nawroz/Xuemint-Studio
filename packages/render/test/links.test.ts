import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { linkValueAt, parseProject, type Project } from '@xuemint/schema';
import { compile, exportStill, resolveFfmpeg, type FfmpegPaths } from '../src/index.js';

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

const asset = (id: string, kind: 'video' | 'image' | 'audio', file: string) => ({
  id,
  kind,
  path: `assets/${file}`,
  duration: kind === 'image' ? null : 2,
  width: kind === 'audio' ? null : 320,
  height: kind === 'audio' ? null : 180,
  hasAudio: kind === 'audio',
});

function baseDoc(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 4,
    id: 'prj_link_render',
    name: 'Link render',
    width: 320,
    height: 180,
    fps: 10,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      asset('ast_red', 'video', 'red.mp4'),
      asset('ast_green', 'video', 'green.mp4'),
      asset('ast_tone', 'audio', 'tone.wav'),
    ],
    tracks: [],
    ...overrides,
  };
}

const videoTrack = (id: string, clips: Array<Record<string, unknown>>) => ({ id, kind: 'video', clips });

const isRed = (p: { r: number; g: number; b: number }): boolean => p.r > 170 && p.g < 70 && p.b < 70;
const isGreen = (p: { r: number; g: number; b: number }): boolean => p.g > 150 && p.r < 80 && p.b < 80;
const isBlack = (p: { r: number; g: number; b: number }): boolean => p.r < 30 && p.g < 30 && p.b < 30;

async function still(project: Project, at: number, name: string): Promise<string> {
  const result = await exportStill(project, { projectDir: dir, at, outPath: join(dir, name) });
  return result.outPath;
}

async function meanDb(file: string, start: number, end: number): Promise<number> {
  const { stderr } = await run(paths.ffmpeg, [
    '-hide_banner',
    '-i',
    join(dir, file),
    '-af',
    `atrim=${start}:${end},volumedetect`,
    '-f',
    'null',
    '-',
  ]);
  const match = stderr.toString('utf8').match(/mean_volume:\s*(-?[\d.]+) dB/);
  if (!match) throw new Error(`no mean_volume in ${stderr.toString('utf8').slice(-500)}`);
  return Number(match[1]);
}

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-link-'));
  const assets = join(dir, 'assets');
  await mkdir(assets, { recursive: true });
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=10:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(assets, 'red.mp4')]);
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x00FF00:s=320x180:r=10:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(assets, 'green.mp4')]);
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=2', '-c:a', 'pcm_s16le', join(assets, 'tone.wav')]);
});

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('property link render', () => {
  it('drives a clip x from a ramp generator, replacing its own value', async () => {
    const project = parseProject(
      baseDoc({
        tracks: [
          videoTrack('trk_a', [
            { id: 'clp_red', assetId: 'ast_red', start: 0, duration: 2, x: 0.5, y: 0.5, scale: 0.25 },
          ]),
        ],
        links: [
          {
            id: 'lnk_x',
            target: { kind: 'clip', clipId: 'clp_red', property: 'x' },
            source: { kind: 'ramp', from: 0.2, to: 0.8, start: 0, end: 2 },
          },
        ],
      }),
    );
    /* Box is 80x45; at t=0.5 x = 0.35 -> 112 px, at t=1.5 x = 0.65 -> 208 px. */
    const early = await still(project, 0.5, 'ramp-early.png');
    expect(isRed(await pixelAt(early, 112, 90))).toBe(true);
    expect(isBlack(await pixelAt(early, 208, 90))).toBe(true);
    const late = await still(project, 1.5, 'ramp-late.png');
    expect(isRed(await pixelAt(late, 208, 90))).toBe(true);
    expect(isBlack(await pixelAt(late, 112, 90))).toBe(true);
  });

  it('follows another clip property with a delay and a map, and chains links', async () => {
    const project = parseProject(
      baseDoc({
        tracks: [
          videoTrack('trk_a', [
            { id: 'clp_red', assetId: 'ast_red', start: 0, duration: 2, x: 0.5, y: 0.5, scale: 0.25 },
          ]),
          videoTrack('trk_b', [
            { id: 'clp_green', assetId: 'ast_green', start: 0, duration: 2, x: 0.5, y: 0.5, scale: 0.25 },
          ]),
        ],
        links: [
          {
            id: 'lnk_a',
            target: { kind: 'clip', clipId: 'clp_red', property: 'x' },
            source: { kind: 'ramp', from: 0.2, to: 0.8, start: 0, end: 2 },
          },
          {
            id: 'lnk_b',
            target: { kind: 'clip', clipId: 'clp_green', property: 'x' },
            source: { kind: 'clip', clipId: 'clp_red', property: 'x', delay: 0.5 },
          },
          {
            id: 'lnk_c',
            target: { kind: 'clip', clipId: 'clp_green', property: 'y' },
            source: { kind: 'clip', clipId: 'clp_green', property: 'x' },
            map: { scale: 1, offset: 0.1 },
          },
        ],
      }),
    );
    /* At t=1.0 red is at 0.5 (160 px); green follows red at t=0.5 -> x 0.35 (112 px), y 0.45 (81 px). */
    const at1 = await still(project, 1.0, 'chain-1.png');
    expect(isGreen(await pixelAt(at1, 112, 81))).toBe(true);
    expect(isRed(await pixelAt(at1, 160, 90))).toBe(true);
    expect(isBlack(await pixelAt(at1, 112, 120))).toBe(true);
    /* At t=0.5 red is at 0.35 (112 px); green follows red at t=0 -> x 0.2 (64 px), y 0.3 (54 px). */
    const at05 = await still(project, 0.5, 'chain-05.png');
    expect(isGreen(await pixelAt(at05, 64, 54))).toBe(true);
  });

  it('matches the schema wiggle formula in ffmpeg expressions', async () => {
    const project = parseProject(
      baseDoc({
        tracks: [
          videoTrack('trk_a', [
            { id: 'clp_red', assetId: 'ast_red', start: 0, duration: 2, x: 0.5, y: 0.5, scale: 0.25 },
          ]),
        ],
        links: [
          {
            id: 'lnk_w',
            target: { kind: 'clip', clipId: 'clp_red', property: 'x' },
            source: { kind: 'wiggle', frequency: 2, amplitude: 0.1, seed: 3, octaves: 2 },
          },
        ],
      }),
    );
    for (const at of [0.3, 0.8, 1.4]) {
      const expected = linkValueAt(project, { kind: 'clip', clipId: 'clp_red', property: 'x' }, at)!;
      const px = Math.round(expected * 320);
      const file = await still(project, at, `wiggle-${at}.png`);
      /* The 80 px box is centred on the linked x; its centre and a point 30 px off-centre are red. */
      expect(isRed(await pixelAt(file, px, 90))).toBe(true);
      expect(isRed(await pixelAt(file, px + 30, 90))).toBe(true);
      expect(isRed(await pixelAt(file, px - 30, 90))).toBe(true);
      expect(isBlack(await pixelAt(file, px + 52, 90))).toBe(true);
    }
  });

  it('turns a clip with an oscillate rotation link using a full-diagonal box', async () => {
    const project = parseProject(
      baseDoc({
        tracks: [
          videoTrack('trk_a', [
            { id: 'clp_red', assetId: 'ast_red', start: 0, duration: 2, x: 0.5, y: 0.5, scale: 0.5 },
          ]),
        ],
        links: [
          {
            id: 'lnk_r',
            target: { kind: 'clip', clipId: 'clp_red', property: 'rotation' },
            source: { kind: 'oscillate', frequency: 0.5, amplitude: 90, waveform: 'sine' },
          },
        ],
      }),
    );
    /* At t=0.5 rotation = 90 deg: the 160x90 box becomes 90x160, covering x 115..205, y 10..170. */
    const turned = await still(project, 0.5, 'rot-90.png');
    expect(isRed(await pixelAt(turned, 160, 20))).toBe(true);
    expect(isRed(await pixelAt(turned, 160, 160))).toBe(true);
    expect(isBlack(await pixelAt(turned, 90, 90))).toBe(true);
    /* At t=1.5 rotation = -90 deg: same footprint. */
    const back = await still(project, 1.5, 'rot-neg90.png');
    expect(isRed(await pixelAt(back, 160, 20))).toBe(true);
    expect(isBlack(await pixelAt(back, 90, 90))).toBe(true);
  });

  it('fades a clip with an opacity link over the background', async () => {
    const project = parseProject(
      baseDoc({
        background: '#0000FF',
        tracks: [
          videoTrack('trk_a', [
            { id: 'clp_red', assetId: 'ast_red', start: 0, duration: 2, x: 0.5, y: 0.5, scale: 1 },
          ]),
        ],
        links: [
          {
            id: 'lnk_o',
            target: { kind: 'clip', clipId: 'clp_red', property: 'opacity' },
            source: { kind: 'ramp', from: 0, to: 1, start: 0, end: 2 },
          },
        ],
      }),
    );
    const half = await pixelAt(await still(project, 1.0, 'opacity-half.png'), 160, 90);
    expect(half.r).toBeGreaterThan(95);
    expect(half.r).toBeLessThan(165);
    expect(half.b).toBeGreaterThan(95);
    expect(half.b).toBeLessThan(165);
    const full = await pixelAt(await still(project, 1.9, 'opacity-full.png'), 160, 90);
    expect(isRed(full)).toBe(true);
  });

  it('drives a layer group transform and opacity from links', async () => {
    const project = parseProject(
      baseDoc({
        background: '#0000FF',
        groups: [{ id: 'grp_rig', name: 'Rig' }],
        tracks: [
          videoTrack('trk_a', [
            { id: 'clp_red', assetId: 'ast_red', start: 0, duration: 2, x: 0.5, y: 0.5, scale: 0.25, groupId: 'grp_rig' },
          ]),
        ],
        links: [
          {
            id: 'lnk_gx',
            target: { kind: 'group', groupId: 'grp_rig', property: 'x' },
            source: { kind: 'ramp', from: 0.2, to: 0.8, start: 0, end: 2 },
          },
          {
            id: 'lnk_go',
            target: { kind: 'group', groupId: 'grp_rig', property: 'opacity' },
            source: { kind: 'ramp', from: 0, to: 1, start: 0, end: 2 },
          },
        ],
      }),
    );
    /* At t=0.5 group x = 0.35 -> 112 px, opacity 0.25: red over blue is mostly blue. */
    const early = await pixelAt(await still(project, 0.5, 'group-early.png'), 112, 90);
    expect(early.r).toBeGreaterThan(25);
    expect(early.r).toBeLessThan(110);
    expect(early.b).toBeGreaterThan(150);
    /* At t=1.5 group x = 0.65 -> 208 px, opacity 0.75: mostly red. */
    const late = await pixelAt(await still(project, 1.5, 'group-late.png'), 208, 90);
    expect(late.r).toBeGreaterThan(150);
    expect(late.b).toBeLessThan(110);
  });

  it('drives a clip volume from a ramp link', async () => {
    const project = parseProject(
      baseDoc({
        tracks: [
          { id: 'trk_a', kind: 'audio', clips: [{ id: 'clp_tone', assetId: 'ast_tone', start: 0, duration: 2, in: 0 }] },
        ],
        links: [
          {
            id: 'lnk_v',
            target: { kind: 'clip', clipId: 'clp_tone', property: 'volume' },
            source: { kind: 'ramp', from: 0, to: 1, start: 0, end: 2 },
          },
        ],
      }),
    );
    const graph = compile(project, { projectDir: dir, audioOnly: true });
    expect(graph.filterComplex).toContain("volume=volume='");
    expect(graph.filterComplex).toContain(':eval=frame');
    await run(paths.ffmpeg, [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      ...graph.inputs,
      '-filter_complex',
      graph.filterComplex,
      ...graph.maps,
      '-c:a',
      'pcm_s16le',
      join(dir, 'volume-link.wav'),
    ]);
    const quiet = await meanDb('volume-link.wav', 0.2, 0.4);
    const loud = await meanDb('volume-link.wav', 1.6, 1.8);
    /* Ramp 0.3 vs 1.7 -> about 15 dB louder late in the clip. */
    expect(loud - quiet).toBeGreaterThan(10);
    expect(loud - quiet).toBeLessThan(20);
  });
});
