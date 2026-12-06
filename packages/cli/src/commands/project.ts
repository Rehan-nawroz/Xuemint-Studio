import { access, mkdir, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { XuemintError, SCHEMA_VERSION, newId, parseProject, serializeProject, type Project } from '@xuemint/schema';
import { UsageError, number, value, type ParsedArgs } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

const SIZE = /^(\d+)x(\d+)$/;

/* The same background the store gives an empty film, so `new` and `open` agree. */
const BACKGROUND = '#0F1F1B';

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * `new` writes the first document itself: the store creates a project only when one is
 * missing, and the name, canvas and rate have to be in place before revision 0 exists.
 */
export async function createProject(dir: string, parsed: ParsedArgs): Promise<Project> {
  const name = value(parsed, 'name') ?? basename(dir);
  const size = value(parsed, 'size') ?? '1920x1080';
  const match = SIZE.exec(size);
  if (!match) throw new UsageError(`--size must look like 1920x1080, not "${size}"`);
  const width = Number(match[1]);
  const height = Number(match[2]);
  const fps = number(parsed, 'fps', 30);
  const path = join(dir, 'project.json');
  if (await exists(path)) {
    throw new XuemintError('INVALID_ARGS', `${dir} already holds a project.json; open it instead of creating one.`, {
      path,
    });
  }

  const project = parseProject({
    schemaVersion: SCHEMA_VERSION,
    id: newId('prj'),
    name,
    width,
    height,
    fps,
    background: BACKGROUND,
    tracks: [],
    assets: [],
    revision: 0,
    updatedAt: new Date().toISOString(),
  });
  await mkdir(dir, { recursive: true });
  await writeFile(path, serializeProject(project), 'utf8');
  return project;
}

export async function status(context: CommandContext): Promise<CommandResult> {
  return { project: context.store.read(), note: '' };
}
