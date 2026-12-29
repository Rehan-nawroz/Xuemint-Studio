import { bundleFromDir } from '@xuemint/render';
import { EXPORT_FORMATS, XuemintError, parseVariableBatchRows, variablesPayloadProblem, type VariableBatchRow, type XuemintErrorCode } from '@xuemint/schema';
import type { GcsLike } from './gcs.js';
import { RenderRequestSchema, type CloudRunResult, type RenderRequest } from './server.js';

export type DeploySiteResult = { bucket: string; key: string; bytes: number };

/** Pack a project directory and upload the bundle to GCS once; reuse the key for many renders. */
export async function deploySite(options: { gcs: GcsLike; bucket: string; projectDir: string; key?: string }): Promise<DeploySiteResult> {
  const bundle = await bundleFromDir(options.projectDir);
  const bytes = new TextEncoder().encode(JSON.stringify(bundle));
  const key = options.key ?? `sites/${bundle.project.id}/bundle.json`;
  await options.gcs.upload(options.bucket, key, bytes, 'application/json');
  return { bucket: options.bucket, key, bytes: bytes.length };
}

/** Parse a JSONL batch file (one object per line with outputKey and optional variables). */
export function parseCloudRunBatchRows(raw: string, source = 'batch'): VariableBatchRow[] {
  return parseVariableBatchRows(raw, source);
}

/** Validate a render config before calling Cloud Run; throws INVALID_ARGS on a bad value. */
export function validateRenderConfig(config: {
  format?: string;
  workers?: number;
  range?: { start: number; end: number };
  variables?: Record<string, unknown>;
  strictVariables?: boolean;
}): { ok: true } {
  if (config.format !== undefined && !(EXPORT_FORMATS as readonly string[]).includes(config.format)) {
    throw new XuemintError('INVALID_ARGS', `Format must be one of: ${EXPORT_FORMATS.join(', ')}.`, { format: config.format });
  }
  if (config.workers !== undefined && (!Number.isInteger(config.workers) || config.workers < 1 || config.workers > 8)) {
    throw new XuemintError('INVALID_ARGS', 'workers must be an integer from 1 to 8.', { workers: config.workers });
  }
  if (config.range !== undefined) {
    const { start, end } = config.range;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) {
      throw new XuemintError('INVALID_ARGS', 'A render range needs a finite start and an end after it.', { range: config.range });
    }
  }
  if (config.variables !== undefined) {
    const problem = variablesPayloadProblem(config.variables);
    if (problem !== null) throw new XuemintError('INVALID_ARGS', problem, {});
  }
  return { ok: true };
}

export type RenderToCloudRunOptions = {
  fetch?: typeof fetch;
  serviceUrl: string;
  bucket: string;
  projectKey: string;
  outKey: string;
  format?: string;
  preset?: string;
  alpha?: boolean;
  range?: { start: number; end: number };
  workers?: number;
  gpu?: boolean;
  outName?: string;
  variables?: Record<string, unknown>;
  strictVariables?: boolean;
};

/** POST a render request to the deployed Cloud Run service and return its result. */
export async function renderToCloudRun(options: RenderToCloudRunOptions): Promise<CloudRunResult> {
  const { fetch: fetchImpl, serviceUrl, ...rest } = options;
  validateRenderConfig(rest);
  const request = RenderRequestSchema.parse(rest);
  const doFetch = fetchImpl ?? globalThis.fetch;
  const response = await doFetch(`${serviceUrl.replace(/\/+$/, '')}/render`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(request),
  });
  const text = await response.text();
  let parsed: unknown;
  try {
    parsed = text === '' ? undefined : JSON.parse(text);
  } catch {
    throw new XuemintError('RENDER_FAILED', `Cloud Run returned a non-JSON response (HTTP ${response.status}).`, { status: response.status });
  }
  if (!response.ok) {
    const error = (parsed as { error?: { code?: string; message?: string } } | undefined)?.error;
    throw new XuemintError((error?.code ?? 'RENDER_FAILED') as XuemintErrorCode, error?.message ?? `Cloud Run render failed with HTTP ${response.status}.`, { status: response.status });
  }
  return parsed as CloudRunResult;
}

