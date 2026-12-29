import { cameraAt, durationOf, focalLength, type Camera, type CameraState, type Project } from '@xuemint/schema';

/* ------------------------------------------------------------------ Blender camera export (BM4) */

export type BlenderCameraOptions = {
  /** Name of the camera object created in Blender. */
  name?: string;
  /** Also create a point light for each project light. */
  includeLights?: boolean;
};

export type BlenderCameraPose = {
  location: [number, number, number];
  rotation: [number, number, number];
  lens: number;
  orthoScale: number | null;
};

type Mat3 = [number, number, number, number, number, number, number, number, number];

function rot3X(deg: number): Mat3 {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return [1, 0, 0, 0, c, -s, 0, s, c];
}

function rot3Y(deg: number): Mat3 {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return [c, 0, s, 0, 1, 0, -s, 0, c];
}

function rot3Z(deg: number): Mat3 {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return [c, -s, 0, s, c, 0, 0, 0, 1];
}

function mul3(a: Mat3, b: Mat3): Mat3 {
  const out = new Array<number>(9).fill(0);
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      out[row * 3 + col] = a[row * 3]! * b[col]! + a[row * 3 + 1]! * b[3 + col]! + a[row * 3 + 2]! * b[6 + col]!;
    }
  }
  return out as Mat3;
}

/** Blender 'XYZ' Euler angles (radians) for a rotation matrix R = Rz * Ry * Rx. */
function eulerXyz(m: Mat3): [number, number, number] {
  const sy = -m[6]!;
  const clamped = Math.min(1, Math.max(-1, sy));
  const ey = Math.asin(clamped);
  if (Math.abs(clamped) > 0.999999) {
    return [Math.atan2(-m[5]!, m[4]!), ey, 0];
  }
  return [Math.atan2(m[7]!, m[8]!), ey, Math.atan2(m[3]!, m[0]!)];
}

/**
 * Convert a Xuemint camera state to a Blender camera pose. Xuemint's world is x right, y down,
 * z toward the viewer with one unit equal to one canvas height; Blender is Z-up, so y is
 * flipped (Blender Y = -y) and the camera rotation is conjugated by that flip.
 */
export function blenderCameraPose(camera: CameraState, aspect: number): BlenderCameraPose {
  const location: [number, number, number] = [(camera.x - 0.5) * aspect, -(camera.y - 0.5), camera.z];
  const r = mul3(rot3Z(camera.rotateZ), mul3(rot3X(camera.rotateX), rot3Y(camera.rotateY)));
  const flip = [1, -1, 1];
  const b = new Array<number>(9).fill(0);
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      b[row * 3 + col] = flip[row]! * r[row * 3 + col]! * flip[col]!;
    }
  }
  const rotation = eulerXyz(b as Mat3);
  const lens = 12 / Math.tan((camera.fov * Math.PI) / 360);
  const orthoScale = camera.projection === 'orthographic' ? camera.z / focalLength(camera.fov) : null;
  return { location, rotation, lens, orthoScale };
}

