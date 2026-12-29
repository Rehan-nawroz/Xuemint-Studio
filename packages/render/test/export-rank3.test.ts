import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { exportOutputFilters, renderProject, resolveFfmpeg, type FfmpegPaths } from '../src/index.js';

const W = 64;
const H = 36;

function run(bin: string, args: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 32 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve(stdout);
    });
  });
}

let dir = '';
let ffmpeg: FfmpegPaths;

beforeAll(async () => {
  ffmpeg = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-rank3-'));
  await mkdir(join(dir, 'assets'), { recursive: true });
  await run(ffmpeg.ffmpeg, [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    `color=c=red:s=${W / 2}x${H}`,
    '-f',
    'lavfi',
    '-i',
    `color=c=blue:s=${W / 2}x${H}`,
    '-filter_complex',
    'hstack=inputs=2',
    '-frames:v',
    '1',
    join(dir, 'assets', 'split.png'),
  ]);
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function project(fps = 10, duration = 1): Project {
  return parseProject({
    schemaVersion: 4,
    revision: 0,
    updatedAt: new Date(0).toISOString(),
    id: 'prj_rank3',
    name: 'Rank 3',
    width: W,
    height: H,
    fps,
    background: '#000000',
    assets: [{ id: 'ast_split', kind: 'image', path: 'assets/split.png', duration, width: W, height: H }],
    tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_split', assetId: 'ast_split', start: 0, duration, in: 0 }] }],
  });
}

async function probe(file: string, entries: string): Promise<Record<string, string>> {
  const out = await run(ffmpeg.ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', `stream=${entries}`, '-of', 'json', file]);
  const parsed = JSON.parse(out.toString('utf8')) as { streams: Array<Record<string, string>> };
  return parsed.streams[0] ?? {};
}

async function firstPixel(file: string, at: number): Promise<[number, number, number]> {
  const frame = await run(ffmpeg.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-ss', String(at), '-i', file, '-frames:v', '1', '-vf', 'format=rgb24', '-f', 'rawvideo', 'pipe:1']);
  const width = (await probe(file, 'width')).width ?? 0;
  const height = (await probe(file, 'height')).height ?? 0;
  const x = Math.floor(Number(width) / 2);
  const y = Math.floor(Number(height) / 2);
  const offset = (y * Number(width) + x) * 3;
  return [frame[offset] ?? 0, frame[offset + 1] ?? 0, frame[offset + 2] ?? 0];
}

describe('rank 3 export module features', () => {
  it('builds the output stage filter chain: telecine, crop, then resize', () => {
    expect(exportOutputFilters({})).toEqual([]);
    expect(exportOutputFilters({ crop: { x: 8, y: 4, width: 32, height: 24 } })).toEqual(['crop=32:24:8:4']);
    expect(exportOutputFilters({ resize: { width: 48, height: 32 } })).toEqual(['scale=48:32:flags=bicubic']);
    expect(exportOutputFilters({ resize: { width: 48, height: 32, quality: 'low' } })).toEqual(['scale=48:32:flags=bilinear']);
    expect(exportOutputFilters({ pulldown: 'wwssw', fields: 'upper' })).toEqual(['telecine=pattern=23:first_field=top']);
    expect(exportOutputFilters({ pulldown: 'wssww', fields: 'lower', crop: { x: 0, y: 0, width: 32, height: 36 }, resize: { width: 16, height: 16 } })).toEqual([
      'telecine=pattern=32:first_field=bottom',
      'crop=32:36:0:0',
      'scale=16:16:flags=bicubic',
    ]);
    expect(exportOutputFilters({ pulldown: 'off', fields: 'upper' })).toEqual([]);
    expect(exportOutputFilters({ pulldown: 'wwssw', fields: 'progressive' })).toEqual([]);
  });

  it('crops the right half and resizes the output picture', async () => {
    const out = join(dir, 'crop-resize.mp4');
    const rendered = await renderProject(project(), {
      projectDir: dir,
      outPath: out,
      format: 'h264',
      cache: false,
      ffmpegPath: ffmpeg.ffmpeg,
      encoder: 'libx264',
      crop: { x: W / 2, y: 0, width: W / 2, height: H },
      resize: { width: 48, height: 32 },
    });
    expect(rendered.frames).toBe(10);
    const info = await probe(out, 'width,height,nb_frames');
    expect({ width: Number(info.width), height: Number(info.height), frames: Number(info.nb_frames) }).toEqual({ width: 48, height: 32, frames: 10 });
    const [r, g, b] = await firstPixel(out, 0);
    expect(b).toBeGreaterThan(180);
    expect(r).toBeLessThan(60);
    expect(g).toBeLessThan(60);
  }, 60_000);

  it('crops without resizing and keeps the cropped geometry', async () => {
    const out = join(dir, 'crop-only.mp4');
    await renderProject(project(), {
      projectDir: dir,
      outPath: out,
      format: 'h264',
      cache: false,
      ffmpegPath: ffmpeg.ffmpeg,
      encoder: 'libx264',
      crop: { x: 0, y: 0, width: W / 2, height: H },
    });
    const info = await probe(out, 'width,height');
    expect({ width: Number(info.width), height: Number(info.height) }).toEqual({ width: 32, height: 36 });
    const [r, g, b] = await firstPixel(out, 0);
    expect(r).toBeGreaterThan(180);
    expect(b).toBeLessThan(60);
    expect(g).toBeLessThan(60);
  }, 60_000);

  it('weaves 3:2 pulldown at 5/4 the film rate with interlaced field order', async () => {
    const out = join(dir, 'pulldown-upper.mp4');
    const rendered = await renderProject(project(24, 0.5), {
      projectDir: dir,
      outPath: out,
      format: 'h264',
      cache: false,
      ffmpegPath: ffmpeg.ffmpeg,
      encoder: 'libx264',
      fields: 'upper',
      pulldown: 'wwssw',
    });
    expect(rendered.frames).toBe(15);
    expect(rendered.duration).toBe(0.5);
    const info = await probe(out, 'r_frame_rate,nb_frames,field_order');
    expect(info.r_frame_rate).toBe('30/1');
    expect(Number(info.nb_frames)).toBe(15);
    expect(info.field_order).toBe('tt');

    const lower = join(dir, 'pulldown-lower.mp4');
    const lowerRendered = await renderProject(project(24, 0.5), {
      projectDir: dir,
      outPath: lower,
      format: 'h264',
      cache: false,
      ffmpegPath: ffmpeg.ffmpeg,
      encoder: 'libx264',
      fields: 'lower',
      pulldown: 'wssww',
    });
    expect(lowerRendered.frames).toBe(15);
    const lowerInfo = await probe(lower, 'r_frame_rate,nb_frames,field_order');
    expect(lowerInfo.r_frame_rate).toBe('30/1');
    expect(lowerInfo.field_order).toBe('bb');
  }, 90_000);

  it('refuses bad output module options with INVALID_ARGS', async () => {
    const out = join(dir, 'bad.mp4');
    const base = { projectDir: dir, outPath: out, format: 'h264' as const, cache: false, ffmpegPath: ffmpeg.ffmpeg };
    await expect(renderProject(project(), { ...base, pulldown: 'wwssw' })).rejects.toMatchObject({
      code: 'INVALID_ARGS',
      message: '3:2 pulldown needs field rendering: set fields to upper or lower.',
    });
    await expect(renderProject(project(), { ...base, fields: 'upper', pulldown: 'wwssw', workers: 2 })).rejects.toMatchObject({
      code: 'INVALID_ARGS',
      message: '3:2 pulldown renders with one worker: set workers to 1.',
    });
    await expect(renderProject(project(), { ...base, crop: { x: 60, y: 0, width: 10, height: 10 } })).rejects.toMatchObject({
      code: 'INVALID_ARGS',
      message: 'Crop goes past the 64x36 canvas (x + width must be at most 64, y + height at most 36).',
    });
    await expect(renderProject(project(), { ...base, resize: { width: 47, height: 32 } })).rejects.toMatchObject({
      code: 'INVALID_ARGS',
      message: 'Resize width and height must be even numbers for H.264 output.',
    });
    await expect(renderProject(project(), { ...base, fields: 'top' as never })).rejects.toMatchObject({
      code: 'INVALID_ARGS',
      message: 'Fields must be one of: progressive, upper, lower.',
    });
    await expect(renderProject(project(), { ...base, format: 'exr', exrCompression: 'piz' as never })).rejects.toMatchObject({
      code: 'INVALID_ARGS',
      message: 'EXR compression must be one of: none, rle, zip1, zip16.',
    });
  });

  it('writes OpenEXR sequences with float or half samples and the chosen compression', async () => {
    const floatDir = join(dir, 'exr-float');
    await renderProject(project(10, 0.2), {
      projectDir: dir,
      outPath: floatDir,
      format: 'exr',
      cache: false,
      ffmpegPath: ffmpeg.ffmpeg,
    });
    const floatFiles = (await readdir(floatDir)).filter((name) => name.endsWith('.exr')).sort();
    expect(floatFiles).toEqual(['frame-000001.exr', 'frame-000002.exr']);
    const magic = (await readFile(join(floatDir, floatFiles[0]!))).subarray(0, 4);
    expect([...magic]).toEqual([0x76, 0x2f, 0x31, 0x01]);
    expect((await probe(join(floatDir, floatFiles[0]!), 'codec_name,pix_fmt'))).toMatchObject({ codec_name: 'exr', pix_fmt: 'gbrpf32le' });

    const halfDir = join(dir, 'exr-half');
    await renderProject(project(10, 0.2), {
      projectDir: dir,
      outPath: halfDir,
      format: 'exr',
      cache: false,
      ffmpegPath: ffmpeg.ffmpeg,
      exrCompression: 'zip16',
      exrBitDepth: 'half',
    });
    const halfFiles = (await readdir(halfDir)).filter((name) => name.endsWith('.exr')).sort();
    expect(halfFiles.length).toBe(2);
    expect(await probe(join(halfDir, halfFiles[0]!), 'codec_name,pix_fmt')).toMatchObject({ codec_name: 'exr', pix_fmt: 'gbrpf16le' });

    const rleDir = join(dir, 'exr-rle');
    await renderProject(project(10, 0.1), {
      projectDir: dir,
      outPath: rleDir,
      format: 'exr',
      cache: false,
      ffmpegPath: ffmpeg.ffmpeg,
      exrCompression: 'rle',
    });
    expect((await readdir(rleDir)).filter((name) => name.endsWith('.exr')).length).toBe(1);
  }, 90_000);

  it('writes the resolved output settings into the render log start event', async () => {
    const out = join(dir, 'logged.mp4');
    const log = join(dir, 'rank3.jsonl');
    await renderProject(project(24, 0.5), {
      projectDir: dir,
      outPath: out,
      format: 'h264',
      cache: false,
      ffmpegPath: ffmpeg.ffmpeg,
      encoder: 'libx264',
      fields: 'upper',
      pulldown: 'wwssw',
      crop: { x: 0, y: 0, width: W / 2, height: H },
      resize: { width: 32, height: 32 },
      logPath: log,
    });
    const events = (await readFile(log, 'utf8')).trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(events.map((entry) => entry.event)).toEqual(['start', 'done']);
    expect(events[0]).toMatchObject({
      event: 'start',
      format: 'h264',
      width: 32,
      height: 32,
      fps: 30,
      encoder: 'libx264',
      pixFmt: 'yuv420p',
      fields: 'upper',
      pulldown: 'wwssw',
      crop: { x: 0, y: 0, width: W / 2, height: H },
      resize: { width: 32, height: 32 },
    });
    expect(events[1]).toMatchObject({ event: 'done', format: 'h264', frames: 15, duration: 0.5 });
  }, 60_000);
});
