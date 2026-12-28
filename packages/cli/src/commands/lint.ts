import { resolve } from 'node:path';
import { ProjectStore, lintProject, lintSummary, renderLintText } from '@xuemint/core';
import { probeMedia } from '@xuemint/render';
import { UsageError } from '../flags.js';
import type { CliIo } from '../run.js';
import type { ParsedArgs } from '../flags.js';

/**
 * `xuemint lint <dir>` is the composition validation gate: it lints the project document for
 * dangling references, missing files, text overflow, contrast, shape bounds, caption overlaps
 * and motion settings, and exits 1 when errors are found (or warnings with `--strict`).
 */
export async function lintCommand(parsed: ParsedArgs, io: CliIo, json: boolean): Promise<number> {
  const dir = parsed.positionals[0];
  if (dir === undefined) {
    throw new UsageError('lint needs a project directory: xuemint lint ./film [--strict] [--json]');
  }
  const root = resolve(io.cwd, dir);
  const strict = parsed.switches.has('strict');
  const store = await ProjectStore.open(root, { probe: probeMedia });
  try {
    const report = lintProject(store.read(), { root });
    const passed = report.errors === 0 && (!strict || report.warnings === 0);
    if (json) {
      io.out(JSON.stringify({ ...lintSummary(report), passed, strict, issues: report.issues }));
    } else {
      io.out(renderLintText(report));
    }
    return passed ? 0 : 1;
  } finally {
    await store.close();
  }
}
