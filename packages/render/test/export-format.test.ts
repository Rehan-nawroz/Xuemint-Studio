import { execFile } from 'node:child_process';
import { access, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { encodersForFormat, parseProject, type Project } from '@xuemint/schema';
import { availableEncoders, exportStill, resetEncoderCache, renderProject, resolveFfmpeg, type FfmpegPaths } from '../src/index.js';

function run(bin: string, args: string[]): Promise<{ stdout: Buffer; stderr: Buffer }> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 32 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve({ stdout, stderr });
    });
  });
}

type Stream = { codec_type: string; codec_name?: string; pix_fmt?: string; codec_tag_string?: string; profile?: string; tags?: Record<string, string> };

async function probe(file: string): Promise<Stream[]> {
  const { stdout } = await run('ffprobe', [
    '-v', 'error', '-show_entries', 'stream=codec_type,codec_name,pix_fmt,codec_tag_string,profile:stream_tags=alpha_mode', '-of', 'json', file,
  ]);
  return (JSON.parse(stdout.toString('utf8')) as { streams?: Stream[] }).streams ?? [];
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function rgbaPixel(file: string, x: number, y: number, decoder?: string): Promise<{ r: number; g: number; b: number; a: number }> {
  const { stdout } = await run('ffmpeg', [
    '-hide_banner', '-loglevel', 'error',
    ...(decoder === undefined ? [] : ['-c:v', decoder]),
    '-i', file, '-frames:v', '1', '-vf', `format=rgba,crop=1:1:${x}:${y}`, '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1',
  ]);
  expect(stdout.length).toBeGreaterThanOrEqual(4);
  return { r: stdout[0]!, g: stdout[1]!, b: stdout[2]!, a: stdout[3]! };
}

async function centrePixel(file: string): Promise<{ r: number; g: number; b: number }> {
  const { stdout } = await run('ffmpeg', ['-i', file, '-frames:v', '1', '-vf', 'crop=2:2:159:89,format=rgb24', '-f', 'rawvideo', 'pipe:1']);
  expect(stdout.length).toBeGreaterThanOrEqual(12);
  const sum = [0, 0, 0];
  for (let pixel = 0; pixel < 4; pixel += 1) {
    for (let channel = 0; channel < 3; channel += 1) sum[channel]! += stdout[pixel * 3 + channel]!;
  }
  return { r: sum[0]! / 4, g: sum[1]! / 4, b: sum[2]! / 4 };
}

let paths: FfmpegPaths;
let dir: string;
let project: Project;
let alphaProject: Project;
let available: string[] = [];

beforeAll(async () => {
  paths = await resolveFfmpeg();
  resetEncoderCache();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-formats-'));
  const assets = join(dir, 'assets');
  await mkdir(assets, { recursive: true });
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=10:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(assets, 'red.mp4')]);
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:a', 'aac', join(assets, 'tone.m4a')]);
  available = await availableEncoders(paths.ffmpeg);
  project = parseProject({
    schemaVersion: 3,
    id: 'prj_formats1',
    name: 'Formats',
    width: 320,
    height: 180,
    fps: 10,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      { id: 'ast_red', kind: 'video', path: 'assets/red.mp4', duration: 2, width: 320, height: 180 },
      { id: 'ast_tone', kind: 'audio', path: 'assets/tone.m4a', duration: 2, width: null, height: null },
    ],
    tracks: [
      { id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_red', assetId: 'ast_red', start: 0, duration: 2 }] },
      { id: 'trk_a1', kind: 'audio', clips: [{ id: 'clp_tone', assetId: 'ast_tone', start: 0, duration: 2 }] },
    ],
  });
  /* A red clip at half scale: the centre is opaque red and the border stays transparent. */
  alphaProject = parseProject({
    schemaVersion: 3,
    id: 'prj_alpha1',
    name: 'Alpha',
    width: 320,
    height: 180,
    fps: 10,
    background: '#0000ff',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      { id: 'ast_red', kind: 'video', path: 'assets/red.mp4', duration: 2, width: 320, height: 180 },
      { id: 'ast_tone', kind: 'audio', path: 'assets/tone.m4a', duration: 2, width: null, height: null },
    ],
    tracks: [
      { id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_red', assetId: 'ast_red', start: 0, duration: 2, scale: 0.5 }] },
      { id: 'trk_a1', kind: 'audio', clips: [{ id: 'clp_tone', assetId: 'ast_tone', start: 0, duration: 2 }] },
    ],
  });
}, 120_000);

