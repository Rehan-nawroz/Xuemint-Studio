import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { exportStill, renderProject, resolveFfmpeg, type FfmpegPaths } from '../src/index.js';

function run(bin: string, args: string[]): Promise<{ stdout: Buffer; stderr: Buffer }> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 64 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve({ stdout, stderr });
    });
  });
}

async function row(file: string, at: number, y: number): Promise<Buffer> {
  const { stdout } = await run('ffmpeg', [
    '-ss',
    String(at),
    '-i',
    file,
    '-frames:v',
    '1',
    '-vf',
    `crop=640:1:0:${y},format=rgb24`,
    '-f',
    'rawvideo',
    'pipe:1',
  ]);
  return stdout;
}

function redAt(buffer: Buffer, x: number): number {
  return buffer[x * 3] ?? 0;
}

/** Pixels along the row whose red channel is neither black nor white: the width of the edge transition. */
function softPixels(buffer: Buffer): number {
  let count = 0;
  for (let x = 0; x < 640; x += 1) {
    const value = redAt(buffer, x);
    if (value > 24 && value < 231) count += 1;
  }
  return count;
}

let paths: FfmpegPaths;
let dir: string;

function movingShape(shutterAngle: number, extra: Record<string, unknown> = {}): Project {
  return parseProject({
    schemaVersion: 1,
    id: 'prj_shutter',
    name: 'Shutter',
    width: 640,
    height: 360,
    fps: 30,
    background: '#000000',
    revision: 1,
    updatedAt: '2026-12-28T00:00:00.000Z',
    tracks: [
      {
        id: 'trk_v',
        kind: 'video',
        clips: [
          {
            id: 'clp_box',
            start: 0,
            duration: 1,
            x: 0.2,
            y: 0.5,
            keyframes: { x: [{ at: 0, value: 0.2 }, { at: 0.5, value: 0.8 }] },
            shape: {
              shapes: [
                {
                  kind: 'rect',
                  center: { x: 0.5, y: 0.5 },
                  size: { w: 0.1, h: 0.3 },
                  fill: { enabled: true, color: '#FFFFFF', opacity: 1, gradient: null },
                },
              ],
            },
            shutterAngle,
            ...extra,
          },
        ],
      },
    ],
  });
}

function staticShape(shutterAngle: number): Project {
  return parseProject({
    schemaVersion: 1,
    id: 'prj_shutter_static',
    name: 'Shutter Static',
    width: 640,
    height: 360,
    fps: 30,
    background: '#000000',
    revision: 1,
    updatedAt: '2026-12-28T00:00:00.000Z',
    tracks: [
      {
        id: 'trk_v',
        kind: 'video',
        clips: [
          {
            id: 'clp_box',
            start: 0,
            duration: 1,
            x: 0.5,
            y: 0.5,
            shape: {
              shapes: [
                {
                  kind: 'rect',
                  center: { x: 0.5, y: 0.5 },
                  size: { w: 0.1, h: 0.3 },
                  fill: { enabled: true, color: '#FFFFFF', opacity: 1, gradient: null },
                },
              ],
            },
            shutterAngle,
          },
        ],
      },
    ],
  });
}