/** Read the service health endpoint. */
export async function checkHealth(options: { fetch?: typeof fetch; serviceUrl: string }): Promise<{ ok: boolean; service?: string }> {
  const doFetch = options.fetch ?? globalThis.fetch;
  const response = await doFetch(`${options.serviceUrl.replace(/\/+$/, '')}/health`);
  if (!response.ok) throw new XuemintError('RENDER_FAILED', `Cloud Run health check failed with HTTP ${response.status}.`, { status: response.status });
  return (await response.json()) as { ok: boolean; service?: string };
}

export type { RenderRequest };


export type CloudRunBatchRowResult = {
  index: number;
  outputKey: string;
  executionName: string | null;
  status: 'completed' | 'failed';
  result?: CloudRunResult;
  error?: string;
};

export type CloudRunBatchResult = {
  rows: CloudRunBatchRowResult[];
  completed: number;
  failed: number;
};

export type RenderBatchToCloudRunOptions = {
  fetch?: typeof fetch;
  serviceUrl: string;
  bucket: string;
  projectKey: string;
  rows: VariableBatchRow[];
  format?: string;
  preset?: string;
  alpha?: boolean;
  workers?: number;
  gpu?: boolean;
  outName?: string;
  /** Shared variables merged under each row's own values. */
  variables?: Record<string, unknown>;
  strictVariables?: boolean;
  /** Rows rendered at once (default 4, 1..32). */
  maxConcurrent?: number;
  onRow?: (row: CloudRunBatchRowResult) => void;
};

/**
 * POST one Cloud Run render per JSONL batch row. The bundle is uploaded once (use deploySite); a
 * failed row records its error without discarding the other rows' renders.
 */
export async function renderBatchToCloudRun(options: RenderBatchToCloudRunOptions): Promise<CloudRunBatchResult> {
  if (options.rows.length === 0) throw new XuemintError('INVALID_ARGS', 'A Cloud Run batch needs at least one row.', {});
  const maxConcurrent = options.maxConcurrent ?? 4;
  if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1 || maxConcurrent > 32) {
    throw new XuemintError('INVALID_ARGS', 'maxConcurrent must be an integer from 1 to 32.', { maxConcurrent });
  }
  validateRenderConfig(options);
  const rows: CloudRunBatchRowResult[] = options.rows.map((row, index) => ({
    index,
    outputKey: row.outputKey,
    executionName: row.executionName ?? null,
    status: 'failed',
  }));
  let next = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = next;
      next += 1;
      const source = options.rows[index];
      const row = rows[index];
      if (source === undefined || row === undefined) return;
      try {
        const merged = { ...(options.variables ?? {}), ...(source.variables ?? {}) };
        const hasVariables = options.variables !== undefined || source.variables !== undefined;
        if (hasVariables) validateRenderConfig({ variables: merged });
        row.result = await renderToCloudRun({
          ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
          serviceUrl: options.serviceUrl,
          bucket: options.bucket,
          projectKey: options.projectKey,
          outKey: source.outputKey,
          ...(options.format === undefined ? {} : { format: options.format }),
          ...(options.preset === undefined ? {} : { preset: options.preset }),
          ...(options.alpha === undefined ? {} : { alpha: options.alpha }),
          ...(options.workers === undefined ? {} : { workers: options.workers }),
          ...(options.gpu === undefined ? {} : { gpu: options.gpu }),
          ...(options.outName === undefined ? {} : { outName: options.outName }),
          ...(hasVariables ? { variables: merged } : {}),
          ...(options.strictVariables === undefined ? {} : { strictVariables: options.strictVariables }),
        });
        row.status = 'completed';
      } catch (error) {
        row.status = 'failed';
        row.error = error instanceof Error ? error.message : String(error);
      }
      options.onRow?.(row);
    }
  };
  await Promise.all(Array.from({ length: Math.min(maxConcurrent, options.rows.length) }, () => worker()));
  const completed = rows.filter((row) => row.status === 'completed').length;
  return { rows, completed, failed: rows.length - completed };
}
