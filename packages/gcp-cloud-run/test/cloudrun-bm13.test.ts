import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bundleFromDir, resolveFfmpeg, type BundleRenderResult } from '@xuemint/render';
import { parseProject, serializeProject, XuemintError, type Project } from '@xuemint/schema';
import {
  checkHealth,
  createGcsClient,
  createRenderApp,
  deploySite,
  metadataToken,
  renderToCloudRun,
  startServer,
  validateRenderConfig,
  type CloudRunResult,
  type GcsLike,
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

class FakeGcs implements GcsLike {
  readonly objects = new Map<string, { bytes: Uint8Array; contentType?: string }>();
  async download(bucket: string, key: string): Promise<Uint8Array> {
    const found = this.objects.get(`${bucket}/${key}`);
    if (found === undefined) throw new XuemintError('ASSET_UNREADABLE', `missing gs://${bucket}/${key}`, { bucket, key });
    return found.bytes;
  }
  async upload(bucket: string, key: string, bytes: Uint8Array, contentType?: string): Promise<void> {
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
    id: 'prj_cloudrun',
    name: 'Cloud Run',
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
  dir = await mkdtemp(join(tmpdir(), 'xuemint cloudrun '));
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

describe('BM13 GCP Cloud Run service', () => {
  it('answers health checks and renders a bundle from GCS to GCS', async () => {
    const gcs = new FakeGcs();
    const bundle = await bundleFromDir(dir);
    await gcs.upload('bucket', 'sites/prj_cloudrun/bundle.json', new TextEncoder().encode(JSON.stringify(bundle)), 'application/json');
    const app = createRenderApp({ gcs, now: () => 9000 });
    const health = await app(new Request('http://service/health'));
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ ok: true, service: 'xuemint-cloud-run' });
    const response = await app(
      new Request('http://service/render', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ bucket: 'bucket', projectKey: 'sites/prj_cloudrun/bundle.json', outKey: 'renders/film.mp4', format: 'h264' }),
      }),
    );
    expect(response.status).toBe(200);
    const result = (await response.json()) as CloudRunResult;
    expect(result.ok).toBe(true);
    expect(result.key).toBe('renders/film.mp4');
    expect(result.frames).toBe(10);
    expect(result.duration).toBeCloseTo(1, 5);
    const uploaded = gcs.objects.get('bucket/renders/film.mp4');
    expect(uploaded?.contentType).toBe('video/mp4');
    expect(Buffer.from(uploaded!.bytes.subarray(4, 8)).toString('latin1')).toBe('ftyp');
  });

  it('renders a range chunk and uploads sibling outputs under the outKey prefix', async () => {
    const gcs = new FakeGcs();
    await gcs.upload('bucket', 'bundle.json', new TextEncoder().encode(JSON.stringify({ project: project(), files: {} })));
    const fakeRender = async (): Promise<BundleRenderResult> => ({
      result: { outPath: '/tmp/film.m3u8', duration: 2, frames: 20 },
      outName: 'film.m3u8',
      files: [
        { name: 'film.m3u8', bytes: new Uint8Array([1, 2, 3]) },
        { name: 'film-seg000.ts', bytes: new Uint8Array([4, 5]) },
      ],
    });
    const app = createRenderApp({ gcs, render: fakeRender as unknown as typeof import('@xuemint/render').renderBundle });
    const response = await app(
      new Request('http://service/render', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ bucket: 'bucket', projectKey: 'bundle.json', outKey: 'out/film.m3u8', format: 'hls', range: { start: 0, end: 1 } }),
      }),
    );
    expect(response.status).toBe(200);
    const result = (await response.json()) as CloudRunResult;
    expect(result.files.map((file) => file.key)).toEqual(['out/film.m3u8', 'out/film-seg000.ts']);
    expect(gcs.objects.get('bucket/out/film-seg000.ts')?.contentType).toBe('video/mp2t');
  });

  it('maps bad requests, missing bundles and unknown routes to HTTP errors', async () => {
    const gcs = new FakeGcs();
    const app = createRenderApp({ gcs });
    const badJson = await app(new Request('http://service/render', { method: 'POST', body: '{' }));
    expect(badJson.status).toBe(400);
    expect(((await badJson.json()) as { error: { code: string } }).error.code).toBe('INVALID_ARGS');
    const badBody = await app(new Request('http://service/render', { method: 'POST', body: JSON.stringify({ bucket: 'b' }) }));
    expect(badBody.status).toBe(400);
    const missing = await app(
      new Request('http://service/render', {
        method: 'POST',
        body: JSON.stringify({ bucket: 'bucket', projectKey: 'nope.json', outKey: 'out/film.mp4' }),
      }),
    );
    expect(missing.status).toBe(404);
    expect(((await missing.json()) as { error: { code: string } }).error.code).toBe('ASSET_UNREADABLE');
    const notFound = await app(new Request('http://service/other'));
    expect(notFound.status).toBe(404);
    const wrongMethod = await app(new Request('http://service/render'));
    expect(wrongMethod.status).toBe(404);
  });

  it('serves the app over a real HTTP server', async () => {
    const gcs = new FakeGcs();
    const running = await startServer({ port: 0, host: '127.0.0.1', deps: { gcs } });
    try {
      const health = await fetch(`${running.url}/health`);
      expect(health.status).toBe(200);
      expect(await health.json()).toEqual({ ok: true, service: 'xuemint-cloud-run' });
      const response = await fetch(`${running.url}/render`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ bucket: 'bucket', projectKey: 'missing.json', outKey: 'out/film.mp4' }),
      });
      expect(response.status).toBe(404);
    } finally {
      await running.close();
    }
  });
});

