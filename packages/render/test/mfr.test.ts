import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, type ColorSettingsUpdate, type Project } from '@xuemint/schema';
import {
  audioPass,
  mezzaninePixFmt,
  muxArgs,
  planChunks,
  renderProject,
  resetEncoderCache,
  resolveFfmpeg,
  type FfmpegPaths,
  type RenderProgress,
} from '../src/index.js';

function run(bin: string, args: string[]): Promise<{ stdout: Buffer; stderr: Buffer }> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 64 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve({ stdout, stderr });
    });
  });
}

type Stream = {
  codec_type: string;
  codec_name?: string;
  pix_fmt?: string;
  profile?: string;
  width?: number;
  height?: number;
  color_range?: string;
  color_space?: string;
  color_transfer?: string;
  color_primaries?: string;
  nb_read_frames?: string;
};

async function probe(file: string): Promise<Stream[]> {
  const { stdout } = await run('ffprobe', [
    '-v', 'error', '-count_frames',
    '-show_entries', 'stream=codec_type,codec_name,pix_fmt,profile,width,height,color_range,color_space,color_transfer,color_primaries,nb_read_frames',
    '-of', 'json', file,
  ]);
  const parsed = JSON.parse(stdout.toString('utf8')) as { streams?: Array<Record<string, unknown>> };
  return (parsed.streams ?? []).map((stream) => ({
    codec_type: String(stream.codec_type),
    codec_name: stream.codec_name === undefined ? undefined : String(stream.codec_name),
    pix_fmt: stream.pix_fmt === undefined ? undefined : String(stream.pix_fmt),
    profile: stream.profile === undefined ? undefined : String(stream.profile),
    width: stream.width === undefined ? undefined : Number(stream.width),
    height: stream.height === undefined ? undefined : Number(stream.height),
    color_range: stream.color_range === undefined ? undefined : String(stream.color_range),
    color_space: stream.color_space === undefined ? undefined : String(stream.color_space),
    color_transfer: stream.color_transfer === undefined ? undefined : String(stream.color_transfer),
    color_primaries: stream.color_primaries === undefined ? undefined : String(stream.color_primaries),
    nb_read_frames: stream.nb_read_frames === undefined ? undefined : String(stream.nb_read_frames),
  }));
}

async function sideData(file: string): Promise<Array<Record<string, unknown>>> {
  const { stdout } = await run('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0', '-show_frames', '-read_intervals', '%+#1',
    '-show_entries', 'frame=side_data_list', '-of', 'json', file,
  ]);
  const frames = (JSON.parse(stdout.toString('utf8')) as { frames?: Array<{ side_data_list?: Array<Record<string, unknown>> }> }).frames ?? [];
  return frames[0]?.side_data_list ?? [];
}

async function rawFrames(file: string, width: number, height: number, pixFmt: string, frames = 20): Promise<Buffer> {
  const { stdout } = await run('ffmpeg', [
    '-hide_banner', '-loglevel', 'error',
    '-i', file, '-f', 'rawvideo', '-pix_fmt', pixFmt, 'pipe:1',
  ]);
  expect(stdout.length).toBe(width * height * (pixFmt === 'rgba' ? 4 : 3) * frames);
  return stdout;
}

function meanDiff(a: Buffer, b: Buffer): number {
  expect(a.length).toBe(b.length);
  let total = 0;
  for (let i = 0; i < a.length; i += 1) total += Math.abs(a[i]! - b[i]!);
  return total / a.length;
}

let paths: FfmpegPaths;
let dir: string;

