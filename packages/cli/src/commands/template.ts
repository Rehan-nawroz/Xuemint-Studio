import { describeTemplate } from '@xuemint/schema';
import { UsageError, value } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

function jsonArg(context: CommandContext, flag: string, example: string): unknown {
  const text = value(context.parsed, flag);
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new UsageError(`--${flag} must be JSON, for example '${example}'`);
  }
}

/** `template` manages reusable templates (a composition plus its exposed properties, A46). */
export async function templateCommand(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed } = context;
  const action = parsed.positionals[1];
  if (action === 'list') {
    const project = store.read();
    const lines = project.templates.map((template) => {
      const props = template.properties.map((prop) => `${prop.id}:${prop.target.property}`).join(', ');
      return `${describeTemplate(template)} (${props})`;
    });
    return { project, note: '', raw: lines.length === 0 ? '(no templates)\n' : `${lines.join('\n')}\n` };
  }
  if (action === 'add') {
    const comp = parsed.positionals[2];
    if (comp === undefined) {
      throw new UsageError('template add needs a composition: template <dir> add <comp> --name <name> --properties <json>');
    }
    const name = value(parsed, 'name');
    if (name === undefined) throw new UsageError('template add needs --name <name>');
    const properties = jsonArg(context, 'properties', '[{"id":"title","label":"Title","target":{"clipId":"clp_title","property":"text"}}]');
    if (properties === undefined) throw new UsageError('template add needs --properties <json>');
    const before = new Set(store.read().templates.map((template) => template.id));
    const result = await store.apply({ author, ops: [{ op: 'template.add', args: { comp, name, properties } }] });
    const created = result.project.templates.find((template) => !before.has(template.id));
    return { project: result.project, note: `Created template ${created?.id ?? ''} "${name}" on ${comp}.` };
  }
  if (action === 'update') {
    const id = parsed.positionals[2];
    if (id === undefined) throw new UsageError('template update needs a template id: template <dir> update <template> [--name <name>] [--properties <json>]');
    const name = value(parsed, 'name');
    const properties = jsonArg(context, 'properties', '[{"id":"title","label":"Title","target":{"clipId":"clp_title","property":"text"}}]');
    if (name === undefined && properties === undefined) throw new UsageError('template update needs --name or --properties');
    const args: Record<string, unknown> = { template: id };
    if (name !== undefined) args.name = name;
    if (properties !== undefined) args.properties = properties;
    const result = await store.apply({ author, ops: [{ op: 'template.update', args }] });
    return { project: result.project, note: `Updated template ${id}.` };
  }
  if (action === 'rm') {
    const id = parsed.positionals[2];
    if (id === undefined) throw new UsageError('template rm needs a template id: template <dir> rm <template> [--force]');
    const result = await store.apply({
      author,
      ops: [{ op: 'template.remove', args: { template: id, force: parsed.switches.has('force') } }],
    });
    return { project: result.project, note: `Removed template ${id}.` };
  }
  if (action === 'set') {
    const clipId = parsed.positionals[2];
    if (clipId === undefined) throw new UsageError('template set needs a clip id: template <dir> set <clipId> --values <json>');
    const values = jsonArg(context, 'values', '{"title":"Hello","accent":"#ffcc00"}');
    if (values === undefined) throw new UsageError('template set needs --values <json>');
    const result = await store.apply({ author, ops: [{ op: 'clip.update', args: { clipId, templateValues: values } }] });
    return { project: result.project, note: `Updated ${clipId}.` };
  }
  throw new UsageError('template needs list, add <comp> --name <name> --properties <json>, update <template> [--name] [--properties], rm <template> [--force] or set <clipId> --values <json>');
}
