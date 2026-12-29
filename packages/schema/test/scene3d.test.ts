import { describe, expect, it } from 'vitest';
import {
  CAMERA_DEFAULTS,
  CAMERA_KEYS_MAX,
  LIGHTS_MAX,
  SCHEMA_VERSION,
  cameraAt,
  clipNeeds3d,
  dofBlurPx,
  focalLength,
  layerHomography,
  layerPointWorld,
  layerWorld,
  lightShade,
  mat3Apply,
  mat3Invert,
  mat3Multiply,
  parseProject,
  projectWorld,
  scene3dActive,
  sliceKeyframes,
  type Camera,
  type Light,
} from '../src/index.js';

const baseDoc = (extra: Record<string, unknown> = {}) => ({
  schemaVersion: SCHEMA_VERSION,
  id: 'prj_abc12345',
  name: 'Demo',
  width: 640,
  height: 360,
  fps: 30,
  background: '#0F1F1B',
  revision: 0,
  updatedAt: '2026-01-01T00:00:00.000Z',
  assets: [],
  tracks: [],
  ...extra,
});

const clipDoc = (clip: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
  baseDoc({
    ...extra,
    tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_1', start: 0, duration: 4, in: 0, ...clip }] }],
  });

const camera = (patch: Partial<Camera> = {}): Camera => ({ ...CAMERA_DEFAULTS, keys: [], ...patch });

const whiteLight = (patch: Partial<Light> = {}): Light => ({
  id: 'l1',
  x: 0.5,
  y: 0.5,
  z: 1,
  color: '#FFFFFF',
  intensity: 1,
  radius: 2,
  ...patch,
});

const W = 640;
const H = 360;
const ASPECT = W / H;

describe('2.5D scene schema', () => {
  it('defaults the camera, lights and clip depth fields', () => {
    const project = parseProject(baseDoc());
    expect(project.camera).toEqual({ ...CAMERA_DEFAULTS, keys: [] });
    expect(project.lights).toEqual([]);
    const clip = parseProject(clipDoc()).tracks[0]!.clips[0]!;
    expect(clip.z).toBe(0);
    expect(clip.rotateX).toBe(0);
    expect(clip.rotateY).toBe(0);
  });

  it('accepts a full camera, keyed moves, lights and 3D clips', () => {
    const project = parseProject(
      baseDoc({
        camera: {
          enabled: true,
          x: 0.4,
          y: 0.6,
          z: 1.5,
          rotateX: 10,
          rotateY: -15,
          rotateZ: 5,
          fov: 40,
          focus: 1.2,
          aperture: 0.5,
          keys: [
            { at: 0, x: 0.4, ease: 'ease-in-out' },
            { at: 2, x: 0.6, z: 1.2, ease: 'hold' },
          ],
        },
        lights: [whiteLight({ id: 'key', color: '#FFD0A0' }), whiteLight({ id: 'fill', x: 0.2, intensity: 0.4 })],
        tracks: [
          {
            id: 'trk_v1',
            kind: 'video',
            clips: [
              {
                id: 'clp_a',
                assetId: 'ast_1',
                start: 0,
                duration: 4,
                in: 0,
                z: 0.5,
                rotateX: 20,
                rotateY: -30,
                keyframes: {
                  z: [
                    { at: 0, value: 0.5, ease: 'linear' },
                    { at: 2, value: 0.9, ease: 'ease-out' },
                  ],
                  rotateY: [{ at: 0, value: -30, ease: 'linear' }],
                },
              },
            ],
          },
        ],
      }),
    );
    expect(project.camera.enabled).toBe(true);
    expect(project.camera.keys).toHaveLength(2);
    expect(project.lights).toHaveLength(2);
    const clip = project.tracks[0]!.clips[0]!;
    expect(clip.z).toBe(0.5);
    expect(clip.rotateX).toBe(20);
    expect(clip.rotateY).toBe(-30);
    expect(clip.keyframes.z).toHaveLength(2);
  });

  it('refuses out-of-range camera values, too many keys and unknown fields', () => {
    expect(() => parseProject(baseDoc({ camera: { fov: 5 } }))).toThrow();
    expect(() => parseProject(baseDoc({ camera: { fov: 130 } }))).toThrow();
    expect(() => parseProject(baseDoc({ camera: { z: 0.1 } }))).toThrow();
    expect(() => parseProject(baseDoc({ camera: { rotateX: 91 } }))).toThrow();
    expect(() => parseProject(baseDoc({ camera: { aperture: 1.5 } }))).toThrow();
    expect(() => parseProject(baseDoc({ camera: { focus: 0.05 } }))).toThrow();
    expect(() => parseProject(baseDoc({ camera: { nope: 1 } }))).toThrow();
    const keys = Array.from({ length: CAMERA_KEYS_MAX + 1 }, (_, i) => ({ at: i * 0.1, x: 0.5 }));
    expect(() => parseProject(baseDoc({ camera: { keys } }))).toThrow();
    expect(() => parseProject(baseDoc({ camera: { keys: [{ at: 0, x: 1.5 }] } }))).toThrow();
    expect(() => parseProject(baseDoc({ camera: { keys: [{ at: 0, nope: 1 }] } }))).toThrow();
  });

  it('refuses bad lights and more than four', () => {
    expect(() => parseProject(baseDoc({ lights: [whiteLight({ color: 'red' })] }))).toThrow();
    expect(() => parseProject(baseDoc({ lights: [whiteLight({ intensity: 3 })] }))).toThrow();
    expect(() => parseProject(baseDoc({ lights: [whiteLight({ radius: 0 })] }))).toThrow();
    expect(() => parseProject(baseDoc({ lights: [whiteLight({ id: 'a' }), whiteLight({ id: 'a' })] }))).toThrow();
    const many = Array.from({ length: LIGHTS_MAX + 1 }, (_, i) => whiteLight({ id: `l${i}` }));
    expect(() => parseProject(baseDoc({ lights: many }))).toThrow();
    expect(() => parseProject(baseDoc({ lights: [whiteLight({ nope: 1 })] }))).toThrow();
  });

  it('refuses out-of-range clip depth, tilt and keyframes', () => {
    expect(() => parseProject(clipDoc({ z: 1 }))).toThrow();
    expect(() => parseProject(clipDoc({ z: -5 }))).toThrow();
    expect(() => parseProject(clipDoc({ rotateX: 181 }))).toThrow();
    expect(() => parseProject(clipDoc({ rotateY: -181 }))).toThrow();
    expect(() => parseProject(clipDoc({ keyframes: { z: [{ at: 0, value: 2 }] } }))).toThrow();
    expect(() => parseProject(clipDoc({ keyframes: { rotateX: [{ at: 0, value: 200 }] } }))).toThrow();
    expect(() => parseProject(clipDoc({ keyframes: { rotateY: [{ at: 0, value: -200 }] } }))).toThrow();
    expect(() => parseProject(clipDoc({ keyframes: { z: [{ at: 0, value: 0.5 }], rotateX: [{ at: 0, value: 10 }], rotateY: [{ at: 0, value: -10 }] } }))).not.toThrow();
  });

  it('keeps depth and tilt keyframes through a slice', () => {
    const sliced = sliceKeyframes(
      {
        z: [
          { at: 0, value: 0, ease: 'linear' },
          { at: 4, value: 0.8, ease: 'linear' },
        ],
        rotateY: [{ at: 0, value: 0, ease: 'linear' }, { at: 4, value: 60, ease: 'linear' }],
      },
      1,
      3,
    );
    expect(sliced.z?.[0]?.value).toBeCloseTo(0.2, 6);
    expect(sliced.z?.[1]?.value).toBeCloseTo(0.6, 6);
    expect(sliced.rotateY?.[1]?.value).toBeCloseTo(45, 6);
  });
});

describe('camera and layer motion', () => {
  it('returns the base camera when there are no keys', () => {
    const cam = camera({ x: 0.3, z: 1.4, aperture: 0.4 });
    expect(cameraAt(cam, 2)).toEqual({ x: 0.3, y: 0.5, z: 1.4, rotateX: 0, rotateY: 0, rotateZ: 0, fov: CAMERA_DEFAULTS.fov, focus: 1, aperture: 0.4, projection: 'perspective', renderer: 'raster', pathSamples: 8 });
  });

  it('interpolates keyed fields and holds the rest at their base values', () => {
    const cam = camera({
      x: 0.5,
      y: 0.4,
      keys: [
        { at: 0, x: 0.2, ease: 'linear' },
        { at: 2, x: 0.8, ease: 'linear' },
        { at: 4, x: 1, ease: 'hold' },
      ],
    });
    expect(cameraAt(cam, 0).x).toBe(0.2);
    expect(cameraAt(cam, 1).x).toBeCloseTo(0.5, 6);
    expect(cameraAt(cam, 2).x).toBe(0.8);
    expect(cameraAt(cam, 3).x).toBe(0.8);
    expect(cameraAt(cam, 3).y).toBe(0.4);
    expect(cameraAt(cam, 3).z).toBe(1);
    expect(cameraAt(cam, 4).x).toBe(1);
  });

  it('applies easing to camera keys', () => {
    const cam = camera({
      keys: [
        { at: 0, x: 0, ease: 'linear' },
        { at: 2, x: 1, ease: 'ease-in' },
      ],
    });
    expect(cameraAt(cam, 1).x).toBeCloseTo(0.25, 6);
  });

  it('folds clip keyframes over the base placement', () => {
    const clip = {
      x: 0.5,
      y: 0.5,
      z: 0,
      scale: 1,
      rotation: 0,
      rotateX: 0,
      rotateY: 0,
      keyframes: {
        z: [
          { at: 0, value: 0, ease: 'linear' as const },
          { at: 2, value: 0.6, ease: 'linear' as const },
        ],
        rotateY: [{ at: 0, value: 30, ease: 'linear' as const }],
      },
    };
    expect(layerWorld(clip, 1).z).toBeCloseTo(0.3, 6);
    expect(layerWorld(clip, 1).rotateY).toBe(30);
    expect(layerWorld(clip, 1).x).toBe(0.5);
  });
});

describe('projection and homography', () => {
  it('uses a focal length of one canvas height at the default field of view', () => {
    expect(focalLength(CAMERA_DEFAULTS.fov)).toBeCloseTo(1, 12);
    expect(focalLength(90)).toBeCloseTo(0.5, 6);
  });

  it('is the identity for a flat layer seen by the default camera', () => {
    const clip = { x: 0.5, y: 0.5, z: 0, scale: 1, rotation: 0, rotateX: 0, rotateY: 0, keyframes: {} };
    const h = layerHomography(clip, 0, camera(), ASPECT, W, H)!;
    expect(h).not.toBeNull();
    expect(h.depth).toBeCloseTo(1, 6);
    const tl = mat3Apply(h.matrix, 0, 0);
    const br = mat3Apply(h.matrix, W, H);
    const mid = mat3Apply(h.matrix, W / 2, H / 2);
    expect(tl.x).toBeCloseTo(0, 6);
    expect(tl.y).toBeCloseTo(0, 6);
    expect(br.x).toBeCloseTo(W, 6);
    expect(br.y).toBeCloseTo(H, 6);
    expect(mid.x).toBeCloseTo(W / 2, 6);
    expect(mid.y).toBeCloseTo(H / 2, 6);
  });

  it('scales a flat layer by its 2D transform', () => {
    const clip = { x: 0.5, y: 0.5, z: 0, scale: 2, rotation: 0, rotateX: 0, rotateY: 0, keyframes: {} };
    const h = layerHomography(clip, 0, camera(), ASPECT, W, H)!;
    const tl = mat3Apply(h.matrix, 0, 0);
    const br = mat3Apply(h.matrix, W * 2, H * 2);
    expect(tl.x).toBeCloseTo(-W / 2, 6);
    expect(tl.y).toBeCloseTo(-H / 2, 6);
    expect(br.x).toBeCloseTo(W * 1.5, 6);
    expect(br.y).toBeCloseTo(H * 1.5, 6);
  });

  it('magnifies a layer moved toward the camera', () => {
    const clip = { x: 0.5, y: 0.5, z: 0.5, scale: 1, rotation: 0, rotateX: 0, rotateY: 0, keyframes: {} };
    const h = layerHomography(clip, 0, camera(), ASPECT, W, H)!;
    expect(h.depth).toBeCloseTo(0.5, 6);
    const tl = mat3Apply(h.matrix, 0, 0);
    const br = mat3Apply(h.matrix, W, H);
    expect(tl.x).toBeCloseTo(W / 2 - W, 6);
    expect(tl.y).toBeCloseTo(H / 2 - H, 6);
    expect(br.x).toBeCloseTo(W / 2 + W, 6);
    expect(br.y).toBeCloseTo(H / 2 + H, 6);
  });

  it('foreshortens a layer tilted around its vertical axis', () => {
    const clip = { x: 0.5, y: 0.5, z: 0, scale: 1, rotation: 0, rotateX: 0, rotateY: 30, keyframes: {} };
    const h = layerHomography(clip, 0, camera(), ASPECT, W, H)!;
    const tl = mat3Apply(h.matrix, 0, 0);
    const tr = mat3Apply(h.matrix, W, 0);
    const bl = mat3Apply(h.matrix, 0, H);
    const br = mat3Apply(h.matrix, W, H);
    /* The right edge turns away from the camera: it pulls inward and gets shorter. */
    expect(tr.x).toBeLessThan(W);
    expect(br.x).toBeLessThan(W);
    expect(Math.abs(tr.y - br.y)).toBeLessThan(Math.abs(tl.y - bl.y));
    /* The left edge comes closer: it pushes outward past the canvas. */
    expect(tl.x).toBeLessThan(0);
    expect(bl.x).toBeLessThan(0);
  });

  it('tilts a layer around its horizontal axis', () => {
    const clip = { x: 0.5, y: 0.5, z: 0, scale: 1, rotation: 0, rotateX: 30, rotateY: 0, keyframes: {} };
    const h = layerHomography(clip, 0, camera(), ASPECT, W, H)!;
    const tl = mat3Apply(h.matrix, 0, 0);
    const tr = mat3Apply(h.matrix, W, 0);
    const bl = mat3Apply(h.matrix, 0, H);
    const br = mat3Apply(h.matrix, W, H);
    /* Positive rotateX tips the top away: the top edge pulls inward and gets shorter. */
    expect(tl.y).toBeGreaterThan(0);
    expect(tr.y).toBeGreaterThan(0);
    expect(Math.abs(tl.x - tr.x)).toBeLessThan(Math.abs(bl.x - br.x));
    expect(bl.y).toBeGreaterThan(H);
  });

  it('returns null when the layer plane crosses the camera', () => {
    const clip = { x: 0.5, y: 0.5, z: 0.9, scale: 1, rotation: 0, rotateX: 0, rotateY: 90, keyframes: {} };
    expect(layerHomography(clip, 0, camera(), ASPECT, W, H)).toBeNull();
  });

  it('moves a nearer layer further than a far one when the camera pans', () => {
    const cam = camera({ x: 0.4 });
    const near = projectWorld({ x: 0, y: 0, z: 0.5 }, cam, ASPECT);
    const far = projectWorld({ x: 0, y: 0, z: 0 }, cam, ASPECT);
    expect(near.x - 0.5).toBeCloseTo(0.2, 6);
    expect(far.x - 0.5).toBeCloseTo(0.1, 6);
    expect(Math.abs(near.x - 0.5)).toBeGreaterThan(Math.abs(far.x - 0.5));
  });

  it('rolls the view around the camera axis', () => {
    const cam = camera({ rotateZ: 90 });
    const p = projectWorld({ x: 0, y: 0.2, z: 0 }, cam, ASPECT);
    expect(p.x).toBeCloseTo(0.5 + 0.2 / ASPECT, 6);
    expect(p.y).toBeCloseTo(0.5, 6);
  });

  it('inverts and multiplies 3×3 matrices', () => {
    const a: [number, number, number, number, number, number, number, number, number] = [2, 0.5, 1, 0, 1, 3, 0.2, 0, 1];
    const inv = mat3Invert(a)!;
    const id = mat3Multiply(a, inv);
    expect(id[0]).toBeCloseTo(1, 6);
    expect(id[1]).toBeCloseTo(0, 6);
    expect(id[2]).toBeCloseTo(0, 6);
    expect(id[4]).toBeCloseTo(1, 6);
    expect(id[8]).toBeCloseTo(1, 6);
    expect(mat3Invert([1, 0, 0, 0, 1, 0, 0, 0, 0])).toBeNull();
  });

  it('places layer points in world space with a normal', () => {
    const world = { x: 0.5, y: 0.5, z: 0.25, scale: 1, rotation: 0, rotateX: 0, rotateY: 0 };
    const p = layerPointWorld(world, ASPECT, W, H, 0, 0);
    expect(p.x).toBeCloseTo(0, 6);
    expect(p.y).toBeCloseTo(0, 6);
    expect(p.z).toBeCloseTo(0.25, 6);
    expect(p.nz).toBeCloseTo(1, 6);
    const tilted = layerPointWorld({ ...world, rotateY: 90 }, ASPECT, W, H, 0, 0);
    expect(tilted.nx).toBeCloseTo(1, 6);
    expect(tilted.nz).toBeCloseTo(0, 6);
  });
});

describe('depth of field and lights', () => {
  it('keeps the focus plane sharp and blurs with distance', () => {
    const cam = camera({ focus: 1, aperture: 1 });
    expect(dofBlurPx(1, cam, H)).toBe(0);
    expect(dofBlurPx(2, cam, H)).toBeCloseTo(0.09 * 1 * 1 / 2 * H, 6);
    expect(dofBlurPx(0.5, cam, H)).toBeCloseTo(0.09 * 1 * 0.5 / 0.5 * H, 6);
    expect(dofBlurPx(2, camera({ aperture: 0 }), H)).toBe(0);
    expect(dofBlurPx(0.2, cam, H)).toBeCloseTo(H * 0.12, 6);
    expect(dofBlurPx(8, cam, H)).toBeCloseTo((0.09 * 7) / 8 * H, 6);
    expect(dofBlurPx(2, camera({ focus: 1, aperture: 0.5 }), H)).toBeCloseTo(dofBlurPx(2, cam, H) / 2, 6);
  });

  it('leaves the picture unshaded with no lights', () => {
    expect(lightShade({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }, [], ASPECT)).toEqual({ r: 1, g: 1, b: 1 });
  });

  it('adds diffuse light from the lit side and keeps ambient on the far side', () => {
    const point = { x: 0, y: 0, z: 0 };
    const normal = { x: 0, y: 0, z: 1 };
    const front = lightShade(point, normal, [whiteLight({ z: 1, radius: 4 })], ASPECT);
    expect(front.r).toBeGreaterThan(1);
    expect(front.r).toBeCloseTo(0.8 + 1 / (1 + (1 / 4) ** 2), 6);
    expect(front.g).toBeCloseTo(front.r, 6);
    const behind = lightShade(point, normal, [whiteLight({ z: -1 })], ASPECT);
    expect(behind).toEqual({ r: 0.8, g: 0.8, b: 0.8 });
    const red = lightShade(point, normal, [whiteLight({ z: 1, radius: 4, color: '#FF0000' })], ASPECT);
    expect(red.r).toBeGreaterThan(1);
    expect(red.g).toBeCloseTo(0.8, 6);
    expect(red.b).toBeCloseTo(0.8, 6);
  });

  it('falls off with distance and clamps at 2.5', () => {
    const point = { x: 0, y: 0, z: 0 };
    const normal = { x: 0, y: 0, z: 1 };
    const near = lightShade(point, normal, [whiteLight({ z: 0.5, radius: 1 })], ASPECT);
    const far = lightShade(point, normal, [whiteLight({ z: 2, radius: 1 })], ASPECT);
    expect(near.r).toBeGreaterThan(far.r);
    const stacked = lightShade(point, normal, [whiteLight({ z: 0.01, intensity: 2, radius: 8 }), whiteLight({ id: 'l2', z: 0.01, intensity: 2, radius: 8 })], ASPECT);
    expect(stacked.r).toBe(2.5);
  });
});

describe('scene activation', () => {
  it('stays flat while the camera is off, even with depth, tilt or lights', () => {
    const plain = parseProject(clipDoc());
    expect(scene3dActive(plain)).toBe(false);
    expect(clipNeeds3d(plain.tracks[0]!.clips[0]!, plain)).toBe(false);
    const off = parseProject(clipDoc({ z: 0.4, rotateY: 20, keyframes: { z: [{ at: 0, value: 0.2 }] } }));
    expect(scene3dActive(off)).toBe(false);
    expect(clipNeeds3d(off.tracks[0]!.clips[0]!, off)).toBe(false);
    expect(scene3dActive(parseProject(baseDoc({ camera: { x: 0.4 }, lights: [whiteLight()] })))).toBe(false);
  });

  it('is inactive for a camera that is on but still at its default framing', () => {
    const idle = parseProject(baseDoc({ camera: { enabled: true }, tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_1', start: 0, duration: 4, in: 0 }] }] }));
    expect(scene3dActive(idle)).toBe(false);
    expect(clipNeeds3d(idle.tracks[0]!.clips[0]!, idle)).toBe(false);
  });

  it('is active for any 2.5D feature once the camera is on', () => {
    expect(scene3dActive(parseProject(baseDoc({ camera: { enabled: true, x: 0.4 } })))).toBe(true);
    expect(scene3dActive(parseProject(baseDoc({ camera: { enabled: true, aperture: 0.3 } })))).toBe(true);
    expect(scene3dActive(parseProject(baseDoc({ camera: { enabled: true, keys: [{ at: 0, x: 0.2 }] } })))).toBe(true);
    expect(scene3dActive(parseProject(baseDoc({ camera: { enabled: true }, lights: [whiteLight()] })))).toBe(true);
    const deep = parseProject(clipDoc({ z: 0.4 }, { camera: { enabled: true } }));
    expect(scene3dActive(deep)).toBe(true);
    expect(clipNeeds3d(deep.tracks[0]!.clips[0]!, deep)).toBe(true);
    const tilted = parseProject(clipDoc({ rotateY: 20 }, { camera: { enabled: true } }));
    expect(scene3dActive(tilted)).toBe(true);
    const keyed = parseProject(clipDoc({ keyframes: { z: [{ at: 0, value: 0.2 }] } }, { camera: { enabled: true } }));
    expect(scene3dActive(keyed)).toBe(true);
  });

  it('needs every picture clip warped when the camera moves or lights are on', () => {
    const moved = parseProject(baseDoc({ camera: { enabled: true, x: 0.4 }, tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_1', start: 0, duration: 4, in: 0 }] }] }));
    expect(clipNeeds3d(moved.tracks[0]!.clips[0]!, moved)).toBe(true);
    const lit = parseProject(baseDoc({ camera: { enabled: true }, lights: [whiteLight()], tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_1', start: 0, duration: 4, in: 0 }] }] }));
    expect(clipNeeds3d(lit.tracks[0]!.clips[0]!, lit)).toBe(true);
  });

  it('leaves composition clips flat on the outer timeline unless they carry their own depth', () => {
    const comp = { id: 'cmp_1', name: 'Comp', tracks: [] };
    const flatComp = parseProject(baseDoc({ camera: { enabled: true, x: 0.4 }, compositions: [comp], tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_a', compId: 'cmp_1', start: 0, duration: 4, in: 0 }] }] }));
    expect(clipNeeds3d(flatComp.tracks[0]!.clips[0]!, flatComp)).toBe(false);
    const deepComp = parseProject(baseDoc({ camera: { enabled: true }, compositions: [comp], tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_a', compId: 'cmp_1', start: 0, duration: 4, in: 0, z: 0.3 }] }] }));
    expect(clipNeeds3d(deepComp.tracks[0]!.clips[0]!, deepComp)).toBe(true);
  });
});
