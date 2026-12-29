import { bundleFromDir } from '@xuemint/render';
import { EXPORT_FORMATS, XuemintError, type XuemintErrorCode } from '@xuemint/schema';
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

/** Validate a render config before calling Cloud Run; throws INVALID_ARGS on a bad value. */
export function validateRenderConfig(config: { format?: string; workers?: number; range?: { start: number; end: number } }): { ok: true } {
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
