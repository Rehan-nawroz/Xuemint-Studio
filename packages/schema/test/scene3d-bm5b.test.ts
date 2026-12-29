import { describe, expect, it } from 'vitest';
import {
  CAMERA_DEFAULTS,
  CameraSchema,
  LightSchema,
  cameraAt,
  cameraMoved,
  cameraRay,
  layerQuad,
  lightShade,
  occludedAt,
  projectWorld,
  rayQuadHit,
  shadowVisibility,
  type Camera,
  type Light,
} from '../src/index.js';

const camera = (patch: Partial<Camera> = {}): Camera => ({ ...CAMERA_DEFAULTS, keys: [], ...patch });
const ASPECT = 16 / 9;
const W = 640;
const H = 360;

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

const light = (patch: Partial<Light> = {}): Light => ({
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

describe('BM5 3D: shadows, intersecting layers and path tracing schema', () => {
  it('defaults lights to no shadows and cameras to the raster renderer', () => {
    expect(LightSchema.parse({ id: 'l', x: 0.5, y: 0.5, z: 1, color: '#FFFFFF', intensity: 1, radius: 2 }).shadows).toBe(false);
    expect(LightSchema.parse({ id: 'l', x: 0.5, y: 0.5, z: 1, color: '#FFFFFF', intensity: 1, radius: 2, shadows: true }).shadows).toBe(true);
    const parsed = CameraSchema.parse({});
    expect(parsed.renderer).toBe('raster');
    expect(parsed.pathSamples).toBe(8);
    expect(cameraAt(camera({ renderer: 'pathtrace', pathSamples: 16 }), 0)).toMatchObject({ renderer: 'pathtrace', pathSamples: 16 });
    expect(cameraMoved(camera({ renderer: 'pathtrace' }))).toBe(true);
  });

  it('builds a world quad for a flat layer and hits it with a ray', () => {
    const quad = layerQuad(layer(), 0, ASPECT, W, H)!;
    expect(quad.center.x).toBeCloseTo(0, 6);
    expect(quad.center.y).toBeCloseTo(0, 6);
    expect(quad.center.z).toBeCloseTo(0, 6);
    expect(quad.normal.z).toBeCloseTo(1, 6);
    const hit = rayQuadHit({ x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, quad)!;
    expect(hit.t).toBeCloseTo(1, 6);
    expect(hit.s).toBeCloseTo(0.5, 6);
    expect(hit.v).toBeCloseTo(0.5, 6);
    expect(rayQuadHit({ x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: 1 }, quad)).toBeNull();
    expect(rayQuadHit({ x: 5, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, quad)).toBeNull();
  });

  it('casts camera rays that agree with projectWorld', () => {
    const cam = camera({ x: 0.4, y: 0.55, z: 1.2, rotateY: 12, rotateX: -6 });
    const state = cameraAt(cam, 0);
    const point = { x: 0.1, y: -0.05, z: 0 };
    const projected = projectWorld(point, state, ASPECT);
    const px = projected.x * W - 0.5;
    const py = projected.y * H - 0.5;
    const ray = cameraRay(state, ASPECT, px, py, W, H);
    const toPoint = { x: point.x - ray.origin.x, y: point.y - ray.origin.y, z: point.z - ray.origin.z };
    const dist = Math.hypot(toPoint.x, toPoint.y, toPoint.z);
    const along = (toPoint.x * ray.dir.x + toPoint.y * ray.dir.y + toPoint.z * ray.dir.z) / dist;
    expect(along).toBeGreaterThan(0.999);
  });

  it('blocks a light with an occluder quad and keeps it visible without one', () => {
    const blocker = layerQuad(layer({ z: 0.5, scale: 0.5 }), 0, ASPECT, W, H)!;
    const point = { x: 0, y: 0, z: 0 };
    const lamp = light({ z: 1 });
    expect(shadowVisibility(point, lamp, [], ASPECT, 4)).toBe(1);
    expect(shadowVisibility(point, lamp, [blocker], ASPECT, 4)).toBe(0);
    const side = light({ x: 0.95, y: 0.5, z: 0.5 });
    expect(shadowVisibility(point, side, [blocker], ASPECT, 4)).toBeGreaterThan(0.5);
  });

  it('darkens a lit point when a shadow-casting light is blocked', () => {
    const blocker = layerQuad(layer({ z: 0.5, scale: 0.5 }), 0, ASPECT, W, H)!;
    const lamp = light({ z: 1, shadows: true });
    const normal = { x: 0, y: 0, z: 1 };
    const point = { x: 0, y: 0, z: 0 };
    const lit = lightShade(point, normal, [lamp], ASPECT, [], 4);
    const shadowed = lightShade(point, normal, [lamp], ASPECT, [blocker], 4);
    expect(lit.r).toBeGreaterThan(1.2);
    expect(shadowed.r).toBeCloseTo(0.8, 6);
    const noShadows = lightShade(point, normal, [{ ...lamp, shadows: false }], ASPECT, [blocker], 4);
    expect(noShadows.r).toBeCloseTo(lit.r, 6);
  });

  it('detects a layer in front of a point and ignores one behind it', () => {
    const front = layerQuad(layer({ z: 0.5, scale: 0.5 }), 0, ASPECT, W, H)!;
    const behind = layerQuad(layer({ z: -0.5, scale: 0.5 }), 0, ASPECT, W, H)!;
    const ray = cameraRay(cameraAt(camera(), 0), ASPECT, W / 2 - 0.5, H / 2 - 0.5, W, H);
    const point = { x: 0, y: 0, z: 0 };
    expect(occludedAt(ray, point, [front])).toBe(true);
    expect(occludedAt(ray, point, [behind])).toBe(false);
    expect(occludedAt(ray, point, [])).toBe(false);
  });
});
