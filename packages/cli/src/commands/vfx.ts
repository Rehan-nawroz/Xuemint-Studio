import { resolve } from 'node:path';
import { PluginHost } from '@xuemint/plugins';
import { vfxKey, type VfxParamSpec } from '@xuemint/schema';
import { UsageError, value } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

function paramSummary(params: Record<string, VfxParamSpec>): string {
  const entries = Object.entries(params);
  if (entries.length === 0) return 'no parameters';
  return entries
    .map(([name, spec]) => {
      const parts: string[] = [spec.type];
      if (spec.default !== undefined) parts.push(`default ${String(spec.default)}`);
      if (spec.minimum !== undefined || spec.maximum !== undefined) parts.push(`${spec.minimum ?? ''}..${spec.maximum ?? ''}`);
      if (spec.enum !== undefined) parts.push(`one of ${spec.enum.join('|')}`);
      return `${name} (${parts.join(', ')})`;
    })
    .join('; ');
}

/** List the VFX plug-in contributions of the installed, enabled plugins (A45). */
export async function vfxCommand(context: CommandContext): Promise<CommandResult> {
  const { project, parsed, io } = context;
  const action = parsed.positionals[1];
  if (action !== undefined && action !== 'list') {
    throw new UsageError(`vfx needs list, not "${action}"`);
  }
  const root = resolve(io.cwd, value(parsed, 'root') ?? '.');
  const host = new PluginHost({ root });
  const contributions = await host.vfx();
  if (contributions.length === 0) {
    const line = 'No plugin VFX effects are installed.';
    return { project, note: line, raw: `${line}\n` };
  }
  const lines = contributions.map(
    (contribution) =>
      `${vfxKey(contribution.pluginId, contribution.id)}  ${contribution.kind}  ${contribution.category}  ${contribution.title}  ${paramSummary(contribution.params)}`,
  );
  return { project, note: '', raw: `${lines.join('\n')}\n` };
}
