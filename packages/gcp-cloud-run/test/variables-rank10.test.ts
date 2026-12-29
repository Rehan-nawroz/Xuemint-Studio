import { describe, expect, it } from 'vitest';
import { parseProject, XuemintError } from '@xuemint/schema';
import {
  createRenderApp,
  parseCloudRunBatchRows,
  renderBatchToCloudRun,
  renderToCloudRun,
  validateRenderConfig,
  type GcsLike,
} from '../src/index.js';

class FakeGcs implements GcsLike {
  readonly objects = new Map<string, Uint8Array>();
  async download(bucket: string, key: string): Promise<Uint8Array> {
    const found = this.objects.get(`${bucket}/${key}`);
    if (found === undefined) throw new XuemintError('ASSET_UNREADABLE', `missing gs://${bucket}/${key}`, { bucket, key });
    return found;
  }
  async upload(bucket: string, key: string, bytes: Uint8Array): Promise<void> {
    this.objects.set(`${bucket}/${key}`, bytes);
  }
}

function project() {
  return parseProject({
    schemaVersion: 4,
    revision: 0,
    updatedAt: new Date(0).toISOString(),
    id: 'prj_cloud_vars',
    name: 'Cloud Run Variables',
    width: 64,
    height: 36,
    fps: 10,
    background: '#000000',
    variables: [
      { id: 'name', kind: 'string', label: 'Name', default: 'World' },
      { id: 'accent', kind: 'color', label: 'Accent', default: '#6c5ce7' },
    ],
    tracks: [{ id: 'trk_cap', kind: 'caption', clips: [{ id: 'clp_cap', start: 0, duration: 1, text: { value: 'Hello {{name}} {{accent}}' } }] }],
  });
}

function fakeRender(captured: { text?: string } = {}) {
  return async (bundle: { project: { tracks: Array<{ clips: Array<{ text: { value: string } | null }> }> } }) => {
    captured.text = bundle.project.tracks[0]!.clips[0]!.text!.value;
    return {
      result: { outPath: '/tmp/film.mp4', duration: 1, frames: 1 },
      outName: 'film.mp4',
      files: [{ name: 'film.mp4', bytes: new Uint8Array([1, 2, 3]) }],
    };
  };
}

