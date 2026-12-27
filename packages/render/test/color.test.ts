import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { COLOR_DEFAULTS, colorGradeSpec, exportPixFmt, parseProject, type ColorSettingsUpdate, type Project } from '@xuemint/schema';
import { availableEncoders, compile, exportStill, renderProject, resetEncoderCache, resolveFfmpeg, type FfmpegPaths } from '../src/index.js';

function run(bin: string, args: string[]): Promise<{ stdout: Buffer; stderr: Buffer }> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 32 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve({ stdout, stderr });
    });
  });
}

type Stream = {
  codec_type: string;
  codec_name?: string;
  pix_fmt?: string;
  color_range?: string;
  color_space?: string;
  color_transfer?: string;
  color_primaries?: string;
};

async function probe(file: string): Promise<Stream[]> {
  const { stdout } = await run('ffprobe', [
    '-v', 'error',
    '-show_entries', 'stream=codec_type,codec_name,pix_fmt,color_range,color_space,color_transfer,color_primaries',
    '-of', 'json', file,
  ]);
  return (JSON.parse(stdout.toString('utf8')) as { streams?: Stream[] }).streams ?? [];
}

async function sideData(file: string): Promise<Array<Record<string, unknown>>> {
  const { stdout } = await run('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0', '-show_frames', '-read_intervals', '%+#1',
    '-show_entries', 'frame=side_data_list', '-of', 'json', file,
  ]);
  const frames = (JSON.parse(stdout.toString('utf8')) as { frames?: Array<{ side_data_list?: Array<Record<string, unknown>> }> }).frames ?? [];
  return frames[0]?.side_data_list ?? [];
}

