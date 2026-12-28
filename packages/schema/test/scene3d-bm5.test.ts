import { describe, expect, it } from 'vitest';
import {
  CAMERA_DEFAULTS,
  CameraSchema,
  cameraAt,
  cameraMoved,
  cameraView,
  layerHomography,
  mat3Apply,
  projectWorld,
  type Camera,
} from '../src/index.js';

const camera = (patch: Partial<Camera> = {}): Camera => ({ ...CAMERA_DEFAULTS, keys: [], ...patch });
const ASPECT = 16 / 9;
const W = 640;
const H = 360;

describe('BM5 3D: orthographic projection and named views', () => {
  it('defaults the camera to perspective and accepts orthographic', () => {
    const parsed = CameraSchema.parse({});
    expect(parsed.projection).toBe('perspective');
    expect(CameraSchema.parse({ projection: 'orthographic' }).projection).toBe('orthographic');
    expect(cameraAt(camera({ projection: 'orthographic' }), 0).projection).toBe('orthographic');
    expect(cameraMoved(camera({ projection: 'orthographic' }))).toBe(true);
  });

  it('keeps orthographic points at the same canvas position regardless of depth', () => {
    const point = { x: 0.25, y: 0.5, z: 0 };
    const perspective = camera();
    const ortho = camera({ projection: 'orthographic' });
    const near = projectWorld({ ...point, z: 0.5 }, perspective, ASPECT);
    const far = projectWorld({ ...point, z: -0.5 }, perspective, ASPECT);
    expect(near.x).not.toBeCloseTo(far.x, 3);
    const orthoNear = projectWorld({ ...point, z: 0.5 }, ortho, ASPECT);
    const orthoFar = projectWorld({ ...point, z: -0.5 }, ortho, ASPECT);
    expect(orthoNear.x).toBeCloseTo(orthoFar.x, 6);
    expect(orthoNear.y).toBeCloseTo(orthoFar.y, 6);
    const plane = projectWorld(point, ortho, ASPECT);
    expect(orthoNear.x).toBeCloseTo(plane.x, 6);
  });

  it('renders an orthographic layer at the same size at any depth', () => {
    const clip = { x: 0.5, y: 0.5, z: 0, scale: 1, rotation: 0, rotateX: 0, rotateY: 0, keyframes: {} };
    const ortho = camera({ projection: 'orthographic' });
    const flat = layerHomography(clip, 0, ortho, ASPECT, W, H)!;
    const near = layerHomography({ ...clip, z: 0.5 }, 0, ortho, ASPECT, W, H)!;
    const flatBr = mat3Apply(flat.matrix, W, H);
    const nearBr = mat3Apply(near.matrix, W, H);
    expect(nearBr.x).toBeCloseTo(flatBr.x, 4);
    expect(nearBr.y).toBeCloseTo(flatBr.y, 4);
    const perspective = camera();
    const pFlat = layerHomography(clip, 0, perspective, ASPECT, W, H)!;
    const pNear = layerHomography({ ...clip, z: 0.5 }, 0, perspective, ASPECT, W, H)!;
    expect(mat3Apply(pNear.matrix, W, H).x).not.toBeCloseTo(mat3Apply(pFlat.matrix, W, H).x, 2);
  });

  it('builds Front, Top, Left and Right orthographic views', () => {
    const base = camera({ rotateX: 12, rotateY: 20, rotateZ: 5, keys: [{ at: 0, x: 0.2, ease: 'linear' }] });
    const front = cameraView('front', base);
    expect(front.projection).toBe('orthographic');
    expect(front.rotateX).toBe(0);
    expect(front.rotateY).toBe(0);
    expect(front.rotateZ).toBe(0);
    expect(front.keys).toEqual([]);
    expect(cameraView('top', base).rotateX).toBe(90);
    expect(cameraView('left', base).rotateY).toBe(-90);
    expect(cameraView('right', base).rotateY).toBe(90);
    expect(cameraView('custom', base)).toBe(base);
  });
});
