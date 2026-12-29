import { resolve } from 'node:path';
import { ProjectStore, lintProject, lintSummary, renderLintText, renderReadiness } from '@xuemint/core';
import { probeMedia } from '@xuemint/render';
import { UsageError } from '../flags.js';
import type { CliIo } from '../run.js';
import type { ParsedArgs } from '../flags.js';

/**
 * `xuemint lint <dir>` is the composition validation gate: it lints the project document for
 * dangling references, missing files, text overflow, contrast, shape bounds, caption overlaps
 * and motion settings, and exits 1 when errors are found (or warnings with `--strict`).
 * `--ready` prints the render preflight (blocking errors, warnings, counts) instead.
 */
export async function lintCommand(parsed: ParsedArgs, io: CliIo, json: boolean): Promise<number> {
  const dir = parsed.positionals[0];
  if (dir === undefined) {
    throw new UsageError('lint needs a project directory: xuemint lint ./film [--strict] [--ready] [--json]');
  }
  const root = resolve(io.cwd, dir);
  const strict = parsed.switches.has('strict');
  const ready = parsed.switches.has('ready');
  const store = await ProjectStore.open(root, { probe: probeMedia });
  try {
    const project = store.read();
    if (ready) {
      const readiness = renderReadiness(project, { root });
      if (json) {
        io.out(JSON.stringify(readiness));
      } else if (readiness.ready) {
        const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`;
        io.out(
          `Ready to render: 0 blocking errors, ${plural(readiness.warnings.length, 'warning')}, ${plural(readiness.counts.clips, 'clip')}, ${plural(readiness.counts.assets, 'asset')}.`,
        );
      } else {
        io.out(readiness.blocking.map((issue) => `error ${issue.rule}: ${issue.message}`).join('\n'));
        io.out(`Not ready to render: ${readiness.blocking.length} blocking error${readiness.blocking.length === 1 ? '' : 's'}.`);
      }
      return readiness.ready ? 0 : 1;
    }
    const report = lintProject(project, { root });
    const passed = report.errors === 0 && (!strict || report.warnings === 0);
    if (json) {
      io.out(JSON.stringify({ ...lintSummary(report), passed, strict, ready: report.errors === 0, issues: report.issues }));
    } else {
      io.out(renderLintText(report));
    }
    return passed ? 0 : 1;
  } finally {
    await store.close();
  }
}
