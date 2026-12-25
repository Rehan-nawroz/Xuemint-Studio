import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prepMedia, resolveFfmpeg, type FfmpegPaths } from '../src/index.js';

function run(bin: string, args: string[]): Promise<{ stdout: Buffer; stderr: Buffer }> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 32 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve({ stdout, stderr });
    });
  });
}

/** Pixel at (x, y) as `r,g,b` from a PNG decoded to raw rgb24. */
async function pixel(paths: FfmpegPaths, file: string, x: number, y: number, width: number): Promise<string> {
  const { stdout } = await run(paths.ffmpeg, [
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    file,
    '-frames:v',
    '1',
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgb24',
    'pipe:1',
  ]);
  return [0, 1, 2].map((n) => String(stdout[(y * width + x) * 3 + n])).join(',');
}

let root = '';
let paths: FfmpegPaths;
let video = '';
let audio = '';
let image = '';

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint-prep-'));
  await mkdir(join(root, 'out'), { recursive: true });
  paths = await resolveFfmpeg();
  /* 320 x 240 @ 10 fps, 4 s: left half red, right half blue, plus a quiet tone. */
  video = join(root, 'src.mp4');
  await run(paths.ffmpeg, [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'color=c=red:s=160x240:r=10:d=4',
    '-f',
    'lavfi',
    '-i',
    'color=c=blue:s=160x240:r=10:d=4',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:r=48000:d=4',
    '-filter_complex',
    '[0:v][1:v]hstack=inputs=2[v]',
    '-map',
    '[v]',
    '-map',
    '2:a',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '96k',
    '-shortest',
    video,
  ]);
  audio = join(root, 'src.wav');
  await run(paths.ffmpeg, [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:r=44100:d=3',
    audio,
  ]);
  image = join(root, 'src.png');
  await run(paths.ffmpeg, [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'color=c=green:s=200x100',
    '-frames:v',
    '1',
    image,
  ]);
}, 60_000);

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('prepMedia', () => {
  it('trims a video window by start/end and by start/duration', async () => {
    const out = join(root, 'out', 'trim-end.mp4');
    const trimmed = await prepMedia(video, out, { trim: { start: 1, end: 3 } });
    expect(trimmed.trimmed).toBe(true);
    expect(trimmed.reframed).toBe(false);
    expect(trimmed.kind).toBe('video');
    expect(trimmed.hasAudio).toBe(true);
    expect(trimmed.width).toBe(320);
    expect(trimmed.height).toBe(240);
    expect(trimmed.duration).not.toBeNull();
    expect(trimmed.duration!).toBeGreaterThan(1.7);
    expect(trimmed.duration!).toBeLessThan(2.3);

    const out2 = join(root, 'out', 'trim-duration.mp4');
    const one = await prepMedia(video, out2, { trim: { start: 0.5, duration: 1 } });
    expect(one.duration!).toBeGreaterThan(0.7);
    expect(one.duration!).toBeLessThan(1.3);
  }, 60_000);

  it('reframes a video to a target aspect keeping the long side, and to explicit sizes', async () => {
    const portrait = await prepMedia(video, join(root, 'out', 'portrait.mp4'), { reframe: { aspect: '9:16' } });
    expect(portrait.reframed).toBe(true);
    expect(portrait.width).toBe(180);
    expect(portrait.height).toBe(320);

    const square = await prepMedia(video, join(root, 'out', 'square.mp4'), { reframe: { aspect: '1:1', width: 200 } });
    expect(square.width).toBe(200);
    expect(square.height).toBe(200);

    const wide = await prepMedia(video, join(root, 'out', 'wide.mp4'), { reframe: { aspect: '16:9', height: 180 } });
    expect(wide.width).toBe(320);
    expect(wide.height).toBe(180);
  }, 90_000);

  it('honours the focus point when cropping a wider source', async () => {
    const left = await prepMedia(video, join(root, 'out', 'left.mp4'), {
      reframe: { aspect: '1:1', width: 160, focusX: 0 },
    });
    const right = await prepMedia(video, join(root, 'out', 'right.mp4'), {
      reframe: { aspect: '1:1', width: 160, focusX: 1 },
    });
    expect(left.width).toBe(160);
    const leftPixel = await pixel(paths, join(root, 'out', 'left.mp4'), 80, 80, 160);
    const rightPixel = await pixel(paths, join(root, 'out', 'right.mp4'), 80, 80, 160);
    const [lr, , lb] = leftPixel.split(',').map(Number);
    const [rr, , rb] = rightPixel.split(',').map(Number);
    expect(lr!).toBeGreaterThan(lb! + 80);
    expect(rb!).toBeGreaterThan(rr! + 80);
  }, 90_000);

  it('trims audio to a derived container and reframes a still image', async () => {
    const audioOut = await prepMedia(audio, join(root, 'out', 'cut.m4a'), { trim: { start: 1, duration: 1 } });
    expect(audioOut.kind).toBe('audio');
    expect(audioOut.trimmed).toBe(true);
    expect(audioOut.duration!).toBeGreaterThan(0.7);
    expect(audioOut.duration!).toBeLessThan(1.3);

    const imageOut = await prepMedia(image, join(root, 'out', 'square.png'), {
      reframe: { aspect: '1:1', width: 100 },
    });
    expect(imageOut.kind).toBe('image');
    expect(imageOut.reframed).toBe(true);
    expect(imageOut.width).toBe(100);
    expect(imageOut.height).toBe(100);
  }, 90_000);

  it('refuses bad ranges, aspects, sizes and pointless combinations', async () => {
    const out = join(root, 'out', 'refused.mp4');
    await expect(prepMedia(video, out, {})).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    await expect(prepMedia(video, out, { trim: { start: 1, end: 3, duration: 1 } })).rejects.toMatchObject({
      code: 'INVALID_ARGS',
    });
    await expect(prepMedia(video, out, { trim: { start: 2, end: 2 } })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    await expect(prepMedia(video, out, { trim: { start: 10, end: 12 } })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    await expect(prepMedia(video, out, { trim: { start: 0, end: 99 } })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    await expect(prepMedia(image, join(root, 'out', 'no.png'), { trim: { start: 0, end: 1 } })).rejects.toMatchObject({
      code: 'INVALID_ARGS',
    });
    await expect(prepMedia(audio, join(root, 'out', 'no.m4a'), { reframe: { aspect: '9:16' } })).rejects.toMatchObject({
      code: 'INVALID_ARGS',
    });
    await expect(prepMedia(video, out, { reframe: { aspect: 'wide' } })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    await expect(prepMedia(video, out, { reframe: { aspect: '0:16' } })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    await expect(prepMedia(video, out, { reframe: { focusX: 0.2 } })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    await expect(prepMedia(video, out, { reframe: { aspect: '1:1', focusY: 1.5 } })).rejects.toMatchObject({
      code: 'INVALID_ARGS',
    });
    await expect(prepMedia(video, out, { reframe: { width: 10 } })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    await expect(prepMedia(video, out, { reframe: { width: 101.5 } })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    await expect(prepMedia(video, out, { reframe: { aspect: '9:16', width: 320, height: 180 } })).rejects.toMatchObject({
      code: 'INVALID_ARGS',
    });
    await expect(prepMedia(video, join(root, 'out', 'bad.webm'), { trim: { start: 0, end: 1 } })).rejects.toMatchObject({
      code: 'INVALID_ARGS',
    });
  }, 60_000);
});