function makeProject(extra: Partial<Project> = {}): Project {
  return parseProject({
    schemaVersion: 3,
    id: 'prj_mfr1',
    name: 'MFR',
    width: 320,
    height: 180,
    fps: 10,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      { id: 'ast_red', kind: 'video', path: 'assets/red.mp4', duration: 2, width: 320, height: 180 },
      { id: 'ast_green', kind: 'video', path: 'assets/green.mp4', duration: 2, width: 320, height: 180 },
      { id: 'ast_tone', kind: 'audio', path: 'assets/tone.m4a', duration: 2, width: null, height: null },
    ],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [
          { id: 'clp_red', assetId: 'ast_red', start: 0, duration: 1 },
          { id: 'clp_green', assetId: 'ast_green', start: 1, duration: 1, transition: { kind: 'dissolve', duration: 0.2 } },
        ],
      },
      {
        id: 'trk_c1',
        kind: 'caption',
        clips: [
          {
            id: 'clp_cap',
            assetId: null,
            start: 0.5,
            duration: 1,
            text: { value: 'MFR', align: 'center', fontSize: 48, color: '#FFFFFF' },
          },
        ],
      },
      { id: 'trk_a1', kind: 'audio', clips: [{ id: 'clp_tone', assetId: 'ast_tone', start: 0, duration: 2 }] },
    ],
    ...extra,
  });
}

