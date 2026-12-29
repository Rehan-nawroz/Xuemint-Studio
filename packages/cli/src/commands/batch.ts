import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { distributeRender, runBatchRender, runRenderWorker } from '@xuemint/render';
import { EXPORT_FORMATS, parseBatchRows, type ExportFormat } from '@xuemint/schema';
import { UsageError, number, value } from '../flags.js';
import type { CliIo } from '../run.js';
import type { ParsedArgs } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

function formatFlag(parsed: ParsedArgs): ExportFormat | undefined {
  const raw = value(parsed, 'format');
  if (raw === undefined) return undefined;
  if (!(EXPORT_FORMATS as readonly string[]).includes(raw)) {
    throw new UsageError(`--format must be one of ${EXPORT_FORMATS.join(', ')}`);
  }
  return raw as ExportFormat;
}

/**
 * `batch` renders one output per row of a rows file: row variables set template property values
 * on template clips and fill `{{key}}` placeholders in text clips. Output paths come from the
 * `--out` template with `{index}` and `{key}` placeholders; a manifest records each row.
 */
export async function batchCommand(context: CommandContext): Promise<CommandResult> {
  const { store, parsed } = context;
  const rowsRaw = value(parsed, 'batch') ?? value(parsed, 'rows');
  const outTemplate = value(parsed, 'out');
  if (rowsRaw === undefined || outTemplate === undefined) {
    throw new UsageError('batch needs --rows <rows.json> and --out <template.mp4>: xuemint batch ./film --rows rows.json --out "renders/{name}.mp4"');
  }
  const rowsPath = resolve(store.dir, rowsRaw);
  const rows = parseBatchRows(readFileSync(rowsPath, 'utf8'), rowsPath);
  const format = formatFlag(parsed);
  const preset = value(parsed, 'preset');
  const manifest = value(parsed, 'manifest');
  const result = await runBatchRender({
    project: store.read(),
    projectDir: store.dir,
    rows,
    outputTemplate: outTemplate,
    baseDir: store.dir,
    rowsPath,
    ...(format === undefined ? {} : { format }),
    ...(preset === undefined ? {} : { preset: preset as Parameters<typeof runBatchRender>[0]['preset'] }),
    ...(value(parsed, 'workers') === undefined ? {} : { workers: number(parsed, 'workers') }),
    ...(value(parsed, 'concurrency') === undefined ? {} : { concurrency: number(parsed, 'concurrency') }),
    failFast: parsed.switches.has('fail-fast'),
    resume: parsed.switches.has('resume'),
    strictVariables: parsed.switches.has('strict-variables'),
    ...(manifest === undefined ? {} : { manifestPath: resolve(store.dir, manifest) }),
  });
  if (parsed.switches.has('json')) {
    return { project: store.read(), note: '', raw: JSON.stringify({ ok: result.failed === 0, ...result }) };
  }
  const lines = result.rows.map(
    (row) => `${row.status.padEnd(9)} ${row.outputPath}${row.error === null ? '' : ` — ${row.error}`}`,
  );
  lines.push(`${result.completed} completed, ${result.failed} failed, ${result.skipped} skipped of ${result.total}; manifest ${result.manifestPath}`);
  return { project: store.read(), note: '', raw: `${lines.join('\n')}\n` };
}

/**
 * `distribute` splits the film into range chunks, writes render jobs into a shared queue
 * directory, waits for workers to finish them (or runs a local worker with `--local`) and joins
 * the chunks into the output file.
 */
export async function distributeCommand(context: CommandContext): Promise<CommandResult> {
  const { store, parsed } = context;
  const out = value(parsed, 'out');
  const queue = value(parsed, 'queue');
  if (out === undefined || queue === undefined) {
    throw new UsageError('distribute needs -o <out.mp4> and --queue <dir>: xuemint distribute ./film -o out.mp4 --queue ./queue --chunks 4 --local');
  }
  const format = formatFlag(parsed);
  const preset = value(parsed, 'preset');
  const result = await distributeRender({
    projectDir: store.dir,
    outPath: resolve(store.dir, out),
    queueDir: resolve(store.dir, queue),
    ...(value(parsed, 'chunks') === undefined ? {} : { chunks: number(parsed, 'chunks') }),
    ...(format === undefined ? {} : { format }),
    ...(preset === undefined ? {} : { preset: preset as Parameters<typeof distributeRender>[0]['preset'] }),
    ...(value(parsed, 'workers') === undefined ? {} : { workers: number(parsed, 'workers') }),
    ...(value(parsed, 'timeout') === undefined ? {} : { timeoutMs: number(parsed, 'timeout') * 1000 }),
    local: parsed.switches.has('local'),
  });
  if (parsed.switches.has('json')) {
    return { project: store.read(), note: '', raw: JSON.stringify({ ok: true, ...result }) };
  }
  return {
    project: store.read(),
    note: `Joined ${result.chunks} chunk${result.chunks === 1 ? '' : 's'} into ${out}; manifest ${result.manifestPath}.`,
  };
}

/** `worker` claims and renders jobs from a shared queue directory. */
export async function workerCommand(parsed: ParsedArgs, io: CliIo, json: boolean): Promise<number> {
  const queue = value(parsed, 'queue');
  if (queue === undefined) throw new UsageError('worker needs --queue <dir>: xuemint worker --queue ./queue [--max-jobs 1] [--poll 250]');
  const maxJobs = number(parsed, 'max-jobs', 1);
  const pollMs = number(parsed, 'poll', 250);
  const results = await runRenderWorker({ queueDir: resolve(io.cwd, queue), maxJobs, pollMs });
  if (json) {
    io.out(JSON.stringify({ ok: results.every((result) => result.ok), results }));
    return results.every((result) => result.ok) ? 0 : 1;
  }
  for (const result of results) {
    io.out(`${result.ok ? 'ok' : 'failed'}  ${result.id}  ${result.outPath}${result.error === null ? '' : ` — ${result.error}`}`);
  }
  io.out(`${results.length} job${results.length === 1 ? '' : 's'} processed`);
  return results.every((result) => result.ok) ? 0 : 1;
}
