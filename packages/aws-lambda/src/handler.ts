import { applyBundleVariables, contentTypeFor, renderBundle, type BundleRenderOptions, type ProjectBundle } from '@xuemint/render';
import { XuemintError } from '@xuemint/schema';
import { z } from 'zod';
import { createS3Client, type S3Like } from './s3.js';
import type { AwsCredentials } from './sigv4.js';

const RANGE = z
  .object({
    start: z.number().finite().nonnegative(),
    end: z.number().finite().positive(),
  })
  .strict();

/** The Lambda event: render a project bundle from S3 to an output object in S3. */
export const RenderEventSchema = z
  .object({
    mode: z.enum(['render', 'chunk']).default('render'),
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

export type RenderEvent = z.infer<typeof RenderEventSchema>;

export type LambdaResult = {
  ok: true;
  bucket: string;
  key: string;
  files: Array<{ key: string; bytes: number }>;
  frames: number;
  duration: number;
  ms: number;
};

export type LambdaDeps = {
  s3: S3Like;
  /** Injectable for tests; defaults to `renderBundle` from `@xuemint/render`. */
  render?: typeof renderBundle;
  now?: () => number;
};

function describeIssues(issues: z.ZodIssue[]): string {
  return issues.map((issue) => `${issue.path.join('.') || '(root)'} ${issue.message}`).join('; ');
}

/**
 * Build the Lambda handler (BM13): read the project bundle from S3, render it with the shared
 * renderer and upload the output files back to S3. The first output file goes to `outKey`;
 * siblings (HLS segments, PNG frames) go to the same key prefix.
 */
export function createLambdaHandler(deps: LambdaDeps): (event: unknown) => Promise<LambdaResult> {
  const render = deps.render ?? renderBundle;
  const now = deps.now ?? Date.now;
  return async (event: unknown): Promise<LambdaResult> => {
    const started = now();
    const parsed = RenderEventSchema.safeParse(event);
    if (!parsed.success) {
      throw new XuemintError('INVALID_ARGS', `Invalid Lambda render event: ${describeIssues(parsed.error.issues)}`, { issues: parsed.error.issues });
    }
    const request = parsed.data;
    if (request.mode === 'chunk' && request.range === undefined) {
      throw new XuemintError('INVALID_ARGS', 'A chunk render needs a range { start, end }.', {});
    }
    const raw = await deps.s3.getObject(request.bucket, request.projectKey);
    let bundle: ProjectBundle;
    try {
      bundle = JSON.parse(Buffer.from(raw).toString('utf8')) as ProjectBundle;
    } catch {
      throw new XuemintError('INVALID_PROJECT', `The project bundle at s3://${request.bucket}/${request.projectKey} is not valid JSON.`, { bucket: request.bucket, key: request.projectKey });
    }
    const options: BundleRenderOptions = {
      ...(request.format === undefined ? {} : { format: request.format as BundleRenderOptions['format'] }),
      ...(request.preset === undefined ? {} : { preset: request.preset as BundleRenderOptions['preset'] }),
      ...(request.alpha === undefined ? {} : { alpha: request.alpha }),
      ...(request.range === undefined ? {} : { range: request.range }),
      ...(request.workers === undefined ? {} : { workers: request.workers }),
      ...(request.gpu === undefined ? {} : { gpu: request.gpu }),
      ...(request.outName === undefined ? {} : { outName: request.outName }),
    };
    const projectVariables = (bundle.project as { variables?: unknown[] }).variables;
    const declaredVariables = Array.isArray(projectVariables) ? projectVariables.length : 0;
    const effectiveBundle =
      request.variables === undefined && declaredVariables === 0
        ? bundle
        : applyBundleVariables(bundle, request.variables ?? {}, { strict: request.strictVariables === true });
    const rendered = await render(effectiveBundle, options);
    const prefix = request.outKey.includes('/') ? request.outKey.slice(0, request.outKey.lastIndexOf('/') + 1) : '';
    const files: Array<{ key: string; bytes: number }> = [];
    for (let index = 0; index < rendered.files.length; index += 1) {
      const file = rendered.files[index]!;
      const key = index === 0 ? request.outKey : `${prefix}${file.name}`;
      await deps.s3.putObject(request.bucket, key, file.bytes, contentTypeFor(file.name));
      files.push({ key, bytes: file.bytes.length });
    }
    return { ok: true, bucket: request.bucket, key: request.outKey, files, frames: rendered.result.frames, duration: rendered.result.duration, ms: now() - started };
  };
}

function envCredentials(): AwsCredentials {
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID;
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY;
  if (accessKeyId === undefined || secretAccessKey === undefined) {
    throw new XuemintError('INVALID_ARGS', 'AWS credentials are missing: set AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY.', {});
  }
  const sessionToken = process.env.AWS_SESSION_TOKEN;
  return { accessKeyId, secretAccessKey, ...(sessionToken === undefined || sessionToken === '' ? {} : { sessionToken }) };
}

/** The Lambda entry point (`dist/handler.handler`): S3 client from the function's environment. */
export const handler = async (event: unknown): Promise<LambdaResult> => {
  const region = process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION ?? 'us-east-1';
  return createLambdaHandler({ s3: createS3Client({ region, credentials: envCredentials }) })(event);
};
