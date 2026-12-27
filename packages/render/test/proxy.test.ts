import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import {
  clearProxies,
  compile,
  exportStill,
  listProxies,
  makeProxy,
  prepareProxies,
  proxyDir,
  renderProject,
  resetEncoderCache,
  resolveFfmpeg,
  type FfmpegPaths,
} from '../src/index.js';

function run(bin: string, args: string[]): Promise<{ stdout: Buffer; stderr: Buffer }> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 32 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve({ stdout, stderr });
    });
  });
}

type Stream = { codec_type: string; codec_name?: string; pix_fmt?: string; width?: number; height?: number; nb_frames?: string };

async function probe(file: string): Promise<Stream[]> {
  const { stdout } = await run('ffprobe', [
    '-v', 'error', '-count_frames',
    '-show_entries', 'stream=codec_type,codec_name,pix_fmt,width,height,nb_read_frames',
    '-of', 'json', file,
  ]);
  const parsed = JSON.parse(stdout.toString('utf8')) as { streams?: Array<Record<string, unknown>> };
  return (parsed.streams ?? []).map((stream) => ({
    codec_type: String(stream.codec_type),
    codec_name: stream.codec_name === undefined ? undefined : String(stream.codec_name),
    pix_fmt: stream.pix_fmt === undefined ? undefined : String(stream.pix_fmt),
    width: stream.width === undefined ? undefined : Number(stream.width),
    height: stream.height === undefined ? undefined : Number(stream.height),
    nb_frames: stream.nb_read_frames === undefined ? undefined : String(stream.nb_read_frames),
  }));
}

