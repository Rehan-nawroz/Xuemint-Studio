import { resolve } from 'node:path';
import { UsageError } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

/** `font` bundles a .ttf/.otf file into the project, lists bundled fonts, or removes one. */
export async function fontCommand(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed, io } = context;
  const action = parsed.positionals[1];
  const argument = parsed.positionals[2];

  if (action === 'add') {
    if (argument === undefined) throw new UsageError('font add needs a font file: font <dir> add <file.ttf>');
    const font = await store.importFont(resolve(io.cwd, argument), author);
    const axes = font.axes.length === 0 ? '' : ` Variable axes: ${font.axes.map((axis) => `${axis.tag} ${axis.min}..${axis.max} (default ${axis.default})`).join(', ')}.`;
    return { project: store.read(), note: `Bundled ${font.family} (${font.id}) from ${argument}.${axes}` };
  }
  if (action === 'list') {
    const fonts = store.read().fonts;
    return {
      project: store.read(),
      note:
        fonts.length === 0
          ? 'No bundled fonts.'
          : fonts
              .map((font) => `${font.id} ${font.family} ${font.path}${font.axes.length === 0 ? '' : ` [axes ${font.axes.map((axis) => axis.tag).join(',')}]`}`)
              .join('\n'),
    };
  }
  if (action === 'rm') {
    if (argument === undefined) throw new UsageError('font rm needs a font id: font <dir> rm <fontId>');
    const result = await store.apply({ author, ops: [{ op: 'font.remove', args: { fontId: argument } }] });
    return { project: result.project, note: `Removed font ${argument}.` };
  }
  throw new UsageError('font needs "add <file>", "list" or "rm <id>" after the project directory');
}
