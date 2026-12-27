import { describeLink, type LinkTarget } from '@xuemint/schema';
import { UsageError, value } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

function jsonArg(parsed: CommandContext['parsed'], name: string): unknown {
  const raw = value(parsed, name);
  if (raw === undefined) return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new UsageError(`--${name} must be JSON`);
  }
}

/** `clip:<clipId>:<property>` or `group:<groupId>:<property>`. */
function targetArg(parsed: CommandContext['parsed']): LinkTarget | undefined {
  const raw = value(parsed, 'target');
  if (raw === undefined) return undefined;
  const parts = raw.split(':');
  if (parts.length !== 3) throw new UsageError('--target must be clip:<clipId>:<property> or group:<groupId>:<property>');
  const [kind, id, property] = parts as [string, string, string];
  if (kind === 'clip') return { kind: 'clip', clipId: id, property: property as never };
  if (kind === 'group') return { kind: 'group', groupId: id, property: property as never };
  throw new UsageError('--target must start with clip: or group:');
}

/** `link` manages property links: list, add, update and remove. */
export async function linkCommand(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed } = context;
  const action = parsed.positionals[1];
  if (action === 'list') {
    const project = store.read();
    const lines = project.links.map((link) => `${link.id}: ${describeLink(link, project)}`);
    return { project, note: '', raw: lines.length === 0 ? '(no links)' : lines.join('\n') };
  }
  if (action === 'add') {
    const target = targetArg(parsed);
    if (target === undefined) throw new UsageError('link add needs --target clip:<clipId>:<property> or group:<groupId>:<property>');
    const source = jsonArg(parsed, 'source');
    if (source === undefined) throw new UsageError('link add needs --source <json> (a clip/group property or a wiggle/loop/oscillate/ramp/random/counter/data generator)');
    const args: Record<string, unknown> = { target, source };
    const id = value(parsed, 'id');
    if (id !== undefined) args.id = id;
    const map = jsonArg(parsed, 'map');
    if (map !== undefined) args.map = map;
    if (parsed.switches.has('disabled')) args.enabled = false;
    const before = new Set(store.read().links.map((link) => link.id));
    const result = await store.apply({ author, ops: [{ op: 'link.add', args }] });
    const created = result.project.links.find((link) => !before.has(link.id));
    return { project: result.project, note: `Added link ${created?.id ?? ''}: ${created === undefined ? '' : describeLink(created, result.project)}.` };
  }
  if (action === 'update') {
    const linkId = parsed.positionals[2];
    if (linkId === undefined) throw new UsageError('link update needs a link id: link <dir> update <linkId> [flags]');
    const args: Record<string, unknown> = { linkId };
    const target = targetArg(parsed);
    if (target !== undefined) args.target = target;
    const source = jsonArg(parsed, 'source');
    if (source !== undefined) args.source = source;
    const map = jsonArg(parsed, 'map');
    if (map !== undefined) args.map = map;
    if (parsed.switches.has('enabled')) args.enabled = true;
    else if (parsed.switches.has('disabled')) args.enabled = false;
    if (Object.keys(args).length === 1) {
      throw new UsageError('link update needs one of --target, --source, --map or --enabled/--disabled');
    }
    const result = await store.apply({ author, ops: [{ op: 'link.update', args }] });
    return { project: result.project, note: `Updated link ${linkId}.` };
  }
  if (action === 'rm') {
    const linkId = parsed.positionals[2];
    if (linkId === undefined) throw new UsageError('link rm needs a link id: link <dir> rm <linkId>');
    const result = await store.apply({ author, ops: [{ op: 'link.remove', args: { linkId } }] });
    return { project: result.project, note: `Removed link ${linkId}.` };
  }
  throw new UsageError(
    'link needs list, add --target clip:<id>:<prop>|group:<id>:<prop> --source <json> [--map <json>] [--id <id>] [--disabled], update <linkId> [--target ...] [--source <json>] [--map <json>] [--enabled|--disabled] or rm <linkId>',
  );
}
