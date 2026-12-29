import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bundleFromDir, resolveFfmpeg, type BundleRenderResult } from '@xuemint/render';
import { parseProject, serializeProject, type Project } from '@xuemint/schema';
import {
  createLambdaHandler,
  createLambdaInvoker,
  createS3Client,
  deploySite,
  encodeRfc3986,
  renderToLambda,
  sigv4Headers,
  validateRenderConfig,
  type LambdaResult,
  type RenderEvent,
  type S3Like,
} from '../src/index.js';

const W = 64;
const H = 36;

function run(bin: string, args: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 32 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve(stdout);
    });
  });
}

class FakeS3 implements S3Like {
  readonly objects = new Map<string, { bytes: Uint8Array; contentType?: string }>();
  async getObject(bucket: string, key: string): Promise<Uint8Array> {
    const found = this.objects.get(`${bucket}/${key}`);
    if (found === undefined) throw new Error(`missing s3://${bucket}/${key}`);
    return found.bytes;
  }
  async putObject(bucket: string, key: string, bytes: Uint8Array, contentType?: string): Promise<void> {
    this.objects.set(`${bucket}/${key}`, { bytes, ...(contentType === undefined ? {} : { contentType }) });
  }
}

let dir: string;
let ffmpeg: string;
let previousEncoder: string | undefined;

function project(): Project {
  return parseProject({
    schemaVersion: 4,
    revision: 0,
    updatedAt: new Date(0).toISOString(),
    id: 'prj_lambda',
    name: 'Lambda',
    width: W,
    height: H,
    fps: 10,
    background: '#000000',
    assets: [{ id: 'ast_red', kind: 'image', path: 'assets/red.png', duration: 2, width: W, height: H }],
    tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_red', assetId: 'ast_red', start: 0, duration: 1, in: 0 }] }],
  });
}

