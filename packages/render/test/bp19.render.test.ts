import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { renderProject, resolveFfmpeg, type FfmpegPaths } from '../src/index.js';

function run(bin: string, args: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 32 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve(stdout);
    });
  });
}

async function frameLuma(file: string): Promise<number[]> {
  const stdout = await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file, '-vf', 'crop=2:2:10:10,format=gray', '-f', 'rawvideo', 'pipe:1']);
  const frames = stdout.length / 4;
  return Array.from({ length: frames }, (_, index) => stdout[index * 4]!);
}

let paths: FfmpegPaths;
let dir: string;
let previousEncoder: string | undefined;

beforeAll(async () => {
  previousEncoder = process.env.XUEMINT_ENCODER;
  process.env.XUEMINT_ENCODER = 'libx264';
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-bp19-'));
  await mkdir(join(dir, 'assets'), { recursive: true });
  await run(paths.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=red:s=64x36:r=30:d=1',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '0', '-pix_fmt', 'yuv420p', join(dir, 'assets', 'red30.mp4'),
  ]);
  await run(paths.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=black:s=64x36:r=30:d=1',
    '-vf', "drawbox=enable='gte(t,0.5)*lt(t,0.5333)':x=0:y=0:w=iw:h=ih:color=white:t=fill,format=yuv420p",
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '0', join(dir, 'assets', 'white15.mp4'),
  ]);
});

afterAll(async () => {
  if (previousEncoder === undefined) delete process.env.XUEMINT_ENCODER;
  else process.env.XUEMINT_ENCODER = previousEncoder;
  if (dir) await rm(dir, { recursive: true, force: true });
});

function project(clip: Record<string, unknown>): Project {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_bp19test',
    name: 'BP19',
    width: 64,
    height: 36,
    fps: 60,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      { id: 'ast_red', kind: 'video', path: 'assets/red30.mp4', duration: 1, width: 64, height: 36, fps: 30, hasAudio: false },
      { id: 'ast_white', kind: 'video', path: 'assets/white15.mp4', duration: 1, width: 64, height: 36, fps: 30, hasAudio: false },
    ],
    tracks: [{ id: 'trk_v', kind: 'video', clips: [clip] }],
  });
}

describe('BP19/BP6 renderer timing fixes', () => {
  it('holds the last frame of a 30fps clip through a 60fps clip end', async () => {
    const out = join(dir, 'native.mp4');
    const p = project({ id: 'clp_native', assetId: 'ast_red', start: 0, duration: 1, in: 0, speed: 1, volume: 0 });
    await renderProject(p, { projectDir: dir, outPath: out });
    const frames = await frameLuma(out);
    expect(frames).toHaveLength(60);
    expect(Math.min(...frames)).toBeGreaterThan(50);
  }, 60_000);

  it('holds the last frame of a slowed 30fps clip through the clip end', async () => {
    const out = join(dir, 'slow.mp4');
    const p = project({ id: 'clp_slow', assetId: 'ast_red', start: 0, duration: 2, in: 0, speed: 0.5, volume: 0 });
    await renderProject(p, { projectDir: dir, outPath: out });
    const frames = await frameLuma(out);
    expect(frames).toHaveLength(120);
    expect(Math.min(...frames)).toBeGreaterThan(50);
  }, 60_000);

  it('does not drop the first frame when the in-point sits just past a frame time', async () => {
    const out = join(dir, 'seek.mp4');
    const p = parseProject({
      schemaVersion: 4,
      id: 'prj_bp19seek',
      name: 'BP19 seek',
      width: 64,
      height: 36,
      fps: 30,
      background: '#000000',
      revision: 0,
      updatedAt: '2026-01-01T00:00:00.000Z',
      assets: [{ id: 'ast_white', kind: 'video', path: 'assets/white15.mp4', duration: 1, width: 64, height: 36, fps: 30, hasAudio: false }],
      tracks: [{ id: 'trk_v', kind: 'video', clips: [{ id: 'clp_seek', assetId: 'ast_white', start: 0, duration: 0.2, in: 0.5001, speed: 1, volume: 0 }] }],
    });
    await renderProject(p, { projectDir: dir, outPath: out });
    const frames = await frameLuma(out);
    expect(frames[0]).toBeGreaterThan(200);
    expect(frames[1]).toBeLessThan(60);
  }, 60_000);
});
