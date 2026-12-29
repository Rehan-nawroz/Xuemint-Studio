import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CAMERA_DEFAULTS,
  cameraAt,
  layerHomography,
  layerQuad,
  parseProject,
  type Camera,
  type CameraState,
  type Light,
  type Project,
} from '@xuemint/schema';
import { captionsToAss, exportStill, pathTraceFrame, resolveFfmpeg, warpSceneFrame, type PathTraceLayer } from '../src/index.js';

const W = 16;
const H = 16;

function camera(patch: Partial<CameraState> = {}): CameraState {
  return { ...CAMERA_DEFAULTS, ...patch };
}

const layer = (patch: Record<string, unknown> = {}) => ({
  x: 0.5,
  y: 0.5,
  z: 0,
  scale: 1,
  rotation: 0,
  rotateX: 0,
  rotateY: 0,
  keyframes: {},
  ...patch,
});

function solid(width: number, height: number, r: number, g: number, b: number, a = 255): Buffer {
  const out = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    out[i * 4] = r;
    out[i * 4 + 1] = g;
    out[i * 4 + 2] = b;
    out[i * 4 + 3] = a;
  }
  return out;
}

function pixel(buf: Buffer, width: number, x: number, y: number): [number, number, number, number] {
  const i = (y * width + x) * 4;
  return [buf[i]!, buf[i + 1]!, buf[i + 2]!, buf[i + 3]!];
}

function traceLayer(patch: Record<string, unknown>, texture: Buffer, cam: CameraState): PathTraceLayer {
  const clip = layer(patch);
  const aspect = W / H;
  const quad = layerQuad(clip, 0, aspect, W, H)!;
  const homography = layerHomography(clip, 0, cam, aspect, W, H)!;
  return { quad, texture, matrix: homography.matrix, boxW: homography.boxW, boxH: homography.boxH, opacity: 1 };
}

const lamp = (patch: Partial<Light> = {}): Light => ({
  id: 'lit_a',
  x: 0.5,
  y: 0.5,
  z: 1,
  color: '#FFFFFF',
  intensity: 1,
  radius: 2,
  shadows: false,
  ...patch,
});

describe('BM5 3D: intersecting layers and ray-traced shadows in the raster warp', () => {
  it('hides a layer behind another layer plane', () => {
    const src = solid(W, H, 255, 0, 0);
    const cam = camera();
    const h = layerHomography(layer(), 0, cam, 1, W, H)!;
    const front = layerQuad(layer({ z: 0.5, scale: 0.25 }), 0, 1, W, H)!;
    const out = warpSceneFrame(src, W, H, h, cam, [], { occluders: [front] });
    expect(pixel(out, W, 8, 8)[3]).toBe(0);
    expect(pixel(out, W, 0, 0)[3]).toBe(255);
  });

  it('keeps a layer visible when the other layer is behind it', () => {
    const src = solid(W, H, 255, 0, 0);
    const cam = camera();
    const h = layerHomography(layer(), 0, cam, 1, W, H)!;
    const behind = layerQuad(layer({ z: -0.5, scale: 0.25 }), 0, 1, W, H)!;
    const out = warpSceneFrame(src, W, H, h, cam, [], { occluders: [behind] });
    expect(pixel(out, W, 8, 8)[3]).toBe(255);
  });

  it('darkens a layer where another layer blocks a shadow-casting light', () => {
    const src = solid(W, H, 255, 255, 255);
    const cam = camera();
    const h = layerHomography(layer(), 0, cam, 1, W, H)!;
    /* The blocker sits between the centre point and a light off to the right, so it shadows the
       centre without covering the camera ray to it. */
    const blocker = layerQuad(layer({ x: 0.74, z: 0.3, scale: 0.4 }), 0, 1, W, H)!;
    const shadowLight = lamp({ x: 0.9, z: 0.5, shadows: true });
    const lit = warpSceneFrame(src, W, H, h, cam, [shadowLight]);
    const shadowed = warpSceneFrame(src, W, H, h, cam, [shadowLight], { occluders: [blocker] });
    const litCentre = pixel(lit, W, 8, 8);
    const shadowCentre = pixel(shadowed, W, 8, 8);
    expect(litCentre[3]).toBe(255);
    expect(shadowCentre[3]).toBe(255);
    expect(litCentre[0]).toBeGreaterThan(shadowCentre[0] + 20);
    const plain = warpSceneFrame(src, W, H, h, cam, [{ ...shadowLight, shadows: false }], { occluders: [blocker] });
    expect(pixel(plain, W, 8, 8)[0]).toBe(litCentre[0]);
  });
});

