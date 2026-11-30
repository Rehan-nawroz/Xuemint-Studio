import { access, mkdir, readFile, readdir, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { basename, join, resolve, sep } from 'node:path';
import {
  MintditError,
  SCHEMA_VERSION,
  durationOf,
  newId,
  parseProject,
  serializeProject,
  type Project,
  type ProjectSummary,
} from '@mintdit/schema';
import { exportStill } from '@mintdit/render';
import { z } from 'zod';

/* The same background the store and the CLI give an empty film. */
export const BACKGROUND = '#0F1F1B';

const CREATE_BODY = z
  .object({
    name: z.string().trim().min(1).max(100),
    width: z.number().int().positive().max(16384),
    height: z.number().int().positive().max(16384),
    fps: z.number().finite().positive().max(240),
  })
  .strict();

export async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

export async function fileExists(path: string): Promise<boolean> {
  try {
    await readFile(path);
    return true;
  } catch {
    return false;
  }
}

/** A project directory is one name under the root: no separators, no dotfiles, no escapes. */
export function projectDirPath(root: string, dir: string): string {
  if (
    dir === '' ||
    dir === '.' ||
    dir === '..' ||
    dir.startsWith('.') ||
    dir.includes('/') ||
    dir.includes('\\') ||
    basename(dir) !== dir
  ) {
    throw new MintditError('PROJECT_NOT_FOUND', `"${dir}" is not a project directory name.`, { dir });
  }
  const base = resolve(root);
  const path = resolve(base, dir);
  if (!path.startsWith(`${base}${sep}`)) {
    throw new MintditError('PROJECT_NOT_FOUND', `"${dir}" is outside the Studio root.`, { dir });
  }
  return path;
}

export async function readProjectDocument(dirPath: string): Promise<Project> {
  const path = join(dirPath, 'project.json');
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new MintditError('PROJECT_NOT_FOUND', `There is no project at ${dirPath}.`, { dir: dirPath });
    }
    throw error;
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new MintditError('INVALID_PROJECT', `${path} is not valid JSON: ${(error as Error).message}`, { path });
  }
  return parseProject(value);
}

export function summaryOf(project: Project, dir: string, hasCover: boolean): ProjectSummary {
  return {
    id: project.id,
    dir,
    name: project.name,
    revision: project.revision,
    duration: durationOf(project),
    tracks: project.tracks.length,
    clips: project.tracks.reduce((count, track) => count + track.clips.length, 0),
    updatedAt: project.updatedAt,
    hasCover,
  };
}

export async function coverExists(dirPath: string): Promise<boolean> {
  try {
    const files = await readdir(join(dirPath, '.mintdit'));
    return files.some((file) => /^cover-.+\.jpg$/.test(file));
  } catch {
    return false;
  }
}

/* A folder that cannot move yet stays out of the library until the move succeeds. */
const TRASH_PENDING = 'trash-pending';

export function trashPendingPath(dirPath: string): string {
  return join(dirPath, '.mintdit', TRASH_PENDING);
}

export async function isTrashPending(dirPath: string): Promise<boolean> {
  return pathExists(trashPendingPath(dirPath));
}

export async function markTrashPending(dirPath: string): Promise<void> {
  await mkdir(join(dirPath, '.mintdit'), { recursive: true });
  await writeFile(trashPendingPath(dirPath), new Date().toISOString(), 'utf8');
}

export async function clearTrashPending(dirPath: string): Promise<void> {
  await unlink(trashPendingPath(dirPath)).catch(() => undefined);
}

