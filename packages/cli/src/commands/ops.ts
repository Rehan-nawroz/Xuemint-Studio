import { opNames, registry } from '@xuemint/core';
import type { CliIo } from '../run.js';

/** `ops` is the one command that touches no project: it shows what an edit could name. */
export function listOperations(io: CliIo, json: boolean): void {
  const names = opNames();
  if (json) {
    io.out(
      JSON.stringify({
        ok: true,
        ops: names.map((name) => ({ name, description: registry.get(name)?.description ?? '' })),
      }),
    );
    return;
  }
  for (const name of names) io.out(`${name} — ${registry.get(name)?.description ?? ''}`);
}
