import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { linkValueAt, parseProject, type Project } from '@xuemint/schema';
import { exportStill, resolveFfmpeg, type FfmpegPaths } from '../src/index.js';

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

function baseDoc(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 4,
    id: 'prj_gen_render',
    name: 'Generator link render',
    width: 320,
    height: 180,
    fps: 20,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [{ id: 'ast_red', kind: 'video', path: 'assets/red.mp4', duration: 3, width: 320, height: 180, hasAudio: false }],
    tracks: [{ id: 'trk_v', kind: 'video', clips: [{ id: 'clp_red', assetId: 'ast_red', start: 0, duration: 3, in: 0 }] }],
    ...overrides,
  };
}

const isRed = (p: { r: number; g: number; b: number }): boolean => p.r > 170 && p.g < 70 && p.b < 70;
const isBlack = (p: { r: number; g: number; b: number }): boolean => p.r < 30 && p.g < 30 && p.b < 30;

async function still(project: Project, at: number, name: string): Promise<string> {
  const result = await exportStill(project, { projectDir: dir, at, outPath: join(dir, name) });
  return result.outPath;
}

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-generators-'));
  const assets = join(dir, 'assets');
  await mkdir(assets, { recursive: true });
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=10:d=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(assets, 'red.mp4')]);
});

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('procedural generator link render', () => {
  it('counts a clip scale in quantized steps and lands on the target', async () => {
    const project = parseProject(
      baseDoc({
        links: [
          {
            id: 'lnk_count',
            target: { kind: 'clip', clipId: 'clp_red', property: 'scale' },
            source: { kind: 'counter', from: 0, to: 100, start: 0, end: 2, step: 25, ease: 'linear' },
            map: { scale: 0.01, offset: 0.5 },
          },
        ],
      }),
    );
    const target = { kind: 'clip' as const, clipId: 'clp_red', property: 'scale' as const };
    expect(linkValueAt(project, target, 0.4)).toBeCloseTo(0.5, 6);
    expect(linkValueAt(project, target, 0.5)).toBeCloseTo(0.75, 6);
    expect(linkValueAt(project, target, 1.0)).toBeCloseTo(1, 6);
    expect(linkValueAt(project, target, 2.0)).toBeCloseTo(1.5, 6);
    /* scale 0.5 -> 160 px wide (x 80..240): x=50 is black. */
    const before = await pixelAt(await still(project, 0.4, 'count-before.png'), 50, 90);
    /* scale 0.75 -> 240 px wide (x 40..280): x=50 is red. */
    const stepped = await pixelAt(await still(project, 0.5, 'count-step.png'), 50, 90);
    /* scale 1.0 -> full width: x=10 is red. */
    const full = await pixelAt(await still(project, 1.0, 'count-full.png'), 10, 90);
    expect(isBlack(before)).toBe(true);
    expect(isRed(stepped)).toBe(true);
    expect(isRed(full)).toBe(true);
  });

  it('applies the counter ease curve to the ramp before stepping', async () => {
    const project = parseProject(
      baseDoc({
        links: [
          {
            id: 'lnk_ease',
            target: { kind: 'clip', clipId: 'clp_red', property: 'opacity' },
            source: { kind: 'counter', from: 0, to: 100, start: 0, end: 2, step: 1, ease: 'ease-in' },
            map: { scale: 0.01, offset: 0 },
          },
        ],
      }),
    );
    const target = { kind: 'clip' as const, clipId: 'clp_red', property: 'opacity' as const };
    expect(linkValueAt(project, target, 0.5)).toBeCloseTo(0.06, 6);
    expect(linkValueAt(project, target, 1.0)).toBeCloseTo(0.25, 6);
    expect(linkValueAt(project, target, 1.5)).toBeCloseTo(0.56, 6);
    const early = await pixelAt(await still(project, 0.5, 'ease-early.png'), 160, 90);
    const mid = await pixelAt(await still(project, 1.0, 'ease-mid.png'), 160, 90);
    const late = await pixelAt(await still(project, 1.5, 'ease-late.png'), 160, 90);
    expect(Math.abs(early.r - 16)).toBeLessThan(20);
    expect(Math.abs(mid.r - 64)).toBeLessThan(25);
    expect(Math.abs(late.r - 143)).toBeLessThan(30);
  });

  it('steps opacity through a data series every hold and wraps when looping', async () => {
    const project = parseProject(
      baseDoc({
        data: [{ key: 'levels', values: [0.2, 0.8, 0.5, 1] }],
        links: [
          {
            id: 'lnk_data',
            target: { kind: 'clip', clipId: 'clp_red', property: 'opacity' },
            source: { kind: 'data', key: 'levels', hold: 0.5, loop: true },
          },
        ],
      }),
    );
    const target = { kind: 'clip' as const, clipId: 'clp_red', property: 'opacity' as const };
    expect(linkValueAt(project, target, 0.25)).toBeCloseTo(0.2, 6);
    expect(linkValueAt(project, target, 0.75)).toBeCloseTo(0.8, 6);
    expect(linkValueAt(project, target, 1.25)).toBeCloseTo(0.5, 6);
    expect(linkValueAt(project, target, 1.75)).toBeCloseTo(1, 6);
    expect(linkValueAt(project, target, 2.25)).toBeCloseTo(0.2, 6);
    const low = await pixelAt(await still(project, 0.25, 'data-low.png'), 160, 90);
    const high = await pixelAt(await still(project, 0.75, 'data-high.png'), 160, 90);
    const mid = await pixelAt(await still(project, 1.25, 'data-mid.png'), 160, 90);
    const full = await pixelAt(await still(project, 1.75, 'data-full.png'), 160, 90);
    const wrapped = await pixelAt(await still(project, 2.25, 'data-wrap.png'), 160, 90);
    expect(Math.abs(low.r - 51)).toBeLessThan(25);
    expect(Math.abs(high.r - 204)).toBeLessThan(30);
    expect(Math.abs(mid.r - 128)).toBeLessThan(30);
    expect(full.r).toBeGreaterThan(220);
    expect(Math.abs(wrapped.r - 51)).toBeLessThan(25);
  }, 60_000);

  it('holds the last data value when loop is off and drives a layer group', async () => {
    const project = parseProject(
      baseDoc({
        groups: [{ id: 'grp_rig', name: 'Rig' }],
        data: [{ key: 'levels', values: [0.2, 0.8] }],
        tracks: [{ id: 'trk_v', kind: 'video', clips: [{ id: 'clp_red', assetId: 'ast_red', start: 0, duration: 3, in: 0, groupId: 'grp_rig' }] }],
        links: [
          {
            id: 'lnk_group',
            target: { kind: 'group', groupId: 'grp_rig', property: 'opacity' },
            source: { kind: 'data', key: 'levels', hold: 0.5, loop: false },
          },
        ],
      }),
    );
    const target = { kind: 'group' as const, groupId: 'grp_rig', property: 'opacity' as const };
    expect(linkValueAt(project, target, 0.25)).toBeCloseTo(0.2, 6);
    expect(linkValueAt(project, target, 0.75)).toBeCloseTo(0.8, 6);
    expect(linkValueAt(project, target, 2.5)).toBeCloseTo(0.8, 6);
    const low = await pixelAt(await still(project, 0.25, 'group-low.png'), 160, 90);
    const high = await pixelAt(await still(project, 0.75, 'group-high.png'), 160, 90);
    const held = await pixelAt(await still(project, 2.5, 'group-held.png'), 160, 90);
    expect(Math.abs(low.r - 51)).toBeLessThan(25);
    expect(Math.abs(high.r - 204)).toBeLessThan(30);
    expect(Math.abs(held.r - 204)).toBeLessThan(30);
  });
});
