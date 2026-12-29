import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ProjectStore } from '@xuemint/core';
import { parseProject, serializeProject, type Project } from '@xuemint/schema';
import { createServer } from '../src/server.js';

const stubProbe = async () => ({ kind: 'image' as const, duration: 1, width: 64, height: 36 });

let root: string;
let dir: string;
let client: Client;
let close: () => Promise<void>;
let captured: Project | null = null;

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

function document() {
  return parseProject({
    schemaVersion: 4,
    revision: 0,
    updatedAt: new Date(0).toISOString(),
    id: 'prj_mcp_vars',
    name: 'MCP Variables',
    width: 64,
    height: 36,
    fps: 10,
    background: '#000000',
    variables: [
      { id: 'name', kind: 'string', label: 'Name', default: 'World' },
      { id: 'accent', kind: 'color', label: 'Accent', default: '#6c5ce7' },
    ],
    tracks: [
      {
        id: 'trk_cap',
        kind: 'caption',
        clips: [{ id: 'clp_cap', start: 0, duration: 1, text: { value: 'Hello {{name}} {{accent}}', fontSize: 12, color: '#FFFFFF' } }],
      },
    ],
  });
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint mcp rank10 '));
  dir = join(root, 'film');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'project.json'), serializeProject(document()), 'utf8');
  captured = null;
  const server = await createServer({
    storeFor: (path) => ProjectStore.open(path, { probe: stubProbe }),
    render: async (project, options) => {
      captured = project;
      return { outPath: options.outPath, duration: 1, frames: 1 };
    },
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

describe('rank 10 MCP render and batch variables', () => {
  it('applies variables and declared defaults to project_render', async () => {
    const applied = await call('project_render', {
      project: dir,
      out: 'out/ada.mp4',
      variables: { name: 'Ada', accent: '#ff0000' },
    });
    expect(applied.ok).toBe(true);
    expect(captured?.tracks[0]!.clips[0]!.text!.value).toBe('Hello Ada #ff0000');

    const defaults = await call('project_render', { project: dir, out: 'out/default.mp4' });
    expect(defaults.ok).toBe(true);
    expect(captured?.tracks[0]!.clips[0]!.text!.value).toBe('Hello World #6c5ce7');

    const badColor = await call('project_render', { project: dir, out: 'out/bad.mp4', variables: { accent: 'red' } });
    expect(badColor.ok).toBe(false);
    expect(badColor.code).toBe('INVALID_ARGS');
    expect(badColor.message).toMatch(/colour/);

    const strict = await call('project_render', {
      project: dir,
      out: 'out/bad.mp4',
      variables: { extra: 1 },
      strictVariables: true,
    });
    expect(strict.ok).toBe(false);
    expect(strict.code).toBe('INVALID_ARGS');
    expect(strict.message).toMatch(/not declared/);
  });

  it('validates batch rows against declared variables and applies defaults', async () => {
    const ok = await call('batch_render', {
      project: dir,
      rows: [{ name: 'Ada' }, { name: 'Lin', accent: '#36b37e' }],
      out: 'renders/{name}.mp4',
      strictVariables: true,
    });
    expect(ok.ok).toBe(true);
    const manifest = ok.data as { completed: number; failed: number; rows: Array<{ status: string; error: string | null; unknown: string[] }> };
    expect(manifest.completed).toBe(2);
    expect(manifest.failed).toBe(0);

    const rowsFile = join(dir, 'rows.jsonl');
    await writeFile(rowsFile, '{"name":"Grace","extra":true}\n{"name":"Bad","accent":"red"}\n', 'utf8');
    const failed = await call('batch_render', {
      project: dir,
      rowsFile: 'rows.jsonl',
      out: 'renders/{name}.mp4',
      strictVariables: true,
    });
    expect(failed.ok).toBe(true);
    const failedManifest = failed.data as { completed: number; failed: number; rows: Array<{ status: string; error: string | null }> };
    expect((await stat(join(dir, 'renders', 'Ada.mp4'))).size).toBeGreaterThan(100);
    expect(failedManifest.failed).toBe(2);
    expect(failedManifest.rows[0]!.error).toMatch(/not declared/);
    expect(failedManifest.rows[1]!.error).toMatch(/colour/);
  });
});