async function postRender(app: (request: Request) => Promise<Response>, body: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await app(new Request('http://service/render', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

describe('rank 10 GCP Cloud Run variables and batch renders', () => {
  it('applies declared variables and defaults in the render app', async () => {
    const gcs = new FakeGcs();
    await gcs.upload('bucket', 'sites/bundle.json', new TextEncoder().encode(JSON.stringify({ project: project(), files: {} })));
    const captured: { text?: string } = {};
    const app = createRenderApp({ gcs, render: fakeRender(captured) as never, now: () => 1000 });
    const applied = await postRender(app, {
      bucket: 'bucket',
      projectKey: 'sites/bundle.json',
      outKey: 'renders/ada.mp4',
      variables: { name: 'Ada', accent: '#ff0000' },
    });
    expect(applied.status).toBe(200);
    expect(applied.body.ok).toBe(true);
    expect(captured.text).toBe('Hello Ada #ff0000');

    const defaults = await postRender(app, { bucket: 'bucket', projectKey: 'sites/bundle.json', outKey: 'renders/default.mp4' });
    expect(defaults.status).toBe(200);
    expect(captured.text).toBe('Hello World #6c5ce7');

    const badColor = await postRender(app, {
      bucket: 'bucket',
      projectKey: 'sites/bundle.json',
      outKey: 'renders/bad.mp4',
      variables: { accent: 'red' },
    });
    expect(badColor.status).toBe(400);
    expect(badColor.body).toMatchObject({ ok: false, error: { code: 'INVALID_ARGS', message: expect.stringContaining('colour') } });

    const strict = await postRender(app, {
      bucket: 'bucket',
      projectKey: 'sites/bundle.json',
      outKey: 'renders/bad.mp4',
      variables: { extra: 1 },
      strictVariables: true,
    });
    expect(strict.status).toBe(400);
    expect(strict.body).toMatchObject({ ok: false, error: { code: 'INVALID_ARGS', message: expect.stringContaining('not declared') } });
  });

  it('validates and forwards variables through the SDK', async () => {
    const bodies: unknown[] = [];
    const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(
        JSON.stringify({ ok: true, bucket: 'bucket', key: 'renders/ada.mp4', files: [], frames: 1, duration: 1, ms: 1 }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;
    await renderToCloudRun({
      fetch: fetchImpl,
      serviceUrl: 'https://service.example',
      bucket: 'bucket',
      projectKey: 'sites/bundle.json',
      outKey: 'renders/ada.mp4',
      variables: { name: 'Ada' },
      strictVariables: true,
    });
    expect(bodies[0]).toMatchObject({ variables: { name: 'Ada' }, strictVariables: true, outKey: 'renders/ada.mp4' });
    expect(() => validateRenderConfig({ variables: { blob: 'x'.repeat(300 * 1024) } })).toThrow(/at most 262144 bytes/);
    expect(() => validateRenderConfig({ variables: [] as unknown as Record<string, unknown> })).toThrow(/JSON object/);
    await expect(
      renderToCloudRun({
        fetch: fetchImpl,
        serviceUrl: 'https://service.example',
        bucket: 'bucket',
        projectKey: 'sites/bundle.json',
        outKey: 'renders/ada.mp4',
        variables: { blob: 'x'.repeat(300 * 1024) },
      }),
    ).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    expect(bodies).toHaveLength(1);
  });

  it('runs JSONL batch rows over the service and keeps other rows on failure', async () => {
    const rows = parseCloudRunBatchRows(
      [
        '{"outputKey":"renders/ada.mp4","variables":{"name":"Ada"},"executionName":"ada"}',
        '{"outputKey":"renders/fail.mp4","variables":{"name":"Bad"}}',
        '{"outputKey":"renders/lin.mp4","variables":{"name":"Lin","accent":"#36b37e"}}',
      ].join('\n'),
    );
    const bodies: Array<Record<string, unknown>> = [];
    const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      bodies.push(body);
      if (body.outKey === 'renders/fail.mp4') {
        return new Response(JSON.stringify({ ok: false, error: { code: 'RENDER_FAILED', message: 'render exploded' } }), {
          status: 500,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({ ok: true, bucket: 'bucket', key: body.outKey, files: [], frames: 1, duration: 1, ms: 1 }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;
    const result = await renderBatchToCloudRun({
      fetch: fetchImpl,
      serviceUrl: 'https://service.example',
      bucket: 'bucket',
      projectKey: 'sites/bundle.json',
      rows,
      variables: { accent: '#6c5ce7' },
      strictVariables: true,
      maxConcurrent: 2,
      format: 'h264',
    });
    expect(result.completed).toBe(2);
    expect(result.failed).toBe(1);
    expect(result.rows.map((row) => row.status)).toEqual(['completed', 'failed', 'completed']);
    expect(result.rows[0]).toMatchObject({ executionName: 'ada', outputKey: 'renders/ada.mp4' });
    expect(result.rows[1]!.error).toContain('render exploded');
    const ada = bodies.find((body) => body.outKey === 'renders/ada.mp4')!;
    expect(ada.variables).toEqual({ accent: '#6c5ce7', name: 'Ada' });
    expect(ada.strictVariables).toBe(true);
    expect(ada.format).toBe('h264');
    await expect(
      renderBatchToCloudRun({ serviceUrl: 'https://service.example', bucket: 'b', projectKey: 'k', rows: [], maxConcurrent: 1 }),
    ).rejects.toMatchObject({ code: 'INVALID_ARGS' });
  });
});
