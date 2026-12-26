import { compDuration } from '@xuemint/schema';
import { UsageError } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

/** `comp` manages reusable compositions: add, list, rename and remove. */
export async function compCommand(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed } = context;
  const action = parsed.positionals[1];
  if (action === 'list') {
    const project = store.read();
    const lines = project.compositions.map((comp) => {
      const clips = comp.tracks.reduce((total, track) => total + track.clips.length, 0);
      return `${comp.id} "${comp.name}" ${compDuration(comp).toFixed(2)}s ${clips} clip(s)`;
    });
    return { project, note: '', raw: lines.length === 0 ? '(no compositions)' : lines.join('\n') };
  }
  if (action === 'add') {
    const name = parsed.positionals[2];
    if (name === undefined) throw new UsageError('comp add needs a name: comp <dir> add <name>');
    const before = new Set(store.read().compositions.map((comp) => comp.id));
    const result = await store.apply({ author, ops: [{ op: 'comp.add', args: { name } }] });
    const created = result.project.compositions.find((comp) => !before.has(comp.id));
    return { project: result.project, note: `Created composition ${created?.id ?? ''} "${name}".` };
  }
  if (action === 'rename') {
    const id = parsed.positionals[2];
    const name = parsed.positionals[3];
    if (id === undefined || name === undefined) {
      throw new UsageError('comp rename needs an id and a name: comp <dir> rename <id> <name>');
    }
    const result = await store.apply({ author, ops: [{ op: 'comp.update', args: { comp: id, name } }] });
    return { project: result.project, note: `Renamed composition ${id} to "${name}".` };
  }
  if (action === 'rm') {
    const id = parsed.positionals[2];
    if (id === undefined) throw new UsageError('comp rm needs an id: comp <dir> rm <id> [--force]');
    const result = await store.apply({
      author,
      ops: [{ op: 'comp.remove', args: { comp: id, force: parsed.switches.has('force') } }],
    });
    return { project: result.project, note: `Removed composition ${id}.` };
  }
  throw new UsageError('comp needs add <name>, list, rename <id> <name> or rm <id>');
}
