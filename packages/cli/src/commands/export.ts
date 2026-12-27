import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { PluginHost, vfxRegistry } from '@xuemint/plugins';
import { exportStill, subtitles } from '@xuemint/render';
import { UsageError, number, required, value } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

export async function stillCommand(context: CommandContext): Promise<CommandResult> {
  const { store, project, parsed, io } = context;
  const at = number(parsed, 'at');
  const outPath = resolve(io.cwd, required(parsed, 'out'));
  const width = value(parsed, 'width') === undefined ? undefined : number(parsed, 'width');
  const pluginRoot = resolve(io.cwd, value(parsed, 'root') ?? '.');
  const vfxPlugins = vfxRegistry(await new PluginHost({ root: pluginRoot }).vfx());
  const still = await exportStill(project, {
    projectDir: store.dir,
    at,
    outPath,
    ...(width === undefined ? {} : { width }),
    cache: !parsed.switches.has('no-cache'),
    vfxPlugins,
  });
  return { project, note: `Wrote the still at ${at}s to ${still.outPath}${still.cached === true ? ' (cached)' : ''}.` };
}

/** Without `-o` the subtitle text is the command's whole output, so it can be piped. */
export async function subsCommand(context: CommandContext): Promise<CommandResult> {
  const { project, parsed, io } = context;
  const format = value(parsed, 'format') ?? 'srt';
  if (format !== 'srt' && format !== 'vtt') throw new UsageError(`--format must be srt or vtt, not "${format}"`);
  const text = subtitles(project, { format });
  const out = value(parsed, 'out');
  if (out === undefined) return { project, note: '', raw: text };
  const outPath = resolve(io.cwd, out);
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, text, 'utf8');
  return { project, note: `Wrote ${format.toUpperCase()} subtitles to ${outPath}.` };
}
