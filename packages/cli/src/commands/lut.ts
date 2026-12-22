import { resolve } from 'node:path';
import { UsageError } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

/** `lut` imports a .cube file into the project, lists imported LUTs, or removes one. */
export async function lutCommand(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed, io } = context;
  const action = parsed.positionals[1];
  const argument = parsed.positionals[2];

  if (action === 'add') {
    if (argument === undefined) throw new UsageError('lut add needs a .cube file: lut <dir> add <file.cube>');
    const lut = await store.importLut(resolve(io.cwd, argument), author);
    return { project: store.read(), note: `Imported ${lut.name} (${lut.id}) from ${argument}.` };
  }
  if (action === 'list') {
    const luts = store.read().luts;
    return {
      project: store.read(),
      note: luts.length === 0 ? 'No imported LUTs.' : luts.map((lut) => `${lut.id} ${lut.name} ${lut.path}`).join('\n'),
    };
  }
  if (action === 'rm') {
    if (argument === undefined) throw new UsageError('lut rm needs a LUT id: lut <dir> rm <lutId>');
    const result = await store.apply({ author, ops: [{ op: 'lut.remove', args: { lutId: argument } }] });
    return { project: result.project, note: `Removed LUT ${argument}.` };
  }
  throw new UsageError('lut needs "add <file.cube>", "list" or "rm <id>" after the project directory');
}
