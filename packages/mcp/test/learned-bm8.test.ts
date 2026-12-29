import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ProjectStore } from '@xuemint/core';
import { parseProject, serializeProject } from '@xuemint/schema';
import { renderProject } from '@xuemint/render';
import { createServer } from '../src/server.js';
import { landmarkModel, redMatteModel } from './onnx-fixture.js';

const stubProbe = async () => ({ kind: 'image' as const, duration: 2, width: 64, height: 36 });

let root: string;
let dir: string;
let client: Client;
let close: () => Promise<void>;

type ToolResult = { content?: Array<{ type: string; text?: string }>; isError?: boolean };

async function call(name: string, args: Record<string, unknown>): Promise<{ ok: boolean; revision?: number; data?: Record<string, unknown>; code?: string; message?: string }> {
  const response = (await client.callTool({ name, arguments: args })) as ToolResult;
  return JSON.parse(response.content?.find((part) => part.type === 'text')?.text ?? '{}') as {
    ok: boolean;
    revision?: number;
    data?: Record<string, unknown>;
    code?: string;
    message?: string;
  };
}

const document = () =>
  parseProject({
    schemaVersion: 4,
    revision: 0,
    updatedAt: new Date(0).toISOString(),
    id: 'prj_test',
    name: 'Test film',
    width: 64,
    height: 36,
    fps: 10,
    background: '#000000',
    tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_card', assetId: 'ast_card', start: 0, duration: 1, in: 0 }] }],
    assets: [{ id: 'ast_card', kind: 'image', path: 'assets/card.png', duration: 2, width: 64, height: 36 }],
  });

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint mcp bm8 '));
  dir = join(root, 'film');
  await mkdir(join(dir, 'assets'), { recursive: true });
  await mkdir(join(dir, '.xuemint', 'models'), { recursive: true });
  await new Promise<void>((resolve, reject) => {
    execFile(
      'ffmpeg',
      ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=64x36', '-frames:v', '1', join(dir, 'assets', 'card.png')],
      (error) => (error ? reject(error) : resolve()),
    );
  });
  await writeFile(join(dir, '.xuemint', 'models', 'red.onnx'), redMatteModel());
  await writeFile(join(dir, '.xuemint', 'models', 'landmarks.onnx'), landmarkModel());
  await writeFile(join(dir, 'project.json'), serializeProject(document()));
  const server = await createServer({
    storeFor: (path) => ProjectStore.open(path, { probe: stubProbe }),
    render: renderProject,
    version: '0.0.0',
    author: { kind: 'agent', name: 'test' },
  });
  client = new Client({ name: 'xuemint-test', version: '0.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  close = async () => {
    await client.close();
    await server.close();
  };
});

afterEach(async () => {
  await close();
  await rm(root, { recursive: true, force: true });
});

describe('BM8 MCP: learned matte model and face landmarks', () => {
  it('isolates a subject with a learned ONNX matte model through the subject tool', async () => {
    const body = await call('subject', { project: dir, clipId: 'clp_card', model: { path: '.xuemint/models/red.onnx' }, points: 8, store: false });
    expect(body.ok).toBe(true);
    const subject = body.data?.subject as { coverage: number; sampleCount: number; path: Array<{ points: unknown[] }> };
    expect(subject.sampleCount).toBe(1);
    expect(subject.coverage).toBeGreaterThan(0.5);
    expect(subject.path[0]!.points).toHaveLength(8);
  });

  it('refuses a model path outside the project directory', async () => {
    const body = await call('subject', { project: dir, clipId: 'clp_card', model: { path: '../outside.onnx' }, store: false });
    expect(body.ok).toBe(false);
    expect(body.code).toBe('INVALID_ARGS');
  });

  it('detects face landmarks through the landmarks tool', async () => {
    const body = await call('landmarks', { project: dir, clipId: 'clp_card', model: '.xuemint/models/landmarks.onnx' });
    expect(body.ok).toBe(true);
    expect(body.data?.count).toBe(2);
    expect(body.data?.points).toEqual([
      { x: 0.25, y: 0.5 },
      { x: 0.75, y: 0.25 },
    ]);
  });
});
