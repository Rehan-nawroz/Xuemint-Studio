import { resolve } from 'node:path';
import { compareToReference, detectCuts, matchReferenceShot } from '@xuemint/render';
import { UsageError, number, value } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

/**
 * Compare a rendered video against a reference, detect hard cuts, or match a reference timestamp
 * back to its source timestamp. Read-only: prints JSON or a compact human summary.
 */
export async function compareCommand(context: CommandContext): Promise<CommandResult> {
  const { project, parsed, io, store } = context;
  const fileRaw = value(parsed, 'file');
  if (fileRaw === undefined) {
    throw new UsageError('compare needs --file <video> (relative to the project directory or absolute)');
  }
  const refRaw = value(parsed, 'reference');
  const matchRaw = value(parsed, 'match-source');
  const wantsCuts = parsed.switches.has('cuts');
  if (refRaw === undefined && !wantsCuts && matchRaw === undefined) {
    throw new UsageError('compare needs at least one of --reference <ref>, --cuts, or --match-source <src> --at <s>');
  }

  const base = store.dir;
  const file = resolve(base, fileRaw);
  const reference = refRaw === undefined ? undefined : resolve(base, refRaw);
  const fps = value(parsed, 'fps') === undefined ? undefined : number(parsed, 'fps');
  const start = value(parsed, 'start') === undefined ? undefined : number(parsed, 'start');
  const end = value(parsed, 'end') === undefined ? undefined : number(parsed, 'end');
  const cutsFps = value(parsed, 'cuts-fps') === undefined ? undefined : number(parsed, 'cuts-fps');
  const cutsThreshold = value(parsed, 'cuts-threshold') === undefined ? undefined : number(parsed, 'cuts-threshold');

  const comparison =
    reference === undefined
      ? undefined
      : await compareToReference({
          file,
          reference,
          ...(fps === undefined ? {} : { fps }),
          ...(start === undefined ? {} : { start }),
          ...(end === undefined ? {} : { end }),
        });

  const cuts = wantsCuts
    ? await detectCuts({
        file: reference ?? file,
        ...(cutsFps === undefined ? {} : { fps: cutsFps }),
        ...(cutsThreshold === undefined ? {} : { threshold: cutsThreshold }),
        ...(start === undefined ? {} : { start }),
        ...(end === undefined ? {} : { end }),
      })
    : undefined;

  let match;
  if (matchRaw !== undefined) {
    if (value(parsed, 'at') === undefined) {
      throw new UsageError('compare --match-source needs --at <seconds>');
    }
    const at = number(parsed, 'at');
    const searchStart = value(parsed, 'search-start') === undefined ? undefined : number(parsed, 'search-start');
    const searchEnd = value(parsed, 'search-end') === undefined ? undefined : number(parsed, 'search-end');
    match = await matchReferenceShot({
      reference: reference ?? file,
      source: resolve(base, matchRaw),
      at,
      ...(searchStart === undefined ? {} : { searchStart }),
      ...(searchEnd === undefined ? {} : { searchEnd }),
    });
  }

  const payload = {
    ...(comparison === undefined ? {} : { comparison }),
    ...(cuts === undefined ? {} : { cuts }),
    ...(match === undefined ? {} : { match }),
  };

  if (parsed.switches.has('json')) {
    return { project, note: '', raw: JSON.stringify({ ok: true, ...payload }) };
  }

  const lines: string[] = [];
  if (comparison !== undefined) {
    lines.push(
      `Compare (${comparison.fps} fps, ${comparison.sampleCount} samples): mean ${comparison.mean}, min ${comparison.min}, max ${comparison.max}, duration diff ${comparison.durationDiff}s`,
    );
    if (comparison.worst.length > 0) {
      lines.push(`Weak stretches: ${comparison.worst.map((w) => `${w.start}-${w.end}s (${w.meanCorr})`).join(', ')}`);
    }
  }
  if (cuts !== undefined) {
    lines.push(
      `Cuts (${cuts.fps} fps, threshold ${cuts.threshold}): ${cuts.cuts.length === 0 ? 'none' : cuts.cuts.map((c) => `${c.t}s`).join(', ')}`,
    );
  }
  if (match !== undefined) {
    lines.push(
      `Match: ref ${match.at}s -> source ${match.sourceAt}s (corr ${match.correlation}, ${match.samplesSearched} samples)`,
    );
  }
  void io;
  return { project, note: '', raw: lines.join('\n') };
}
