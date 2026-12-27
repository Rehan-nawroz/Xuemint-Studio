import { clearRenderCache, renderCacheStats } from '@xuemint/render';
import { UsageError } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

/** `cache` shows or clears the render cache: cached stills and rendered outputs keyed by content (A44). */
export async function cacheCommand(context: CommandContext): Promise<CommandResult> {
  const { store, project, parsed } = context;
  const action = parsed.positionals[1] ?? 'show';
  if (action === 'show') {
    const stats = await renderCacheStats(store.dir);
    const lines = [
      `stills: ${stats.stills.count} (${stats.stills.bytes} bytes)`,
      `renders: ${stats.renders.count} (${stats.renders.bytes} bytes)`,
    ];
    return { project, note: '', raw: lines.join('\n') };
  }
  if (action === 'clear') {
    await clearRenderCache(store.dir);
    return { project, note: 'Cleared the render cache.' };
  }
  throw new UsageError(`cache needs show or clear, not "${action}"`);
}
