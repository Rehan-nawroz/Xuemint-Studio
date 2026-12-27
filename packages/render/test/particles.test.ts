import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { compile, prepareParticles, prepareScene3d } from '../src/index.js';

let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'xuemint particles '));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function project(extra: Record<string, unknown> = {}): Project {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_particle1',
    name: 'Particles',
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
        clips: [{ id: 'clp_p', assetId: null, start: 0, duration: 1, particles: {} }],
      },
    ],
    ...extra,
  });
}

const stillLayer = {
  preset: 'dust',
  seed: 1,
  count: 10,
  speed: 0,
  gravity: 0,
  wind: 0,
  turbulence: 0,
  fade: 'none',
};

describe('prepareParticles (A35)', () => {
  it('rasterises a static particle layer to one PNG and cleans up', async () => {
    const prepared = await prepareParticles(project({ tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_p', assetId: null, start: 0, duration: 1, particles: stillLayer }] }] }), {
      projectDir: dir,
      fps: 10,
    });
    const file = prepared.files.clp_p!;
    expect(file.animated).toBe(false);
    expect(file.width).toBe(64);
    expect(file.height).toBe(36);
    expect(file.file.endsWith('frame.png')).toBe(true);
    expect((await stat(file.file)).size).toBeGreaterThan(100);
    await prepared.cleanup();
    await expect(stat(file.file)).rejects.toThrow();
  });

  it('rasterises an animated particle layer to a frame sequence', async () => {
    const prepared = await prepareParticles(project(), { projectDir: dir, fps: 10 });
    const file = prepared.files.clp_p!;
    expect(file.animated).toBe(true);
    expect(file.file.endsWith('frame-%06d.png')).toBe(true);
    expect((await stat(file.file.replace('%06d', '000001'))).size).toBeGreaterThan(100);
    expect((await stat(file.file.replace('%06d', '000010'))).size).toBeGreaterThan(100);
    await prepared.cleanup();
  });

  it('rasterises particle clips inside compositions too', async () => {
    const withComp = project({
      compositions: [
        {
          id: 'cmp_1',
          name: 'Comp',
          tracks: [{ id: 'trk_c1', kind: 'video', clips: [{ id: 'clp_cp', assetId: null, start: 0, duration: 1, particles: { preset: 'snow', count: 20 } }] }],
        },
      ],
      tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_comp', compId: 'cmp_1', start: 0, duration: 1 }] }],
    });
    const prepared = await prepareParticles(withComp, { projectDir: dir, fps: 10 });
    expect(prepared.files.clp_cp).toBeDefined();
    expect(prepared.files.clp_comp).toBeUndefined();
    await prepared.cleanup();
  });

  it('registers particles:<clipId> as a looped image input in the graph', async () => {
    const still = project({ tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_p', assetId: null, start: 0, duration: 1, particles: stillLayer }] }] });
    const prepared = await prepareParticles(still, { projectDir: dir, fps: 10 });
    const graph = compile(still, { projectDir: dir, particleFiles: prepared.files });
    const inputs = graph.inputs.join(' ');
    expect(inputs).toContain('-loop');
    expect(inputs).toContain(prepared.files.clp_p!.file.replaceAll(String.fromCharCode(92), '/'));
    expect(graph.filterComplex).toContain('overlay');
    await prepared.cleanup();
  });

  it('registers an animated particle layer as a frame sequence input', async () => {
    const animated = project();
    const prepared = await prepareParticles(animated, { projectDir: dir, fps: 10 });
    const graph = compile(animated, { projectDir: dir, particleFiles: prepared.files });
    const inputs = graph.inputs.join(' ');
    expect(inputs).toContain('-start_number');
    expect(inputs).toContain(prepared.files.clp_p!.file.replaceAll(String.fromCharCode(92), '/'));
    await prepared.cleanup();
  });

  it('leaves particle clips to the 2.5D scene pass when the camera projects them', async () => {
    const warped = project({
      camera: { enabled: true, x: 0.4 },
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [{ id: 'clp_p', assetId: null, start: 0, duration: 1, particles: { preset: 'snow', count: 20 }, z: 0.4 }],
        },
      ],
    });
    const particles = await prepareParticles(warped, { projectDir: dir, fps: 10 });
    expect(particles.files).toEqual({});
    const scene = await prepareScene3d(warped, { projectDir: dir, fps: 10, ffmpeg: 'ffmpeg' });
    expect(scene.files.clp_p).toBeDefined();
    expect((await stat(scene.files.clp_p!.file.replace('%06d', '000001'))).size).toBeGreaterThan(100);
    await scene.cleanup();
  });
});