beforeAll(async () => {
  paths = await resolveFfmpeg();
  resetEncoderCache();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-mfr-'));
  const assets = join(dir, 'assets');
  await mkdir(assets, { recursive: true });
  for (const [name, colour] of [['red', '0xff0000'], ['green', '0x00c000']] as const) {
    await run(paths.ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${colour}:s=320x180:r=10:d=2`,
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(assets, `${name}.mp4`),
    ]);
  }
  await run(paths.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
    '-c:a', 'aac', join(assets, 'tone.m4a'),
  ]);
}, 120_000);

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('multi-frame rendering helpers', () => {
  it('plans frame-aligned chunks and maps pixel formats to FFV1 mezzanines', () => {
    const four = planChunks(0, 2, 20, 10, 4);
    expect(four.map((chunk) => [chunk.firstFrame, chunk.frames, chunk.start, chunk.duration])).toEqual([
      [0, 5, 0, 0.5],
      [5, 5, 0.5, 0.5],
      [10, 5, 1, 0.5],
      [15, 5, 1.5, 0.5],
    ]);
    const three = planChunks(0, 2, 20, 10, 3);
    expect(three.map((chunk) => chunk.frames)).toEqual([6, 7, 7]);
    expect(planChunks(0, 0.3, 3, 10, 8)).toHaveLength(3);
    expect(planChunks(0.5, 1, 10, 10, 2).map((chunk) => chunk.start)).toEqual([0.5, 1]);
    expect(mezzaninePixFmt('yuv420p')).toBe('yuv420p');
    expect(mezzaninePixFmt('yuv420p10le')).toBe('yuv420p10le');
    expect(mezzaninePixFmt('yuva444p12le')).toBe('yuva444p12le');
    expect(mezzaninePixFmt('rgb24')).toBe('bgr0');
    expect(mezzaninePixFmt('rgba')).toBe('bgra');
    expect(mezzaninePixFmt('rgb48be')).toBe('rgb48le');
    expect(mezzaninePixFmt('rgba64be')).toBe('rgba64le');
    expect(audioPass('h264', 48000)?.extension).toBe('.m4a');
    expect(audioPass('webm', 48000)?.extension).toBe('.webm');
    expect(audioPass('prores', 44100)?.args).toContain('pcm_s16le');
    expect(audioPass('png', 48000)).toBeNull();
    const mux = muxArgs({
      listPath: 'list.txt',
      audioPath: 'audio.m4a',
      outPath: 'out.mp4',
      codec: { encoder: 'libx265', args: ['-crf', '20'] },
      format: 'h265',
      alpha: false,
      float: true,
      color: {
        workingSpace: 'acescg',
        output: 'hdr10',
        float: true,
        hdr: { maxCll: 1200, maxFall: 400, masteringDisplay: 'G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,1)' },
      },
      duration: 2,
      fps: 10,
    });
    expect(mux).toContain('-f');
    expect(mux).toContain('concat');
    expect(mux).toContain('-c:a');
    expect(mux).toContain('copy');
    expect(mux).toContain('-x265-params');
    expect(mux).toContain('-color_trc');
    expect(mux).toContain('yuv420p10le');
  });

  it('refuses workers outside 1..8', async () => {
    const project = makeProject();
    for (const workers of [0, 9, 1.5, -2]) {
      await expect(renderProject(project, { projectDir: dir, outPath: join(dir, 'bad.mp4'), workers })).rejects.toMatchObject({
        code: 'INVALID_ARGS',
        message: 'Render workers must be a whole number from 1 to 8.',
      });
    }
  });
});

describe('multi-frame rendering with ffmpeg', () => {
  it('renders H.264 with two workers matching the single-worker film and keeps the audio', async () => {
    const project = makeProject();
    const single = join(dir, 'single.mp4');
    const parallel = join(dir, 'parallel.mp4');
    const progress: RenderProgress[] = [];
    const one = await renderProject(project, { projectDir: dir, outPath: single });
    const two = await renderProject(project, { projectDir: dir, outPath: parallel, workers: 2, onProgress: (step) => progress.push(step) });
    expect(one.frames).toBe(20);
    expect(two.frames).toBe(20);
    const singleProbe = await probe(single);
    const parallelProbe = await probe(parallel);
    expect(parallelProbe.find((stream) => stream.codec_type === 'video')).toMatchObject({ codec_name: 'h264', pix_fmt: 'yuv420p', width: 320, height: 180, nb_read_frames: '20' });
    expect(parallelProbe.some((stream) => stream.codec_type === 'audio' && stream.codec_name === 'aac')).toBe(true);
    expect(singleProbe.find((stream) => stream.codec_type === 'video')?.nb_read_frames).toBe('20');
    const a = await rawFrames(single, 320, 180, 'rgb24');
    const b = await rawFrames(parallel, 320, 180, 'rgb24');
    expect(meanDiff(a, b)).toBeLessThan(2);
    expect(progress.length).toBeGreaterThan(1);
    for (let i = 1; i < progress.length; i += 1) expect(progress[i]!.frame).toBeGreaterThanOrEqual(progress[i - 1]!.frame);
    expect(progress.at(-1)!.frame).toBe(20);
  }, 120_000);

  it('renders a PNG sequence with three workers frame-for-frame identical to one worker', async () => {
    const project = makeProject();
    const single = join(dir, 'seq-single');
    const parallel = join(dir, 'seq-parallel');
    await renderProject(project, { projectDir: dir, outPath: single, format: 'png' });
    await renderProject(project, { projectDir: dir, outPath: parallel, format: 'png', workers: 3 });
    const singleFrames = (await readdir(single)).sort();
    const parallelFrames = (await readdir(parallel)).sort();
    expect(parallelFrames).toEqual(singleFrames);
    expect(parallelFrames).toHaveLength(20);
    expect(parallelFrames[0]).toBe('frame-000001.png');
    for (const frame of [singleFrames[0]!, singleFrames[9]!, singleFrames[10]!, singleFrames[19]!]) {
      expect(Buffer.compare(await readFile(join(single, frame)), await readFile(join(parallel, frame)))).toBe(0);
    }
  }, 120_000);

  it('renders HDR10 H.265 with two workers keeping tags, mastering display and CLL metadata', async () => {
    const color: ColorSettingsUpdate = { workingSpace: 'acescg', output: 'hdr10', float: true, hdr: { maxCll: 1200, maxFall: 400 } };
    const project = makeProject({ color });
    const single = join(dir, 'hdr-single.mp4');
    const parallel = join(dir, 'hdr-parallel.mp4');
    await renderProject(project, { projectDir: dir, outPath: single, format: 'h265' });
    await renderProject(project, { projectDir: dir, outPath: parallel, format: 'h265', workers: 2 });
    const streams = await probe(parallel);
    const video = streams.find((stream) => stream.codec_type === 'video');
    expect(video).toMatchObject({
      codec_name: 'hevc',
      pix_fmt: 'yuv420p10le',
      width: 320,
      height: 180,
      color_range: 'tv',
      color_space: 'bt2020nc',
      color_transfer: 'smpte2084',
      color_primaries: 'bt2020',
      nb_read_frames: '20',
    });
    const side = await sideData(parallel);
    expect(side.find((entry) => entry.side_data_type === 'Mastering display metadata')).toMatchObject({ red_x: '34000/50000', green_x: '13250/50000' });
    expect(side.find((entry) => entry.side_data_type === 'Content light level metadata')).toMatchObject({ max_content: 1200, max_average: 400 });
    const a = await rawFrames(single, 320, 180, 'rgb24');
    const b = await rawFrames(parallel, 320, 180, 'rgb24');
    expect(meanDiff(a, b)).toBeLessThan(2);
  }, 180_000);

  it('renders an alpha ProRes 4444 with two workers keeping alpha and PCM audio', async () => {
    const project = makeProject({ transparentBackground: true });
    const single = join(dir, 'alpha-single.mov');
    const parallel = join(dir, 'alpha-parallel.mov');
    await renderProject(project, { projectDir: dir, outPath: single, format: 'prores4444' });
    await renderProject(project, { projectDir: dir, outPath: parallel, format: 'prores4444', workers: 2 });
    const streams = await probe(parallel);
    expect(streams.find((stream) => stream.codec_type === 'video')).toMatchObject({ codec_name: 'prores', profile: '4444', pix_fmt: 'yuva444p12le', nb_read_frames: '20' });
    expect(streams.some((stream) => stream.codec_type === 'audio' && stream.codec_name === 'pcm_s16le')).toBe(true);
    const a = await rawFrames(single, 320, 180, 'rgba');
    const b = await rawFrames(parallel, 320, 180, 'rgba');
    expect(meanDiff(a, b)).toBeLessThan(2);
  }, 120_000);

  it('renders a range with two workers matching the single-worker range', async () => {
    const project = makeProject();
    const single = join(dir, 'range-single.mp4');
    const parallel = join(dir, 'range-parallel.mp4');
    const range = { start: 0.5, end: 1.5 };
    const one = await renderProject(project, { projectDir: dir, outPath: single, range });
    const two = await renderProject(project, { projectDir: dir, outPath: parallel, range, workers: 2 });
    expect(one.frames).toBe(10);
    expect(two.frames).toBe(10);
    const streams = await probe(parallel);
    expect(streams.find((stream) => stream.codec_type === 'video')?.nb_read_frames).toBe('10');
    const a = await rawFrames(single, 320, 180, 'rgb24', 10);
    const b = await rawFrames(parallel, 320, 180, 'rgb24', 10);
    expect(meanDiff(a, b)).toBeLessThan(2);
  }, 120_000);
});

describe('multi-frame rendering failure cleanup (BP11)', () => {
  it('aborts sibling chunks and removes temp files when a parallel render is cancelled', async () => {
    const project = makeProject();
    const out = join(dir, 'cancelled-parallel.mp4');
    const controller = new AbortController();
    let aborted = false;
    await expect(
      renderProject(project, {
        projectDir: dir,
        outPath: out,
        workers: 2,
        signal: controller.signal,
        onProgress: () => {
          if (!aborted) {
            aborted = true;
            controller.abort();
          }
        },
      }),
    ).rejects.toMatchObject({ code: 'RENDER_FAILED', details: { cancelled: true } });
    expect(aborted).toBe(true);
    const leftovers = (await readdir(join(dir, '.xuemint')).catch(() => [] as string[])).filter((name) => name.startsWith('mfr-'));
    expect(leftovers).toEqual([]);
    await expect(readFile(out)).rejects.toThrow();
  }, 120_000);
});