afterAll(async () => {
  resetEncoderCache();
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('renderProject export formats', () => {
  it('still renders the default H.264 MP4 with AAC audio', async () => {
    const out = join(dir, 'default.mp4');
    const result = await renderProject(project, { projectDir: dir, outPath: out });
    expect(result).toMatchObject({ outPath: out, duration: 2, frames: 20 });
    const streams = await probe(out);
    const video = streams.find((s) => s.codec_type === 'video');
    const audio = streams.find((s) => s.codec_type === 'audio');
    expect(video).toMatchObject({ codec_name: 'h264', pix_fmt: 'yuv420p' });
    expect(audio).toMatchObject({ codec_name: 'aac' });
  }, 60_000);

  it('writes H.265 MP4 with HEVC, hvc1 tag and AAC audio when an H.265 encoder is usable (or refuses clearly)', async () => {
    const out = join(dir, 'h265.mp4');
    let result: Awaited<ReturnType<typeof renderProject>> | null = null;
    try {
      result = await renderProject(project, { projectDir: dir, outPath: out, format: 'h265' });
    } catch (error) {
      const failure = error as { code?: string; details?: { tried?: Array<{ encoder: string; error: string }> }; message?: string };
      expect(failure.code).toBe('ENCODER_MISSING');
      expect(encodersForFormat('h265', process.platform).filter((name) => available.includes(name)).length).toBeGreaterThan(0);
      expect(failure.details?.tried?.length).toBeGreaterThan(0);
      expect(failure.message).toMatch(/H\.265/);
      expect(await exists(out)).toBe(false);
      return;
    }
    expect(result).toMatchObject({ outPath: out, duration: 2, frames: 20 });
    const streams = await probe(out);
    expect(streams.find((s) => s.codec_type === 'video')).toMatchObject({ codec_name: 'hevc', pix_fmt: 'yuv420p', codec_tag_string: 'hvc1' });
    expect(streams.find((s) => s.codec_type === 'audio')).toMatchObject({ codec_name: 'aac' });
  }, 120_000);

  it('writes ProRes 422 HQ in MOV with 16-bit PCM audio', async () => {
    const out = join(dir, 'prores.mov');
    const result = await renderProject(project, { projectDir: dir, outPath: out, format: 'prores' });
    expect(result).toMatchObject({ outPath: out, duration: 2, frames: 20 });
    const streams = await probe(out);
    expect(streams.find((s) => s.codec_type === 'video')).toMatchObject({ codec_name: 'prores', pix_fmt: 'yuv422p10le' });
    expect(streams.find((s) => s.codec_type === 'audio')).toMatchObject({ codec_name: 'pcm_s16le' });
    const pixel = await centrePixel(out);
    expect(pixel.r).toBeGreaterThan(180);
    expect(pixel.g).toBeLessThan(80);
    expect(pixel.b).toBeLessThan(80);
    expect(await exists(`${out}.part`)).toBe(false);
  }, 120_000);

  it('writes DNxHR HQ in MOV with 16-bit PCM audio', async () => {
    const out = join(dir, 'dnxhr.mov');
    const result = await renderProject(project, { projectDir: dir, outPath: out, format: 'dnxhr' });
    expect(result).toMatchObject({ outPath: out, duration: 2, frames: 20 });
    const streams = await probe(out);
    expect(streams.find((s) => s.codec_type === 'video')).toMatchObject({ codec_name: 'dnxhd', pix_fmt: 'yuv422p' });
    expect(streams.find((s) => s.codec_type === 'audio')).toMatchObject({ codec_name: 'pcm_s16le' });
    expect(await exists(`${out}.part`)).toBe(false);
  }, 120_000);

  it('writes a PNG image sequence into a folder with no audio and replaces an existing folder', async () => {
    const out = join(dir, 'frames');
    await mkdir(out, { recursive: true });
    await writeFile(join(out, 'stale.txt'), 'old', 'utf8');
    const result = await renderProject(project, { projectDir: dir, outPath: out, format: 'png' });
    expect(result).toMatchObject({ outPath: out, duration: 2, frames: 20 });
    const files = (await readdir(out)).sort();
    expect(files).toHaveLength(20);
    expect(files[0]).toBe('frame-000001.png');
    expect(files[19]).toBe('frame-000020.png');
    expect(files).not.toContain('stale.txt');
    expect(await exists(`${out}.part`)).toBe(false);
    const streams = await probe(join(out, files[0]!));
    expect(streams).toHaveLength(1);
    expect(streams[0]).toMatchObject({ codec_type: 'video', codec_name: 'png', pix_fmt: 'rgb24' });
    const pixel = await centrePixel(join(out, files[0]!));
    expect(pixel.r).toBeGreaterThan(180);
    expect(pixel.g).toBeLessThan(80);
    expect(pixel.b).toBeLessThan(80);
    /* Re-rendering to the same folder replaces it cleanly (same 20 frames, no stale file). */
    await renderProject(project, { projectDir: dir, outPath: out, format: 'png' });
    expect((await readdir(out)).sort()).toHaveLength(20);
  }, 120_000);

  it('writes ProRes 4444 MOV with an alpha channel: transparent plate, yuva444p10le, profile 4444 and PCM audio', async () => {
    const out = join(dir, 'alpha4444.mov');
    const result = await renderProject(alphaProject, { projectDir: dir, outPath: out, format: 'prores4444', alpha: true });
    expect(result).toMatchObject({ outPath: out, duration: 2, frames: 20 });
    const streams = await probe(out);
    expect(streams.find((s) => s.codec_type === 'video')).toMatchObject({ codec_name: 'prores', profile: '4444', pix_fmt: 'yuva444p12le' });
    expect(streams.find((s) => s.codec_type === 'audio')).toMatchObject({ codec_name: 'pcm_s16le' });
    const corner = await rgbaPixel(out, 2, 2);
    expect(corner.a).toBeLessThan(8);
    const centre = await rgbaPixel(out, 160, 90);
    expect(centre.r).toBeGreaterThan(180);
    expect(centre.g).toBeLessThan(80);
    expect(centre.a).toBeGreaterThan(245);
    expect(await exists(`${out}.part`)).toBe(false);
  }, 120_000);

  it('writes WebM VP9 with an alpha channel and Opus audio', async () => {
    const out = join(dir, 'alpha.webm');
    const result = await renderProject(alphaProject, { projectDir: dir, outPath: out, format: 'webm', alpha: true });
    expect(result).toMatchObject({ outPath: out, duration: 2, frames: 20 });
    const streams = await probe(out);
    const video = streams.find((s) => s.codec_type === 'video');
    expect(video).toMatchObject({ codec_name: 'vp9', pix_fmt: 'yuv420p' });
    expect(video?.tags?.alpha_mode).toBe('1');
    expect(streams.find((s) => s.codec_type === 'audio')).toMatchObject({ codec_name: 'opus' });
    /* The native VP9 decoder ignores the alpha layer; libvpx-vp9 decodes it. */
    const corner = await rgbaPixel(out, 2, 2, 'libvpx-vp9');
    expect(corner.a).toBeLessThan(16);
    const centre = await rgbaPixel(out, 160, 90, 'libvpx-vp9');
    expect(centre.r).toBeGreaterThan(170);
    expect(centre.g).toBeLessThan(90);
    expect(centre.a).toBeGreaterThan(235);
  }, 120_000);

  it('writes RGBA PNG frames when alpha is on', async () => {
    const out = join(dir, 'alpha-frames');
    const result = await renderProject(alphaProject, { projectDir: dir, outPath: out, format: 'png', alpha: true });
    expect(result).toMatchObject({ outPath: out, duration: 2, frames: 20 });
    const files = (await readdir(out)).sort();
    expect(files).toHaveLength(20);
    const streams = await probe(join(out, files[0]!));
    expect(streams[0]).toMatchObject({ codec_type: 'video', codec_name: 'png', pix_fmt: 'rgba' });
    const corner = await rgbaPixel(join(out, files[0]!), 2, 2);
    expect(corner.a).toBe(0);
    const centre = await rgbaPixel(join(out, files[0]!), 160, 90);
    expect(centre.r).toBeGreaterThan(180);
    expect(centre.a).toBe(255);
  }, 120_000);

  it('refuses alpha on a format without an alpha channel before writing anything', async () => {
    const out = join(dir, 'alpha-h264.mp4');
    await expect(
      renderProject(alphaProject, { projectDir: dir, outPath: out, format: 'h264', alpha: true }),
    ).rejects.toMatchObject({
      code: 'INVALID_ARGS',
      message: 'Format h264 has no alpha channel; use prores4444, webm, png, exr, tiff, targa.',
    });
    expect(await exists(out)).toBe(false);
  });

  it('renders a transparent project with alpha by default on alpha-capable formats and an RGBA still', async () => {
    const transparent: Project = { ...alphaProject, transparentBackground: true };
    const out = join(dir, 'transparent.mov');
    await renderProject(transparent, { projectDir: dir, outPath: out, format: 'prores4444' });
    const streams = await probe(out);
    expect(streams.find((s) => s.codec_type === 'video')).toMatchObject({ codec_name: 'prores', pix_fmt: 'yuva444p12le' });
    expect((await rgbaPixel(out, 2, 2)).a).toBeLessThan(8);
    expect((await rgbaPixel(out, 160, 90)).a).toBeGreaterThan(245);
    /* A format without alpha falls back to the project background colour. */
    const opaque = join(dir, 'transparent-h264.mp4');
    await renderProject(transparent, { projectDir: dir, outPath: opaque, format: 'h264' });
    const opaqueStreams = await probe(opaque);
    expect(opaqueStreams.find((s) => s.codec_type === 'video')).toMatchObject({ codec_name: 'h264', pix_fmt: 'yuv420p' });
    const corner = await rgbaPixel(opaque, 2, 2);
    expect(corner.a).toBe(255);
    expect(corner.b).toBeGreaterThan(180);
    expect(corner.r).toBeLessThan(80);
    /* A still of a transparent project is an RGBA PNG with a transparent border. */
    const still = join(dir, 'transparent-still.png');
    await exportStill(transparent, { projectDir: dir, at: 0.5, outPath: still });
    const stillStreams = await probe(still);
    expect(stillStreams[0]).toMatchObject({ codec_type: 'video', codec_name: 'png', pix_fmt: 'rgba' });
    expect((await rgbaPixel(still, 2, 2)).a).toBe(0);
    expect((await rgbaPixel(still, 160, 90)).a).toBe(255);
  }, 120_000);

  it('refuses an unknown format with INVALID_ARGS before writing anything', async () => {
    const out = join(dir, 'bad.mp4');
    await expect(
      renderProject(project, { projectDir: dir, outPath: out, format: 'vp8' as never }),
    ).rejects.toMatchObject({
      code: 'INVALID_ARGS',
      message: 'Format must be one of: h264, h265, av1, prores, prores4444, dnxhr, webm, hls, gif, png, exr, tiff, targa, jpeg.',
    });
    expect(await exists(out)).toBe(false);
  });
});