beforeAll(async () => {
  const paths = await resolveFfmpeg();
  ffmpeg = paths.ffmpeg;
  dir = await mkdtemp(join(tmpdir(), 'xuemint lambda '));
  await mkdir(join(dir, 'assets'), { recursive: true });
  await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=red:s=${W}x${H}`, '-frames:v', '1', join(dir, 'assets', 'red.png')]);
  await writeFile(join(dir, 'project.json'), serializeProject(project()), 'utf8');
  previousEncoder = process.env.XUEMINT_ENCODER;
  process.env.XUEMINT_ENCODER = 'libx264';
});

afterAll(async () => {
  if (previousEncoder === undefined) delete process.env.XUEMINT_ENCODER;
  else process.env.XUEMINT_ENCODER = previousEncoder;
  await rm(dir, { recursive: true, force: true });
});

describe('BM13 AWS Lambda handler', () => {
  it('renders a project bundle from S3 and uploads the output back to S3', async () => {
    const s3 = new FakeS3();
    const bundle = await bundleFromDir(dir);
    await s3.putObject('bucket', 'sites/prj_lambda/bundle.json', new TextEncoder().encode(JSON.stringify(bundle)), 'application/json');
    const handler = createLambdaHandler({ s3, now: () => 5000 });
    const result = await handler({ bucket: 'bucket', projectKey: 'sites/prj_lambda/bundle.json', outKey: 'renders/film.mp4', format: 'h264' });
    expect(result.ok).toBe(true);
    expect(result.key).toBe('renders/film.mp4');
    expect(result.frames).toBe(10);
    expect(result.duration).toBeCloseTo(1, 5);
    expect(result.files).toHaveLength(1);
    const uploaded = s3.objects.get('bucket/renders/film.mp4');
    expect(uploaded?.contentType).toBe('video/mp4');
    expect(Buffer.from(uploaded!.bytes.subarray(4, 8)).toString('latin1')).toBe('ftyp');
  });

  it('renders a chunk range and rejects a chunk without a range', async () => {
    const s3 = new FakeS3();
    const bundle = await bundleFromDir(dir);
    await s3.putObject('bucket', 'bundle.json', new TextEncoder().encode(JSON.stringify(bundle)));
    const handler = createLambdaHandler({ s3 });
    const chunk = await handler({ mode: 'chunk', bucket: 'bucket', projectKey: 'bundle.json', outKey: 'chunks/0.mp4', format: 'h264', range: { start: 0, end: 0.5 } });
    expect(chunk.frames).toBe(5);
    await expect(handler({ mode: 'chunk', bucket: 'bucket', projectKey: 'bundle.json', outKey: 'chunks/1.mp4' })).rejects.toThrow(/range/);
  });

  it('uploads sibling outputs under the outKey prefix and rejects malformed events', async () => {
    const s3 = new FakeS3();
    await s3.putObject('bucket', 'bundle.json', new TextEncoder().encode(JSON.stringify({ project: project(), files: {} })));
    const fakeRender = async (): Promise<BundleRenderResult> => ({
      result: { outPath: '/tmp/film.m3u8', duration: 2, frames: 20 },
      outName: 'film.m3u8',
      files: [
        { name: 'film.m3u8', bytes: new Uint8Array([1, 2, 3]) },
        { name: 'film-seg000.ts', bytes: new Uint8Array([4, 5]) },
      ],
    });
    const handler = createLambdaHandler({ s3, render: fakeRender as unknown as typeof import('@xuemint/render').renderBundle });
    const result = await handler({ bucket: 'bucket', projectKey: 'bundle.json', outKey: 'out/film.m3u8', format: 'hls' });
    expect(result.files.map((file) => file.key)).toEqual(['out/film.m3u8', 'out/film-seg000.ts']);
    expect(s3.objects.get('bucket/out/film.m3u8')?.contentType).toBe('application/vnd.apple.mpegurl');
    expect(s3.objects.get('bucket/out/film-seg000.ts')?.contentType).toBe('video/mp2t');
    await expect(handler({ bucket: 'bucket' })).rejects.toThrow(/Invalid Lambda render event/);
    await expect(handler({ bucket: 'bucket', projectKey: 'bundle.json', outKey: 'out/x.mp4', extra: 1 })).rejects.toThrow(/Invalid Lambda render event/);
  });
});

describe('BM13 AWS Lambda SDK and SigV4', () => {
  it('signs requests with AWS Signature Version 4 and encodes keys per RFC 3986', () => {
    const headers = sigv4Headers({
      method: 'PUT',
      url: 'https://bucket.s3.us-east-1.amazonaws.com/renders/my%20film.mp4',
      headers: { 'content-type': 'video/mp4' },
      body: new Uint8Array([1, 2, 3]),
      region: 'us-east-1',
      service: 's3',
      credentials: { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'secret', sessionToken: 'token' },
      now: new Date('2026-01-02T03:04:05Z'),
    });
    expect(headers['x-amz-date']).toBe('20260102T030405Z');
    expect(headers['x-amz-security-token']).toBe('token');
    expect(headers['x-amz-content-sha256']).toMatch(/^[0-9a-f]{64}$/);
    expect(headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20260102\/us-east-1\/s3\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date;x-amz-security-token, Signature=[0-9a-f]{64}$/);
    expect(encodeRfc3986("a b!'()*")).toBe('a%20b%21%27%28%29%2A');
  });

  it('gets and puts objects through the fetch-based S3 client', async () => {
    const calls: Array<{ url: string; method: string; headers: Record<string, string>; body?: Uint8Array }> = [];
    const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ url: String(input), method: init?.method ?? 'GET', headers, ...(init?.body instanceof Uint8Array ? { body: init.body } : {}) });
      if ((init?.method ?? 'GET') === 'GET') return new Response(new Uint8Array([9, 8, 7]), { status: 200 });
      return new Response(null, { status: 200 });
    }) as unknown as typeof fetch;
    const s3 = createS3Client({ region: 'eu-west-1', credentials: { accessKeyId: 'AKID', secretAccessKey: 'secret' }, fetch: fakeFetch, now: () => new Date('2026-01-02T03:04:05Z') });
    const bytes = await s3.getObject('my-bucket', 'sites/a/bundle.json');
    expect([...bytes]).toEqual([9, 8, 7]);
    await s3.putObject('my-bucket', 'renders/film.mp4', new Uint8Array([1, 2]), 'video/mp4');
    expect(calls[0]!.url).toBe('https://my-bucket.s3.eu-west-1.amazonaws.com/sites/a/bundle.json');
    expect(calls[0]!.headers.authorization).toContain('/eu-west-1/s3/aws4_request');
    expect(calls[1]!.method).toBe('PUT');
    expect(calls[1]!.headers['content-type']).toBe('video/mp4');
    expect(calls[1]!.body).toEqual(new Uint8Array([1, 2]));
    const failing = createS3Client({ region: 'eu-west-1', credentials: { accessKeyId: 'AKID', secretAccessKey: 'secret' }, fetch: (async () => new Response('no', { status: 403 })) as unknown as typeof fetch });
    await expect(failing.getObject('b', 'k')).rejects.toThrow(/HTTP 403/);
    await expect(failing.putObject('b', 'k', new Uint8Array([1]))).rejects.toThrow(/HTTP 403/);
  });

  it('deploys a site bundle and invokes the Lambda with a signed request', async () => {
    const s3 = new FakeS3();
    const site = await deploySite({ s3, bucket: 'bucket', projectDir: dir });
    expect(site.key).toBe('sites/prj_lambda/bundle.json');
    expect(site.bytes).toBeGreaterThan(100);
    const stored = JSON.parse(Buffer.from(s3.objects.get('bucket/sites/prj_lambda/bundle.json')!.bytes).toString('utf8')) as { project: { id: string }; files: Record<string, string> };
    expect(stored.project.id).toBe('prj_lambda');
    expect(Object.keys(stored.files)).toEqual(['assets/red.png']);

    const seen: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
    const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      seen.push({ url: String(input), headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body instanceof Uint8Array ? new TextDecoder().decode(init.body) : String(init?.body ?? '') });
      const result: LambdaResult = { ok: true, bucket: 'bucket', key: 'renders/film.mp4', files: [{ key: 'renders/film.mp4', bytes: 1234 }], frames: 10, duration: 1, ms: 50 };
      return new Response(JSON.stringify(result), { status: 200 });
    }) as unknown as typeof fetch;
    const invoke = createLambdaInvoker({ region: 'us-east-1', functionName: 'xuemint-render-prod', credentials: { accessKeyId: 'AKID', secretAccessKey: 'secret' }, fetch: fakeFetch, now: () => new Date('2026-01-02T03:04:05Z') });
    const result = await renderToLambda({ invoke, bucket: 'bucket', projectKey: site.key, outKey: 'renders/film.mp4', format: 'h264', workers: 2 });
    expect(result.frames).toBe(10);
    expect(seen[0]!.url).toBe('https://lambda.us-east-1.amazonaws.com/2015-03-31/functions/xuemint-render-prod/invocations');
    expect(seen[0]!.headers.authorization).toContain('/us-east-1/lambda/aws4_request');
    const payload = JSON.parse(seen[0]!.body) as RenderEvent;
    expect(payload).toMatchObject({ mode: 'render', bucket: 'bucket', projectKey: site.key, outKey: 'renders/film.mp4', format: 'h264', workers: 2 });

    const failing = createLambdaInvoker({ region: 'us-east-1', functionName: 'fn', credentials: { accessKeyId: 'AKID', secretAccessKey: 'secret' }, fetch: (async () => new Response(JSON.stringify({ errorMessage: 'boom' }), { status: 200 })) as unknown as typeof fetch });
    await expect(failing(payload)).rejects.toThrow(/Lambda failed: boom/);
    const httpError = createLambdaInvoker({ region: 'us-east-1', functionName: 'fn', credentials: { accessKeyId: 'AKID', secretAccessKey: 'secret' }, fetch: (async () => new Response('no', { status: 500 })) as unknown as typeof fetch });
    await expect(httpError(payload)).rejects.toThrow(/HTTP 500/);
  });

  it('validates render config before invoking', () => {
    expect(validateRenderConfig({ format: 'h264', workers: 4, range: { start: 0, end: 1 } })).toEqual({ ok: true });
    expect(() => validateRenderConfig({ format: 'not-a-format' })).toThrow(/Format must be one of/);
    expect(() => validateRenderConfig({ workers: 9 })).toThrow(/workers/);
    expect(() => validateRenderConfig({ range: { start: 2, end: 1 } })).toThrow(/range/);
  });

  it('ships a SAM template and container Dockerfile for the function', async () => {
    const template = await readFile(new URL('../template.yaml', import.meta.url), 'utf8');
    expect(template).toContain('Transform: AWS::Serverless-2016-10-31');
    expect(template).toContain('AWS::Serverless::Function');
    expect(template).toContain('PackageType: Image');
    expect(template).toContain('DockerContext: ../..');
    expect(template).toContain('Dockerfile: packages/aws-lambda/Dockerfile');
    expect(template).toContain('EphemeralStorage');
    expect(template).toContain('S3CrudPolicy');
    expect(template).toContain('AWS::S3::Bucket');
    const dockerfile = await readFile(new URL('../Dockerfile', import.meta.url), 'utf8');
    expect(dockerfile).toContain('FROM public.ecr.aws/lambda/nodejs:22');
    expect(dockerfile).toContain('XUEMINT_FFMPEG');
    expect(dockerfile).toContain('CMD ["packages/aws-lambda/dist/handler.handler"]');
    expect(dockerfile).toContain('pnpm typecheck');
  });
});