async function rgbPixel(file: string, x: number, y: number): Promise<{ r: number; g: number; b: number }> {
  const { stdout } = await run('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-i', file, '-frames:v', '1',
    '-vf', `format=rgb24,crop=1:1:${x}:${y}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1',
  ]);
  expect(stdout.length).toBeGreaterThanOrEqual(3);
  return { r: stdout[0]!, g: stdout[1]!, b: stdout[2]! };
}

async function rgb16Pixel(file: string, x: number, y: number): Promise<{ r: number; g: number; b: number }> {
  const { stdout } = await run('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-i', file, '-frames:v', '1',
    '-vf', `format=rgb48le,crop=1:1:${x}:${y}`, '-f', 'rawvideo', '-pix_fmt', 'rgb48le', 'pipe:1',
  ]);
  expect(stdout.length).toBeGreaterThanOrEqual(6);
  return { r: stdout.readUInt16LE(0), g: stdout.readUInt16LE(2), b: stdout.readUInt16LE(4) };
}

async function lumaPixel(file: string, x: number, y: number): Promise<number> {
  const { stdout } = await run('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-i', file, '-frames:v', '1',
    '-vf', `crop=2:2:${x - 1}:${y - 1}`, '-f', 'rawvideo', '-pix_fmt', 'yuv420p', 'pipe:1',
  ]);
  expect(stdout.length).toBeGreaterThanOrEqual(1);
  return stdout[0]!;
}

let paths: FfmpegPaths;
let dir: string;
let available: string[] = [];

function makeProject(color: ColorSettingsUpdate, extra: Partial<Project> = {}): Project {
  return parseProject({
    schemaVersion: 3,
    id: 'prj_colour1',
    name: 'Colour',
    width: 320,
    height: 180,
    fps: 10,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [{ id: 'ast_grey', kind: 'video', path: 'assets/grey.mp4', duration: 2, width: 320, height: 180 }],
    tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_grey', assetId: 'ast_grey', start: 0, duration: 2 }] }],
    color,
    ...extra,
  });
}

beforeAll(async () => {
  paths = await resolveFfmpeg();
  resetEncoderCache();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-colour-'));
  const assets = join(dir, 'assets');
  await mkdir(assets, { recursive: true });
  await run(paths.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x808080:s=320x180:r=10:d=2',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(assets, 'grey.mp4'),
  ]);
  await run(paths.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0xC86464:s=320x180:r=10:d=2',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(assets, 'warm.mp4'),
  ]);
  available = await availableEncoders(paths.ffmpeg);
}, 120_000);

afterAll(async () => {
  resetEncoderCache();
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('managed colour graph', () => {
  it('leaves the default sRGB pipeline untouched when colour is neutral', () => {
    const project = makeProject({});
    const graph = compile(project, { projectDir: dir, includeAudio: false });
    expect(graph.filterComplex).not.toContain('zscale');
    expect(graph.filterComplex).not.toContain('gbrapf32le');
    expect(graph.filterComplex).toContain('null[vout]');
    expect(colorGradeSpec(project.color, false)).toBeNull();
  });

  it('converts each clip from sRGB into the working space and the composite to the output space', () => {
    const project = makeProject({ workingSpace: 'acescg', output: 'rec709' });
    const color = colorGradeSpec(project.color, false)!;
    const graph = compile(project, { projectDir: dir, includeAudio: false, color, pixFmt: exportPixFmt('h264', false, false) });
    expect(graph.filterComplex).toContain(
      'zscale=primariesin=bt709:transferin=iec61966-2-1:matrixin=gbr:rangein=full:primaries=smpte428:transfer=linear:matrix=gbr:range=full',
    );
    expect(graph.filterComplex).toContain(
      'zscale=primariesin=smpte428:transferin=linear:matrixin=gbr:rangein=full:primaries=bt709:transfer=iec61966-2-1:matrix=gbr:range=full',
    );
    expect(graph.filterComplex).toContain(
      'zscale=primariesin=bt709:transferin=iec61966-2-1:matrixin=gbr:rangein=full:primaries=bt709:transfer=bt709:matrix=bt709:range=limited:dither=error_diffusion,format=yuv420p[vout]',
    );
    expect(graph.filterComplex).not.toContain('gbrapf32le');
  });

  it('runs the grade and the output transform in 32-bit float and ends in the float pixel format', () => {
    const project = makeProject({ float: true, output: 'hdr10' });
    const color = colorGradeSpec(project.color, false)!;
    const graph = compile(project, { projectDir: dir, includeAudio: false, color, pixFmt: exportPixFmt('h265', false, true) });
    expect(graph.filterComplex).toContain('format=gbrapf32le');
    expect(graph.filterComplex).toContain('format=gbrapf32le,zscale=primariesin=bt709:transferin=iec61966-2-1:matrixin=gbr:rangein=full:primaries=bt2020:transfer=smpte2084:matrix=bt2020nc:range=limited:dither=error_diffusion,format=yuv420p10le[vout]');
    expect(graph.filterComplex).toContain('format=rgba');
  });

  it('grades adjustment layers in the working space too, converting sRGB in and back out', () => {
    const project = makeProject({ workingSpace: 'acescg' }, {
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            { id: 'clp_grey', assetId: 'ast_grey', start: 0, duration: 2 },
            { id: 'clp_adj', assetId: null, start: 0, duration: 2, adjustment: true, brightness: 0.1 },
          ],
        },
      ],
    });
    const color = colorGradeSpec(project.color, false)!;
    const graph = compile(project, { projectDir: dir, includeAudio: false, color, pixFmt: 'yuv420p' });
    const inputTransforms = graph.filterComplex.split('primariesin=bt709:transferin=iec61966-2-1:matrixin=gbr:rangein=full:primaries=smpte428').length - 1;
    expect(inputTransforms).toBe(2);
    expect(graph.filterComplex).toContain('[adfeed1]format=rgba,zscale=primariesin=bt709:transferin=iec61966-2-1:matrixin=gbr:rangein=full:primaries=smpte428:transfer=linear:matrix=gbr:range=full,format=rgba,lutrgb=');
  });
});

describe('managed colour renders', () => {
  it('round-trips sRGB through the ACEScg working space back to sRGB', async () => {
    const project = makeProject({ workingSpace: 'acescg', output: 'srgb' });
    const out = join(dir, 'acescg-roundtrip.png');
    await exportStill(project, { projectDir: dir, outPath: out, at: 0 });
    const streams = await probe(out);
    expect(streams.find((s) => s.codec_type === 'video')).toMatchObject({ pix_fmt: 'rgb24' });
    const pixel = await rgbPixel(out, 160, 90);
    expect(pixel.r).toBeGreaterThanOrEqual(125);
    expect(pixel.r).toBeLessThanOrEqual(131);
    expect(Math.abs(pixel.r - pixel.g)).toBeLessThanOrEqual(2);
  }, 60_000);

  it('writes a 16-bit PNG with PQ values and HDR tags for an HDR10 output', async () => {
    const project = makeProject({ output: 'hdr10', float: true });
    const out = join(dir, 'hdr10.png');
    await exportStill(project, { projectDir: dir, outPath: out, at: 0 });
    const streams = await probe(out);
    expect(streams.find((s) => s.codec_type === 'video')).toMatchObject({
      pix_fmt: 'rgb48be',
      color_transfer: 'smpte2084',
      color_primaries: 'bt2020',
    });
    const pixel = await rgb16Pixel(out, 160, 90);
    /* sRGB 128 → linear 0.214 → PQ (100 nits white) ≈ 0.363 → 23780/65535. */
    expect(pixel.r).toBeGreaterThan(23000);
    expect(pixel.r).toBeLessThan(24500);
    expect(Math.abs(pixel.r - pixel.g)).toBeLessThanOrEqual(40);
  }, 60_000);

  it('writes a 16-bit PNG when float is on and an 8-bit PNG when it is off', async () => {
    const plain = join(dir, 'plain.png');
    await exportStill(makeProject({}), { projectDir: dir, outPath: plain, at: 0 });
    expect((await probe(plain)).find((s) => s.codec_type === 'video')).toMatchObject({ pix_fmt: 'rgb24' });
    const float = join(dir, 'float.png');
    await exportStill(makeProject({ float: true }), { projectDir: dir, outPath: float, at: 0 });
    expect((await probe(float)).find((s) => s.codec_type === 'video')).toMatchObject({ pix_fmt: 'rgb48be' });
    const pixel = await rgb16Pixel(float, 160, 90);
    expect(pixel.r).toBeGreaterThan(32000);
    expect(pixel.r).toBeLessThan(33500);
  }, 60_000);

  it('keeps float precision between grade steps that 8-bit processing rounds away', async () => {
    const warm = (color: ColorSettingsUpdate): Project =>
      parseProject({
        schemaVersion: 3,
        id: 'prj_colour2',
        name: 'Warm',
        width: 320,
        height: 180,
        fps: 10,
        background: '#000000',
        revision: 0,
        updatedAt: '2026-01-01T00:00:00.000Z',
        assets: [{ id: 'ast_warm', kind: 'video', path: 'assets/warm.mp4', duration: 2, width: 320, height: 180 }],
        tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_warm', assetId: 'ast_warm', start: 0, duration: 2, brightness: 0.001, saturation: 0.2 }] }],
        color,
      });
    const eight = join(dir, 'grade-8.png');
    await exportStill(warm({}), { projectDir: dir, outPath: eight, at: 0 });
    const eightPixel = await rgbPixel(eight, 160, 90);
    const float = join(dir, 'grade-float.png');
    await exportStill(warm({ float: true }), { projectDir: dir, outPath: float, at: 0 });
    const float16 = await rgb16Pixel(float, 160, 90);
    const floatPixel = { r: Math.round(float16.r / 257), g: Math.round(float16.g / 257), b: Math.round(float16.b / 257) };
    /* 8-bit: brightness rounds 128.255 → 128 before saturation; float keeps the fraction. */
    expect(eightPixel.g).toBeLessThan(floatPixel.g);
    expect(eightPixel.b).toBeLessThan(floatPixel.b);
    expect(floatPixel.g - eightPixel.g).toBeGreaterThanOrEqual(1);
  }, 60_000);

  it('tags a Rec.709 H.264 render and converts the transfer curve', async () => {
    const out = join(dir, 'rec709.mp4');
    await renderProject(makeProject({ output: 'rec709' }), { projectDir: dir, outPath: out, format: 'h264' });
    const streams = await probe(out);
    expect(streams.find((s) => s.codec_type === 'video')).toMatchObject({
      codec_name: 'h264',
      pix_fmt: 'yuv420p',
      color_range: 'tv',
      color_space: 'bt709',
      color_transfer: 'bt709',
      color_primaries: 'bt709',
    });
    /* sRGB 128 → linear 0.214 → bt709 (2.4 gamma) 0.53 → limited Y 132; the neutral pipeline writes 126. */
    expect(await lumaPixel(out, 160, 90)).toBeGreaterThanOrEqual(128);
    const neutral = join(dir, 'neutral.mp4');
    await renderProject(makeProject({}), { projectDir: dir, outPath: neutral, format: 'h264' });
    const neutralVideo = (await probe(neutral)).find((s) => s.codec_type === 'video');
    expect(neutralVideo).toMatchObject({ codec_name: 'h264', pix_fmt: 'yuv420p' });
    expect(neutralVideo?.color_range ?? 'unknown').toBe('unknown');
    expect(neutralVideo?.color_space ?? 'unknown').toBe('unknown');
    expect(await lumaPixel(neutral, 160, 90)).toBeLessThan(130);
  }, 120_000);

  it('refuses an HDR10 output on an 8-bit format', async () => {
    const out = join(dir, 'hdr-h264.mp4');
    await expect(renderProject(makeProject({ output: 'hdr10' }), { projectDir: dir, outPath: out, format: 'h264' })).rejects.toMatchObject({
      code: 'INVALID_ARGS',
      message: 'Output hdr10 needs a 10-bit or 16-bit format (h265, prores, prores4444, webm, png); format h264 is 8-bit only.',
    });
  });

  it('writes HDR10 H.265 with 10-bit Main 10, colour tags and mastering display metadata when libx265 is available', async () => {
    if (!available.includes('libx265')) return;
    const out = join(dir, 'hdr10.mp4');
    await renderProject(makeProject({ output: 'hdr10', float: true, hdr: { maxCll: 1200, maxFall: 500 } }), {
      projectDir: dir,
      outPath: out,
      format: 'h265',
      encoder: 'libx265',
    });
    const streams = await probe(out);
    expect(streams.find((s) => s.codec_type === 'video')).toMatchObject({
      codec_name: 'hevc',
      pix_fmt: 'yuv420p10le',
      color_range: 'tv',
      color_space: 'bt2020nc',
      color_transfer: 'smpte2084',
      color_primaries: 'bt2020',
    });
    const side = await sideData(out);
    const mastering = side.find((entry) => entry.side_data_type === 'Mastering display metadata');
    expect(mastering).toMatchObject({ red_x: '34000/50000', green_x: '13250/50000', blue_x: '7500/50000', max_luminance: '10000000/10000' });
    const cll = side.find((entry) => entry.side_data_type === 'Content light level metadata');
    expect(cll).toMatchObject({ max_content: 1200, max_average: 500 });
  }, 120_000);

  it('writes HLG PNG tags and a 10-bit WebM when float is on', async () => {
    const hlg = join(dir, 'hlg.png');
    await exportStill(makeProject({ output: 'hlg', float: true }), { projectDir: dir, outPath: hlg, at: 0 });
    expect((await probe(hlg)).find((s) => s.codec_type === 'video')).toMatchObject({
      pix_fmt: 'rgb48be',
      color_transfer: 'arib-std-b67',
      color_primaries: 'bt2020',
    });
    const webm = join(dir, 'float.webm');
    await renderProject(makeProject({ float: true }), { projectDir: dir, outPath: webm, format: 'webm' });
    expect((await probe(webm)).find((s) => s.codec_type === 'video')).toMatchObject({ codec_name: 'vp9', pix_fmt: 'yuv420p10le' });
  }, 120_000);

  it('keeps the default colour values when a project is parsed without a color block', () => {
    const project = parseProject({
      schemaVersion: 3,
      id: 'prj_colour3',
      name: 'Plain',
      width: 320,
      height: 180,
      fps: 10,
      background: '#000000',
      revision: 0,
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    expect(project.color).toEqual(COLOR_DEFAULTS);
  });
});
