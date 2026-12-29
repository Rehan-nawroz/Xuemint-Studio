import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ProjectStore } from '@xuemint/core';
import { EFFECTCRAFT_ROADMAP, parseProject, serializeProject } from '@xuemint/schema';
import { createServer } from '../src/server.js';
import { renderProject } from '@xuemint/render';

const stubProbe = async () => ({ kind: 'video' as const, duration: 10, width: 320, height: 180 });

let root: string;
let dir: string;
let client: Client;
let close: () => Promise<void>;

type ToolResult = { content?: Array<{ type: string; text?: string }>; isError?: boolean };

async function call(name: string, args: Record<string, unknown>): Promise<{ ok: boolean; data?: Record<string, unknown> }> {
  const response = (await client.callTool({ name, arguments: args })) as ToolResult;
  return JSON.parse(response.content?.find((part) => part.type === 'text')?.text ?? '{}') as {
    ok: boolean;
    data?: Record<string, unknown>;
  };
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint mcp vfx '));
  dir = join(root, 'film');
  await mkdir(dir, { recursive: true });
  const project = parseProject({
    schemaVersion: 1,
    id: 'prj_test',
    name: 'Test film',
    width: 320,
    height: 180,
    fps: 10,
    background: '#0F1F1B',
    tracks: [{ id: 'trk_v1', kind: 'video', clips: [] }],
    assets: [],
    revision: 0,
    updatedAt: new Date(0).toISOString(),
  });
  await writeFile(join(dir, 'project.json'), serializeProject(project));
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

describe('vfx_list registry metadata (rank 5)', () => {
  it('returns the built-in VFX registry, EffectCraft coverage and the missing-effect roadmap', async () => {
    const body = await call('vfx_list', {});
    expect(body.ok).toBe(true);
    const data = body.data as {
      vfx: unknown[];
      builtin: Array<{
        id: string;
        name: string;
        category: string;
        description: string;
        strength: string;
        tags: string[];
        params: Array<{ id: string; default: number; minimum: number; maximum: number }>;
        effectcraft: string[];
        effectcraftStyle?: string;
      }>;
      categories: Array<{ id: string; label: string }>;
      coverage: { total: number; covered: number; missing: number; partial: number; categories: unknown[] };
      roadmap: Array<{ id: string; tier: number }>;
      layerStyles: Array<{ id: string; xuemint: string | null }>;
      blendModes: string[];
      missing: Array<{ id: string; xuemint: string[] }>;
    };
    expect(data.vfx).toEqual([]);
    expect(data.builtin).toHaveLength(62);
    expect(data.categories).toHaveLength(10);
    expect(data.coverage).toMatchObject({ total: 308, covered: 52, missing: 256, partial: 1 });
    expect(data.coverage.categories).toHaveLength(21);
    expect(data.roadmap).toHaveLength(EFFECTCRAFT_ROADMAP.length);
    expect(data.roadmap.filter((item) => item.tier === 1)).toHaveLength(14);
    expect(data.layerStyles).toHaveLength(9);
    expect(data.blendModes).toHaveLength(38);
    expect(data.missing).toHaveLength(256);
    expect(data.missing.every((effect) => effect.xuemint.length === 0)).toBe(true);
    const shadow = data.builtin.find((spec) => spec.id === 'layer-drop-shadow')!;
    expect(shadow).toMatchObject({
      name: 'Drop Shadow',
      category: 'layer',
      effectcraft: ['ec.perspective.dropshadow'],
      effectcraftStyle: 'dropShadow',
    });
    expect(shadow.params).toEqual([
      expect.objectContaining({ id: 'strength', default: 1, minimum: 0, maximum: 2 }),
    ]);
    expect(shadow.description).toContain('shadow');
    expect(shadow.tags).toContain('layer-style');
    expect(shadow.strength).toContain('Offset 6 px');
  });
});