describe('BM5 3D: CPU path tracer', () => {
  it('lights a flat layer with a point light and leaves the background where no layer sits', () => {
    const cam = camera();
    const white = traceLayer({}, solid(W, H, 255, 255, 255), cam);
    const lit = pathTraceFrame([white], cam, [lamp()], { width: W, height: H, samples: 4, background: [0, 0, 0] });
    const centre = pixel(lit, W, 8, 8);
    expect(centre[3]).toBe(255);
    expect(centre[0]).toBeGreaterThan(150);
    const dark = pathTraceFrame([white], cam, [], { width: W, height: H, samples: 4, background: [0, 0, 0] });
    expect(pixel(dark, W, 8, 8)[0]).toBeLessThan(centre[0] - 40);
    const small = traceLayer({ scale: 0.25 }, solid(W, H, 255, 255, 255), cam);
    const framed = pathTraceFrame([small], cam, [lamp()], { width: W, height: H, samples: 2, background: [0, 0, 0] });
    expect(pixel(framed, W, 0, 0).slice(0, 3)).toEqual([0, 0, 0]);
    expect(pixel(framed, W, 8, 8)[0]).toBeGreaterThan(100);
  });

  it('traces soft shadows from a shadow-casting light', () => {
    const cam = camera();
    const white = traceLayer({}, solid(W, H, 255, 255, 255), cam);
    /* The blocker sits between the centre point and a light off to the right, so it shadows the
       centre without covering the camera ray to it. */
    const blocker = traceLayer({ x: 0.74, z: 0.3, scale: 0.2 }, solid(W, H, 0, 0, 0), cam);
    const shadowLight = lamp({ x: 0.9, z: 0.5, shadows: true });
    const open = pathTraceFrame([white], cam, [shadowLight], { width: W, height: H, samples: 4 });
    const blocked = pathTraceFrame([white, blocker], cam, [shadowLight], { width: W, height: H, samples: 4 });
    expect(pixel(open, W, 8, 8)[0]).toBeGreaterThan(pixel(blocked, W, 8, 8)[0] + 30);
    const noShadow = pathTraceFrame([white, blocker], cam, [{ ...shadowLight, shadows: false }], { width: W, height: H, samples: 4 });
    expect(pixel(noShadow, W, 8, 8)[0]).toBe(pixel(open, W, 8, 8)[0]);
  });

  it('resolves intersecting layers by depth, whichever layer is listed first', () => {
    const cam = camera();
    const redFar = traceLayer({ z: 0 }, solid(W, H, 255, 0, 0), cam);
    const blueFar = traceLayer({ z: 0 }, solid(W, H, 0, 0, 255), cam);
    const redNear = traceLayer({ z: 0.3 }, solid(W, H, 255, 0, 0), cam);
    const blueNear = traceLayer({ z: 0.3 }, solid(W, H, 0, 0, 255), cam);
    const redFront = pathTraceFrame([blueFar, redNear], cam, [lamp()], { width: W, height: H, samples: 2 });
    const redPixel = pixel(redFront, W, 8, 8);
    expect(redPixel[0]).toBeGreaterThan(redPixel[2] + 40);
    const blueFront = pathTraceFrame([redFar, blueNear], cam, [lamp()], { width: W, height: H, samples: 2 });
    const bluePixel = pixel(blueFront, W, 8, 8);
    expect(bluePixel[2]).toBeGreaterThan(bluePixel[0] + 40);
  });
});

