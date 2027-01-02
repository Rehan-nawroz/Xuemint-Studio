import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, type Clip, type Project } from '@xuemint/schema';
import { compile, exportStill, renderProject, resolveFfmpeg, type FfmpegPaths } from '../src/index.js';
import { clipWindowInfo, windowProject } from '../src/window.js';
import { makeProject, videoAsset } from './fixtures.js';

function run(bin: string, args: string[], input?: Buffer): Promise<{ stdout: Buffer; stderr: Buffer }> {
  return new Promise((resolve, reject) => {
    const child = execFile(bin, args, { encoding: 'buffer', maxBuffer: 128 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} failed: ${stderr.toString('utf8').slice(0, 500)}`));
      else resolve({ stdout, stderr });
    });
    if (input !== undefined) child.stdin?.end(input);
  });
}

const clip = (id: string, start: number, duration: number, extra: Partial<Clip> = {}): Clip =>
  parseProject({
    schemaVersion: 3,
    id: 'prj_window1',
    name: 'Window',
    width: 160,
    height: 90,
    fps: 10,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [{ id: 'ast_v', kind: 'video', path: 'assets/src.mp4', duration: 10, width: 160, height: 90 }],
    tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id, assetId: 'ast_v', start, duration, in: 0, ...extra }] }],
  }).tracks[0]!.clips[0]!;

const threeClipProject = (): Project =>
  makeProject({
    fps: 10,
    assets: [{ ...videoAsset, duration: 10 }],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [
          { id: 'clp_1', assetId: 'ast_a', start: 0, duration: 2, in: 0, speed: 1, volume: 1, text: null },
          { id: 'clp_2', assetId: 'ast_a', start: 2, duration: 2, in: 1, speed: 1, volume: 1, text: null },
          { id: 'clp_3', assetId: 'ast_a', start: 4, duration: 2, in: 2, speed: 1, volume: 1, text: null },
        ],
      },
    ],
  });

describe('windowed compile (unit)', () => {
  it('drops clips outside the window and keeps only the requested clip inputs', () => {
    const project = threeClipProject();
    const early = compile(project, { projectDir: 'C:/p', window: { start: 0.2, duration: 0.5 } });
    expect(early.windowStart).toBe(0.2);
    expect(early.duration).toBeCloseTo(0.5, 6);
    expect(early.filterComplex).toContain('overlay=');
    expect(early.filterComplex.match(/overlay=/g)).toHaveLength(1);
    expect(early.filterComplex).not.toContain('[ov1]');
    expect(early.filterComplex).not.toContain('[ov2]');

    const late = compile(project, { projectDir: 'C:/p', window: { start: 4.3, duration: 0.5 } });
    expect(late.windowStart).toBe(4.3);
    expect(late.filterComplex.match(/overlay=/g)).toHaveLength(1);
    expect(late.filterComplex).not.toContain('[ov1]');
    expect(late.inputs.join(' ')).toContain('-ss 2.299');
    expect(late.inputs.filter((part) => part.includes('assets/ast_a.mp4'))).toHaveLength(1);
    expect(late.filterComplex).toContain('enable=');
    expect(late.filterComplex).not.toContain('between(t,4.3');
  });

  it('slices a clip head, advances its source in-point and rebases keyframes and motion', () => {
    const project = parseProject({
      schemaVersion: 3,
      id: 'prj_window2',
      name: 'Slice',
      width: 160,
      height: 90,
      fps: 10,
      background: '#000000',
      revision: 0,
      updatedAt: '2026-01-01T00:00:00.000Z',
      assets: [{ id: 'ast_v', kind: 'video', path: 'assets/src.mp4', duration: 10, width: 160, height: 90 }],
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            {
              id: 'clp_a',
              assetId: 'ast_v',
              start: 0,
              duration: 4,
              in: 0,
              motion: 'zoom-in',
              keyframes: { x: [{ at: 0, value: 0.2 }, { at: 4, value: 0.8 }] },
            },
          ],
        },
      ],
    });
    const plan = windowProject(project, 2, 1, 10);
    expect(plan.graphStart).toBe(2);
    expect(plan.graphDuration).toBe(1);
    const sliced = plan.project.tracks[0]!.clips[0]!;
    expect(sliced.start).toBe(0);
    expect(sliced.duration).toBe(2);
    expect(sliced.in).toBe(2);
    expect(sliced.keyframes.x).toEqual([
      { at: 0, value: 0.5, ease: 'linear' },
      { at: 2, value: 0.8, ease: 'linear' },
    ]);
    const info = clipWindowInfo(sliced);
    expect(info).toEqual({ head: 2, originalDuration: 4 });
    /* The slice keeps the full clip's frame count for transition maths. */
    const graph = compile(project, { projectDir: 'C:/p', window: { start: 2, duration: 1 } });
    expect(graph.windowStart).toBe(2);
    expect(graph.inputs.join(' ')).toContain('-ss 1.999');
    /* Zoom-in is probed on film time: start 0 and span 4, with graph t shifted by 2. */
    expect(graph.filterComplex).toContain('(t+2)');
    expect(graph.filterComplex).toContain('/4');
  });

  it('prerolls to include a transition that starts at or before the window head', () => {
    const project = parseProject({
      schemaVersion: 3,
      id: 'prj_window3',
      name: 'Transition',
      width: 160,
      height: 90,
      fps: 10,
      background: '#000000',
      revision: 0,
      updatedAt: '2026-01-01T00:00:00.000Z',
      assets: [{ id: 'ast_v', kind: 'video', path: 'assets/src.mp4', duration: 10, width: 160, height: 90 }],
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            { id: 'clp_a', assetId: 'ast_v', start: 0, duration: 2 },
            { id: 'clp_b', assetId: 'ast_v', start: 2, duration: 2, in: 1, transition: { kind: 'dissolve', duration: 0.5 } },
          ],
        },
      ],
    });
    const atCut = windowProject(project, 2.0, 0.2, 10);
    expect(atCut.graphStart).toBe(1.9);
    const inside = windowProject(project, 2.2, 0.2, 10);
    expect(inside.graphStart).toBe(1.9);
    const after = windowProject(project, 2.6, 0.2, 10);
    expect(after.graphStart).toBe(2.6);
    const graph = compile(project, { projectDir: 'C:/p', window: { start: 2.2, duration: 0.2 } });
    expect(graph.windowStart).toBe(1.9);
    expect(graph.filterComplex).toContain('xfade=');
    expect(graph.filterComplex.match(/overlay=/g)).toHaveLength(3);
  });

  it('keeps an active fade or caption in phase by prerolling its start', () => {
    const faded = parseProject({
      schemaVersion: 3,
      id: 'prj_window4',
      name: 'Fade',
      width: 160,
      height: 90,
      fps: 10,
      background: '#000000',
      revision: 0,
      updatedAt: '2026-01-01T00:00:00.000Z',
      assets: [{ id: 'ast_v', kind: 'video', path: 'assets/src.mp4', duration: 10, width: 160, height: 90 }],
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [{ id: 'clp_a', assetId: 'ast_v', start: 0, duration: 4, fadeIn: 1, fadeOut: 1 }],
        },
      ],
    });
    expect(windowProject(faded, 0.4, 0.2, 10).graphStart).toBe(0);
    expect(windowProject(faded, 3.6, 0.2, 10).graphStart).toBe(3);
    const captionProject = makeProject({
      tracks: [
        {
          id: 'trk_c1',
          kind: 'caption',
          clips: [{ id: 'clp_cap', assetId: null, start: 0.6, duration: 2.2, text: { value: 'Hi', animation: 'rise' } }],
        },
      ],
    });
    /* The entrance is in flight at 0.8 s (0.2 s into a 0.45 s rise): the graph starts at the clip. */
    const captionWindow = windowProject(captionProject, 0.8, 0.5, 10);
    expect(captionWindow.graphStart).toBe(0.6);
    expect(captionWindow.project.tracks[0]!.clips[0]!.start).toBe(0);
    const graph = compile(captionProject, { projectDir: 'C:/p', includeAudio: false, window: { start: 0.8, duration: 0.5 } });
    expect(graph.windowStart).toBe(0.6);
    expect(graph.ass).toContain('Dialogue:');
    expect(graph.ass!.match(/Dialogue:[^\n]*/)?.[0]).toMatch(/0:00:00\.00/);
  });

  it('slices a static text clip at the window head instead of compiling from its start', () => {
    /* A full-length watermark with no entrance, reveal or fade in flight at the window head is
       static there: the graph starts at the window, not at the watermark's start at 0. */
    const watermark = makeProject({
      tracks: [
        {
          id: 'trk_wm',
          kind: 'caption',
          clips: [{ id: 'clp_wm', assetId: null, start: 0, duration: 15.5, text: { value: 'WATERMARK', animation: 'none' } }],
        },
      ],
    });
    const plan = windowProject(watermark, 11.3, 1 / 30, 30);
    expect(plan.graphStart).toBeCloseTo(11.3, 6);
    const sliced = plan.project.tracks[0]!.clips[0]!;
    expect(sliced.start).toBe(0);
    expect(sliced.duration).toBeCloseTo(15.5 - 11.3, 6);
    expect(sliced.text!.animation).toBe('none');
    const graph = compile(watermark, { projectDir: 'C:/p', includeAudio: false, window: { start: 11.3, duration: 1 / 30 } });
    expect(graph.windowStart).toBeCloseTo(11.3, 6);
    expect(graph.duration).toBeCloseTo(1 / 30, 6);
    /* A fade-out still in flight at the window head keeps its own clock from the fade start. */
    const fading = makeProject({
      tracks: [
        {
          id: 'trk_wm',
          kind: 'caption',
          clips: [{ id: 'clp_wm', assetId: null, start: 0, duration: 15.5, fadeOut: 1, text: { value: 'WATERMARK', animation: 'none' } }],
        },
      ],
    });
    expect(windowProject(fading, 15.0, 0.2, 30).graphStart).toBeCloseTo(14.5, 6);
  });

  it('prerolls the sidechain envelope of a ducked clip', () => {
    const project = makeProject({
      fps: 10,
      assets: [
        { id: 'ast_tone', kind: 'audio', path: 'assets/tone.m4a', duration: 6, width: null, height: null },
        { id: 'ast_voice', kind: 'audio', path: 'assets/voice.m4a', duration: 6, width: null, height: null },
      ],
      tracks: [
        {
          id: 'trk_a1',
          kind: 'audio',
          clips: [{ id: 'clp_bed', assetId: 'ast_tone', start: 0, duration: 6, duck: { by: 'trk_a2', amount: 12, attack: 15, release: 250, threshold: -30 } }],
        },
        { id: 'trk_a2', kind: 'audio', clips: [{ id: 'clp_voice', assetId: 'ast_voice', start: 1, duration: 2 }] },
      ],
    });
    const plan = windowProject(project, 2, 1, 10);
    expect(plan.graphStart).toBeCloseTo(1.4, 6);
    const graph = compile(project, { projectDir: 'C:/p', audioOnly: true, window: { start: 2, duration: 1 } });
    expect(graph.windowStart).toBeCloseTo(1.4, 6);
    expect(graph.filterComplex).toContain('sidechaincompress=');
  });

  it('leaves a full-film compile unchanged when no window is asked for', () => {
    const project = threeClipProject();
    const full = compile(project, { projectDir: 'C:/p' });
    expect(full.windowStart).toBe(0);
    expect(full.duration).toBe(6);
    expect(full.filterComplex.match(/overlay=/g)).toHaveLength(3);
    expect(clip('x', 0, 1).id).toBe('x');
  });
});

describe('windowed render parity (real ffmpeg)', () => {
  let paths: FfmpegPaths;
  let dir: string;
  let project: Project;
  const W = 160;
  const H = 90;
  const FPS = 10;
  const frameSize = W * H * 3;

  const frameGraph = (window?: { start: number; duration: number }): Project => {
    return window === undefined ? project : project;
  };
  const rawFrames = async (p: Project, window?: { start: number; duration: number }, extra: string[] = []): Promise<Buffer> => {
    const graph = compile(p, {
      projectDir: dir,
      includeAudio: false,
      ...(window === undefined ? {} : { window }),
    });
    for (const cube of graph.cubes) {
      await mkdir(join(dir, '.xuemint', 'luts'), { recursive: true });
      await writeFile(cube.path, cube.text, 'utf8');
    }
    if (graph.ass !== null) {
      await mkdir(join(dir, '.xuemint'), { recursive: true });
      await writeFile(join(dir, '.xuemint', 'captions.ass'), graph.ass, 'utf8');
    }
    const { stdout } = await run(paths.ffmpeg, [
      '-hide_banner',
      '-loglevel',
      'error',
      ...graph.inputs,
      '-filter_complex',
      graph.filterComplex,
      '-map',
      '[vout]',
      ...extra,
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      '-',
    ]);
    return stdout;
  };
  const rawAudio = async (p: Project, window?: { start: number; duration: number }, extra: string[] = []): Promise<Float32Array> => {
    const graph = compile(p, {
      projectDir: dir,
      audioOnly: true,
      ...(window === undefined ? {} : { window }),
    });
    const { stdout } = await run(paths.ffmpeg, [
      '-hide_banner',
      '-loglevel',
      'error',
      ...graph.inputs,
      '-filter_complex',
      graph.filterComplex,
      '-map',
      graph.audioLabel!,
      ...extra,
      '-f',
      'f32le',
      '-ac',
      '2',
      '-ar',
      '48000',
      '-',
    ]);
    return new Float32Array(stdout.buffer, stdout.byteOffset, Math.floor(stdout.length / 4));
  };
  const writeGraphFiles = async (p: Project): Promise<void> => {
    const graph = compile(p, { projectDir: dir, includeAudio: false });
    for (const cube of graph.cubes) {
      await mkdir(join(dir, '.xuemint', 'luts'), { recursive: true });
      await writeFile(cube.path, cube.text, 'utf8');
    }
    if (graph.ass !== null) {
      await mkdir(join(dir, '.xuemint'), { recursive: true });
      await writeFile(join(dir, '.xuemint', 'captions.ass'), graph.ass, 'utf8');
    }
  };

  beforeAll(async () => {
    paths = await resolveFfmpeg();
    dir = await mkdtemp(join(tmpdir(), 'xuemint-window-'));
    await mkdir(join(dir, 'assets'), { recursive: true });
    await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=size=${W}x${H}:rate=${FPS}:duration=6`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'assets', 'src.mp4')]);
    await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000:duration=6', '-c:a', 'aac', '-b:a', '192k', join(dir, 'assets', 'tone.m4a')]);
    project = parseProject({
      schemaVersion: 3,
      id: 'prj_windowp',
      name: 'Parity',
      width: W,
      height: H,
      fps: FPS,
      background: '#000000',
      revision: 0,
      updatedAt: '2026-01-01T00:00:00.000Z',
      assets: [
        { id: 'ast_v', kind: 'video', path: 'assets/src.mp4', duration: 6, width: W, height: H },
        { id: 'ast_a', kind: 'audio', path: 'assets/tone.m4a', duration: 6, width: null, height: null },
      ],
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            { id: 'clp_a', assetId: 'ast_v', start: 0, duration: 2, in: 0, fadeIn: 0.3 },
            { id: 'clp_b', assetId: 'ast_v', start: 2, duration: 2, in: 1, transition: { kind: 'wipe-left', duration: 0.4 }, grade: { exposure: 0.4 } },
            { id: 'clp_c', assetId: 'ast_v', start: 4, duration: 2, in: 2, motion: 'zoom-in', motionStrength: 1 },
          ],
        },
        {
          id: 'trk_t1',
          kind: 'caption',
          clips: [
            { id: 'clp_t1', assetId: null, start: 0.6, duration: 2.2, text: { value: 'Hello R6' } },
            { id: 'clp_t2', assetId: null, start: 4.2, duration: 1.4, text: { value: 'Fast' } },
          ],
        },
        {
          id: 'trk_a1',
          kind: 'audio',
          clips: [
            { id: 'clp_au', assetId: 'ast_a', start: 0, duration: 6, keyframes: { volume: [{ at: 0, value: 1 }, { at: 3, value: 0.4 }, { at: 6, value: 1 }] } },
          ],
        },
      ],
    });
    await writeGraphFiles(project);
  }, 120_000);

  afterAll(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it('matches the full graph frame for frame and sample for sample across a rich windowed timeline', async () => {
    const fullFrames = await rawFrames(project);
    const fullAudio = await rawAudio(project);
    const cases: Array<{ label: string; start: number; end: number; preroll?: boolean }> = [
      { label: 'mid clip after fade-in', start: 0.5, end: 1.2, preroll: true },
      { label: 'cut with transition at window head', start: 2.0, end: 2.3 },
      { label: 'inside wipe transition', start: 2.1, end: 2.5 },
      { label: 'inside fade (preroll)', start: 0.1, end: 0.4 },
      { label: 'mid graded clip', start: 3.0, end: 3.4 },
      { label: 'mid motion clip after caption', start: 4.9, end: 5.5 },
      { label: 'ending inside transition', start: 1.9, end: 2.2 },
      { label: 'tail of the film', start: 5.7, end: 6.0 },
    ];
    for (const item of cases) {
      const duration = item.end - item.start;
      const graph = compile(project, { projectDir: dir, includeAudio: false, window: { start: item.start, duration } });
      if (item.preroll) expect(graph.windowStart).toBeLessThanOrEqual(item.start);
      const seek = item.start - graph.windowStart;
      const wanted = Math.round(duration * FPS);
      const got = await rawFrames(project, { start: item.start, duration }, [...(seek > 0 ? ['-ss', String(seek)] : []), '-frames:v', String(wanted)]);
      const first = Math.round(item.start * FPS);
      const want = fullFrames.subarray(first * frameSize, first * frameSize + got.length);
      expect(got.length, item.label).toBe(wanted * frameSize);
      expect(Buffer.compare(got, want), item.label).toBe(0);

      const audioGraph = compile(project, { projectDir: dir, audioOnly: true, window: { start: item.start, duration } });
      const audioSeek = item.start - audioGraph.windowStart;
      const gotAudio = await rawAudio(project, { start: item.start, duration }, [...(audioSeek > 0 ? ['-ss', String(audioSeek)] : []), '-t', String(duration)]);
      const startSample = Math.round(item.start * 48000) * 2;
      const expectedSamples = Math.round(duration * 48000) * 2;
      const wantAudio = fullAudio.subarray(startSample, startSample + Math.min(gotAudio.length, expectedSamples));
      let max = 0;
      for (let i = 0; i < Math.min(wantAudio.length, gotAudio.length); i++) max = Math.max(max, Math.abs(wantAudio[i]! - gotAudio[i]!));
      expect(gotAudio.length, `${item.label} audio length`).toBe(wantAudio.length);
      expect(max, `${item.label} audio diff`).toBeLessThan(2e-3);
    }
  }, 120_000);

  it('renders a range and exports a still whose decoded frames match the full render', async () => {
    const full = join(dir, 'full.mp4');
    const range = join(dir, 'range.mp4');
    const stillPath = join(dir, 'still.png');
    const previous = process.env.XUEMINT_ENCODER;
    process.env.XUEMINT_ENCODER = 'libx264';
    try {
      await renderProject(project, { projectDir: dir, outPath: full });
      const t0 = Date.now();
      await renderProject(project, { projectDir: dir, outPath: range, range: { start: 2.5, end: 5.0 } });
      const rangeMs = Date.now() - t0;
      const t1 = Date.now();
      await exportStill(project, { projectDir: dir, outPath: stillPath, at: 2.5 });
      const stillMs = Date.now() - t1;
      expect(rangeMs).toBeLessThan(30_000);
      expect(stillMs).toBeLessThan(20_000);
    } finally {
      if (previous === undefined) delete process.env.XUEMINT_ENCODER;
      else process.env.XUEMINT_ENCODER = previous;
    }
    const decode = async (file: string, extra: string[]): Promise<Buffer> =>
      (
        await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', file, ...extra, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])
      ).stdout;
    const fullRange = await decode(full, ['-vf', `trim=start_frame=${2.5 * FPS}:end_frame=${5 * FPS},setpts=PTS-STARTPTS`]);
    const ranged = await decode(range, ['-vf', 'setpts=PTS-STARTPTS']);
    expect(ranged.length).toBe(fullRange.length);
    let sum = 0;
    for (let i = 0; i < ranged.length; i++) sum += Math.abs(ranged[i]! - fullRange[i]!);
    expect(sum / ranged.length).toBeLessThan(2.5);
    const still = await decode(stillPath, []);
    const fullStill = await decode(full, ['-vf', `trim=start_frame=${2.5 * FPS}:end_frame=${2.5 * FPS + 1},setpts=PTS-STARTPTS`]);
    expect(still.length).toBe(fullStill.length);
    let stillSum = 0;
    let changed = 0;
    for (let i = 0; i < still.length; i++) {
      const d = Math.abs(still[i]! - fullStill[i]!);
      stillSum += d;
      if (d > 0) changed++;
    }
    expect(stillSum / still.length).toBeLessThan(2.5);
    expect(changed).toBeGreaterThan(0);
  }, 120_000);
});
