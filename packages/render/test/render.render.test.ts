import { execFile } from 'node:child_process';
import { access, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, type Project } from '@mintdit/schema';
import { captionedProject } from './fixtures.js';
import { exportContactSheet, exportStill, probeMedia, renderProject, resolveFfmpeg, type FfmpegPaths, type RenderProgress } from '../src/index.js';

function run(bin: string, args: string[]): Promise<{ stdout: Buffer; stderr: Buffer }> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 32 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve({ stdout, stderr });
    });
  });
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function pixelAt(file: string, at: number, x = 159, y = 89): Promise<{ r: number; g: number; b: number }> {
  const { stdout } = await run('ffmpeg', ['-ss', String(at), '-i', file, '-frames:v', '1', '-vf', `crop=2:2:${x}:${y},format=rgb24`, '-f', 'rawvideo', 'pipe:1']);
  expect(stdout.length).toBeGreaterThanOrEqual(12);
  const sum = [0, 0, 0];
  for (let pixel = 0; pixel < 4; pixel += 1) {
    for (let channel = 0; channel < 3; channel += 1) sum[channel]! += stdout[pixel * 3 + channel]!;
  }
  return { r: sum[0]! / 4, g: sum[1]! / 4, b: sum[2]! / 4 };
}

async function brightPixelsIn(file: string, at: number, box: { x: number; y: number; w: number; h: number }): Promise<number> {
  const { stdout } = await run('ffmpeg', [
    '-ss', String(at), '-i', file, '-frames:v', '1',
    '-vf', `crop=${box.w}:${box.h}:${box.x}:${box.y},format=rgb24`, '-f', 'rawvideo', 'pipe:1',
  ]);
  let bright = 0;
  for (let i = 0; i + 2 < stdout.length; i += 3) {
    if (stdout[i]! > 200 && stdout[i + 1]! > 200 && stdout[i + 2]! > 200) bright += 1;
  }
  return bright;
}

async function streamDuration(file: string, kind: 'video' | 'audio'): Promise<number> {
  const { stdout } = await run('ffprobe', [
    '-v', 'error', '-select_streams', kind === 'audio' ? 'a:0' : 'v:0',
    '-show_entries', 'stream=codec_type,duration', '-of', 'json', file,
  ]);
  const parsed = JSON.parse(stdout.toString('utf8')) as { streams?: Array<{ duration?: string }> };
  return Number(parsed.streams?.[0]?.duration);
}

let paths: FfmpegPaths;
let dir: string;
let project: Project;
let out: string;
let rendered: { outPath: string; duration: number; frames: number };
const progress: RenderProgress[] = [];

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'mintdit render مشروعي '));
  const assets = join(dir, 'assets');
  await mkdir(assets, { recursive: true });
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=10:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(assets, 'ast_red.mp4')]);
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=green:s=320x180', '-frames:v', '1', join(assets, 'ast_green.png')]);
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'aac', join(assets, 'ast_tone.m4a')]);
  await run(paths.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=10:d=2',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest',
    join(assets, 'ast_talking.mp4'),
  ]);

  project = parseProject({
    schemaVersion: 1,
    id: 'prj_render01',
    name: 'Render',
    width: 320,
    height: 180,
    fps: 10,
    background: '#0F1F1B',
    revision: 3,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      { id: 'ast_red', kind: 'video', path: 'assets/ast_red.mp4', duration: 2, width: 320, height: 180 },
      { id: 'ast_green', kind: 'image', path: 'assets/ast_green.png', duration: null, width: 320, height: 180 },
      { id: 'ast_tone', kind: 'audio', path: 'assets/ast_tone.m4a', duration: 1, width: null, height: null },
    ],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [
          { id: 'clp_red', assetId: 'ast_red', start: 0, duration: 2, in: 0, speed: 1, volume: 1, text: null },
          { id: 'clp_green', assetId: 'ast_green', start: 2, duration: 2, in: 0, speed: 1, volume: 1, text: null },
        ],
      },
      {
        id: 'trk_a1',
        kind: 'audio',
        clips: [{ id: 'clp_tone', assetId: 'ast_tone', start: 0, duration: 1, in: 0, speed: 1, volume: 1, text: null }],
      },
      {
        id: 'trk_c1',
        kind: 'caption',
        clips: [
          {
            id: 'clp_cap',
            assetId: null,
            start: 1,
            duration: 1,
            in: 0,
            speed: 1,
            volume: 1,
            text: { value: 'مرحبا بالعالم', align: 'center', fontSize: 72, color: '#FFFFFF' },
          },
        ],
      },
    ],
  });

  out = join(dir, 'out.mp4');
  rendered = await renderProject(project, { projectDir: dir, outPath: out, onProgress: (step) => progress.push(step) });
}, 120_000);

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

