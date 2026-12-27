import { UsageError, number, value } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

const GROUP_NUMBERS = ['x', 'y', 'scale', 'rotation', 'opacity', 'motion-strength', 'look-strength', 'brightness', 'contrast', 'saturation', 'temperature', 'invert'] as const;

function field(name: string): string {
  return name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

function jsonArg(parsed: CommandContext['parsed'], name: string): unknown {
  const raw = value(parsed, name);
  if (raw === undefined) return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new UsageError(`--${name} must be JSON`);
  }
}

function clipList(parsed: CommandContext['parsed']): string[] {
  const raw = value(parsed, 'clips') ?? value(parsed, 'clip');
  if (raw === undefined) return [];
  return raw.split(',').map((id) => id.trim()).filter((id) => id !== '');
}

/** `group` manages layer groups: add, list, update, assign and remove. */
export async function groupCommand(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed } = context;
  const action = parsed.positionals[1];
  if (action === 'list') {
    const project = store.read();
    const lines = project.groups.map((group) => {
      const members = project.tracks.flatMap((track) => track.clips).filter((clip) => clip.groupId === group.id).length;
      const flags = [group.collapsed ? 'collapsed' : '', group.motion !== 'none' ? `motion ${group.motion}` : '', group.look !== 'none' ? `look ${group.look}` : '']
        .filter((flag) => flag !== '')
        .join(', ');
      return `${group.id} "${group.name}" ${members} clip(s)${flags === '' ? '' : ` [${flags}]`}`;
    });
    return { project, note: '', raw: lines.length === 0 ? '(no groups)' : lines.join('\n') };
  }
  if (action === 'add') {
    const args: Record<string, unknown> = {};
    const name = value(parsed, 'name');
    if (name !== undefined) args.name = name;
    const clips = clipList(parsed);
    if (clips.length > 0) args.clipIds = clips;
    if (parsed.switches.has('collapsed')) args.collapsed = true;
    const before = new Set(store.read().groups.map((group) => group.id));
    const result = await store.apply({ author, ops: [{ op: 'group.add', args }] });
    const created = result.project.groups.find((group) => !before.has(group.id));
    return { project: result.project, note: `Created layer group ${created?.id ?? ''}${name === undefined ? '' : ` "${name}"`}.` };
  }
  if (action === 'update') {
    const groupId = parsed.positionals[2];
    if (groupId === undefined) throw new UsageError('group update needs a group id: group <dir> update <groupId> [flags]');
    const args: Record<string, unknown> = { groupId };
    const name = value(parsed, 'name');
    if (name !== undefined) args.name = name;
    const motion = value(parsed, 'motion');
    if (motion !== undefined) args.motion = motion;
    const look = value(parsed, 'look');
    if (look !== undefined) args.look = look;
    for (const flag of GROUP_NUMBERS) {
      if (value(parsed, flag) !== undefined) args[field(flag)] = number(parsed, flag);
    }
    for (const flag of ['grade', 'effects', 'keyframes'] as const) {
      const parsedValue = jsonArg(parsed, flag);
      if (parsedValue !== undefined) args[flag] = parsedValue;
    }
    if (parsed.switches.has('collapsed')) args.collapsed = true;
    else if (parsed.switches.has('expanded')) args.collapsed = false;
    if (Object.keys(args).length === 1) {
      throw new UsageError(
        'group update needs one of --name, --collapsed/--expanded, --x, --y, --scale, --rotation, --opacity, --motion, --motion-strength, --look, --look-strength, --brightness, --contrast, --saturation, --temperature, --invert, --grade, --effects or --keyframes',
      );
    }
    const result = await store.apply({ author, ops: [{ op: 'group.update', args }] });
    return { project: result.project, note: `Updated layer group ${groupId}.` };
  }
  if (action === 'assign') {
    const groupId = parsed.positionals[2];
    if (groupId === undefined) throw new UsageError('group assign needs a group id (or none) and clip ids: group <dir> assign <groupId>|none <clipId>...');
    const clipIds = parsed.positionals.slice(3);
    if (clipIds.length === 0) throw new UsageError('group assign needs at least one clip id');
    const result = await store.apply({
      author,
      ops: [{ op: 'group.assign', args: { groupId: groupId === 'none' || groupId === 'null' ? null : groupId, clipIds } }],
    });
    return {
      project: result.project,
      note: groupId === 'none' || groupId === 'null' ? `Removed ${clipIds.join(', ')} from their layer group.` : `Assigned ${clipIds.join(', ')} to layer group ${groupId}.`,
    };
  }
  if (action === 'rm') {
    const groupId = parsed.positionals[2];
    if (groupId === undefined) throw new UsageError('group rm needs a group id: group <dir> rm <groupId>');
    const result = await store.apply({ author, ops: [{ op: 'group.remove', args: { groupId } }] });
    return { project: result.project, note: `Removed layer group ${groupId}.` };
  }
  throw new UsageError('group needs list, add [--name <name>] [--clips <id,id>], update <groupId> [flags], assign <groupId>|none <clipId>... or rm <groupId>');
}
