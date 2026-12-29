import {
  CAMERA_DEFAULTS,
  CameraKeySchema,
  CameraSchema,
  LIGHTS_MAX,
  LightSchema,
  LightsSchema,
  XuemintError,
  newId,
  type Camera,
  type Light,
  type Project,
} from '@xuemint/schema';
import { z } from 'zod';
import { defineOp } from './registry.js';

const COLOR = /^#[0-9A-Fa-f]{6}$/;

export const cameraSetArgs = z
  .object({
    enabled: z.boolean().optional().describe('Turn the virtual 2.5D camera on (true) or off (false).'),
    x: z.number().finite().min(0).max(1).optional().describe('Where the camera looks across the canvas, 0 to 1 (0.5 is centre).'),
    y: z.number().finite().min(0).max(1).optional().describe('Where the camera looks down the canvas, 0 to 1 (0.5 is centre).'),
    z: z.number().finite().min(0.2).max(4).optional().describe('Distance from the canvas plane in canvas heights; 1 is the default framing, smaller moves closer.'),
    rotateX: z.number().finite().min(-90).max(90).optional().describe('Pitch in degrees: positive tilts the view up.'),
    rotateY: z.number().finite().min(-90).max(90).optional().describe('Yaw in degrees: positive turns the view right.'),
    rotateZ: z.number().finite().min(-180).max(180).optional().describe('Roll in degrees.'),
    fov: z.number().finite().min(10).max(120).optional().describe('Vertical field of view in degrees; 53.13 is a focal length of one canvas height.'),
    focus: z.number().finite().min(0.1).max(8).optional().describe('Distance in front of the camera that stays sharp, in canvas heights.'),
    aperture: z.number().finite().min(0).max(1).optional().describe('Depth-of-field strength: 0 keeps every depth sharp, 1 blurs far and near layers strongly.'),
    projection: z
      .enum(['perspective', 'orthographic'])
      .optional()
      .describe('Projection: perspective (default) shrinks distant layers; orthographic keeps parallel lines parallel (Front/Top/Left/Right views).'),
    renderer: z
      .enum(['raster', 'pathtrace'])
      .optional()
      .describe('3D renderer: raster (default) warps each layer in turn; pathtrace traces camera rays through the 3D scene for stills.'),
    pathSamples: z.number().int().min(1).max(64).optional().describe('Path-tracing samples per pixel when renderer is pathtrace (default 8).'),
    keys: z
      .array(CameraKeySchema)
      .max(24)
      .nullable()
      .optional()
      .describe('Replace the camera move keys: [{at, x?, y?, z?, rotateX?, rotateY?, rotateZ?, focus?, aperture?, ease?}]. Each key overrides the fields it names; null or [] clears the moves.'),
    reset: z.boolean().optional().describe('Reset every camera field to its default before applying the other fields.'),
  })
  .strict()
  .refine((args) => Object.values(args).some((value) => value !== undefined), { message: 'pass at least one camera field' });

export type CameraSetArgs = z.infer<typeof cameraSetArgs>;

export const cameraSet = defineOp<CameraSetArgs>({
  name: 'camera.set',
  description:
    'Set the virtual 2.5D camera: enabled, position (x, y, z in canvas heights), tilt (rotateX, rotateY, rotateZ), field of view, focus distance and aperture for depth of field, and keyframed camera moves (keys). Layers with z or rotateX/rotateY are projected through the camera; with the camera off they keep their flat 2D placement.',
  schema: cameraSetArgs,
  readOnly: false,
  destructive: false,
  expose: false,
  apply(project, args) {
    const base: Camera = args.reset ? { ...CAMERA_DEFAULTS, keys: [] } : project.camera;
    const merged: Camera = {
      ...base,
      enabled: args.enabled ?? base.enabled,
      x: args.x ?? base.x,
      y: args.y ?? base.y,
      z: args.z ?? base.z,
      rotateX: args.rotateX ?? base.rotateX,
      rotateY: args.rotateY ?? base.rotateY,
      rotateZ: args.rotateZ ?? base.rotateZ,
      fov: args.fov ?? base.fov,
      focus: args.focus ?? base.focus,
      aperture: args.aperture ?? base.aperture,
      projection: args.projection ?? base.projection,
      renderer: args.renderer ?? base.renderer,
      pathSamples: args.pathSamples ?? base.pathSamples,
      keys: args.keys === undefined ? base.keys : (args.keys ?? []),
    };
    const parsed = CameraSchema.safeParse(merged);
    if (!parsed.success) {
      throw new XuemintError('INVALID_ARGS', `Invalid camera: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`, {
        issues: parsed.error.issues,
      });
    }
    return { ...project, camera: parsed.data };
  },
});

