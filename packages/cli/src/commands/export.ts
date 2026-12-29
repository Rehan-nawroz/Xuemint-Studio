import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { PluginHost, vfxRegistry } from '@xuemint/plugins';
import { exportAudio, exportStill, subtitles } from '@xuemint/render';
import { UsageError, number, required, value } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

/** Export the finished mix as a WAV or AIFF file with no picture. */
export async function audioCommand(context: CommandContext): Promise<CommandResult> {
  const { store, project, parsed, io } = context;
  const format = value(parsed, 'format') ?? 'wav';
  if (format !== 'wav' && format !== 'aiff') throw new UsageError(`--format must be wav or aiff, not "${format}"`);
  const outPath = resolve(io.cwd, required(parsed, 'out'));
  const sampleRate = value(parsed, 'sample-rate') === undefined ? undefined : number(parsed, 'sample-rate');
  const result = await exportAudio(project, {
    projectDir: store.dir,
    outPath,
    format,
    ...(sampleRate === undefined ? {} : { sampleRate }),
  });
  return { project, note: `Wrote ${result.format.toUpperCase()} audio (${result.duration}s) to ${result.outPath}.` };
}

export async function stillCommand(context: CommandContext): Promise<CommandResult> {
  const { store, project, parsed, io } = context;
  const at = number(parsed, 'at');
  const outPath = resolve(io.cwd, required(parsed, 'out'));
  const width = value(parsed, 'width') === undefined ? undefined : number(parsed, 'width');
  const pluginRoot = resolve(io.cwd, value(parsed, 'root') ?? '.');
  const vfxPlugins = vfxRegistry(await new PluginHost({ root: pluginRoot }).vfx());
  const samples = value(parsed, 'samples') === undefined ? undefined : number(parsed, 'samples');
  const still = await exportStill(project, {
    projectDir: store.dir,
    at,
    outPath,
    ...(width === undefined ? {} : { width }),
    cache: !parsed.switches.has('no-cache'),
    vfxPlugins,
    ...(parsed.switches.has('pathtrace') ? { pathtrace: true } : {}),
    ...(samples === undefined ? {} : { samples }),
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
