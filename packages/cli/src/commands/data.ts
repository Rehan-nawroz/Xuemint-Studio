import { UsageError } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

/** `data` manages the project's named numeric series: list, set and remove. */
export async function dataCommand(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed } = context;
  const action = parsed.positionals[1];
  if (action === 'list') {
    const project = store.read();
    const lines = project.data.map((series) => `${series.key}: [${series.values.join(', ')}]`);
    return { project, note: '', raw: lines.length === 0 ? '(no data series)' : lines.join('\n') };
  }
  if (action === 'set') {
    const key = parsed.positionals[2];
    if (key === undefined) throw new UsageError("data set needs a key: data <dir> set <key> '[0.2, 0.8, 0.5]'");
    const raw = parsed.positionals[3];
    if (raw === undefined) throw new UsageError("data set needs values: data <dir> set <key> '[0.2, 0.8, 0.5]'");
    let values: unknown;
    try {
      values = JSON.parse(raw) as unknown;
    } catch {
      throw new UsageError("data values must be a JSON array of numbers, for example '[0.2, 0.8, 0.5]'");
    }
    const result = await store.apply({ author, ops: [{ op: 'data.set', args: { key, values } }] });
    const series = result.project.data.find((entry) => entry.key === key);
    return { project: result.project, note: `Stored data series ${key} (${series?.values.length ?? 0} values).` };
  }
  if (action === 'rm') {
    const key = parsed.positionals[2];
    if (key === undefined) throw new UsageError('data rm needs a key: data <dir> rm <key>');
    const result = await store.apply({ author, ops: [{ op: 'data.remove', args: { key } }] });
    return { project: result.project, note: `Removed data series ${key}.` };
  }
  throw new UsageError("data needs list, set <key> '[values]' or rm <key>");
}
