import { describe, expect, it } from 'vitest';
import { parseProject } from '@xuemint/schema';
import {
  createLambdaHandler,
  parseLambdaBatchRows,
  renderBatchToLambda,
  renderToLambda,
  validateRenderConfig,
  type LambdaResult,
  type RenderEvent,
  type S3Like,
} from '../src/index.js';

class FakeS3 implements S3Like {
  readonly objects = new Map<string, Uint8Array>();
  async getObject(bucket: string, key: string): Promise<Uint8Array> {
    const found = this.objects.get(`${bucket}/${key}`);
    if (found === undefined) throw new Error(`missing s3://${bucket}/${key}`);
    return found;
  }
  async putObject(bucket: string, key: string, bytes: Uint8Array): Promise<void> {
    this.objects.set(`${bucket}/${key}`, bytes);
  }
}

function project() {
  return parseProject({
    schemaVersion: 4,
    revision: 0,
    updatedAt: new Date(0).toISOString(),
    id: 'prj_lambda_vars',
    name: 'Lambda Variables',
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

function bundleBytes(): Uint8Array {
  return new TextEncoder().encode(JSON.stringify({ project: project(), files: {} }));
}

function fakeRender(captured: { text?: string; strict?: boolean } = {}) {
  return async (bundle: { project: { tracks: Array<{ clips: Array<{ text: { value: string } | null }> }> } }) => {
    captured.text = bundle.project.tracks[0]!.clips[0]!.text!.value;
    return {
      result: { outPath: '/tmp/film.mp4', duration: 1, frames: 1 },
      outName: 'film.mp4',
      files: [{ name: 'film.mp4', bytes: new Uint8Array([1, 2, 3]) }],
    };
  };
}

describe('rank 10 AWS Lambda variables and batch renders', () => {
  it('applies declared variables and defaults in the Lambda handler', async () => {
    const s3 = new FakeS3();
    await s3.putObject('bucket', 'sites/bundle.json', bundleBytes());
    const captured: { text?: string } = {};
    const handler = createLambdaHandler({ s3, render: fakeRender(captured) as never, now: () => 1000 });
    const result = await handler({
      bucket: 'bucket',
      projectKey: 'sites/bundle.json',
      outKey: 'renders/ada.mp4',
      variables: { name: 'Ada', accent: '#ff0000' },
    });
    expect(result.ok).toBe(true);
    expect(captured.text).toBe('Hello Ada #ff0000');

    await handler({ bucket: 'bucket', projectKey: 'sites/bundle.json', outKey: 'renders/default.mp4' });
    expect(captured.text).toBe('Hello World #6c5ce7');

    await expect(
      handler({
        bucket: 'bucket',
        projectKey: 'sites/bundle.json',
        outKey: 'renders/bad.mp4',
        variables: { name: 'Ada', accent: 'red' },
      }),
    ).rejects.toMatchObject({ code: 'INVALID_ARGS', message: expect.stringContaining('colour') });
    await expect(
      handler({
        bucket: 'bucket',
        projectKey: 'sites/bundle.json',
        outKey: 'renders/bad.mp4',
        variables: { name: 'Ada', extra: 1 },
        strictVariables: true,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_ARGS', message: expect.stringContaining('not declared') });
  });

  it('validates and forwards variables from the SDK and rejects oversized payloads', async () => {
    const seen: RenderEvent[] = [];
    const invoke = async (event: RenderEvent): Promise<LambdaResult> => {
      seen.push(event);
      return { ok: true, bucket: event.bucket, key: event.outKey, files: [], frames: 1, duration: 1, ms: 1 };
    };
    await renderToLambda({
      invoke,
      bucket: 'bucket',
      projectKey: 'sites/bundle.json',
      outKey: 'renders/ada.mp4',
      variables: { name: 'Ada' },
      strictVariables: true,
    });
    expect(seen[0]).toMatchObject({ variables: { name: 'Ada' }, strictVariables: true, outKey: 'renders/ada.mp4' });
    expect(() => validateRenderConfig({ variables: { blob: 'x'.repeat(300 * 1024) } })).toThrow(/at most 262144 bytes/);
    expect(() => validateRenderConfig({ variables: [] as unknown as Record<string, unknown> })).toThrow(/JSON object/);
    await expect(
      renderToLambda({
        invoke,
        bucket: 'bucket',
        projectKey: 'sites/bundle.json',
        outKey: 'renders/ada.mp4',
        variables: { blob: 'x'.repeat(300 * 1024) },
      }),
    ).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    expect(seen).toHaveLength(1);
  });

  it('runs JSONL batch rows, merging shared variables and keeping other rows on failure', async () => {
    const rows = parseLambdaBatchRows(
      [
        '{"outputKey":"renders/ada.mp4","variables":{"name":"Ada"},"executionName":"ada"}',
        '{"outputKey":"renders/fail.mp4","variables":{"name":"Bad"}}',
        '{"outputKey":"renders/lin.mp4","variables":{"name":"Lin","accent":"#36b37e"}}',
      ].join('\n'),
    );
    const seen: RenderEvent[] = [];
    const result = await renderBatchToLambda({
      invoke: async (event) => {
        seen.push(event);
        if (event.outKey === 'renders/fail.mp4') throw new Error('lambda exploded');
        return { ok: true, bucket: event.bucket, key: event.outKey, files: [], frames: 1, duration: 1, ms: 1 };
      },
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
    expect(result.rows[1]!.error).toContain('lambda exploded');
    const ada = seen.find((event) => event.outKey === 'renders/ada.mp4')!;
    expect(ada.variables).toEqual({ accent: '#6c5ce7', name: 'Ada' });
    expect(ada.strictVariables).toBe(true);
    expect(ada.format).toBe('h264');
    expect(ada.mode).toBe('render');
    await expect(
      renderBatchToLambda({ invoke: async () => ({ ok: true, bucket: 'b', key: 'k', files: [], frames: 1, duration: 1, ms: 1 }), bucket: 'b', projectKey: 'k', rows: [], maxConcurrent: 1 }),
    ).rejects.toMatchObject({ code: 'INVALID_ARGS' });
  });
});
