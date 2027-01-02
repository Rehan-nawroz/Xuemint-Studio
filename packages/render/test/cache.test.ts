import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import {
  clearRenderCache,
  exportStill,
  lookupRender,
  lookupStill,
  renderCacheKey,
  renderCacheStats,
  renderProject,
  resetEncoderCache,
  resolveFfmpeg,
  stillCacheKey,
  storeRender,
  storeStill,
  type FfmpegPaths,
} from '../src/index.js';

function run(bin: string, args: string[]): Promise<{ stdout: Buffer; stderr: Buffer }> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'binary', maxBuffer: 32 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr}`));
      else resolve({ stdout: Buffer.from(stdout, 'binary'), stderr: Buffer.from(stderr, 'binary') });
    });
  });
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
    id: 'prj_cache1',
    name: 'Cache',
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
    ...extra,
  });
}

beforeAll(async () => {
  paths = await resolveFfmpeg();
  resetEncoderCache();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-cache-'));
  const assets = join(dir, 'assets');
  await mkdir(assets, { recursive: true });
  await run(paths.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0xff0000:s=320x180:r=10:d=2',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(assets, 'red.mp4'),
  ]);
  await run(paths.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
    '-c:a', 'aac', join(assets, 'tone.m4a'),
  ]);
}, 120_000);

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('render cache', () => {
  it('keys renders by content and ignores revision bookkeeping', async () => {
    const project = makeProject();
    const base = await renderCacheKey(project, dir, { format: 'h264', alpha: false, sampleRate: 48000 });
    const bumped = await renderCacheKey({ ...project, revision: 7, updatedAt: '2026-02-02T00:00:00.000Z' }, dir, { format: 'h264', alpha: false, sampleRate: 48000 });
    expect(bumped).toBe(base);
    const otherFormat = await renderCacheKey(project, dir, { format: 'prores', alpha: false, sampleRate: 48000 });
    expect(otherFormat).not.toBe(base);
    const otherRange = await renderCacheKey(project, dir, { format: 'h264', alpha: false, sampleRate: 48000, range: { start: 0, end: 1 } });
    expect(otherRange).not.toBe(base);
    const otherRate = await renderCacheKey(project, dir, { format: 'h264', alpha: false, sampleRate: 44100 });
    expect(otherRate).not.toBe(base);
    const stillA = await stillCacheKey(project, dir, { at: 0.5 });
    const stillB = await stillCacheKey(project, dir, { at: 1.5 });
    expect(stillA).not.toBe(stillB);
    const editedStill = await stillCacheKey({ ...project, background: '#0000ff' }, dir, { at: 0.5 });
    expect(editedStill).not.toBe(stillA);
    const bumpedStill = await stillCacheKey({ ...project, revision: 7 }, dir, { at: 0.5 });
    expect(bumpedStill).not.toBe(stillA);
  });

  it('reuses a cached render, copies it to the new path and invalidates on an edit', async () => {
    await clearRenderCache(dir);
    const project = makeProject();
    const firstOut = join(dir, 'first.mp4');
    const first = await renderProject(project, { projectDir: dir, outPath: firstOut, cache: true });
    expect(first.cached).toBeUndefined();
    expect((await renderCacheStats(dir)).renders.count).toBe(1);
    const secondOut = join(dir, 'second.mp4');
    const second = await renderProject(project, { projectDir: dir, outPath: secondOut, cache: true });
    expect(second.cached).toBe(true);
    expect(second.frames).toBe(first.frames);
    expect(Buffer.compare(await readFile(firstOut), await readFile(secondOut))).toBe(0);
    const stats = await renderCacheStats(dir);
    expect(stats.renders.count).toBe(1);
    expect(stats.renders.bytes).toBeGreaterThan(0);

    const edited = makeProject({
      background: '#0000ff',
      tracks: [
        { id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_red', assetId: 'ast_red', start: 0, duration: 2, scale: 0.5 }] },
        { id: 'trk_a1', kind: 'audio', clips: [{ id: 'clp_tone', assetId: 'ast_tone', start: 0, duration: 2 }] },
      ],
    });
    const thirdOut = join(dir, 'third.mp4');
    const third = await renderProject(edited, { projectDir: dir, outPath: thirdOut, cache: true });
    expect(third.cached).toBeUndefined();
    expect((await renderCacheStats(dir)).renders.count).toBe(2);
    const still = join(dir, 'third.png');
    await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', thirdOut, '-frames:v', '1', still]);
    const corner = await rgbPixel(still, 5, 5);
    expect(corner[2]).toBeGreaterThan(180);
  }, 120_000);

  it('bypasses the cache when cache is off', async () => {
    await clearRenderCache(dir);
    const project = makeProject();
    const out = join(dir, 'nocache.mp4');
    const rendered = await renderProject(project, { projectDir: dir, outPath: out });
    expect(rendered.cached).toBeUndefined();
    expect((await renderCacheStats(dir)).renders.count).toBe(0);
  }, 120_000);

  it('caches PNG sequences as folders', async () => {
    await clearRenderCache(dir);
    const project = makeProject();
    const firstOut = join(dir, 'seq-a');
    const first = await renderProject(project, { projectDir: dir, outPath: firstOut, format: 'png', cache: true });
    expect(first.cached).toBeUndefined();
    const secondOut = join(dir, 'seq-b');
    const second = await renderProject(project, { projectDir: dir, outPath: secondOut, format: 'png', cache: true });
    expect(second.cached).toBe(true);
    const frames = (await readdir(secondOut)).sort();
    expect(frames).toHaveLength(20);
    expect(frames[0]).toBe('frame-000001.png');
    expect(Buffer.compare(await readFile(join(firstOut, frames[0]!)), await readFile(join(secondOut, frames[0]!)))).toBe(0);
  }, 120_000);

  it('caches stills and clears the whole cache', async () => {
    await clearRenderCache(dir);
    const project = makeProject();
    const firstOut = join(dir, 'still-a.png');
    const first = await exportStill(project, { projectDir: dir, outPath: firstOut, at: 0.5, cache: true });
    expect(first.cached).toBeUndefined();
    const secondOut = join(dir, 'still-b.png');
    const second = await exportStill(project, { projectDir: dir, outPath: secondOut, at: 0.5, cache: true });
    expect(second.cached).toBe(true);
    expect(Buffer.compare(await readFile(firstOut), await readFile(secondOut))).toBe(0);
    const stats = await renderCacheStats(dir);
    expect(stats.stills.count).toBe(1);
    expect(stats.stills.bytes).toBeGreaterThan(0);
    const otherOut = join(dir, 'still-c.png');
    const other = await exportStill(project, { projectDir: dir, outPath: otherOut, at: 1.5, cache: true });
    expect(other.cached).toBeUndefined();
    expect((await renderCacheStats(dir)).stills.count).toBe(2);
    await clearRenderCache(dir);
    expect(await renderCacheStats(dir)).toEqual({ stills: { count: 0, bytes: 0 }, renders: { count: 0, bytes: 0 } });
  }, 120_000);

  it('looks up and stores entries directly', async () => {
    await clearRenderCache(dir);
    const project = makeProject();
    const key = await renderCacheKey(project, dir, { format: 'h264', alpha: false, sampleRate: 48000 });
    expect(await lookupRender(dir, key, false)).toBeNull();
    const source = join(dir, 'direct.mp4');
    await run(paths.ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x00ff00:s=64x64:r=10:d=0.2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', source,
    ]);
    const stored = await storeRender(dir, key, source, false);
    const hit = await lookupRender(dir, key, false);
    expect(hit).not.toBeNull();
    expect(hit!.path).toBe(stored);
    expect(hit!.bytes).toBe((await stat(source)).size);
    const stillKey = await stillCacheKey(project, dir, { at: 0.5 });
    expect(await lookupStill(dir, stillKey)).toBeNull();
    const stillSource = join(dir, 'direct.png');
    await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x00ff00:s=64x64:d=0.1', '-frames:v', '1', stillSource]);
    await storeStill(dir, stillKey, stillSource);
    expect((await lookupStill(dir, stillKey))?.bytes).toBe((await stat(stillSource)).size);
  }, 60_000);
});