async function meanVolume(file: string): Promise<number> {
  const { stderr } = await run('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', 'volumedetect', '-f', 'null', '-']);
  const match = /mean_volume:\s*(-?[\d.]+)/.exec(stderr.toString('utf8'));
  expect(match).not.toBeNull();
  return Number(match![1]);
}

function talkingProject(): Project {
  return parseProject({
    schemaVersion: 3,
    id: 'prj_talking',
    name: 'Talking',
    width: 320,
    height: 180,
    fps: 10,
    background: '#0F1F1B',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [{ id: 'ast_talking', kind: 'video', path: 'assets/ast_talking.mp4', duration: 2, width: 320, height: 180, hasAudio: true }],
    tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_talk', assetId: 'ast_talking', start: 0, duration: 2 }] }],
  });
}

function redProject(overrides: Partial<Project['tracks'][number]['clips'][number]> = {}): Project {
  return parseProject({
    schemaVersion: 3,
    id: 'prj_placed1',
    name: 'Placed',
    width: 320,
    height: 180,
    fps: 10,
    background: '#0F1F1B',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [{ id: 'ast_red', kind: 'video', path: 'assets/ast_red.mp4', duration: 2, width: 320, height: 180 }],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [{ id: 'clp_red', assetId: 'ast_red', start: 0, duration: 2, ...overrides }],
      },
    ],
  });
}