function num(value: number): string {
  const rounded = Math.round(value * 1e6) / 1e6;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

function tuple(values: [number, number, number]): string {
  return `(${values.map(num).join(', ')})`;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return [r, g, b];
}

/**
 * Export the project's virtual camera as a Blender Python script (`blender --python camera.py`):
 * scene resolution, frame rate and range, a camera object with the lens from the field of view,
 * and location / rotation / lens keyframes for every camera key plus the film start and end.
 */
export function exportBlenderCamera(project: Project, options: BlenderCameraOptions = {}): string {
  const name = options.name ?? 'XuemintCamera';
  const aspect = project.width / project.height;
  const duration = durationOf(project);
  const frames = Math.max(1, Math.round(duration * project.fps));
  const times = new Set<number>([0, duration]);
  for (const key of project.camera.keys) times.add(Math.min(duration, Math.max(0, key.at)));
  const sorted = [...times].sort((a, b) => a - b);
  const base = cameraAt(project.camera, 0);
  const basePose = blenderCameraPose(base, aspect);
  const lines: string[] = [];
  lines.push('# Xuemint Studio Blender camera export');
  lines.push('import bpy');
  lines.push('from mathutils import Euler');
  lines.push('');
  lines.push('scene = bpy.context.scene');
  lines.push(`scene.render.resolution_x = ${project.width}`);
  lines.push(`scene.render.resolution_y = ${project.height}`);
  lines.push('scene.render.resolution_percentage = 100');
  lines.push(`scene.render.fps = ${Math.round(project.fps)}`);
  lines.push(`scene.render.fps_base = ${num(project.fps / Math.max(1, Math.round(project.fps)))}`);
  lines.push('scene.frame_start = 1');
  lines.push(`scene.frame_end = ${frames}`);
  lines.push('');
  lines.push(`cam_data = bpy.data.cameras.new(${JSON.stringify(name)})`);
  lines.push("cam_data.sensor_fit = 'VERTICAL'");
  lines.push('cam_data.sensor_height = 24.0');
  lines.push(`cam_data.lens = ${num(basePose.lens)}`);
  lines.push(`cam_data.type = ${JSON.stringify(base.projection === 'orthographic' ? 'ORTHO' : 'PERSP')}`);
  if (basePose.orthoScale !== null) lines.push(`cam_data.ortho_scale = ${num(basePose.orthoScale)}`);
  lines.push('cam_data.clip_start = 0.01');
  lines.push('cam_data.clip_end = 1000.0');
  lines.push(`cam_obj = bpy.data.objects.new(${JSON.stringify(name)}, cam_data)`);
  lines.push('scene.collection.objects.link(cam_obj)');
  lines.push('scene.camera = cam_obj');
  lines.push("cam_obj.rotation_mode = 'XYZ'");
  lines.push('');
  lines.push('def key(frame, location, rotation, lens, ortho_scale):');
  lines.push('    cam_obj.location = location');
  lines.push("    cam_obj.rotation_euler = Euler(rotation, 'XYZ')");
  lines.push('    cam_obj.keyframe_insert(data_path="location", frame=frame)');
  lines.push('    cam_obj.keyframe_insert(data_path="rotation_euler", frame=frame)');
  lines.push('    cam_data.lens = lens');
  lines.push('    cam_data.keyframe_insert(data_path="lens", frame=frame)');
  lines.push('    if ortho_scale is not None:');
  lines.push('        cam_data.ortho_scale = ortho_scale');
  lines.push('        cam_data.keyframe_insert(data_path="ortho_scale", frame=frame)');
  lines.push('');
  for (const at of sorted) {
    const state = cameraAt(project.camera, at);
    const pose = blenderCameraPose(state, aspect);
    const frame = Math.round(at * project.fps) + 1;
    lines.push(
      `key(${frame}, ${tuple(pose.location)}, ${tuple(pose.rotation)}, ${num(pose.lens)}, ${pose.orthoScale === null ? 'None' : num(pose.orthoScale)})`,
    );
  }
  if (options.includeLights === true && project.lights.length > 0) {
    lines.push('');
    for (const light of project.lights) {
      const [r, g, b] = hexToRgb(light.color);
      const x = (light.x - 0.5) * aspect;
      const y = -(light.y - 0.5);
      const z = light.z;
      lines.push(`light_data = bpy.data.lights.new(${JSON.stringify(`XuemintLight_${light.id}`)}, type='POINT')`);
      lines.push(`light_data.energy = ${num(light.intensity * 1000)}`);
      lines.push(`light_data.color = (${num(r)}, ${num(g)}, ${num(b)})`);
      lines.push(`light_data.shadow_soft_size = ${num(light.radius)}`);
      lines.push(`light_obj = bpy.data.objects.new(${JSON.stringify(`XuemintLight_${light.id}`)}, light_data)`);
      lines.push(`light_obj.location = (${num(x)}, ${num(y)}, ${num(z)})`);
      lines.push('scene.collection.objects.link(light_obj)');
    }
  }
  lines.push('');
  return `${lines.join('\n')}`;
}

/** The camera pose at film time `at` in Blender coordinates, for callers that place objects. */
export function blenderCameraAt(project: Project, at: number): BlenderCameraPose {
  return blenderCameraPose(cameraAt(project.camera, at), project.width / project.height);
}

/** Convenience: the camera state the export starts from (kept for parity with cameraAt). */
export function blenderCameraBase(camera: Camera, aspect: number): BlenderCameraPose {
  return blenderCameraPose(cameraAt(camera, 0), aspect);
}
