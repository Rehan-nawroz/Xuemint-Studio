import { resolve } from 'node:path';
import { importLibraryItem, readLibrary } from '@xuemint/core';
import { probeMedia } from '@xuemint/render';
import { ProjectStore } from '@xuemint/core';
import { UsageError, number, value } from '../flags.js';
import type { CliIo } from '../run.js';
import type { ParsedArgs } from '../flags.js';

/**
 * `library list` searches the free library (stills, clips, SFX and music beds) by words, kind,
 * tag, category or BPM; `library import <dir> <id>` copies one item into a project as an asset.
 */
export async function libraryCommand(parsed: ParsedArgs, io: CliIo, json: boolean): Promise<number> {
  const action = parsed.positionals[0];
  if (action === 'list') {
    const bpm = value(parsed, 'bpm') === undefined ? undefined : number(parsed, 'bpm');
    const bpmMin = value(parsed, 'bpm-min') === undefined ? undefined : number(parsed, 'bpm-min');
    const bpmMax = value(parsed, 'bpm-max') === undefined ? undefined : number(parsed, 'bpm-max');
    const items = await readLibrary({
      ...(value(parsed, 'q') === undefined ? {} : { q: value(parsed, 'q') }),
      ...(value(parsed, 'kind') === undefined ? {} : { kind: value(parsed, 'kind') }),
      ...(value(parsed, 'tag') === undefined ? {} : { tag: value(parsed, 'tag') }),
      ...(value(parsed, 'category') === undefined ? {} : { category: value(parsed, 'category') }),
      ...(value(parsed, 'orientation') === undefined ? {} : { orientation: value(parsed, 'orientation') }),
      ...(bpm === undefined ? {} : { bpm }),
      ...(bpmMin === undefined ? {} : { bpmMin }),
      ...(bpmMax === undefined ? {} : { bpmMax }),
    });
    if (json) {
      io.out(JSON.stringify({ ok: true, items }));
      return 0;
    }
    for (const item of items) {
      const meta = [item.kind, item.category ?? '', item.bpm === null ? '' : `${item.bpm}bpm`, item.loop ? 'loop' : '', item.duration === null ? '' : `${item.duration}s`]
        .filter((part) => part !== '')
        .join(' ');
      io.out(`${item.id}  ${item.name}  [${meta}]  ${item.tags.join(',')}`);
    }
    io.out(`${items.length} item${items.length === 1 ? '' : 's'}`);
    return 0;
  }
  if (action === 'import') {
    const dir = parsed.positionals[1];
    const id = parsed.positionals[2];
    if (dir === undefined || id === undefined) {
      throw new UsageError('library import needs a project directory and an item id: xuemint library import ./film drums-120');
    }
    const store = await ProjectStore.open(resolve(io.cwd, dir), { probe: probeMedia });
    try {
      const asset = await importLibraryItem(store, id);
      const project = store.read();
      if (json) {
        io.out(JSON.stringify({ ok: true, asset, revision: project.revision }));
      } else {
        io.out(`Imported ${id} as ${asset.id} (${asset.kind}${asset.duration === null ? '' : `, ${asset.duration}s`}).`);
        io.out(`${project.name} (${project.id}) revision ${project.revision}`);
      }
      return 0;
    } finally {
      await store.close();
    }
  }
  throw new UsageError('library takes list or import: xuemint library list [--q words] [--kind audio] [--tag whoosh] [--category drums] [--bpm 120] | library import <dir> <id>');
}
