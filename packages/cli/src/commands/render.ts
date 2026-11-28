import { resolve } from 'node:path';
import { renderProject } from '@mintdit/render';
import { required } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

export async function renderCommand(context: CommandContext): Promise<CommandResult> {
  const outPath = resolve(context.io.cwd, required(context.parsed, 'out'));
  const rendered = await renderProject(context.project, { projectDir: context.store.dir, outPath });
  return {
    project: context.project,
    note: `Rendered ${rendered.frames} frames (${rendered.duration}s) to ${rendered.outPath}.`,
  };
}
