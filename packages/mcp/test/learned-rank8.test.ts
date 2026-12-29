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
import { faceDetectorModel, faceMeshModel, samDecoderModel, samEncoderModel } from './rank8-fixtures.js';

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
  root = await mkdtemp(join(tmpdir(), 'xuemint mcp rank8 '));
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
  await writeFile(join(dir, '.xuemint', 'models', 'sam-enc.onnx'), samEncoderModel());
  await writeFile(join(dir, '.xuemint', 'models', 'sam-dec.onnx'), samDecoderModel(160, 90));
  await writeFile(join(dir, '.xuemint', 'models', 'face-det.onnx'), faceDetectorModel());
  await writeFile(join(dir, '.xuemint', 'models', 'face-mesh.onnx'), faceMeshModel());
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

describe('rank 8 MCP: MobileSAM subject prompts and Face Landmarker pipeline', () => {
  it('isolates a subject with the sam option and refuses model paths outside the project', async () => {
    const body = await call('subject', {
      project: dir,
      clipId: 'clp_card',
      sam: {
        encoder: '.xuemint/models/sam-enc.onnx',
        decoder: '.xuemint/models/sam-dec.onnx',
        box: [0.25, 0.25, 0.75, 0.75],
      },
      points: 8,
      store: false,
    });
    expect(body.ok).toBe(true);
    const subject = body.data?.subject as { coverage: number; sampleCount: number; path: Array<{ points: unknown[] }> };
    expect(subject.sampleCount).toBe(1);
    expect(subject.coverage).toBeGreaterThan(0.2);
    expect(subject.coverage).toBeLessThan(0.3);
    expect(subject.path[0]!.points).toHaveLength(8);
    const outside = await call('subject', {
      project: dir,
      clipId: 'clp_card',
      sam: { encoder: '../outside.onnx', decoder: '.xuemint/models/sam-dec.onnx', box: [0.25, 0.25, 0.75, 0.75] },
      store: false,
    });
    expect(outside.ok).toBe(false);
    expect(outside.code).toBe('INVALID_ARGS');
    const badBox = await call('subject', {
      project: dir,
      clipId: 'clp_card',
      sam: { encoder: '.xuemint/models/sam-enc.onnx', decoder: '.xuemint/models/sam-dec.onnx', box: [0.75, 0.25, 0.25, 0.75] },
      store: false,
    });
    expect(badBox.ok).toBe(false);
    expect(badBox.code).toBe('INVALID_ARGS');
  });

  it('detects face landmarks through the pipeline with preset and detector', async () => {
    const body = await call('landmarks', {
      project: dir,
      clipId: 'clp_card',
      preset: '.xuemint/models/face-mesh.onnx',
      detector: '.xuemint/models/face-det.onnx',
      refine: false,
    });
    expect(body.ok).toBe(true);
    expect(body.data?.count).toBe(1);
    const faces = body.data?.faces as Array<{ count: number; score: number; regions: { outline: unknown[]; landmarks: Record<string, unknown> } }>;
    expect(faces[0]!.count).toBe(478);
    expect(faces[0]!.score).toBeGreaterThan(0.99);
    expect(faces[0]!.regions.outline).toHaveLength(36);
    expect(faces[0]!.regions.landmarks.noseTip).toBeDefined();
    const missing = await call('landmarks', { project: dir, clipId: 'clp_card' });
    expect(missing.ok).toBe(false);
    expect(missing.code).toBe('INVALID_ARGS');
  });
});