function speedClip(shutterAngle: number, speed: number): Project {
  return parseProject({
    schemaVersion: 1,
    id: 'prj_shutter_speed',
    name: 'Shutter Speed',
    width: 640,
    height: 360,
    fps: 30,
    background: '#000000',
    revision: 1,
    updatedAt: '2026-12-28T00:00:00.000Z',
    assets: [{ id: 'ast_bar', kind: 'video', path: 'assets/ast_bar.mp4', duration: 4, width: 640, height: 360, hasAudio: false }],
    tracks: [
      {
        id: 'trk_v',
        kind: 'video',
        clips: [{ id: 'clp_bar', assetId: 'ast_bar', start: 0, duration: 1, in: 0, speed, shutterAngle }],
      },
    ],
  });
}

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-shutter-'));
  await mkdir(join(dir, 'assets'), { recursive: true });
  /* A white 80x160 bar sliding right at 500 px/s on black, 4 s at 30 fps. */
  await run(paths.ffmpeg, [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'color=c=black:s=640x360:r=30:d=4',
    '-f',
    'lavfi',
    '-i',
    'color=c=white:s=80x160:r=30:d=4',
    '-filter_complex',
    "[0][1]overlay=x='mod(t*500,560)':y=100:shortest=1,format=yuv420p",
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-crf',
    '12',
    join(dir, 'assets', 'ast_bar.mp4'),
  ]);
});

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('shutter-angle motion blur', () => {
  it('smears a fast-moving shape across the shutter and stays crisp with the shutter off', async () => {
    const crisp = await exportStill(movingShape(0), { projectDir: dir, at: 0.25, outPath: join(dir, 'crisp.png') });
    const blurred = await exportStill(movingShape(180), { projectDir: dir, at: 0.25, outPath: join(dir, 'blurred.png') });
    const crispRow = await row(crisp.outPath, 0, 180);
    const blurredRow = await row(blurred.outPath, 0, 180);
    /* The box centre is at x = 320 at t = 0.25; the crisp box spans 288..352. */
    expect(redAt(crispRow, 320)).toBeGreaterThan(230);
    expect(redAt(blurredRow, 320)).toBeGreaterThan(200);
    /* The still at 0.25 picks the frame at 0.2667: the crisp box spans 300.8..364.8 and the
       180° shutter smears each edge by half a frame of travel (12.8 px total). */
    expect(redAt(crispRow, 296)).toBeLessThan(20);
    expect(redAt(blurredRow, 296)).toBeGreaterThan(20);
    expect(redAt(crispRow, 302)).toBeGreaterThan(230);
    expect(redAt(blurredRow, 302)).toBeGreaterThan(50);
    expect(redAt(crispRow, 362)).toBeGreaterThan(230);
    expect(redAt(blurredRow, 362)).toBeGreaterThan(50);
    expect(redAt(crispRow, 368)).toBeLessThan(20);
    expect(redAt(blurredRow, 364)).toBeGreaterThan(20);
    expect(softPixels(crispRow)).toBeLessThanOrEqual(4);
    expect(softPixels(blurredRow)).toBeGreaterThan(8);
    /* Far from the box the frame stays black. */
    expect(redAt(blurredRow, 100)).toBeLessThan(10);
    expect(redAt(blurredRow, 560)).toBeLessThan(10);
  });

  it('leaves a static clip unchanged', async () => {
    const crisp = await exportStill(staticShape(0), { projectDir: dir, at: 0.5, outPath: join(dir, 'static-crisp.png') });
    const blurred = await exportStill(staticShape(180), { projectDir: dir, at: 0.5, outPath: join(dir, 'static-blurred.png') });
    const crispRow = await row(crisp.outPath, 0, 180);
    const blurredRow = await row(blurred.outPath, 0, 180);
    expect(redAt(crispRow, 320)).toBeGreaterThan(230);
    expect(redAt(blurredRow, 320)).toBeGreaterThan(230);
    expect(redAt(crispRow, 280)).toBeLessThan(20);
    expect(redAt(blurredRow, 280)).toBeLessThan(20);
    expect(softPixels(blurredRow)).toBeLessThanOrEqual(8);
  });

  it('blurs a fast speed ramp across the shutter more than a normal-speed clip', async () => {
    const crisp = await exportStill(speedClip(0, 4), { projectDir: dir, at: 0.5, outPath: join(dir, 'speed-crisp.png') });
    const blurred = await exportStill(speedClip(180, 4), { projectDir: dir, at: 0.5, outPath: join(dir, 'speed-blurred.png') });
    const normal = await exportStill(speedClip(180, 1), { projectDir: dir, at: 0.5, outPath: join(dir, 'speed-normal.png') });
    const crispRow = await row(crisp.outPath, 0, 180);
    const blurredRow = await row(blurred.outPath, 0, 180);
    const normalRow = await row(normal.outPath, 0, 180);
    /* At speed 4 the bar moves 4x faster in film time, so the shutter smears it much wider. */
    expect(softPixels(blurredRow)).toBeGreaterThan(softPixels(crispRow) + 12);
    /* At speed 1 the 30 fps source frames quantise the half-frame shutter to one frame step: a
       narrower smear than the speed-4 ramp. */
    expect(softPixels(normalRow)).toBeGreaterThan(softPixels(crispRow));
    expect(softPixels(normalRow)).toBeLessThan(softPixels(blurredRow) - 12);
  });

  it('renders a film whose frame matches the blurred still', async () => {
    const project = movingShape(180);
    const out = join(dir, 'film.mp4');
    await renderProject(project, { projectDir: dir, outPath: out, format: 'h264' });
    const still = await exportStill(project, { projectDir: dir, at: 0.25, outPath: join(dir, 'film-still.png') });
    const stillRow = await row(still.outPath, 0, 180);
    const filmRow = await row(out, 0.25, 180);
    expect(redAt(filmRow, 320)).toBeGreaterThan(180);
    expect(redAt(filmRow, 298)).toBeGreaterThan(20);
    expect(softPixels(filmRow)).toBeGreaterThan(12);
    expect(Math.abs(softPixels(filmRow) - softPixels(stillRow))).toBeLessThanOrEqual(8);
  });
});
