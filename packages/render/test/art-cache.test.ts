import { mkdir, mkdtemp, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { artFrameRange, prepareParticles, prepareScene3d, prepareShapes, removeDir } from '../src/index.js';

let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'xuemint-art-cache-'));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function particleProject(): Project {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_art_cache',
    name: 'Art cache',
    width: 64,
    height: 36,
    fps: 10,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [{ id: 'clp_p', assetId: null, start: 0, duration: 2, particles: { preset: 'snow', count: 12 } }],
      },
    ],
  });
}

function shapeProject(): Project {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_art_cache',
    name: 'Art cache',
    width: 64,
    height: 36,
    fps: 10,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [
          {
            id: 'clp_s',
            assetId: null,
            start: 0,
            duration: 2,
            shape: {
              shapes: [
                {
                  kind: 'polygon',
                  points: [{ x: 0.3, y: 0.3 }, { x: 0.7, y: 0.3 }, { x: 0.5, y: 0.7 }],
                  keys: [
                    { at: 0, nodes: [{ x: 0.3, y: 0.3 }, { x: 0.7, y: 0.3 }, { x: 0.5, y: 0.7 }] },
                    { at: 2, nodes: [{ x: 0.2, y: 0.3 }, { x: 0.8, y: 0.3 }, { x: 0.5, y: 0.8 }] },
                  ],
                },
              ],
            },
          },
        ],
      },
    ],
  });
}

function sceneProject(): Project {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_art_cache',
    name: 'Art cache',
    width: 64,
    height: 36,
    fps: 10,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [],
    camera: { enabled: true, z: 1.2 },
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [{ id: 'clp_p', assetId: null, start: 0, duration: 2, particles: { preset: 'snow', count: 12 }, z: 0.4 }],
      },
    ],
  });
}

async function pngs(folder: string): Promise<string[]> {
  return (await readdir(folder)).filter((name) => name.endsWith('.png')).sort();
}

describe('art frame ranges and cache directories (task 52: BL2, BL10, BL11)', () => {
  it('computes the clip frame range a window reads', () => {
    expect(artFrameRange(0, 1, 10, 10)).toEqual({ firstFrame: 0, lastFrame: 9 });
    expect(artFrameRange(1.0, 0.2, 10, 20)).toEqual({ firstFrame: 10, lastFrame: 11 });
    expect(artFrameRange(11.3, 1 / 30, 30, 465)).toEqual({ firstFrame: 339, lastFrame: 339 });
    expect(artFrameRange(1.9, 0.5, 10, 20)).toEqual({ firstFrame: 19, lastFrame: 19 });
    expect(artFrameRange(0, 0.1, 10, 1)).toEqual({ firstFrame: 0, lastFrame: 0 });
  });

  it('removes a non-empty directory and leaves nothing behind', async () => {
    const folder = join(dir, 'remove-me');
    await mkdir(join(folder, 'nested'), { recursive: true });
    await writeFile(join(folder, 'a.png'), 'x');
    await writeFile(join(folder, 'nested', 'b.png'), 'y');
    await removeDir(folder);
    await expect(stat(folder)).rejects.toThrow();
  });

  it('rasterises only the window frames of a particle layer and reuses them on the next call', async () => {
    const project = particleProject();
    const window = { start: 1.0, duration: 0.2 };
    const first = await prepareParticles(project, { projectDir: dir, fps: 10, window });
    const file = first.files.clp_p!;
    expect(file.animated).toBe(true);
    expect(file.firstFrame).toBe(10);
    const folder = join(dir, '.xuemint', 'particles', 'clp_p');
    expect(await pngs(folder)).toHaveLength(2);
    const before = (await stat(join(folder, 'frame-000001.png'))).mtimeMs;

    /* A second call with the same window reuses the cache: nothing is rewritten, and cleanup
       only removes directories that call created, so the cache stays for the next still/render. */
    await utimes(join(folder, 'frame-000001.png'), new Date(2000, 0, 1), new Date(2000, 0, 1));
    const second = await prepareParticles(project, { projectDir: dir, fps: 10, window });
    expect(second.files.clp_p!.firstFrame).toBe(10);
    expect((await stat(join(folder, 'frame-000001.png'))).mtimeMs).toBeLessThan(before);
    await second.cleanup();
    expect(await pngs(folder)).toHaveLength(2);

    /* A full render needs every frame: the cache is rebuilt from frame 0. */
    const full = await prepareParticles(project, { projectDir: dir, fps: 10 });
    expect(full.files.clp_p!.firstFrame).toBe(0);
    expect(await pngs(folder)).toHaveLength(20);
    await full.cleanup();
    await expect(stat(folder)).rejects.toThrow();
  });

  it('rebuilds a leftover cache directory from an interrupted run instead of failing', async () => {
    const project = particleProject();
    const folder = join(dir, '.xuemint', 'particles', 'clp_p');
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, 'frame-000001.png'), 'half-written');
    await writeFile(join(folder, 'leftover.tmp'), 'junk');
    const prepared = await prepareParticles(project, { projectDir: dir, fps: 10, window: { start: 0.5, duration: 0.2 } });
    expect(prepared.files.clp_p!.firstFrame).toBe(5);
    const names = await readdir(folder);
    expect(names).not.toContain('leftover.tmp');
    expect(names.filter((name) => name.endsWith('.png'))).toHaveLength(2);
    await prepared.cleanup();
  });

  it('rasterises only the window frames of an animated shape layer and reuses them', async () => {
    const project = shapeProject();
    const window = { start: 1.0, duration: 0.2 };
    const first = await prepareShapes(project, { projectDir: dir, fps: 10, window });
    expect(first.files.clp_s!.firstFrame).toBe(10);
    const folder = join(dir, '.xuemint', 'shapes', 'clp_s');
    expect(await pngs(folder)).toHaveLength(2);
    const second = await prepareShapes(project, { projectDir: dir, fps: 10, window });
    expect(second.files.clp_s!.firstFrame).toBe(10);
    await second.cleanup();
    expect(await pngs(folder)).toHaveLength(2);
  });

  it('warps only the window frames of a scene clip and reuses them', async () => {
    const project = sceneProject();
    const window = { start: 0.5, duration: 0.2 };
    const first = await prepareScene3d(project, { projectDir: dir, fps: 10, ffmpeg: 'ffmpeg', window });
    expect(first.files.clp_p!.firstFrame).toBe(5);
    const folder = join(dir, '.xuemint', 'scene', 'clp_p');
    expect(await pngs(folder)).toHaveLength(2);
    const second = await prepareScene3d(project, { projectDir: dir, fps: 10, ffmpeg: 'ffmpeg', window });
    expect(second.files.clp_p!.firstFrame).toBe(5);
    await second.cleanup();
    expect(await pngs(folder)).toHaveLength(2);
  });
});