async function rgbPixel(file: string, x: number, y: number): Promise<[number, number, number]> {
  const { stdout } = await run('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-i', file, '-frames:v', '1',
    '-vf', `format=rgb24,crop=1:1:${x}:${y}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1',
  ]);
  return [stdout[0]!, stdout[1]!, stdout[2]!];
}

let paths: FfmpegPaths;
let dir: string;

function makeProject(extra: Partial<Project> = {}): Project {
  return parseProject({
    schemaVersion: 3,
    id: 'prj_proxy1',
    name: 'Proxy',
    width: 640,
    height: 360,
    fps: 10,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      { id: 'ast_big', kind: 'video', path: 'assets/big.mp4', duration: 2, width: 1280, height: 720, hasAudio: true },
      { id: 'ast_tone', kind: 'audio', path: 'assets/tone.m4a', duration: 2, width: null, height: null },
    ],
    tracks: [
      { id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_big', assetId: 'ast_big', start: 0, duration: 2 }] },
      { id: 'trk_a1', kind: 'audio', clips: [{ id: 'clp_tone', assetId: 'ast_tone', start: 0, duration: 2 }] },
    ],
    ...extra,
  });
}

beforeAll(async () => {
  paths = await resolveFfmpeg();
  resetEncoderCache();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-proxy-'));
  const assets = join(dir, 'assets');
  await mkdir(assets, { recursive: true });
  await run(paths.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=0x808080:s=1280x720:r=10:d=2',
    '-f', 'lavfi', '-i', 'color=c=0xff0000:s=400x400:r=10:d=2',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
    '-filter_complex', '[0][1]overlay=440:160[v]',
    '-map', '[v]', '-map', '2:a',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest',
    join(assets, 'big.mp4'),
  ]);
  await run(paths.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
    '-c:a', 'aac', join(assets, 'tone.m4a'),
  ]);
}, 120_000);

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('proxy media', () => {
  it('transcodes a video into a low-resolution video-only H.264 proxy', async () => {
    const out = join(dir, 'manual-proxy.mp4');
    const made = await makeProxy(join(dir, 'assets', 'big.mp4'), out, { ffmpeg: paths.ffmpeg });
    expect(made.width).toBe(640);
    expect(made.height).toBe(360);
    expect(made.duration).toBeCloseTo(2, 1);
    const streams = await probe(out);
    const video = streams.find((stream) => stream.codec_type === 'video');
    expect(video).toMatchObject({ codec_name: 'h264', pix_fmt: 'yuv420p', width: 640, height: 360 });
    expect(streams.some((stream) => stream.codec_type === 'audio')).toBe(false);
  }, 60_000);

  it('refuses to make a proxy from audio', async () => {
    await expect(makeProxy(join(dir, 'assets', 'tone.m4a'), join(dir, 'bad.mp4'), { ffmpeg: paths.ffmpeg })).rejects.toMatchObject({
      code: 'INVALID_ARGS',
    });
  });

  it('builds content-addressed proxies once, reuses them, prunes stale files and clears them', async () => {
    const project = makeProject();
    const first = await prepareProxies(project, { projectDir: dir, ffmpeg: paths.ffmpeg });
    expect(Object.keys(first.files)).toEqual(['ast_big']);
    expect(first.files.ast_big).toContain(join('.xuemint', 'proxies'));
    expect(first.built).toHaveLength(1);
    expect((await stat(first.files.ast_big!)).size).toBeGreaterThan(0);
    const second = await prepareProxies(project, { projectDir: dir, ffmpeg: paths.ffmpeg });
    expect(second.built).toEqual([]);
    expect(second.files.ast_big).toBe(first.files.ast_big);
    const stale = join(proxyDir(dir), 'ast_big-deadbeef0000.mp4');
    await writeFile(stale, 'stale');
    await prepareProxies(project, { projectDir: dir, ffmpeg: paths.ffmpeg });
    await expect(stat(stale)).rejects.toThrow();
    const listed = await listProxies(dir);
    expect(listed).toHaveLength(1);
    expect(listed[0]!.assetId).toBe('ast_big');
    expect(listed[0]!.bytes).toBeGreaterThan(0);
    await clearProxies(dir);
    expect(await listProxies(dir)).toEqual([]);
  }, 60_000);

  it('compiles video clips from the proxy while sound stays on the original asset', async () => {
    const project = makeProject();
    const proxies = await prepareProxies(project, { projectDir: dir, ffmpeg: paths.ffmpeg });
    const graph = compile(project, { projectDir: dir, proxyFiles: proxies.files });
    const inputs = graph.inputs.join(' ');
    expect(inputs).toContain(proxies.files.ast_big!.replace(/\\/g, '/'));
    expect(inputs).toContain('assets/big.mp4');
    expect(inputs).toContain('assets/tone.m4a');
  });

  it('renders stills and films from the proxy when the project flag is on', async () => {
    const full = makeProject();
    const proxied = makeProject({ proxies: true });
    const plainStill = join(dir, 'plain.png');
    const proxyStill = join(dir, 'proxy.png');
    await exportStill(full, { projectDir: dir, outPath: plainStill, at: 0.5 });
    await exportStill(proxied, { projectDir: dir, outPath: proxyStill, at: 0.5 });
    expect(await listProxies(dir)).toHaveLength(1);
    const plainEdge = await rgbPixel(plainStill, 220, 180);
    const proxyEdge = await rgbPixel(proxyStill, 220, 180);
    const plainCentre = await rgbPixel(plainStill, 320, 180);
    const proxyCentre = await rgbPixel(proxyStill, 320, 180);
    expect(plainCentre[0]).toBeGreaterThan(200);
    expect(proxyCentre[0]).toBeGreaterThan(200);
    const edgeDiff = Math.abs(plainEdge[0] - proxyEdge[0]) + Math.abs(plainEdge[1] - proxyEdge[1]) + Math.abs(plainEdge[2] - proxyEdge[2]);
    expect(edgeDiff).toBeGreaterThan(12);

    const plainOut = join(dir, 'plain.mp4');
    const proxyOut = join(dir, 'proxy.mp4');
    await renderProject(full, { projectDir: dir, outPath: plainOut });
    const rendered = await renderProject(proxied, { projectDir: dir, outPath: proxyOut });
    expect(rendered.frames).toBe(20);
    const streams = await probe(proxyOut);
    expect(streams.find((stream) => stream.codec_type === 'video')).toMatchObject({ codec_name: 'h264', width: 640, height: 360 });
    expect(streams.some((stream) => stream.codec_type === 'audio')).toBe(true);
    const plainFrame = join(dir, 'plain-frame.png');
    const proxyFrame = join(dir, 'proxy-frame.png');
    await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', plainOut, '-frames:v', '1', plainFrame]);
    await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', proxyOut, '-frames:v', '1', proxyFrame]);
    const plainVideoEdge = await rgbPixel(plainFrame, 220, 180);
    const proxyVideoEdge = await rgbPixel(proxyFrame, 220, 180);
    const videoDiff = Math.abs(plainVideoEdge[0] - proxyVideoEdge[0]) + Math.abs(plainVideoEdge[1] - proxyVideoEdge[1]) + Math.abs(plainVideoEdge[2] - proxyVideoEdge[2]);
    expect(videoDiff).toBeGreaterThan(12);
  }, 120_000);
});
