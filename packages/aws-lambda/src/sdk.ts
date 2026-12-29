import { bundleFromDir } from '@xuemint/render';
import { EXPORT_FORMATS, XuemintError, parseVariableBatchRows, variablesPayloadProblem, type VariableBatchRow } from '@xuemint/schema';
import { RenderEventSchema, type LambdaResult, type RenderEvent } from './handler.js';
import type { S3Like } from './s3.js';
import { sigv4Headers, type AwsCredentials } from './sigv4.js';

export type DeploySiteResult = { bucket: string; key: string; bytes: number };

/** Pack a project directory and upload the bundle to S3 once; reuse the key for many renders. */
export async function deploySite(options: { s3: S3Like; bucket: string; projectDir: string; key?: string }): Promise<DeploySiteResult> {
  const bundle = await bundleFromDir(options.projectDir);
  const bytes = new TextEncoder().encode(JSON.stringify(bundle));
  const key = options.key ?? `sites/${bundle.project.id}/bundle.json`;
  await options.s3.putObject(options.bucket, key, bytes, 'application/json');
  return { bucket: options.bucket, key, bytes: bytes.length };
}

export type LambdaInvoker = (payload: RenderEvent) => Promise<LambdaResult>;

/** Invoke a deployed Lambda function with SigV4-signed `Invoke` requests. */
export function createLambdaInvoker(options: {
  region: string;
  functionName: string;
  credentials: AwsCredentials | (() => Promise<AwsCredentials> | AwsCredentials);
  fetch?: typeof fetch;
  now?: () => Date;
}): LambdaInvoker {
  const doFetch = options.fetch ?? globalThis.fetch;
  return async (payload) => {
    const url = `https://lambda.${options.region}.amazonaws.com/2015-03-31/functions/${encodeURIComponent(options.functionName)}/invocations`;
    const body = new TextEncoder().encode(JSON.stringify(payload));
    const credentials = typeof options.credentials === 'function' ? await options.credentials() : options.credentials;
    const headers = sigv4Headers({ method: 'POST', url, headers: { 'content-type': 'application/json' }, body, region: options.region, service: 'lambda', credentials, ...(options.now === undefined ? {} : { now: options.now() }) });
    const response = await doFetch(url, { method: 'POST', headers, body });
    if (!response.ok) {
      throw new XuemintError('RENDER_FAILED', `Lambda invoke failed with HTTP ${response.status}.`, { status: response.status });
    }
    const text = await response.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new XuemintError('RENDER_FAILED', 'Lambda returned a non-JSON response.', {});
    }
    if (typeof parsed === 'object' && parsed !== null && 'errorMessage' in parsed) {
      throw new XuemintError('RENDER_FAILED', `Lambda failed: ${String((parsed as { errorMessage: unknown }).errorMessage)}`, {});
    }
    return parsed as LambdaResult;
  };
}

export type RenderToLambdaOptions = {
  invoke: LambdaInvoker;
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

/** Parse a JSONL batch file (one object per line with outputKey and optional variables). */
export function parseLambdaBatchRows(raw: string, source = 'batch'): VariableBatchRow[] {
  return parseVariableBatchRows(raw, source);
}

/** Validate a render config before starting a Lambda render; throws INVALID_ARGS on a bad value. */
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

/** Start a render on the deployed Lambda function and return its result. */
export async function renderToLambda(options: RenderToLambdaOptions): Promise<LambdaResult> {
  const { invoke, ...rest } = options;
  validateRenderConfig(rest);
  const event = RenderEventSchema.parse({ mode: 'render', ...rest });
  return invoke(event);
}


export type LambdaBatchRowResult = {
  index: number;
  outputKey: string;
  executionName: string | null;
  status: 'completed' | 'failed';
  result?: LambdaResult;
  error?: string;
};

export type LambdaBatchResult = {
  rows: LambdaBatchRowResult[];
  completed: number;
  failed: number;
};

export type RenderBatchToLambdaOptions = {
  invoke: LambdaInvoker;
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
  /** Rows invoked at once (default 4, 1..32). */
  maxConcurrent?: number;
  onRow?: (row: LambdaBatchRowResult) => void;
};

/**
 * Invoke one Lambda render per JSONL batch row. The project bundle is uploaded once (use
 * deploySite); a failed row records its error without discarding the other rows' renders.
 */
export async function renderBatchToLambda(options: RenderBatchToLambdaOptions): Promise<LambdaBatchResult> {
  if (options.rows.length === 0) throw new XuemintError('INVALID_ARGS', 'A Lambda batch needs at least one row.', {});
  const maxConcurrent = options.maxConcurrent ?? 4;
  if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1 || maxConcurrent > 32) {
    throw new XuemintError('INVALID_ARGS', 'maxConcurrent must be an integer from 1 to 32.', { maxConcurrent });
  }
  validateRenderConfig(options);
  const shared = {
    bucket: options.bucket,
    projectKey: options.projectKey,
    ...(options.format === undefined ? {} : { format: options.format }),
    ...(options.preset === undefined ? {} : { preset: options.preset }),
    ...(options.alpha === undefined ? {} : { alpha: options.alpha }),
    ...(options.workers === undefined ? {} : { workers: options.workers }),
    ...(options.gpu === undefined ? {} : { gpu: options.gpu }),
    ...(options.outName === undefined ? {} : { outName: options.outName }),
  };
  const rows: LambdaBatchRowResult[] = options.rows.map((row, index) => ({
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
        const event = RenderEventSchema.parse({
          mode: 'render',
          ...shared,
          outKey: source.outputKey,
          ...(hasVariables ? { variables: merged } : {}),
          ...(options.strictVariables === undefined ? {} : { strictVariables: options.strictVariables }),
        });
        row.result = await options.invoke(event);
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
