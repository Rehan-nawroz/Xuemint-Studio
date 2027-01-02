import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, type Project, type Track } from '@xuemint/schema';
import { compile, exportStill, resolveFfmpeg, type FfmpegPaths } from '../src/index.js';
import { makeProject, videoAsset } from './fixtures.js';

function run(bin: string, args: string[]): Promise<{ stdout: Buffer; stderr: Buffer }> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 32 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve({ stdout, stderr });
    });
  });
}

function solidPpm(red: number, green: number, blue: number): Buffer {
  const header = Buffer.from('P6\n64 36\n255\n', 'ascii');
  const pixels = Buffer.alloc(64 * 36 * 3);
  for (let index = 0; index < pixels.length; index += 3) {
    pixels[index] = red;
    pixels[index + 1] = green;
    pixels[index + 2] = blue;
  }
  return Buffer.concat([header, pixels]);
}

async function pixelAt(ffmpeg: string, file: string, x: number, y: number): Promise<[number, number, number]> {
  const { stdout } = await run(ffmpeg, [
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    file,
    '-vf',
    `crop=1:1:${x}:${y},format=rgb24`,
    '-frames:v',
    '1',
    '-f',
    'rawvideo',
    'pipe:1',
  ]);
  return [stdout[0]!, stdout[1]!, stdout[2]!];
}

describe('compile with overlapping clips on one track', () => {
  it('draws overlapping picture clips in start order so the later one lands on top', () => {
    const project = makeProject({
      assets: [videoAsset],
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            { id: 'clp_r', assetId: 'ast_a', start: 0, duration: 2, in: 0, speed: 1, volume: 1, text: null },
            { id: 'clp_b', assetId: 'ast_a', start: 1, duration: 1, in: 0, speed: 1, volume: 1, text: null },
          ],
        },
      ],
    });
    const graph = compile(project, { projectDir: 'C:/p' }).filterComplex;
    const first = graph.indexOf("enable='between(t,-0.025,1.9999)'");
    const second = graph.indexOf("enable='between(t,0.975,1.9999)'");
    expect(first).toBeGreaterThan(-1);
    expect(second).toBeGreaterThan(first);
  });

  it('finds the touching predecessor across a cut hidden by an overlapping clip', () => {
    const project = makeProject({
      assets: [videoAsset],
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            { id: 'clp_a', assetId: 'ast_a', start: 0, duration: 4, in: 0, speed: 1, volume: 1, text: null },
            { id: 'clp_over', assetId: 'ast_a', start: 2, duration: 3, in: 0, speed: 1, volume: 1, text: null },
            {
              id: 'clp_c',
              assetId: 'ast_a',
              start: 4,
              duration: 2,
              in: 0,
              speed: 1,
              volume: 1,
              text: null,
              transition: { kind: 'flash', duration: 0.2 },
            },
          ],
        },
      ],
    });
    const graph = compile(project, { projectDir: 'C:/p' }).filterComplex;
    expect(graph).toContain('fade=t=in:st=4:d=0.2:color=white');
  });

  it('holds the outgoing last frame under a dissolve onto a clip whose cut is overlapped', () => {
    const project = makeProject({
      assets: [videoAsset],
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            { id: 'clp_a', assetId: 'ast_a', start: 0, duration: 4, in: 0, speed: 1, volume: 1, text: null },
            { id: 'clp_over', assetId: 'ast_a', start: 2, duration: 3, in: 0, speed: 1, volume: 1, text: null },
            {
              id: 'clp_c',
              assetId: 'ast_a',
              start: 4,
              duration: 2,
              in: 0,
              speed: 1,
              volume: 1,
              text: null,
              transition: { kind: 'dissolve', duration: 0.5 },
            },
          ],
        },
      ],
    });
    const graph = compile(project, { projectDir: 'C:/p' }).filterComplex;
    expect(graph).toContain('tpad=stop_mode=clone:stop_duration=0.5');
  });

  it('sums overlapping audio clips on one track without dividing the mix', () => {
    const project = makeProject({
      assets: [
        { id: 'ast_m1', kind: 'audio', path: 'assets/ast_m1.m4a', duration: 10, width: null, height: null },
        { id: 'ast_m2', kind: 'audio', path: 'assets/ast_m2.m4a', duration: 10, width: null, height: null },
      ],
      tracks: [
        {
          id: 'trk_a1',
          kind: 'audio',
          clips: [
            { id: 'clp_m1', assetId: 'ast_m1', start: 0, duration: 3, in: 0, speed: 1, volume: 0.8, text: null },
            { id: 'clp_m2', assetId: 'ast_m2', start: 1, duration: 3, in: 0, speed: 1, volume: 1, text: null },
          ],
        },
      ],
    });
    const graph = compile(project, { projectDir: 'C:/p' }).filterComplex;
    expect(graph).toContain('amix=inputs=2:normalize=0:duration=longest');
  });
});

