import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import {
  appendRenderLog,
  argsForEncoder,
  audioExportArgs,
  exportAudio,
  fieldArgs,
  renderLogEvent,
  renderProject,
  resolveFfmpeg,
  runPostRender,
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

let ffmpeg: FfmpegPaths;
let dir = '';

function project(): Project {
  return parseProject({
    schemaVersion: 1,
    id: 'prj_bm7test1',
    name: 'BM7',
    width: 64,
    height: 36,
    fps: 10,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      { id: 'ast_v', kind: 'video', path: 'assets/clip.mp4', duration: 1, width: 64, height: 36, hasAudio: true },
    ],
    compositions: [],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [{ id: 'clp_v', assetId: 'ast_v', start: 0, duration: 1, in: 0, speed: 1, volume: 1, text: null } as never],
      },
    ],
  });
}

beforeAll(async () => {
  ffmpeg = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-bm7-'));
  await mkdir(join(dir, 'assets'), { recursive: true });
  await run(ffmpeg.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc=size=64x36:rate=10:duration=1',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', join(dir, 'assets', 'clip.mp4'),
  ]);
});

afterAll(async () => {
  if (dir !== '') await rm(dir, { recursive: true, force: true });
});

describe('BM7 export formats and delivery options', () => {
  it('encodes AV1, GIF and image sequences with their own arguments', () => {
    expect(argsForEncoder('libsvtav1', 'av1')).toEqual(['-crf', '32', '-preset', '6']);
    expect(argsForEncoder('libaom-av1', 'av1')).toEqual(['-crf', '32', '-b:v', '0', '-cpu-used', '6']);
    expect(argsForEncoder('av1_nvenc', 'av1')).toEqual(['-b:v', '12M']);
    expect(argsForEncoder('gif', 'gif')).toEqual(['-loop', '0']);
    expect(argsForEncoder('mjpeg', 'jpeg')).toEqual(['-q:v', '2']);
    expect(argsForEncoder('exr', 'exr')).toEqual(['-compression', 'zip16']);
    expect(argsForEncoder('tiff', 'tiff')).toEqual([]);
    expect(argsForEncoder('targa', 'targa')).toEqual([]);
  });

  it('builds field rendering and audio export arguments', () => {
    expect(fieldArgs(undefined)).toEqual([]);
    expect(fieldArgs('progressive')).toEqual([]);
    expect(fieldArgs('upper')).toEqual(['-flags', '+ildct+ilme', '-field_order', 'tt']);
    expect(fieldArgs('lower')).toEqual(['-flags', '+ildct+ilme', '-field_order', 'bb']);
    expect(fieldArgs('lower', 'libx264')).toEqual(['-flags', '+ildct+ilme', '-field_order', 'bb', '-x264-params', 'bff=1']);
    expect(fieldArgs('upper', 'libx264')).toEqual(['-flags', '+ildct+ilme', '-field_order', 'tt']);
    expect(fieldArgs('lower', 'hevc_nvenc')).toEqual(['-flags', '+ildct+ilme', '-field_order', 'bb']);
    expect(audioExportArgs('wav', 48000)).toEqual(['-vn', '-c:a', 'pcm_s16le', '-ar', '48000', '-f', 'wav']);
    expect(audioExportArgs('aiff', 44100)).toEqual(['-vn', '-c:a', 'pcm_s16be', '-ar', '44100', '-f', 'aiff']);
  });

  it('writes render log events as JSON lines', async () => {
    const log = join(dir, 'logs', 'render.jsonl');
    await appendRenderLog(log, renderLogEvent('start', { format: 'gif' }));
    await appendRenderLog(log, renderLogEvent('done', { frames: 10 }));
    const lines = (await readFile(log, 'utf8')).trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(lines.length).toBe(2);
    expect(lines[0]).toMatchObject({ event: 'start', format: 'gif' });
    expect(typeof lines[0]!.at).toBe('string');
    expect(lines[1]).toMatchObject({ event: 'done', frames: 10 });
  });

  it('runs a post-render action and fails the render when it exits non-zero', async () => {
    await expect(runPostRender({ command: process.execPath, args: ['-e', 'process.exit(0)'] })).resolves.toBeUndefined();
    await expect(runPostRender({ command: process.execPath, args: ['-e', 'process.exit(3)'] })).rejects.toMatchObject({
      code: 'RENDER_FAILED',
    });
  });

  it('renders an animated GIF with no audio stream', async () => {
    const out = join(dir, 'film.gif');
    const result = await renderProject(project(), { projectDir: dir, outPath: out, format: 'gif', cache: false, ffmpegPath: ffmpeg.ffmpeg });
    expect(result.frames).toBe(10);
    const head = (await readFile(out)).subarray(0, 6).toString('ascii');
    expect(head).toBe('GIF89a');
  }, 60_000);

  it('renders a PNG sequence, a log and a post-render marker', async () => {
    const out = join(dir, 'frames');
    const log = join(dir, 'render.jsonl');
    const marker = join(dir, 'post.txt');
    await writeFile(join(dir, 'post.mjs'), `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(marker)}, 'done');\n`);
    const result = await renderProject(project(), {
      projectDir: dir,
      outPath: out,
      format: 'png',
      cache: false,
      ffmpegPath: ffmpeg.ffmpeg,
      logPath: log,
      postRender: { command: process.execPath, args: [join(dir, 'post.mjs')] },
    });
    expect(result.frames).toBe(10);
    expect((await stat(join(out, 'frame-000001.png'))).size).toBeGreaterThan(0);
    expect(await readFile(marker, 'utf8')).toBe('done');
    const events = (await readFile(log, 'utf8')).trim().split('\n').map((line) => JSON.parse(line) as { event: string });
    expect(events.map((entry) => entry.event)).toEqual(['start', 'done']);
  }, 60_000);

  it('exports the finished mix as WAV and AIFF', async () => {
    const wav = join(dir, 'mix.wav');
    const wavResult = await exportAudio(project(), { projectDir: dir, outPath: wav, format: 'wav', ffmpegPath: ffmpeg.ffmpeg });
    expect(wavResult.format).toBe('wav');
    expect((await readFile(wav)).subarray(0, 4).toString('ascii')).toBe('RIFF');
    const aiff = join(dir, 'mix.aiff');
    await exportAudio(project(), { projectDir: dir, outPath: aiff, format: 'aiff', ffmpegPath: ffmpeg.ffmpeg });
    expect((await readFile(aiff)).subarray(0, 4).toString('ascii')).toBe('FORM');
  }, 60_000);
});