describe('renderProject', () => {
  it('renders a 4 s film at 40 frames', async () => {
    expect(rendered.duration).toBe(4);
    expect(rendered.frames).toBe(40);
    expect(await fileExists(join(dir, 'out.mp4.part'))).toBe(false);
    expect(await fileExists(out)).toBe(true);
  });

  it('draws each clip where the timeline puts it', async () => {
    const red = await pixelAt(out, 0.5);
    expect(red.r).toBeGreaterThan(200);
    expect(red.g).toBeLessThan(60);
    const green = await pixelAt(out, 2.5);
    expect(green.g).toBeGreaterThan(90);
    expect(green.r).toBeLessThan(60);
  });

  it('draws an Arabic caption', async () => {
    expect(await brightPixelsIn(out, 1.0, { x: 0, y: 60, w: 320, h: 120 })).toBeGreaterThan(50);
  });

  it('keeps audio as long as the film', async () => {
    expect(await streamDuration(out, 'audio')).toBeCloseTo(4, 1);
  });

  it('reports progress while it renders', () => {
    expect(progress.length).toBeGreaterThan(1);
    expect(progress.at(-1)!.outTime).toBeGreaterThan(3.5);
  });

  it('renders a sixteen-by-nine project at 1080p', async () => {
    const result = await renderProject(redProject(), { projectDir: dir, outPath: join(dir, 'hd.mp4'), preset: '1080p' });
    const probe = await probeMedia(result.outPath, { ffprobePath: paths.ffprobe });
    expect({ width: probe.width, height: probe.height }).toEqual({ width: 1920, height: 1080 });
  });

  it('pads a square project into 1080p', async () => {
    const square = parseProject({ ...redProject({ duration: 0.5 }), id: 'prj_square1', width: 320, height: 320 });
    const result = await renderProject(square, { projectDir: dir, outPath: join(dir, 'square.mp4'), preset: '1080p' });
    const probe = await probeMedia(result.outPath, { ffprobePath: paths.ffprobe });
    expect({ width: probe.width, height: probe.height }).toEqual({ width: 1920, height: 1080 });
  });

  it('refuses a render that was already cancelled', async () => {
    await expect(
      renderProject(redProject(), { projectDir: dir, outPath: join(dir, 'cancelled.mp4'), signal: AbortSignal.abort() }),
    ).rejects.toMatchObject({ code: 'RENDER_FAILED' });
    expect(await fileExists(join(dir, 'cancelled.mp4'))).toBe(false);
  });

  it('exports only the chosen range', async () => {
    const result = await renderProject(project, {
      projectDir: dir,
      outPath: join(dir, 'range.mp4'),
      range: { start: 2, end: 3 },
    });
    expect(result.duration).toBe(1);
    expect(result.frames).toBe(10);
    const green = await pixelAt(result.outPath, 0.2);
    expect(green.g).toBeGreaterThan(90);
    expect(green.r).toBeLessThan(60);
  });

  it('refuses a range past the end of the film', async () => {
    await expect(
      renderProject(project, { projectDir: dir, outPath: join(dir, 'bad-range.mp4'), range: { start: 3, end: 9 } }),
    ).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    expect(await fileExists(join(dir, 'bad-range.mp4'))).toBe(false);
  });
  it('writes a still at the playhead', async () => {
    const still = await exportStill(captionedProject, { projectDir: dir, at: 1.2, outPath: join(dir, 'poster.png') });
    expect(still.outPath).toBe(join(dir, 'poster.png'));
    const probe = await probeMedia(still.outPath, { ffprobePath: paths.ffprobe });
    expect(probe).toMatchObject({ kind: 'image', width: 320, height: 180 });
  });

  it('matches the rendered film frame at the same time', async () => {
    const still = await exportStill(project, { projectDir: dir, at: 1.2, outPath: join(dir, 'parity.png') });
    const poster = await pixelAt(still.outPath, 0);
    const frame = await pixelAt(out, 1.2);
    expect(Math.abs(poster.r - frame.r)).toBeLessThan(24);
    expect(Math.abs(poster.g - frame.g)).toBeLessThan(24);
    expect(Math.abs(poster.b - frame.b)).toBeLessThan(24);
  });

  it('cancels a contact sheet before spawning ffmpeg', async () => {
    const outPath = join(dir, 'cancelled-sheet.png');
    await expect(exportContactSheet(project, { projectDir: dir, outPath, times: [0, 1], signal: AbortSignal.abort() })).rejects.toMatchObject({ code: 'RENDER_FAILED' });
    expect(await fileExists(outPath)).toBe(false);
  });

  it('scales a still when a width is given', async () => {
    const still = await exportStill(captionedProject, { projectDir: dir, at: 1.2, outPath: join(dir, 'small.png'), width: 160 });
    const probe = await probeMedia(still.outPath, { ffprobePath: paths.ffprobe });
    expect(probe).toMatchObject({ width: 160, height: 90 });
  });

  it('fades in from the first frame', async () => {
    const result = await renderProject(redProject({ fadeIn: 0.5 }), { projectDir: dir, outPath: join(dir, 'fade.mp4') });
    const first = await pixelAt(result.outPath, 0.05);
    expect(first.r).toBeLessThan(80);
    const half = await pixelAt(result.outPath, 0.5);
    expect(half.r).toBeGreaterThan(200);
  });

  it('plays two seconds of source in a one-second clip at double speed', async () => {
    const result = await renderProject(redProject({ duration: 1, speed: 2 }), { projectDir: dir, outPath: join(dir, 'fast.mp4') });
    expect(result.duration).toBe(1);
    expect(await streamDuration(result.outPath, 'video')).toBeCloseTo(1, 0);
  });

  it('mixes the sound inside a video clip', async () => {
    const result = await renderProject(talkingProject(), { projectDir: dir, outPath: join(dir, 'tone.mp4') });
    expect(await meanVolume(result.outPath)).toBeGreaterThan(-40);
  });

  it('leaves the background visible where a rotated clip does not reach', async () => {
    const result = await renderProject(redProject({ rotation: 45 }), { projectDir: dir, outPath: join(dir, 'rot.mp4') });
    const corner = await pixelAt(result.outPath, 0.5, 1, 1);
    expect(Math.abs(corner.r - 15)).toBeLessThan(25);
    expect(Math.abs(corner.g - 31)).toBeLessThan(25);
    expect(Math.abs(corner.b - 27)).toBeLessThan(25);
    const centre = await pixelAt(result.outPath, 0.5);
    expect(centre.r).toBeGreaterThan(200);
  });

  it('removes the caption document it wrote', async () => {
    expect(await fileExists(join(dir, '.mintdit', 'captions.ass'))).toBe(false);
  });

  it('names the missing ffmpeg instead of spawning it', async () => {
    await expect(resolveFfmpeg({ MINTDIT_FFMPEG: 'C:/nope/ffmpeg.exe' })).rejects.toMatchObject({ code: 'FFMPEG_MISSING' });
  });

  it('probes a video, an image and a tone', async () => {
    const video = await probeMedia(join(dir, 'assets', 'ast_red.mp4'), { ffprobePath: paths.ffprobe });
    expect(video).toMatchObject({ kind: 'video', width: 320, height: 180 });
    expect(video.duration!).toBeCloseTo(2, 1);
    const image = await probeMedia(join(dir, 'assets', 'ast_green.png'), { ffprobePath: paths.ffprobe });
    expect(image).toMatchObject({ kind: 'image', duration: null, width: 320, height: 180 });
    const tone = await probeMedia(join(dir, 'assets', 'ast_tone.m4a'), { ffprobePath: paths.ffprobe });
    expect(tone).toMatchObject({ kind: 'audio', width: null, height: null });
    const talking = await probeMedia(join(dir, 'assets', 'ast_talking.mp4'), { ffprobePath: paths.ffprobe });
    expect(talking).toMatchObject({ kind: 'video', hasAudio: true });
    expect(tone.duration!).toBeCloseTo(1, 1);
  });

  it('renders a graded, cropped, flipped clip through a dissolve', async () => {
    const finished = parseProject({
      schemaVersion: 3,
      id: 'prj_finish1',
      name: 'Finish',
      width: 320,
      height: 180,
      fps: 10,
      background: '#0F1F1B',
      revision: 0,
      updatedAt: '2026-01-01T00:00:00.000Z',
      assets: [
        { id: 'ast_red', kind: 'video', path: 'assets/ast_red.mp4', duration: 2, width: 320, height: 180 },
        { id: 'ast_green', kind: 'image', path: 'assets/ast_green.png', duration: null, width: 320, height: 180 },
      ],
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            {
              id: 'clp_red',
              assetId: 'ast_red',
              start: 0,
              duration: 2,
              look: 'warm',
              brightness: 0.05,
              crop: { left: 0.25, top: 0.25, right: 0.25, bottom: 0.25 },
              flipH: true,
              flipV: true,
            },
            {
              id: 'clp_green',
              assetId: 'ast_green',
              start: 2,
              duration: 1,
              transition: { kind: 'dissolve', duration: 0.5 },
            },
          ],
        },
      ],
    });
    const result = await renderProject(finished, { projectDir: dir, outPath: join(dir, 'finish.mp4') });
    const red = await pixelAt(result.outPath, 0.5);
    expect(red.r).toBeGreaterThan(190);
    const blend = await pixelAt(result.outPath, 2.2);
    expect(blend.r).toBeGreaterThan(80);
    expect(blend.g).toBeGreaterThan(40);
    const green = await pixelAt(result.outPath, 2.7);
    expect(green.g).toBeGreaterThan(90);
    expect(green.r).toBeLessThan(80);
  });
  it('leaves nothing behind when an asset is missing', async () => {
    await rm(join(dir, 'assets', 'ast_green.png'));
    await expect(renderProject(project, { projectDir: dir, outPath: join(dir, 'bad.mp4') })).rejects.toMatchObject({
      code: 'ASSET_UNREADABLE',
    });
    expect(await fileExists(join(dir, 'bad.mp4'))).toBe(false);
    expect(await fileExists(join(dir, '.mintdit', 'captions.ass'))).toBe(false);
  });

});