let paths: FfmpegPaths;
let dir: string;

async function source(name: string, args: string[]): Promise<void> {
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...args, '-c:a', 'pcm_s16le', join(dir, 'assets', `${name}.wav`)]);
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
  dir = await mkdtemp(join(tmpdir(), 'xuemint-overlap-'));
  await mkdir(join(dir, 'assets'), { recursive: true });
  await writeFile(join(dir, 'assets', 'red.ppm'), solidPpm(255, 0, 0));
  await writeFile(join(dir, 'assets', 'blue.ppm'), solidPpm(0, 0, 255));
  await source('ast_a', ['-f', 'lavfi', '-i', 'sine=frequency=440:r=48000:d=3', '-ac', '2', '-af', 'volume=0.5']);
  await source('ast_b', ['-f', 'lavfi', '-i', 'sine=frequency=1000:r=48000:d=3', '-ac', '2', '-af', 'volume=0.5']);
}, 120_000);

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

it('renders the later-starting overlapping clip on top of the earlier one through ffmpeg', async () => {
  const project = parseProject({
    schemaVersion: 3,
    id: 'prj_overlap1',
    name: 'Overlap',
    width: 64,
    height: 36,
    fps: 10,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      { id: 'ast_r', kind: 'image', path: 'assets/red.ppm', duration: null, width: 64, height: 36 },
      { id: 'ast_b', kind: 'image', path: 'assets/blue.ppm', duration: null, width: 64, height: 36 },
    ],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [
          { id: 'clp_r', assetId: 'ast_r', start: 0, duration: 2, in: 0 },
          { id: 'clp_b', assetId: 'ast_b', start: 1, duration: 1, in: 0 },
        ],
      },
    ],
  });
  const before = await exportStill(project, { projectDir: dir, at: 0.5, outPath: join(dir, 'before.png') });
  const during = await exportStill(project, { projectDir: dir, at: 1.5, outPath: join(dir, 'during.png') });
  const early = await pixelAt(paths.ffmpeg, before.outPath, 32, 18);
  expect(early[0]).toBeGreaterThan(240);
  expect(early[2]).toBeLessThan(10);
  const later = await pixelAt(paths.ffmpeg, during.outPath, 32, 18);
  expect(later[2]).toBeGreaterThan(240);
  expect(later[0]).toBeLessThan(10);
}, 60_000);

it('mixes two overlapping tones on one audio track at full sum through ffmpeg', async () => {
  const project = parseProject({
    schemaVersion: 3,
    id: 'prj_overlap1',
    name: 'Overlap',
    width: 64,
    height: 36,
    fps: 10,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      { id: 'ast_a', kind: 'audio', path: 'assets/ast_a.wav', duration: 3, width: null, height: null },
      { id: 'ast_b', kind: 'audio', path: 'assets/ast_b.wav', duration: 3, width: null, height: null },
    ],
    tracks: [
      {
        id: 'trk_a1',
        kind: 'audio',
        clips: [
          { id: 'clp_a', assetId: 'ast_a', start: 0, duration: 2, in: 0 },
          { id: 'clp_b', assetId: 'ast_b', start: 1, duration: 2, in: 0 },
        ],
      } satisfies Track,
    ],
  });
  const graph = compile(project, { projectDir: dir, audioOnly: true });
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
    join(dir, 'overlap.wav'),
  ]);
  const solo = await meanDb('overlap.wav', 0.2, 0.8);
  const overlap = await meanDb('overlap.wav', 1.2, 1.8);
  /* Two uncorrelated tones double the power (+3 dB); normalize would have pulled the overlap down. */
  expect(overlap - solo).toBeGreaterThan(1.5);
}, 60_000);
