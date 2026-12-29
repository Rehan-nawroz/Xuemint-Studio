import { createServer as createHttpServer, type Server } from 'node:http';
import { applyBundleVariables, contentTypeFor, renderBundle, type BundleRenderOptions, type ProjectBundle } from '@xuemint/render';
import { XuemintError } from '@xuemint/schema';
import { z } from 'zod';
import type { GcsLike } from './gcs.js';

const RANGE = z
  .object({
    start: z.number().finite().nonnegative(),
    end: z.number().finite().positive(),
  })
  .strict();

/** The POST /render body: render a project bundle from GCS to an output object in GCS. */
export const RenderRequestSchema = z
  .object({
    bucket: z.string().min(1).max(255),
    projectKey: z.string().min(1).max(1024),
    outKey: z.string().min(1).max(1024),
    format: z.string().min(1).max(32).optional(),
    preset: z.string().min(1).max(64).optional(),
    alpha: z.boolean().optional(),
    range: RANGE.optional(),
    workers: z.number().int().min(1).max(8).optional(),
    gpu: z.boolean().optional(),
    outName: z.string().min(1).max(200).optional(),
    variables: z.record(z.unknown()).optional(),
    strictVariables: z.boolean().optional(),
  })
  .strict();

export type RenderRequest = z.infer<typeof RenderRequestSchema>;

export type CloudRunResult = {
  ok: true;
  bucket: string;
  key: string;
  files: Array<{ key: string; bytes: number }>;
  frames: number;
  duration: number;
  ms: number;
};

export type RenderDeps = {
  gcs: GcsLike;
  /** Injectable for tests; defaults to `renderBundle` from `@xuemint/render`. */
  render?: typeof renderBundle;
  now?: () => number;
};

export type RenderApp = (request: Request) => Promise<Response>;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function statusFor(code: string): number {
  if (code === 'INVALID_ARGS' || code === 'INVALID_PROJECT') return 400;
  if (code === 'ASSET_UNREADABLE' || code === 'CLIP_NOT_FOUND' || code === 'ASSET_NOT_FOUND') return 404;
  return 500;
}

function describeIssues(issues: z.ZodIssue[]): string {
  return issues.map((issue) => `${issue.path.join('.') || '(root)'} ${issue.message}`).join('; ');
}

/**
 * The Cloud Run HTTP service (BM13): `GET /health` and `POST /render`. A render reads the
 * project bundle from GCS, renders it with the shared renderer and uploads the output files
 * back to GCS.
 */
export function createRenderApp(deps: RenderDeps): RenderApp {
  const render = deps.render ?? renderBundle;
  const now = deps.now ?? Date.now;
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/health') {
      return json(200, { ok: true, service: 'xuemint-cloud-run' });
    }
    if (request.method !== 'POST' || url.pathname !== '/render') {
      return json(404, { ok: false, error: { code: 'NOT_FOUND', message: `No route for ${request.method} ${url.pathname}.` } });
    }
    const started = now();
    try {
      let raw: unknown;
      try {
        raw = await request.json();
      } catch {
        throw new XuemintError('INVALID_ARGS', 'The request body is not valid JSON.', {});
      }
      const parsed = RenderRequestSchema.safeParse(raw);
      if (!parsed.success) {
        throw new XuemintError('INVALID_ARGS', `Invalid render request: ${describeIssues(parsed.error.issues)}`, { issues: parsed.error.issues });
      }
      const body = parsed.data;
      const bundleBytes = await deps.gcs.download(body.bucket, body.projectKey);
      let bundle: ProjectBundle;
      try {
        bundle = JSON.parse(Buffer.from(bundleBytes).toString('utf8')) as ProjectBundle;
      } catch {
        throw new XuemintError('INVALID_PROJECT', `The project bundle at gs://${body.bucket}/${body.projectKey} is not valid JSON.`, { bucket: body.bucket, key: body.projectKey });
      }
      const options: BundleRenderOptions = {
        ...(body.format === undefined ? {} : { format: body.format as BundleRenderOptions['format'] }),
        ...(body.preset === undefined ? {} : { preset: body.preset as BundleRenderOptions['preset'] }),
        ...(body.alpha === undefined ? {} : { alpha: body.alpha }),
        ...(body.range === undefined ? {} : { range: body.range }),
        ...(body.workers === undefined ? {} : { workers: body.workers }),
        ...(body.gpu === undefined ? {} : { gpu: body.gpu }),
        ...(body.outName === undefined ? {} : { outName: body.outName }),
      };
      const projectVariables = (bundle.project as { variables?: unknown[] }).variables;
      const declaredVariables = Array.isArray(projectVariables) ? projectVariables.length : 0;
      const effectiveBundle =
        body.variables === undefined && declaredVariables === 0
          ? bundle
          : applyBundleVariables(bundle, body.variables ?? {}, { strict: body.strictVariables === true });
      const rendered = await render(effectiveBundle, options);
      const prefix = body.outKey.includes('/') ? body.outKey.slice(0, body.outKey.lastIndexOf('/') + 1) : '';
      const files: Array<{ key: string; bytes: number }> = [];
      for (let index = 0; index < rendered.files.length; index += 1) {
        const file = rendered.files[index]!;
        const key = index === 0 ? body.outKey : `${prefix}${file.name}`;
        await deps.gcs.upload(body.bucket, key, file.bytes, contentTypeFor(file.name));
        files.push({ key, bytes: file.bytes.length });
      }
      const result: CloudRunResult = { ok: true, bucket: body.bucket, key: body.outKey, files, frames: rendered.result.frames, duration: rendered.result.duration, ms: now() - started };
      return json(200, result);
    } catch (error) {
      if (error instanceof XuemintError) {
        return json(statusFor(error.code), { ok: false, error: { code: error.code, message: error.message, details: error.details } });
      }
      return json(500, { ok: false, error: { code: 'INTERNAL', message: error instanceof Error ? error.message : String(error) } });
    }
  };
}

export type RunningServer = { server: Server; url: string; close: () => Promise<void> };

/** Start the Cloud Run HTTP service on `port` (Cloud Run injects `PORT`, default 8080). */
export function startServer(options: { port: number; host?: string; deps: RenderDeps }): Promise<RunningServer> {
  const app = createRenderApp(options.deps);
  const server = createHttpServer(async (req, res) => {
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const body = chunks.length === 0 ? undefined : Buffer.concat(chunks);
      const host = req.headers.host ?? `127.0.0.1:${options.port}`;
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (typeof value === 'string') headers.set(key, value);
      }
      const request = new Request(`http://${host}${req.url ?? '/'}`, {
        method: req.method ?? 'GET',
        headers,
        ...(body === undefined ? {} : { body: new Uint8Array(body) }),
      });
      const response = await app(request);
      res.statusCode = response.status;
      response.headers.forEach((value, key) => res.setHeader(key, value));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      res.statusCode = 500;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ ok: false, error: { code: 'INTERNAL', message: error instanceof Error ? error.message : String(error) } }));
    }
  });
  return new Promise((resolve) => {
    server.listen(options.port, options.host ?? '0.0.0.0', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : options.port;
      resolve({ server, url: `http://127.0.0.1:${port}`, close: () => new Promise<void>((done) => server.close(() => done())) });
    });
  });
}
