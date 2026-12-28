import { resolve } from 'node:path';
import { ProjectStore, installRegistryEntry, registryCategories, searchRegistry, type RegistryKind } from '@xuemint/core';
import { probeMedia } from '@xuemint/render';
import { UsageError, number, value } from '../flags.js';
import { resolveAuthor, type CliIo } from '../run.js';
import type { ParsedArgs } from '../flags.js';

/**
 * `registry list` searches the installable block registry (curated presets plus hand-built
 * multi-layer blocks) by words, kind, tag or category; `registry install <dir> <id>` installs
 * one entry into a project as ordinary editable layers.
 */
export async function registryCommand(parsed: ParsedArgs, io: CliIo, json: boolean): Promise<number> {
  const action = parsed.positionals[0];
  if (action === 'list') {
    const kindRaw = value(parsed, 'kind');
    if (kindRaw !== undefined && kindRaw !== 'block' && kindRaw !== 'component') {
      throw new UsageError('--kind must be block or component');
    }
    const entries = searchRegistry(value(parsed, 'q') ?? '', {
      ...(kindRaw === undefined ? {} : { kind: kindRaw as RegistryKind }),
      ...(value(parsed, 'tag') === undefined ? {} : { tag: value(parsed, 'tag')! }),
      ...(value(parsed, 'category') === undefined ? {} : { category: value(parsed, 'category')! }),
    });
    if (json) {
      io.out(JSON.stringify({ ok: true, count: entries.length, categories: registryCategories(), entries }));
      return 0;
    }
    for (const entry of entries) {
      io.out(`${entry.id}  ${entry.kind}  ${entry.category}  ${entry.name}  ${entry.description}`);
    }
    io.out(`${entries.length} entr${entries.length === 1 ? 'y' : 'ies'}`);
    return 0;
  }
  if (action === 'install') {
    const dir = parsed.positionals[1];
    const id = parsed.positionals[2];
    if (dir === undefined || id === undefined) {
      throw new UsageError('registry install needs a project directory and an entry id: xuemint registry install ./film lower-third --at 2');
    }
    const at = number(parsed, 'at', 0);
    const duration = number(parsed, 'duration', 3);
    const text = value(parsed, 'text');
    const clip = value(parsed, 'clip');
    const author = resolveAuthor(io.env);
    const store = await ProjectStore.open(resolve(io.cwd, dir), { probe: probeMedia });
    try {
      const project = store.read();
      const install = installRegistryEntry(project, id, {
        at,
        duration,
        ...(text === undefined ? {} : { value: text }),
        ...(clip === undefined ? {} : { clipId: clip }),
      });
      const result = await store.apply({ author, ops: install.ops });
      const report = {
        ok: true,
        id,
        kind: install.entry.kind,
        ops: install.ops.length,
        ...(install.trackId === undefined ? {} : { trackId: install.trackId }),
        ...(install.clipId === undefined ? {} : { clipId: install.clipId }),
        ...(install.start === undefined ? {} : { start: install.start }),
        revision: result.project.revision,
      };
      if (json) {
        io.out(JSON.stringify(report));
      } else {
        io.out(
          `Installed ${install.entry.name} (${install.entry.kind}, ${install.ops.length} op${install.ops.length === 1 ? '' : 's'})${install.clipId === undefined ? '' : ` as ${install.clipId}`}.`,
        );
        io.out(`${result.project.name} (${result.project.id}) revision ${result.project.revision}`);
      }
      return 0;
    } finally {
      await store.close();
    }
  }
  throw new UsageError(
    'registry takes list or install: xuemint registry list [--q words] [--kind block|component] [--tag tag] [--category category] [--json] | registry install <dir> <id> [--at 0] [--duration 3] [--text "..."] [--clip <id>] [--json]',
  );
}
