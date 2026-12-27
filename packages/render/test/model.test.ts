import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { compile, prepareModels, prepareScene3d, probeMedia } from '../src/index.js';

const CUBE_OBJ = `v -1 -1 -1
v 1 -1 -1
v 1 1 -1
v -1 1 -1
v -1 -1 1
v 1 -1 1
v 1 1 1
v -1 1 1
f 1 4 3 2
f 5 6 7 8
f 1 2 6 5
f 2 3 7 6
f 3 4 8 7
f 4 1 5 8
`;

let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'xuemint model '));
  await mkdir(join(dir, 'assets'), { recursive: true });
  await writeFile(join(dir, 'assets', 'ast_cube.obj'), CUBE_OBJ, 'utf8');
  await writeFile(join(dir, 'assets', 'ast_bad.obj'), 'v 0 0 0\n', 'utf8');
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function project(extra: Record<string, unknown> = {}): Project {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_model001',
    name: 'Model',
    width: 64,
    height: 36,
    fps: 10,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      { id: 'ast_cube', kind: 'model', path: 'assets/ast_cube.obj', duration: null, width: null, height: null },
      { id: 'ast_bad', kind: 'model', path: 'assets/ast_bad.obj', duration: null, width: null, height: null },
    ],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [{ id: 'clp_m', assetId: 'ast_cube', start: 0, duration: 1, model: {} }],
      },
    ],
    ...extra,
  });
}

describe('probeMedia for 3D models (A34)', () => {
  it('reports a model file as kind model without ffprobe', async () => {
    const probe = await probeMedia(join(dir, 'assets', 'ast_cube.obj'));
    expect(probe).toEqual({ kind: 'model', duration: null, width: null, height: null, fps: null, hasAudio: false });
  });

  it('refuses an unreadable model file', async () => {
    await expect(probeMedia(join(dir, 'assets', 'ast_bad.obj'))).rejects.toThrow(/no triangles/i);
  });
});

describe('prepareModels (A34)', () => {
  it('rasterises a static model to one PNG and cleans up', async () => {
    const prepared = await prepareModels(project(), { projectDir: dir, fps: 10 });
    const file = prepared.files.clp_m!;
    expect(file.animated).toBe(false);
    expect(file.width).toBe(64);
    expect(file.height).toBe(36);
    expect((await stat(file.file)).size).toBeGreaterThan(100);
    await prepared.cleanup();
    await expect(stat(file.file)).rejects.toThrow();
  });

  it('rasterises an animated model to a frame sequence', async () => {
    const animated = project({
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [{ id: 'clp_m', assetId: 'ast_cube', start: 0, duration: 1, model: { spin: 90 } }],
        },
      ],
    });
    const prepared = await prepareModels(animated, { projectDir: dir, fps: 10 });
    const file = prepared.files.clp_m!;
    expect(file.animated).toBe(true);
    expect(file.file.endsWith('frame-%06d.png')).toBe(true);
    expect((await stat(file.file.replace('%06d', '000001'))).size).toBeGreaterThan(100);
    expect((await stat(file.file.replace('%06d', '000010'))).size).toBeGreaterThan(100);
    await prepared.cleanup();
  });

  it('refuses a missing model asset and an unreadable model file', async () => {
    const missing = project({
      tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_m', assetId: 'ast_nope', start: 0, duration: 1, model: {} }] }],
    });
    await expect(prepareModels(missing, { projectDir: dir, fps: 10 })).rejects.toThrow(/does not have/i);
    const bad = project({
      tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_m', assetId: 'ast_bad', start: 0, duration: 1, model: {} }] }],
    });
    await expect(prepareModels(bad, { projectDir: dir, fps: 10 })).rejects.toThrow(/no triangles/i);
  });

  it('registers model:<clipId> as a looped image input in the graph', async () => {
    const prepared = await prepareModels(project(), { projectDir: dir, fps: 10 });
    const graph = compile(project(), { projectDir: dir, modelFiles: prepared.files });
    const inputs = graph.inputs.join(' ');
    expect(inputs).toContain('-loop');
    expect(inputs).toContain(prepared.files.clp_m!.file.replaceAll(String.fromCharCode(92), '/'));
    expect(graph.filterComplex).toContain('overlay');
    await prepared.cleanup();
  });

  it('registers an animated model as a frame sequence input', async () => {
    const animated = project({
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [{ id: 'clp_m', assetId: 'ast_cube', start: 0, duration: 1, model: { spin: 90 } }],
        },
      ],
    });
    const prepared = await prepareModels(animated, { projectDir: dir, fps: 10 });
    const graph = compile(animated, { projectDir: dir, modelFiles: prepared.files });
    const inputs = graph.inputs.join(' ');
    expect(inputs).toContain('-start_number');
    expect(inputs).toContain(prepared.files.clp_m!.file.replaceAll(String.fromCharCode(92), '/'));
    await prepared.cleanup();
  });

  it('leaves model clips to the 2.5D scene pass when the camera projects them', async () => {
    const warped = project({
      camera: { enabled: true, x: 0.4 },
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [{ id: 'clp_m', assetId: 'ast_cube', start: 0, duration: 1, model: {}, z: 0.4 }],
        },
      ],
    });
    const models = await prepareModels(warped, { projectDir: dir, fps: 10 });
    expect(models.files).toEqual({});
    const scene = await prepareScene3d(warped, { projectDir: dir, fps: 10, ffmpeg: 'ffmpeg' });
    expect(scene.files.clp_m).toBeDefined();
    expect((await stat(scene.files.clp_m!.file.replace('%06d', '000001'))).size).toBeGreaterThan(100);
    await scene.cleanup();
  });
});