describe('BM5 3D: path-traced still and beveled text', () => {
  let dir: string;
  let ffmpeg: string;

  beforeAll(async () => {
    const paths = await resolveFfmpeg();
    ffmpeg = paths.ffmpeg;
    dir = await mkdtemp(join(tmpdir(), 'xuemint pathtrace '));
    await mkdir(join(dir, 'assets'), { recursive: true });
    await new Promise<void>((resolve, reject) => {
      execFile(
        ffmpeg,
        ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=white:s=64x36', '-frames:v', '1', join(dir, 'assets', 'ast_white.png')],
        (error) => (error ? reject(error) : resolve()),
      );
    });
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('renders a path-traced still of a tilted 3D layer through exportStill', async () => {
    const project: Project = parseProject({
      schemaVersion: 4,
      revision: 0,
      updatedAt: new Date(0).toISOString(),
      id: 'prj_pt',
      name: 'Path traced',
      width: 64,
      height: 36,
      fps: 10,
      background: '#000000',
      camera: { enabled: true, rotateY: 20, renderer: 'pathtrace', pathSamples: 2 },
      lights: [{ id: 'lit_a', x: 0.5, y: 0.5, z: 1, color: '#FFFFFF', intensity: 1, radius: 2, shadows: true }],
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [{ id: 'clp_a', assetId: 'ast_white', start: 0, duration: 2, in: 0, rotateY: 20 }],
        },
      ],
      assets: [{ id: 'ast_white', kind: 'image', path: 'assets/ast_white.png', duration: 2, width: 64, height: 36 }],
    });
    const outPath = join(dir, 'out', 'trace.png');
    const still = await exportStill(project, { projectDir: dir, outPath, at: 0, ffmpegPath: ffmpeg, pathtrace: true, samples: 2 });
    expect(still.outPath).toBe(outPath);
    const png = await readFile(outPath);
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(png.length).toBeGreaterThan(100);
  });

  it('draws bevel shadow and highlight layers around beveled text', () => {
    const project: Project = parseProject({
      schemaVersion: 4,
      revision: 0,
      updatedAt: new Date(0).toISOString(),
      id: 'prj_bevel',
      name: 'Bevel',
      width: 320,
      height: 180,
      fps: 10,
      background: '#000000',
      tracks: [
        {
          id: 'trk_c1',
          kind: 'caption',
          clips: [
            {
              id: 'clp_t',
              assetId: null,
              start: 0,
              duration: 1,
              text: { value: 'Bevel', fontSize: 48, color: '#FF0000', bevel: 6, bevelColor: '#0000FF', bevelHighlight: '#00FF00' },
            },
          ],
        },
      ],
    });
    const ass = captionsToAss(project, { width: 320, height: 180 });
    const dialogue = ass.split('\n').filter((line) => line.startsWith('Dialogue:'));
    expect(dialogue.length).toBeGreaterThanOrEqual(3);
    expect(ass).toContain('&H00FF0000&');
    expect(ass).toContain('&H0000FF00&');
    const plain = captionsToAss(
      parseProject({
        schemaVersion: 4,
        revision: 0,
        updatedAt: new Date(0).toISOString(),
        id: 'prj_plain',
        name: 'Plain',
        width: 320,
        height: 180,
        fps: 10,
        background: '#000000',
        tracks: [
          {
            id: 'trk_c1',
            kind: 'caption',
            clips: [{ id: 'clp_t', assetId: null, start: 0, duration: 1, text: { value: 'Bevel', fontSize: 48, color: '#FF0000' } }],
          },
        ],
      }),
      { width: 320, height: 180 },
    );
    expect(plain.split('\n').filter((line) => line.startsWith('Dialogue:')).length).toBeLessThan(dialogue.length);
  });
});