describe('BM13 GCP Cloud Run SDK and GCS client', () => {
  it('downloads and uploads objects through the fetch-based GCS client', async () => {
    const calls: Array<{ url: string; method: string; headers: Record<string, string>; body?: Uint8Array }> = [];
    const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ url: String(input), method: init?.method ?? 'GET', headers, ...(init?.body instanceof Uint8Array ? { body: init.body } : {}) });
      if ((init?.method ?? 'GET') === 'GET') return new Response(new Uint8Array([5, 6]), { status: 200 });
      return new Response(null, { status: 200 });
    }) as unknown as typeof fetch;
    const gcs = createGcsClient({ token: 'tok', fetch: fakeFetch });
    expect([...(await gcs.download('my-bucket', 'sites/a/bundle.json'))]).toEqual([5, 6]);
    await gcs.upload('my-bucket', 'renders/film.mp4', new Uint8Array([1, 2]), 'video/mp4');
    expect(calls[0]!.url).toBe('https://storage.googleapis.com/storage/v1/b/my-bucket/o/sites%2Fa%2Fbundle.json?alt=media');
    expect(calls[0]!.headers.authorization).toBe('Bearer tok');
    expect(calls[1]!.url).toBe('https://storage.googleapis.com/upload/storage/v1/b/my-bucket/o?uploadType=media&name=renders%2Ffilm.mp4');
    expect(calls[1]!.headers['content-type']).toBe('video/mp4');
    expect(calls[1]!.body).toEqual(new Uint8Array([1, 2]));
    const failing = createGcsClient({ token: async () => 'tok', fetch: (async () => new Response('no', { status: 403 })) as unknown as typeof fetch });
    await expect(failing.download('b', 'k')).rejects.toThrow(/HTTP 403/);
    await expect(failing.upload('b', 'k', new Uint8Array([1]))).rejects.toThrow(/HTTP 403/);
  });

  it('reads an access token from the metadata server', async () => {
    const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      expect(String(input)).toContain('metadata.google.internal');
      expect((init?.headers as Record<string, string>)['Metadata-Flavor']).toBe('Google');
      return new Response(JSON.stringify({ access_token: 'meta-token' }), { status: 200 });
    }) as unknown as typeof fetch;
    expect(await metadataToken(fakeFetch)).toBe('meta-token');
    const failing = (async () => new Response('{}', { status: 500 })) as unknown as typeof fetch;
    await expect(metadataToken(failing)).rejects.toThrow(/HTTP 500/);
  });

  it('deploys a site bundle and calls the Cloud Run service', async () => {
    const gcs = new FakeGcs();
    const site = await deploySite({ gcs, bucket: 'bucket', projectDir: dir });
    expect(site.key).toBe('sites/prj_cloudrun/bundle.json');
    const stored = JSON.parse(Buffer.from(gcs.objects.get('bucket/sites/prj_cloudrun/bundle.json')!.bytes).toString('utf8')) as { project: { id: string }; files: Record<string, string> };
    expect(stored.project.id).toBe('prj_cloudrun');
    expect(Object.keys(stored.files)).toEqual(['assets/red.png']);

    const seen: Array<{ url: string; body: string }> = [];
    const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/health')) return new Response(JSON.stringify({ ok: true, service: 'xuemint-cloud-run' }), { status: 200 });
      seen.push({ url, body: init?.body instanceof Uint8Array ? new TextDecoder().decode(init.body) : String(init?.body ?? '') });
      const result: CloudRunResult = { ok: true, bucket: 'bucket', key: 'renders/film.mp4', files: [{ key: 'renders/film.mp4', bytes: 1234 }], frames: 10, duration: 1, ms: 50 };
      return new Response(JSON.stringify(result), { status: 200 });
    }) as unknown as typeof fetch;
    const result = await renderToCloudRun({ fetch: fakeFetch, serviceUrl: 'https://xuemint-render.example.run.app/', bucket: 'bucket', projectKey: site.key, outKey: 'renders/film.mp4', format: 'h264', workers: 2 });
    expect(result.frames).toBe(10);
    expect(seen[0]!.url).toBe('https://xuemint-render.example.run.app/render');
    expect(JSON.parse(seen[0]!.body)).toMatchObject({ bucket: 'bucket', projectKey: site.key, outKey: 'renders/film.mp4', format: 'h264', workers: 2 });
    expect(await checkHealth({ fetch: fakeFetch, serviceUrl: 'https://xuemint-render.example.run.app' })).toEqual({ ok: true, service: 'xuemint-cloud-run' });

    const failing = (async () => new Response(JSON.stringify({ ok: false, error: { code: 'INVALID_ARGS', message: 'bad format' } }), { status: 400 })) as unknown as typeof fetch;
    await expect(renderToCloudRun({ fetch: failing, serviceUrl: 'https://x', bucket: 'b', projectKey: 'k', outKey: 'o' })).rejects.toThrow(/bad format/);
    const nonJson = (async () => new Response('<html>', { status: 502 })) as unknown as typeof fetch;
    await expect(renderToCloudRun({ fetch: nonJson, serviceUrl: 'https://x', bucket: 'b', projectKey: 'k', outKey: 'o' })).rejects.toThrow(/non-JSON/);
  });

  it('validates render config before calling Cloud Run', () => {
    expect(validateRenderConfig({ format: 'h264', workers: 4, range: { start: 0, end: 1 } })).toEqual({ ok: true });
    expect(() => validateRenderConfig({ format: 'nope' })).toThrow(/Format must be one of/);
    expect(() => validateRenderConfig({ workers: 0 })).toThrow(/workers/);
    expect(() => validateRenderConfig({ range: { start: 1, end: 1 } })).toThrow(/range/);
  });

  it('ships a Dockerfile, Cloud Build pipeline and Terraform module', async () => {
    const dockerfile = await readFile(new URL('../Dockerfile', import.meta.url), 'utf8');
    expect(dockerfile).toContain('FROM node:22-bookworm-slim');
    expect(dockerfile).toContain('ffmpeg');
    expect(dockerfile).toContain('EXPOSE 8080');
    expect(dockerfile).toContain('CMD ["node", "packages/gcp-cloud-run/dist/main.js"]');
    const cloudbuild = await readFile(new URL('../cloudbuild.yaml', import.meta.url), 'utf8');
    expect(cloudbuild).toContain('packages/gcp-cloud-run/Dockerfile');
    expect(cloudbuild).toContain('run');
    expect(cloudbuild).toContain('deploy');
    const main = await readFile(new URL('../terraform/main.tf', import.meta.url), 'utf8');
    expect(main).toContain('google_cloud_run_v2_service');
    expect(main).toContain('google_storage_bucket');
    expect(main).toContain('google_service_account');
    expect(main).toContain('roles/storage.objectAdmin');
    expect(main).toContain('container_port = 8080');
    const outputs = await readFile(new URL('../terraform/outputs.tf', import.meta.url), 'utf8');
    expect(outputs).toContain('service_url');
    expect(outputs).toContain('bucket_name');
  });
});
