import { describe, expect, it } from 'vitest';
import { DEFAULT_FOV, parseProject } from '@xuemint/schema';
import { blenderCameraAt, blenderCameraPose, exportBlenderCamera } from '../src/blender.js';

function projectWith(overrides: Record<string, unknown> = {}) {
  return parseProject({
    schemaVersion: 1,
    id: 'prj_blender1',
    name: 'Blender',
    width: 1920,
    height: 1080,
    fps: 30,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [],
    compositions: [],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [{ id: 'clp_1', assetId: null, start: 0, duration: 4, in: 0, speed: 1, volume: 1, text: { value: 'Hi' } }],
      },
    ],
    ...overrides,
  });
}

describe('BM4 interop: Blender camera export', () => {
  it('maps the default camera to a Blender camera one canvas height in front of the canvas', () => {
    const project = projectWith();
    const pose = blenderCameraPose(
      { x: 0.5, y: 0.5, z: 1, rotateX: 0, rotateY: 0, rotateZ: 0, fov: DEFAULT_FOV, focus: 1, aperture: 0, projection: 'perspective' },
      16 / 9,
    );
    expect(pose.location[0]).toBeCloseTo(0, 6);
    expect(pose.location[1]).toBeCloseTo(0, 6);
    expect(pose.location[2]).toBeCloseTo(1, 6);
    expect(pose.rotation[0]).toBeCloseTo(0, 6);
    expect(pose.rotation[1]).toBeCloseTo(0, 6);
    expect(pose.rotation[2]).toBeCloseTo(0, 6);
    expect(pose.lens).toBeCloseTo(24, 1);
    expect(pose.orthoScale).toBeNull();
    expect(blenderCameraAt(project, 0).lens).toBeCloseTo(24, 1);
  });

  it('conjugates pitch, yaw and roll into Blender Euler angles', () => {
    const aspect = 16 / 9;
    const base = { x: 0.5, y: 0.5, z: 1, rotateX: 0, rotateY: 0, rotateZ: 0, fov: DEFAULT_FOV, focus: 1, aperture: 0, projection: 'perspective' as const };
    const pitch = blenderCameraPose({ ...base, rotateX: 30 }, aspect);
    expect((pitch.rotation[0] * 180) / Math.PI).toBeCloseTo(-30, 4);
    const yaw = blenderCameraPose({ ...base, rotateY: 20 }, aspect);
    expect((yaw.rotation[1] * 180) / Math.PI).toBeCloseTo(20, 4);
    const roll = blenderCameraPose({ ...base, rotateZ: 45 }, aspect);
    expect((roll.rotation[2] * 180) / Math.PI).toBeCloseTo(-45, 4);
    const moved = blenderCameraPose({ ...base, x: 0.75, y: 0.25, z: 2 }, aspect);
    expect(moved.location[0]).toBeCloseTo(0.25 * aspect, 6);
    expect(moved.location[1]).toBeCloseTo(0.25, 6);
    expect(moved.location[2]).toBeCloseTo(2, 6);
  });

  it('writes a Blender Python script with scene settings, lens and keyframes', () => {
    const project = projectWith({
      camera: {
        enabled: true,
        x: 0.5,
        y: 0.5,
        z: 1,
        rotateX: 0,
        rotateY: 0,
        rotateZ: 0,
        fov: DEFAULT_FOV,
        focus: 1,
        aperture: 0,
        projection: 'perspective',
        keys: [
          { at: 0, x: 0.5, z: 1 },
          { at: 2, x: 0.75, z: 2, rotateY: 15 },
        ],
      },
      lights: [{ id: 'key', x: 0.25, y: 0.25, z: 1.5, color: '#FFCC00', intensity: 0.8, radius: 0.5 }],
    });
    const script = exportBlenderCamera(project, { includeLights: true });
    expect(script).toContain('scene.render.resolution_x = 1920');
    expect(script).toContain('scene.render.resolution_y = 1080');
    expect(script).toContain('scene.render.fps = 30');
    expect(script).toContain('scene.frame_end = 120');
    expect(script).toContain('cam_data.sensor_fit = \'VERTICAL\'');
    expect(script).toContain('cam_data.lens = 24');
    expect(script).toContain('cam_obj.rotation_mode = \'XYZ\'');
    expect(script).toContain('key(1, (0, 0, 1), (0, 0.261799, 0), 24, None)');
    expect(script).toContain('key(61, (');
    expect(script).toContain('key(121, (');
    expect(script).toContain('bpy.data.lights.new("XuemintLight_key", type=\'POINT\')');
    expect(script).toContain('light_obj.location = (-0.444444, 0.25, 1.5)');
    expect(script).not.toContain('Co-authored-by');
  });

  it('exports an orthographic camera with ortho_scale from the zoom', () => {
    const project = projectWith({
      camera: { enabled: true, x: 0.5, y: 0.5, z: 2, rotateX: 0, rotateY: 0, rotateZ: 0, fov: DEFAULT_FOV, focus: 1, aperture: 0, projection: 'orthographic', keys: [] },
    });
    const script = exportBlenderCamera(project);
    expect(script).toContain('cam_data.type = "ORTHO"');
    expect(script).toContain('cam_data.ortho_scale = 2');
    expect(script).toContain('key(1, (0, 0, 2), (0, 0, 0), 24, 2)');
  });
});