export const lightAddArgs = z
  .object({
    id: z.string().min(1).max(40).optional().describe('Light id; generated when omitted.'),
    x: z.number().finite().min(0).max(1).describe('Light position across the canvas, 0 to 1.'),
    y: z.number().finite().min(0).max(1).describe('Light position down the canvas, 0 to 1.'),
    z: z.number().finite().min(-4).max(4).optional().describe('Light height toward the viewer in canvas heights; positive is in front of the canvas (default 1).'),
    color: z.string().regex(COLOR).optional().describe("Light colour as '#rrggbb' (default white)."),
    intensity: z.number().finite().min(0).max(2).optional().describe('Light strength; 1 adds a full white light at the lit point (default 1).'),
    radius: z.number().finite().min(0.1).max(8).optional().describe('Falloff radius in canvas heights (default 2).'),
    shadows: z.boolean().optional().describe('Cast ray-traced shadows: other 3D layers block this light (default false).'),
  })
  .strict();

export type LightAddArgs = z.infer<typeof lightAddArgs>;

export const lightAdd = defineOp<LightAddArgs>({
  name: 'light.add',
  description:
    'Add a point light that shades 3D layers (clips with z or rotateX/rotateY): x/y are canvas fractions, z is height toward the viewer in canvas heights, color is #rrggbb, intensity 0..2 and radius is the falloff distance. Up to 4 lights; the lit side of a layer brightens and the far side keeps ambient light.',
  schema: lightAddArgs,
  readOnly: false,
  destructive: false,
  expose: false,
  apply(project, args) {
    if (project.lights.length >= LIGHTS_MAX) {
      throw new XuemintError('INVALID_ARGS', `This project already holds the maximum of ${LIGHTS_MAX} lights.`, { lights: project.lights.length });
    }
    const id = args.id ?? newId('lit');
    if (project.lights.some((light) => light.id === id)) {
      throw new XuemintError('INVALID_ARGS', `Light id ${id} is already used in this project.`, { lightId: id });
    }
    const light: Light = {
      id,
      x: args.x,
      y: args.y,
      z: args.z ?? 1,
      color: args.color ?? '#FFFFFF',
      intensity: args.intensity ?? 1,
      radius: args.radius ?? 2,
      shadows: args.shadows ?? false,
    };
    const parsed = LightsSchema.safeParse([...project.lights, light]);
    if (!parsed.success) {
      throw new XuemintError('INVALID_ARGS', `Invalid light: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`, {
        issues: parsed.error.issues,
      });
    }
    return { ...project, lights: parsed.data };
  },
});

export const lightUpdateArgs = z
  .object({
    lightId: z.string().min(1).describe('The light to change.'),
    x: z.number().finite().min(0).max(1).optional(),
    y: z.number().finite().min(0).max(1).optional(),
    z: z.number().finite().min(-4).max(4).optional(),
    color: z.string().regex(COLOR).optional(),
    intensity: z.number().finite().min(0).max(2).optional(),
    radius: z.number().finite().min(0.1).max(8).optional(),
    shadows: z.boolean().optional(),
  })
  .strict()
  .refine((args) => Object.entries(args).some(([key, value]) => key !== 'lightId' && value !== undefined), {
    message: 'pass at least one field to update',
  });

export type LightUpdateArgs = z.infer<typeof lightUpdateArgs>;

export const lightUpdate = defineOp<LightUpdateArgs>({
  name: 'light.update',
  description: 'Move, recolour, brighten or soften one of the project lights.',
  schema: lightUpdateArgs,
  readOnly: false,
  destructive: false,
  expose: false,
  apply(project, args) {
    const existing = project.lights.find((light) => light.id === args.lightId);
    if (existing === undefined) {
      throw new XuemintError('LIGHT_NOT_FOUND', `No light ${args.lightId} in this project.`, { lightId: args.lightId });
    }
    const updated: Light = {
      ...existing,
      x: args.x ?? existing.x,
      y: args.y ?? existing.y,
      z: args.z ?? existing.z,
      color: args.color ?? existing.color,
      intensity: args.intensity ?? existing.intensity,
      radius: args.radius ?? existing.radius,
      shadows: args.shadows ?? existing.shadows,
    };
    const parsed = LightSchema.safeParse(updated);
    if (!parsed.success) {
      throw new XuemintError('INVALID_ARGS', `Invalid light: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`, {
        issues: parsed.error.issues,
      });
    }
    return { ...project, lights: project.lights.map((light) => (light.id === updated.id ? parsed.data : light)) };
  },
});

export const lightRemoveArgs = z.object({ lightId: z.string().min(1).describe('The light to remove.') }).strict();

export type LightRemoveArgs = z.infer<typeof lightRemoveArgs>;

export const lightRemove = defineOp<LightRemoveArgs>({
  name: 'light.remove',
  description: 'Remove one of the project lights; the layers keep their placement.',
  schema: lightRemoveArgs,
  readOnly: false,
  destructive: false,
  expose: false,
  apply(project, args) {
    if (!project.lights.some((light) => light.id === args.lightId)) {
      throw new XuemintError('LIGHT_NOT_FOUND', `No light ${args.lightId} in this project.`, { lightId: args.lightId });
    }
    return { ...project, lights: project.lights.filter((light) => light.id !== args.lightId) };
  },
});

export function replaceCamera(project: Project, camera: Camera): Project {
  return { ...project, camera };
}
