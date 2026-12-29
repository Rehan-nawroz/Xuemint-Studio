import { resolve } from 'node:path';
import { PluginHost } from '@xuemint/plugins';
import {
  EFFECTCRAFT_BLEND_MODES,
  EFFECTCRAFT_LAYER_STYLES,
  EFFECTCRAFT_ROADMAP,
  VFX_CATEGORIES,
  VFX_REGISTRY,
  effectcraftCoverage,
  missingEffectCraftEffects,
  vfxKey,
  vfxSpecsInCategory,
  type VfxCategory,
  type VfxParamSpec,
} from '@xuemint/schema';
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
async function pluginVfxList(context: CommandContext): Promise<CommandResult> {
  const { project, parsed, io } = context;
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

/**
 * The built-in VFX registry metadata: display names, categories, descriptions, strength
 * semantics and EffectCraft mapping for every built-in effect, plus the EffectCraft effect
 * catalogue coverage and the prioritised missing-effect roadmap.
 */
function registryList(context: CommandContext): CommandResult {
  const { project, parsed } = context;
  const category = value(parsed, 'category');
  if (category !== undefined && !VFX_CATEGORIES.some((entry) => entry.id === category)) {
    throw new UsageError(`--category must be one of ${VFX_CATEGORIES.map((entry) => entry.id).join(', ')}`);
  }
  const specs = category === undefined ? VFX_REGISTRY : vfxSpecsInCategory(category as VfxCategory);
  const missing = parsed.switches.has('missing');
  const coverage = effectcraftCoverage();
  if (parsed.switches.has('json')) {
    const payload = {
      effects: specs,
      categories: VFX_CATEGORIES,
      coverage,
      roadmap: EFFECTCRAFT_ROADMAP,
      layerStyles: EFFECTCRAFT_LAYER_STYLES,
      blendModes: EFFECTCRAFT_BLEND_MODES,
      ...(missing ? { missing: missingEffectCraftEffects() } : {}),
    };
    return { project, note: '', raw: JSON.stringify(payload) };
  }
  if (missing) {
    const lines = EFFECTCRAFT_ROADMAP.map(
      (item) => `tier ${item.tier}  ${item.id}  ${item.category}  ${item.name}  — ${item.gap}`,
    );
    lines.push(`EffectCraft coverage: ${coverage.covered}/${coverage.total} effects covered, ${coverage.missing} missing (${EFFECTCRAFT_ROADMAP.length} roadmap items listed).`);
    return { project, note: '', raw: `${lines.join('\n')}\n` };
  }
  const lines = specs.map((spec) => `${spec.id}  ${spec.category}  ${spec.name}  — ${spec.description} (${spec.strength})`);
  lines.push(
    `Built-in VFX: ${specs.length} effect(s)${category === undefined ? ` in ${VFX_CATEGORIES.length} categories` : ` in ${category}`}; EffectCraft coverage: ${coverage.covered}/${coverage.total} effects covered, ${coverage.missing} missing.`,
  );
  return { project, note: '', raw: `${lines.join('\n')}\n` };
}

/** List plugin VFX contributions (`list`) or the built-in VFX registry and EffectCraft roadmap (`registry`). */
export async function vfxCommand(context: CommandContext): Promise<CommandResult> {
  const action = context.parsed.positionals[1];
  if (action === 'registry') return registryList(context);
  if (action !== undefined && action !== 'list') {
    throw new UsageError(`vfx needs list or registry, not "${action}"`);
  }
  return pluginVfxList(context);
}
