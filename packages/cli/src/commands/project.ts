import { basename } from 'node:path';
import { createProjectAt } from '@xuemint/core';
import type { Project } from '@xuemint/schema';
import { UsageError, number, value, type ParsedArgs } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

const SIZE = /^(\d+)x(\d+)$/;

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
  const transparentBackground = parsed.switches.has('transparent') ? true : undefined;
  const proxies = parsed.switches.has('proxies') ? true : undefined;
  const color: Record<string, unknown> = {};
  const working = value(parsed, 'color-working');
  if (working !== undefined) color.workingSpace = working;
  const output = value(parsed, 'color-output');
  if (output !== undefined) color.output = output;
  if (parsed.switches.has('float')) color.float = true;
  return createProjectAt(dir, {
    name,
    width,
    height,
    fps,
    ...(transparentBackground === undefined ? {} : { transparentBackground }),
    ...(proxies === undefined ? {} : { proxies }),
    ...(Object.keys(color).length === 0 ? {} : { color }),
  });
}

export async function status(context: CommandContext): Promise<CommandResult> {
  return { project: context.store.read(), note: '' };
}