/** Every directory under the root that holds a project.json, newest edit first. */
export async function listProjects(root: string): Promise<ProjectSummary[]> {
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const summaries: ProjectSummary[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const dirPath = join(root, entry.name);
    if (await isTrashPending(dirPath)) continue;
    try {
      const project = await readProjectDocument(dirPath);
      summaries.push(summaryOf(project, entry.name, await coverExists(dirPath)));
    } catch {
      // A directory that is not a project is not an error on a page that lists projects.
    }
  }
  return summaries.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

export function slugify(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug === '' ? 'project' : slug;
}

/* A second film with the same name gets a suffix; nothing already on disk is overwritten. */
async function uniqueDir(root: string, base: string): Promise<string> {
  for (let index = 1; ; index += 1) {
    const candidate = index === 1 ? base : `${base}-${index}`;
    if (!(await fileExists(join(root, candidate, 'project.json')))) return candidate;
  }
}

export async function createProject(root: string, input: unknown): Promise<ProjectSummary> {
  const parsed = CREATE_BODY.safeParse(input);
  if (!parsed.success) {
    throw new MintditError(
      'INVALID_ARGS',
      `A new project needs a name, width, height and fps: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`,
      { issues: parsed.error.issues },
    );
  }
  const dir = await uniqueDir(root, slugify(parsed.data.name));
  const dirPath = join(root, dir);
  await mkdir(dirPath, { recursive: true });
  const project = parseProject({
    schemaVersion: SCHEMA_VERSION,
    id: newId('prj'),
    name: parsed.data.name,
    width: parsed.data.width,
    height: parsed.data.height,
    fps: parsed.data.fps,
    background: BACKGROUND,
    tracks: [
      { id: newId('trk'), kind: 'video', clips: [] },
      { id: newId('trk'), kind: 'audio', clips: [] },
    ],
    assets: [],
    revision: 0,
    updatedAt: new Date().toISOString(),
  });
  await writeFile(join(dirPath, 'project.json'), serializeProject(project), 'utf8');
  return summaryOf(project, dir, false);
}

export const COVER_WIDTH = 480;

/** The poster is the frame at 1 s, or the middle of a film too short to reach it. */
export async function coverFor(dirPath: string, project: Project): Promise<string> {
  const total = durationOf(project);
  if (total <= 0) {
    throw new MintditError('COVER_UNAVAILABLE', 'This film has no picture to make a cover from yet.', { dir: dirPath });
  }
  const folder = join(dirPath, '.mintdit');
  const target = join(folder, `cover-${project.revision}.jpg`);
  if (await fileExists(target)) return target;

  await exportStill(project, {
    projectDir: dirPath,
    at: total > 1 ? 1 : total / 2,
    outPath: target,
    width: COVER_WIDTH,
  });

  for (const name of await readdir(folder)) {
    const path = join(folder, name);
    if (path !== target && /^cover-.+\.jpg$/.test(name)) await rm(path, { force: true });
  }
  return target;
}

const TRASH_RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY']);
const TRASH_RETRY_DELAYS = [0, 50, 150];

function isRetryableTrashError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code !== undefined && TRASH_RETRY_CODES.has(code);
}

/* Windows can refuse the rename while File Explorer holds the folder open. */
async function renameIntoTrash(dirPath: string, target: string): Promise<boolean> {
  for (const delay of TRASH_RETRY_DELAYS) {
    if (delay > 0) await new Promise((settle) => setTimeout(settle, delay));
    try {
      await rename(dirPath, target);
      return true;
    } catch (error) {
      if (!isRetryableTrashError(error)) throw error;
    }
  }
  return false;
}

/**
 * Delete keeps the film: the directory is renamed under the root's trash. A folder held open by
 * another program is left marked and hidden; the sweep retries once that handle is released.
 */
export async function moveToTrash(root: string, dirPath: string, dir: string): Promise<boolean> {
  const trash = join(root, '.trash');
  await mkdir(trash, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const base = `${slugify(dir)}-${stamp}`;
  let target = join(trash, base);
  for (let index = 2; await pathExists(target); index += 1) target = join(trash, `${base}-${index}`);
  return renameIntoTrash(dirPath, target);
}

/** Move every marked folder that is free again; return how many still wait. */
export async function sweepTrash(root: string): Promise<number> {
  let remaining = 0;
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const dirPath = join(root, entry.name);
    if (!(await isTrashPending(dirPath))) continue;
    try {
      if (!(await moveToTrash(root, dirPath, entry.name))) remaining += 1;
    } catch {
      if (await pathExists(dirPath)) remaining += 1;
    }
  }
  return remaining;
}
