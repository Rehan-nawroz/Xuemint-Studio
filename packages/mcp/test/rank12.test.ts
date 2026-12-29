import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ProjectStore, exportAaf, exportEdl, exportFcpxml, exportOmf, exportOtio } from '@xuemint/core';
import { parseProject, serializeProject } from '@xuemint/schema';
import { createServer } from '../src/server.js';

const stubProbe = async (file: string) =>
  file.toLowerCase().endsWith('.wav')
    ? { kind: 'audio' as const, duration: 2, width: null, height: null }
    : { kind: 'video' as const, duration: 2, width: 64, height: 36 };

let root: string;
let dir: string;
let client: Client;
let close: () => Promise<void>;

type ToolResult = { content?: Array<{ type: string; text?: string }>; isError?: boolean };

async function call(
  name: string,
  args: Record<string, unknown>,
): Promise<{ ok: boolean; revision?: number; data?: Record<string, unknown>; code?: string; message?: string }> {
  const response = (await client.callTool({ name, arguments: args })) as ToolResult;
  return JSON.parse(response.content?.find((part) => part.type === 'text')?.text ?? '{}') as {
    ok: boolean;
    revision?: number;
    data?: Record<string, unknown>;
    code?: string;
    message?: string;
  };
}

function projectDocument() {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_mcp_rank12',
    name: 'MCP Rank 12',
    width: 64,
    height: 36,
    fps: 10,
    background: '#000000',
    revision: 0,
    updatedAt: new Date(0).toISOString(),
    assets: [],
    tracks: [],
  });
}

function sourceProject() {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_mcp_rank12_src',
    name: 'Source Timeline',
    width: 64,
    height: 36,
    fps: 10,
    background: '#000000',
    revision: 0,
    updatedAt: new Date(0).toISOString(),
    assets: [
      { id: 'ast_v', kind: 'video', path: 'assets/shot.mp4', duration: 2, width: 64, height: 36, hasAudio: false },
      { id: 'ast_a', kind: 'audio', path: 'assets/tone.wav', duration: 2, width: null, height: null, hasAudio: true },
    ],
    compositions: [],
    tracks: [
      {
        id: 'trk_v',
        kind: 'video',
        name: 'Video 1',
        clips: [{ id: 'clp_v', assetId: 'ast_v', start: 0, duration: 1, in: 0.5, speed: 1, volume: 1, text: null }],
      },
      {
        id: 'trk_a',
        kind: 'audio',
        name: 'Audio 1',
        clips: [{ id: 'clp_a', assetId: 'ast_a', start: 0, duration: 1, in: 0, speed: 1, volume: 1, text: null }],
      },
    ],
  });
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint mcp rank12 '));
  dir = join(root, 'film');
  await mkdir(join(dir, 'assets'), { recursive: true });
  await writeFile(join(dir, 'project.json'), serializeProject(projectDocument()), 'utf8');
  const server = await createServer({
    storeFor: (path) => ProjectStore.open(path, { probe: stubProbe }),
    render: async (project, options) => ({ outPath: options.outPath, duration: 1, frames: 1 }),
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

describe('rank 12 MCP timeline imports', () => {
  it('imports FCPXML, OTIO, EDL, AAF and OMF through the interop tool', async () => {
    await writeFile(join(dir, 'assets', 'shot.mp4'), Buffer.from('video-bytes'));
    await writeFile(join(dir, 'assets', 'tone.wav'), Buffer.from('audio-bytes'));
    const source = sourceProject();
    await writeFile(join(dir, 'timeline.fcpxml'), exportFcpxml(source), 'utf8');
    await writeFile(join(dir, 'timeline.otio'), exportOtio(source), 'utf8');
    await writeFile(join(dir, 'timeline.edl'), exportEdl(source), 'utf8');
    await writeFile(join(dir, 'timeline.aaf'), exportAaf(source, { now: new Date('2026-01-02T03:04:05Z') }));
    await writeFile(join(dir, 'timeline.omf'), exportOmf(source));

    const otio = await call('interop', { project: dir, action: 'otio-import', file: 'timeline.otio', at: 1 });
    expect(otio.ok).toBe(true);
    expect(otio.data).toMatchObject({ format: 'otio', name: 'Source Timeline', fps: 10, tracks: 2, clips: 2, missing: [] });

    const fcpxml = await call('interop', { project: dir, action: 'fcpxml-import', file: 'timeline.fcpxml' });
    expect(fcpxml.ok).toBe(true);
    expect(fcpxml.data).toMatchObject({ format: 'fcpxml', width: 64, height: 36, fps: 10, tracks: 2, clips: 2 });

    const edl = await call('interop', { project: dir, action: 'edl-import', file: 'timeline.edl', fps: 10 });
    expect(edl.ok).toBe(true);
    expect(edl.data).toMatchObject({ format: 'edl', fps: 10, tracks: 2, clips: 2 });

    const aaf = await call('interop', { project: dir, action: 'aaf-import', file: 'timeline.aaf' });
    expect(aaf.ok).toBe(true);
    expect(aaf.data).toMatchObject({ format: 'aaf', width: 64, height: 36, fps: 10, tracks: 2, clips: 2 });

    const omf = await call('interop', { project: dir, action: 'omf-import', file: 'timeline.omf' });
    expect(omf.ok).toBe(true);
    expect(omf.data).toMatchObject({ format: 'omf', fps: 10, tracks: 1, clips: 1 });

    const project = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      assets: Array<{ id: string; kind: string; path: string }>;
      tracks: Array<{ kind: string; clips: Array<{ assetId: string | null; start: number; duration: number; in: number }> }>;
    };
    expect(project.assets.length).toBe(2);
    expect(project.assets.map((asset) => asset.kind).sort()).toEqual(['audio', 'video']);
    expect(project.tracks.flatMap((track) => track.clips).length).toBe(9);
  });

  it('reports missing media and rejects unsafe or malformed imports', async () => {
    const timeline = {
      OTIO_SCHEMA: 'Timeline.1',
      name: 'Missing',
      tracks: {
        OTIO_SCHEMA: 'Stack.1',
        children: [
          {
            OTIO_SCHEMA: 'Track.1',
            name: 'V1',
            kind: 'Video',
            children: [
              {
                OTIO_SCHEMA: 'Clip.1',
                name: 'gone',
                source_range: { OTIO_SCHEMA: 'TimeRange.1', start_time: { rate: 10, value: 0 }, duration: { rate: 10, value: 10 } },
                media_reference: { OTIO_SCHEMA: 'ExternalReference.1', target_url: 'assets/gone.mp4' },
              },
            ],
          },
        ],
      },
    };
    await writeFile(join(dir, 'missing.otio'), JSON.stringify(timeline), 'utf8');
    const missing = await call('interop', { project: dir, action: 'otio-import', file: 'missing.otio' });
    expect(missing.ok).toBe(false);
    expect(missing.code).toBe('INVALID_ARGS');
    expect(missing.message).toContain('no clips with available media');

    await writeFile(join(dir, 'entity.fcpxml'), '<!DOCTYPE fcpxml [<!ENTITY x "boom">]><fcpxml/>', 'utf8');
    const entity = await call('interop', { project: dir, action: 'fcpxml-import', file: 'entity.fcpxml' });
    expect(entity.ok).toBe(false);
    expect(entity.code).toBe('INVALID_ARGS');
    expect(entity.message).toMatch(/entity declarations/i);

    const outside = await call('interop', { project: dir, action: 'fcpxml-import', file: '../outside.fcpxml' });
    expect(outside.ok).toBe(false);
    expect(outside.code).toBe('INVALID_ARGS');
  });
});
