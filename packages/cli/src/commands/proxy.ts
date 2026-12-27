import { clearProxies, listProxies, prepareProxies } from '@xuemint/render';
import { UsageError } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

/** `proxy` builds, lists or clears the low-resolution proxy media for the project's video assets (A44). */
export async function proxyCommand(context: CommandContext): Promise<CommandResult> {
  const { store, project, parsed } = context;
  const action = parsed.positionals[1] ?? 'show';
  if (action === 'build') {
    const prepared = await prepareProxies(project, { projectDir: store.dir });
    const reused = Object.keys(prepared.files).length - prepared.built.length;
    return {
      project,
      note: `Built ${prepared.built.length} prox${prepared.built.length === 1 ? 'y' : 'ies'} (${reused} reused).`,
    };
  }
  if (action === 'show') {
    const proxies = await listProxies(store.dir);
    if (proxies.length === 0) return { project, note: 'No proxies.' };
    const lines = proxies.map((entry) => `${entry.assetId} ${entry.bytes} ${entry.file}`);
    return { project, note: `${proxies.length} prox${proxies.length === 1 ? 'y' : 'ies'}.`, raw: lines.join('\n') };
  }
  if (action === 'clear') {
    await clearProxies(store.dir);
    return { project, note: 'Cleared the proxies.' };
  }
  throw new UsageError(`proxy needs build, show or clear, not "${action}"`);
}
