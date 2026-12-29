import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import {
  XuemintError,
  applyBatchVariables,
  durationOf,
  resolveOutputTemplate,
  type ExportFormat,
  type Project,
} from '@xuemint/schema';
import type { PresetName } from './presets.js';
import { renderProject } from './render.js';

/**
 * Batch and personalisation render: one output per row of a rows file, with row variables
 * applied to a copy of the project (template property values and `{{key}}` text placeholders).
 * A manifest records each row's status, output path, timings and error, and lets a later run
 * resume by skipping rows that already completed.
 */

export type BatchRowStatus = 'pending' | 'running' | 'completed' | 'failed' | 'skipped';

export type BatchRowResult = {
  index: number;
  outputPath: string;
  status: BatchRowStatus;
  durationMs: number | null;
  renderTimeMs: number | null;
  error: string | null;
  variables: Record<string, unknown>;
  unknown: string[];
};

export type BatchManifest = {
  version: 1;
  rowsPath: string | null;
  manifestPath: string;
  total: number;
  completed: number;
  failed: number;
  skipped: number;
  rows: BatchRowResult[];
};

export type BatchRenderOptions = {
  /** The project to render; each row works on a copy with its variables applied. */
  project: Project;
  /** The project directory that holds assets, fonts and luts. */
  projectDir: string;
  /** One object of variable values per output. */
  rows: Record<string, unknown>[];
  /** Output path template with `{index}` and `{key}` placeholders, for example `renders/{name}.mp4`. */
  outputTemplate: string;
  /** Base directory for relative output paths (default the project directory). */
  baseDir?: string;
  /** Manifest path; defaults to manifest.json beside the first output. */
  manifestPath?: string;
  /** Source rows file, recorded in the manifest. */
  rowsPath?: string;
  format?: ExportFormat;
  preset?: PresetName;
  /** Parallel frame workers per render, 1..8. */
  workers?: number;
  /** Rows rendered at once (default 1). */
  concurrency?: number;
  /** Stop scheduling new rows after the first failure. */
  failFast?: boolean;
  /** Reject row keys that are not declared in the project's variables. */
  strictVariables?: boolean;
  /** Skip rows already completed in an existing manifest whose output file exists. */
  resume?: boolean;
  onRow?: (row: BatchRowResult) => void;
};

function round(value: number, digits = 3): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function summarize(manifest: BatchManifest): BatchManifest {
  manifest.completed = manifest.rows.filter((row) => row.status === 'completed').length;
  manifest.failed = manifest.rows.filter((row) => row.status === 'failed').length;
  manifest.skipped = manifest.rows.filter((row) => row.status === 'skipped').length;
  return manifest;
}

async function writeManifest(manifest: BatchManifest): Promise<void> {
  await mkdir(dirname(manifest.manifestPath), { recursive: true });
  await writeFile(manifest.manifestPath, `${JSON.stringify(summarize(manifest), null, 2)}\n`, 'utf8');
}

/**
 * Render one output per row. Output paths come from the template; duplicate paths, a path that
 * collides with the manifest, and invalid row values fail before any render starts.
 */
export async function runBatchRender(options: BatchRenderOptions): Promise<BatchManifest> {
  const baseDir = resolve(options.baseDir ?? options.projectDir);
  const outputs = options.rows.map((row, index) => {
    const resolved = resolveOutputTemplate(options.outputTemplate, row, index);
    return isAbsolute(resolved) ? resolved : resolve(baseDir, resolved);
  });
  const seen = new Map<string, number>();
  for (const [index, outputPath] of outputs.entries()) {
    const previous = seen.get(outputPath);
    if (previous !== undefined) {
      throw new XuemintError('INVALID_ARGS', `Rows ${previous} and ${index} both resolve to ${outputPath}.`, { outputPath });
    }
    seen.set(outputPath, index);
  }
  const manifestPath = resolve(options.manifestPath ?? join(dirname(outputs[0]!), 'manifest.json'));
  if (seen.has(manifestPath)) {
    throw new XuemintError('INVALID_ARGS', `A batch row resolves to the manifest path ${manifestPath}.`, { manifestPath });
  }
  const rows: BatchRowResult[] = options.rows.map((variables, index) => ({
    index,
    outputPath: outputs[index]!,
    status: 'pending',
    durationMs: null,
    renderTimeMs: null,
    error: null,
    variables,
    unknown: [],
  }));
  const manifest: BatchManifest = {
    version: 1,
    rowsPath: options.rowsPath ?? null,
    manifestPath,
    total: rows.length,
    completed: 0,
    failed: 0,
    skipped: 0,
    rows,
  };
  if (options.resume === true && existsSync(manifestPath)) {
    try {
      const previous = JSON.parse(await readFile(manifestPath, 'utf8')) as Partial<BatchManifest>;
      for (const row of rows) {
        const old = previous.rows?.find((candidate) => candidate.index === row.index);
        if (old?.status === 'completed' && existsSync(row.outputPath)) {
          row.status = 'skipped';
          row.durationMs = old.durationMs ?? null;
          row.renderTimeMs = old.renderTimeMs ?? null;
        }
      }
    } catch {
      /* A corrupt manifest is ignored: every row renders again. */
    }
  }
  await writeManifest(manifest);
  const concurrency = Math.max(1, Math.min(8, Math.round(options.concurrency ?? 1)));
  let nextIndex = 0;
  let stopped = false;
  const renderRow = async (row: BatchRowResult): Promise<void> => {
    row.status = 'running';
    await writeManifest(manifest);
    const started = Date.now();
    try {
      const applied = applyBatchVariables(options.project, row.variables, { strict: options.strictVariables === true });
      row.unknown = applied.unknown;
      row.durationMs = round(durationOf(applied.project));
      await mkdir(dirname(row.outputPath), { recursive: true });
      await renderProject(applied.project, {
        projectDir: options.projectDir,
        outPath: row.outputPath,
        ...(options.format === undefined ? {} : { format: options.format }),
        ...(options.preset === undefined ? {} : { preset: options.preset }),
        ...(options.workers === undefined ? {} : { workers: options.workers }),
      });
      row.status = 'completed';
      row.renderTimeMs = Date.now() - started;
    } catch (error) {
      row.status = 'failed';
      row.renderTimeMs = Date.now() - started;
      row.error = error instanceof Error ? error.message : String(error);
      if (options.failFast === true) stopped = true;
    }
    options.onRow?.(row);
    await writeManifest(manifest);
  };
  const worker = async (): Promise<void> => {
    for (;;) {
      if (stopped) return;
      const index = nextIndex;
      nextIndex += 1;
      const row = rows[index];
      if (row === undefined) return;
      if (row.status === 'skipped') continue;
      await renderRow(row);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  if (stopped) {
    for (const row of rows) {
      if (row.status === 'pending') row.status = 'skipped';
    }
  }
  await writeManifest(manifest);
  return summarize(manifest);
}
