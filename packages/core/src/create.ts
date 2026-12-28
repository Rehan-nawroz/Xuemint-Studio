import { access, mkdir, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { COLOR_DEFAULTS, ColorSettingsSchema, XuemintError, SCHEMA_VERSION, newId, parseProject, serializeProject, type ColorSettingsUpdate, type Project } from '@xuemint/schema';

/* The same background the store gives an empty film, so a new project and an empty one agree. Black keeps the tail after the last picture clip and any gap black, like the reference edit. */
export const DEFAULT_BACKGROUND = '#000000';

export type CreateProjectOptions = {
  /** Display name; defaults to the directory's own name. */
  name?: string;
  /** Canvas width in pixels; defaults to 1920. */
  width?: number;
  /** Canvas height in pixels; defaults to 1080. */
  height?: number;
  /** Frame rate; defaults to 30. */
  fps?: number;
  /** Canvas colour behind every clip; defaults to #000000 (black). */
  background?: string;
  /** True when the canvas has no background colour (transparent stills and alpha renders); defaults to false. */
  transparentBackground?: boolean;
  /** True when stills and renders read proxy media; defaults to false. */
  proxies?: boolean;
  /** Managed colour settings (working space, output space, float, HDR metadata); defaults to the neutral sRGB pipeline. */
  color?: ColorSettingsUpdate;
  /** Start with one empty video and one empty audio track, as the Studio's new-project route does. */
  starterTracks?: boolean;
};

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Write the first project document into a directory, before revision 0 exists. The name, canvas,
 * frame rate and background have to be in place before anything opens the store. Refuses to
 * overwrite a directory that already holds a project.
 */
export async function createProjectAt(dir: string, options: CreateProjectOptions = {}): Promise<Project> {
  const root = resolve(dir);
  const path = join(root, 'project.json');
  if (await exists(path)) {
    throw new XuemintError('INVALID_ARGS', `${dir} already holds a project.json; open it instead of creating one.`, {
      path,
    });
  }
  const name = (options.name ?? basename(root)).trim();
  if (name === '' || name.length > 100) {
    throw new XuemintError('INVALID_ARGS', 'A project name needs 1 to 100 characters.', { name: options.name ?? '' });
  }
  const project = parseProject({
    schemaVersion: SCHEMA_VERSION,
    id: newId('prj'),
    name,
    width: options.width ?? 1920,
    height: options.height ?? 1080,
    fps: options.fps ?? 30,
    background: options.background ?? DEFAULT_BACKGROUND,
    transparentBackground: options.transparentBackground ?? false,
    proxies: options.proxies ?? false,
    color: ColorSettingsSchema.parse({ ...COLOR_DEFAULTS, ...options.color, hdr: { ...COLOR_DEFAULTS.hdr, ...(options.color?.hdr ?? {}) } }),
    tracks:
      options.starterTracks === true
        ? [
            { id: newId('trk'), kind: 'video', clips: [] },
            { id: newId('trk'), kind: 'audio', clips: [] },
          ]
        : [],
    assets: [],
    revision: 0,
    updatedAt: new Date().toISOString(),
  });
  await mkdir(root, { recursive: true });
  await writeFile(path, serializeProject(project), 'utf8');
  return project;
}
