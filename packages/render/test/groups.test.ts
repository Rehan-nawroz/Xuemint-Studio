import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject } from '@xuemint/schema';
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

const asset = (id: string, kind: 'video' | 'image', file: string) => ({
  id,
  kind,
  path: `assets/${file}`,
  duration: kind === 'image' ? null : 2,
  width: 320,
  height: 180,
  hasAudio: false,
});

function baseDoc(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 4,
    id: 'prj_group_render',
    name: 'Group render',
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

const isRed = (p: { r: number; g: number; b: number }): boolean => p.r > 170 && p.g < 70 && p.b < 70;
const isGreen = (p: { r: number; g: number; b: number }): boolean => p.g > 150 && p.r < 80 && p.b < 80;
const isBlack = (p: { r: number; g: number; b: number }): boolean => p.r < 30 && p.g < 30 && p.b < 30;

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-group-'));
  const assets = join(dir, 'assets');
  await mkdir(assets, { recursive: true });
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=10:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(assets, 'red.mp4')]);
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x00FF00:s=320x180:r=10:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(assets, 'green.mp4')]);
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=white:s=320x180', '-frames:v', '1', join(assets, 'white.png')]);
});

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('layer group render', () => {
  it('moves, scales and turns every member as one object and ignores the collapsed flag', async () => {
    const project = parseProject(
      baseDoc({
        groups: [{ id: 'grp_rig', name: 'Rig', x: 0.3, y: 0.5, collapsed: true }],
        tracks: [
          videoTrack('trk_a', [{ id: 'clp_red', assetId: 'ast_red', start: 0, duration: 2, x: 0.5, y: 0.5, scale: 0.25, groupId: 'grp_rig' }]),
          videoTrack('trk_b', [{ id: 'clp_green', assetId: 'ast_green', start: 0, duration: 2, x: 0.5, y: 0.5, scale: 0.25, groupId: 'grp_rig' }]),
        ],
      }),
    );
    /* Both 80x45 boxes sit on the group centre x 0.3 -> 96 px; green is on top. */
    const start = await exportStill(project, { projectDir: dir, at: 0.5, outPath: join(dir, 'grp-start.png') });
    expect(isGreen(await pixelAt(start.outPath, 96, 90))).toBe(true);
    expect(isBlack(await pixelAt(start.outPath, 224, 90))).toBe(true);

    /* Moving the group to x 0.7 carries both members; the collapsed flag changes nothing on screen. */
    const moved = parseProject(
      baseDoc({
        groups: [{ id: 'grp_rig', name: 'Rig', x: 0.7, y: 0.5, collapsed: true }],
        tracks: [
          videoTrack('trk_a', [{ id: 'clp_red', assetId: 'ast_red', start: 0, duration: 2, x: 0.5, y: 0.5, scale: 0.25, groupId: 'grp_rig' }]),
          videoTrack('trk_b', [{ id: 'clp_green', assetId: 'ast_green', start: 0, duration: 2, x: 0.5, y: 0.5, scale: 0.25, groupId: 'grp_rig' }]),
        ],
      }),
    );
    const movedStill = await exportStill(moved, { projectDir: dir, at: 0.5, outPath: join(dir, 'grp-moved.png') });
    expect(isGreen(await pixelAt(movedStill.outPath, 224, 90))).toBe(true);
    expect(isBlack(await pixelAt(movedStill.outPath, 96, 90))).toBe(true);

    /* A member at x 0.6 (32 px right of the group centre) turns 90 degrees around the group centre:
       it lands 32 px below the centre at (160, 122). */
    const turned = parseProject(
      baseDoc({
        groups: [{ id: 'grp_rig', name: 'Rig', x: 0.5, y: 0.5, rotation: 90 }],
        tracks: [videoTrack('trk_a', [{ id: 'clp_red', assetId: 'ast_red', start: 0, duration: 2, x: 0.6, y: 0.5, scale: 0.25, groupId: 'grp_rig' }])],
      }),
    );
    const turnedStill = await exportStill(turned, { projectDir: dir, at: 0.5, outPath: join(dir, 'grp-turned.png') });
    expect(isRed(await pixelAt(turnedStill.outPath, 160, 122))).toBe(true);
    expect(isBlack(await pixelAt(turnedStill.outPath, 192, 90))).toBe(true);

    /* Group scale 2 doubles the member's offset from the group centre: 32 px -> 64 px -> x 224. */
    const scaled = parseProject(
      baseDoc({
        groups: [{ id: 'grp_rig', name: 'Rig', x: 0.5, y: 0.5, scale: 2 }],
        tracks: [videoTrack('trk_a', [{ id: 'clp_red', assetId: 'ast_red', start: 0, duration: 2, x: 0.6, y: 0.5, scale: 0.25, groupId: 'grp_rig' }])],
      }),
    );
    const scaledStill = await exportStill(scaled, { projectDir: dir, at: 0.5, outPath: join(dir, 'grp-scaled.png') });
    expect(isRed(await pixelAt(scaledStill.outPath, 224, 90))).toBe(true);
    expect(isBlack(await pixelAt(scaledStill.outPath, 100, 90))).toBe(true);
  });

  it('fades the group composite as one picture, not each member separately', async () => {
    /* Red 160x90 under green 80x45, group opacity 0.5 over a blue background: the opaque green
       composite fades to 50% green over blue -> (0, 128, 128). Per-member opacity would leave
       red showing through the green (r ~ 64). */
    const project = parseProject(
      baseDoc({
        background: '#0000FF',
        groups: [{ id: 'grp_fade', name: 'Fade', opacity: 0.5 }],
        tracks: [
          videoTrack('trk_a', [{ id: 'clp_red', assetId: 'ast_red', start: 0, duration: 2, x: 0.5, y: 0.5, scale: 0.5, groupId: 'grp_fade' }]),
          videoTrack('trk_b', [{ id: 'clp_green', assetId: 'ast_green', start: 0, duration: 2, x: 0.5, y: 0.5, scale: 0.25, groupId: 'grp_fade' }]),
        ],
      }),
    );
    const still = await exportStill(project, { projectDir: dir, at: 0.5, outPath: join(dir, 'grp-fade.png') });
    const inside = await pixelAt(still.outPath, 160, 90);
    const redOnly = await pixelAt(still.outPath, 110, 90);
    expect(inside.r).toBeLessThan(40);
    expect(inside.g).toBeGreaterThan(95);
    expect(inside.g).toBeLessThan(165);
    expect(inside.b).toBeGreaterThan(95);
    expect(inside.b).toBeLessThan(165);
    expect(redOnly.r).toBeGreaterThan(95);
    expect(redOnly.r).toBeLessThan(165);
    expect(redOnly.b).toBeGreaterThan(95);
    expect(redOnly.b).toBeLessThan(165);
  });

  it('applies the group-level grade and invert once to the composite', async () => {
    const inverted = parseProject(
      baseDoc({
        groups: [{ id: 'grp_fx', name: 'FX', invert: 1 }],
        tracks: [videoTrack('trk_a', [{ id: 'clp_red', assetId: 'ast_red', start: 0, duration: 2, x: 0.5, y: 0.5, scale: 0.5, groupId: 'grp_fx' }])],
      }),
    );
    const invStill = await exportStill(inverted, { projectDir: dir, at: 0.5, outPath: join(dir, 'grp-invert.png') });
    const cyan = await pixelAt(invStill.outPath, 160, 90);
    expect(cyan.r).toBeLessThan(40);
    expect(cyan.g).toBeGreaterThan(210);
    expect(cyan.b).toBeGreaterThan(210);
    expect(isBlack(await pixelAt(invStill.outPath, 10, 10))).toBe(true);

    /* A mono look drains the red member to grey inside the group only. */
    const mono = parseProject(
      baseDoc({
        groups: [{ id: 'grp_fx', name: 'FX', look: 'mono', lookStrength: 1 }],
        tracks: [
          videoTrack('trk_a', [{ id: 'clp_red', assetId: 'ast_red', start: 0, duration: 2, x: 0.5, y: 0.5, scale: 0.5, groupId: 'grp_fx' }]),
          videoTrack('trk_b', [{ id: 'clp_free', assetId: 'ast_red', start: 0, duration: 2, x: 0.1, y: 0.5, scale: 0.1 }]),
        ],
      }),
    );
    const monoStill = await exportStill(mono, { projectDir: dir, at: 0.5, outPath: join(dir, 'grp-mono.png') });
    const grey = await pixelAt(monoStill.outPath, 160, 90);
    expect(Math.abs(grey.r - grey.g)).toBeLessThan(20);
    expect(Math.abs(grey.g - grey.b)).toBeLessThan(20);
    expect(grey.r).toBeGreaterThan(45);
    expect(grey.r).toBeLessThan(110);
    /* The ungrouped clip keeps its red. */
    expect(isRed(await pixelAt(monoStill.outPath, 32, 90))).toBe(true);
  });

  it('keeps a graded group transparent outside its members and limits it to the group span', async () => {
    /* The group starts at 1 s with a glow + vignette grade; the red clip runs 0-2 s underneath.
       Before the group's first clip the film must show the red clip, not an opaque graded canvas. */
    const project = parseProject(
      baseDoc({
        groups: [{ id: 'grp_glow', name: 'Glow', grade: { effects: { glow: 0.5, glowRadius: 20, vignette: 0.4 } } }],
        tracks: [
          videoTrack('trk_a', [{ id: 'clp_red', assetId: 'ast_red', start: 0, duration: 2, x: 0.5, y: 0.5, scale: 1 }]),
          videoTrack('trk_b', [{ id: 'clp_green', assetId: 'ast_green', start: 1, duration: 1, x: 0.5, y: 0.5, scale: 0.5, groupId: 'grp_glow' }]),
        ],
      }),
    );
    const before = await exportStill(project, { projectDir: dir, at: 0.5, outPath: join(dir, 'grp-glow-before.png') });
    expect(isRed(await pixelAt(before.outPath, 160, 90))).toBe(true);
    expect(isRed(await pixelAt(before.outPath, 10, 10))).toBe(true);
    /* Inside the group span the green member shows through the graded group canvas. */
    const during = await exportStill(project, { projectDir: dir, at: 1.5, outPath: join(dir, 'grp-glow-during.png') });
    const centre = await pixelAt(during.outPath, 160, 90);
    expect(centre.g).toBeGreaterThan(120);
    expect(centre.r).toBeLessThan(120);
    /* Outside the group's member the graded canvas stays transparent: the red clip shows. */
    expect(isRed(await pixelAt(during.outPath, 10, 10))).toBe(true);
  });

  it('follows group keyframes and motion over the group span and composes with a null object in the group', async () => {
    const project = parseProject(
      baseDoc({
        groups: [
          { id: 'grp_move', name: 'Move', x: 0.3, y: 0.5, keyframes: { x: [{ at: 0, value: 0.3 }, { at: 2, value: 0.7 }] } },
          { id: 'grp_pan', name: 'Pan', motion: 'pan-right', motionStrength: 1 },
        ],
        tracks: [
          videoTrack('trk_a', [{ id: 'clp_red', assetId: 'ast_red', start: 0, duration: 2, x: 0.5, y: 0.5, scale: 0.25, groupId: 'grp_move' }]),
          videoTrack('trk_b', [{ id: 'clp_green', assetId: 'ast_green', start: 0, duration: 2, x: 0.5, y: 0.5, scale: 0.25, groupId: 'grp_pan' }]),
        ],
      }),
    );
    const early = await exportStill(project, { projectDir: dir, at: 0.1, outPath: join(dir, 'grp-kf-early.png') });
    /* Keyframed group: x 0.3 -> 0.7 over 2 s; at 0.1 s centre 0.32 -> 102 px; pan-right at 0.1 s ~ 160 px. */
    expect(isRed(await pixelAt(early.outPath, 102, 90))).toBe(true);
    expect(isGreen(await pixelAt(early.outPath, 160, 90))).toBe(true);
    const late = await exportStill(project, { projectDir: dir, at: 1.9, outPath: join(dir, 'grp-kf-late.png') });
    /* At 1.9 s the keyframed group is at 0.68 -> 218 px; pan-right moved the green group to ~178 px. */
    expect(isRed(await pixelAt(late.outPath, 218, 90))).toBe(true);
    expect(isGreen(await pixelAt(late.outPath, 178, 90))).toBe(true);
    expect(isBlack(await pixelAt(late.outPath, 102, 90))).toBe(true);

    /* A null object and its child both in the group: world = group o null o child. */
    const nested = parseProject(
      baseDoc({
        groups: [{ id: 'grp_rig', name: 'Rig', x: 0.6, y: 0.5 }],
        tracks: [
          videoTrack('trk_null', [{ id: 'clp_null', nullObject: true, start: 0, duration: 2, x: 0.3, y: 0.5, groupId: 'grp_rig' }]),
          videoTrack('trk_child', [
            { id: 'clp_child', assetId: 'ast_red', start: 0, duration: 2, x: 0.5, y: 0.5, scale: 0.25, parentId: 'clp_null', groupId: 'grp_rig' },
          ]),
        ],
      }),
    );
    const nestedStill = await exportStill(nested, { projectDir: dir, at: 0.5, outPath: join(dir, 'grp-nested.png') });
    /* Null world x = 0.6 + (0.3 - 0.5) = 0.4 -> 128 px; the child sits on the null's centre. */
    expect(isRed(await pixelAt(nestedStill.outPath, 128, 90))).toBe(true);
    expect(isBlack(await pixelAt(nestedStill.outPath, 60, 90))).toBe(true);
  });
});
