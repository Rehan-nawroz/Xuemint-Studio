import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CAMERA_VIEWS, cameraView, type CameraView } from '@xuemint/schema';
import { UsageError, number, value } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

const CAMERA_FLAGS = ['x', 'y', 'z', 'rotate-x', 'rotate-y', 'rotate-z', 'fov', 'focus', 'aperture'] as const;
const LIGHT_FLAGS = ['x', 'y', 'z', 'intensity', 'radius'] as const;

function field(name: string): string {
  return name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

/** Camera move keys arrive as inline JSON or a JSON file; `null` or `[]` clears them. */
function keysArg(context: CommandContext): unknown {
  const { parsed, io } = context;
  const inline = value(parsed, 'keys');
  const file = value(parsed, 'keys-file');
  if (inline !== undefined && file !== undefined) {
    throw new UsageError('pass either --keys or --keys-file, not both');
  }
  if (inline === undefined && file === undefined) return undefined;
  let text = inline;
  if (file !== undefined) {
    try {
      text = readFileSync(resolve(io.cwd, file), 'utf8');
    } catch {
      throw new UsageError(`cannot read keys file "${file}"`);
    }
  }
  try {
    return JSON.parse(text!) as unknown;
  } catch {
    throw new UsageError('--keys must be JSON, for example \'[{"at":0,"x":0.2},{"at":2,"x":0.8}]\' or null');
  }
}

/** `camera` sets the 2.5D camera, shows it, or manages its point lights. */
export async function cameraCommand(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed } = context;
  const action = parsed.positionals[1];
  if (action === 'show') {
    const project = store.read();
    const cam = project.camera;
    const lines = [
      `camera: ${cam.enabled ? 'on' : 'off'} at ${cam.x},${cam.y},${cam.z} tilt ${cam.rotateX}/${cam.rotateY}/${cam.rotateZ} fov ${Number(cam.fov.toFixed(2))} focus ${cam.focus} aperture ${cam.aperture}${cam.keys.length > 0 ? ` keys ${cam.keys.length}` : ''} projection ${cam.projection} renderer ${cam.renderer}${cam.renderer === 'pathtrace' ? ` samples ${cam.pathSamples}` : ''}`,
      ...project.lights.map(
        (light) => `light ${light.id}: ${light.x},${light.y},${light.z} ${light.color} intensity ${light.intensity} radius ${light.radius}${light.shadows ? ' shadows' : ''}`,
      ),
    ];
    if (project.lights.length === 0) lines.push('lights: (none)');
    return { project, note: '', raw: lines.join('\n') };
  }
  if (action === 'light') {
    const sub = parsed.positionals[2];
    if (sub === 'add') {
      const args: Record<string, unknown> = { x: number(parsed, 'x'), y: number(parsed, 'y') };
      for (const name of ['z', 'intensity', 'radius'] as const) {
        if (value(parsed, name) !== undefined) args[name] = number(parsed, name);
      }
      const color = value(parsed, 'color');
      if (color !== undefined) args.color = color;
      if (parsed.switches.has('shadows')) args.shadows = true;
      const id = value(parsed, 'id');
      if (id !== undefined) args.id = id;
      const before = new Set(store.read().lights.map((light) => light.id));
      const result = await store.apply({ author, ops: [{ op: 'light.add', args }] });
      const created = result.project.lights.find((light) => !before.has(light.id));
      return { project: result.project, note: `Added light ${created?.id ?? ''}.` };
    }
    if (sub === 'update') {
      const lightId = parsed.positionals[3];
      if (lightId === undefined) {
        throw new UsageError(
          'camera light update needs a light id: camera <dir> light update <lightId> [--x 0.5] [--y 0.5] [--z 1] [--color #ffffff] [--intensity 1] [--radius 2]',
        );
      }
      const args: Record<string, unknown> = { lightId };
      for (const name of LIGHT_FLAGS) {
        if (value(parsed, name) !== undefined) args[name] = number(parsed, name);
      }
      const color = value(parsed, 'color');
      if (color !== undefined) args.color = color;
      if (parsed.switches.has('shadows')) args.shadows = true;
      else if (parsed.switches.has('no-shadows')) args.shadows = false;
      if (Object.keys(args).length === 1) {
        throw new UsageError('camera light update needs one of --x, --y, --z, --color, --intensity, --radius, --shadows or --no-shadows');
      }
      const result = await store.apply({ author, ops: [{ op: 'light.update', args }] });
      return { project: result.project, note: `Updated light ${lightId}.` };
    }
    if (sub === 'rm') {
      const lightId = parsed.positionals[3];
      if (lightId === undefined) throw new UsageError('camera light rm needs a light id: camera <dir> light rm <lightId>');
      const result = await store.apply({ author, ops: [{ op: 'light.remove', args: { lightId } }] });
      return { project: result.project, note: `Removed light ${lightId}.` };
    }
    throw new UsageError(
      'camera light needs add --x 0.5 --y 0.5 [--z 1] [--color #ffffff] [--intensity 1] [--radius 2] [--id <id>], update <lightId> [flags] or rm <lightId>',
    );
  }
  if (action === 'view') {
    const viewRaw = value(parsed, 'view') ?? 'front';
    if (!(CAMERA_VIEWS as readonly string[]).includes(viewRaw)) {
      throw new UsageError(`--view must be one of ${CAMERA_VIEWS.join(', ')}`);
    }
    const project = store.read();
    const next = cameraView(viewRaw as CameraView, project.camera);
    const result = await store.apply({
      author,
      ops: [
        {
          op: 'camera.set',
          args: {
            enabled: true,
            projection: next.projection,
            rotateX: next.rotateX,
            rotateY: next.rotateY,
            rotateZ: next.rotateZ,
            keys: next.keys,
          },
        },
      ],
    });
    return { project: result.project, note: `Camera set to the ${viewRaw} view (${next.projection}).` };
  }
  const args: Record<string, unknown> = {};
  if (parsed.switches.has('enabled')) args.enabled = true;
  else if (parsed.switches.has('disabled')) args.enabled = false;
  for (const name of CAMERA_FLAGS) {
    if (value(parsed, name) !== undefined) args[field(name)] = number(parsed, name);
  }
  const projection = value(parsed, 'projection');
  if (projection !== undefined) {
    if (projection !== 'perspective' && projection !== 'orthographic') {
      throw new UsageError('--projection must be perspective or orthographic');
    }
    args.projection = projection;
  }
  const renderer = value(parsed, 'renderer');
  if (renderer !== undefined) {
    if (renderer !== 'raster' && renderer !== 'pathtrace') throw new UsageError('--renderer must be raster or pathtrace');
    args.renderer = renderer;
  }
  if (value(parsed, 'path-samples') !== undefined) args.pathSamples = number(parsed, 'path-samples');
  const keys = keysArg(context);
  if (keys !== undefined) args.keys = keys;
  if (parsed.switches.has('reset')) args.reset = true;
  if (Object.keys(args).length === 0) {
    throw new UsageError(
      'camera needs --enabled|--disabled, --x, --y, --z, --rotate-x, --rotate-y, --rotate-z, --fov, --focus, --aperture, --projection perspective|orthographic, --renderer raster|pathtrace, --path-samples, --keys, --keys-file, --reset, show, view --view front|top|left|right|custom, or light add|update|rm',
    );
  }
  const result = await store.apply({ author, ops: [{ op: 'camera.set', args }] });
  return { project: result.project, note: 'Updated the camera.' };
}
