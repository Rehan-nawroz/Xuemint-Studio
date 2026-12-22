import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ProjectStore } from '@xuemint/core';
import { opNames } from '@xuemint/core';
import { probeMedia, renderProject } from '@xuemint/render';
import { parseProject, serializeProject } from '@xuemint/schema';
import { createServer, type ServerDeps } from '../src/server.js';
import { toolName } from '../src/tools.js';

const stubProbe = async () => ({ kind: 'video' as const, duration: 10, width: 320, height: 180 });

type Harness = { client: Client; close(): Promise<void> };

let root: string;
let dir: string;
let harness: Harness;

const document = (revision = 0) =>
  parseProject({
    schemaVersion: 1,
    id: 'prj_test',
    name: 'Test film',
    width: 320,
    height: 180,
    fps: 10,
    background: '#0F1F1B',
    tracks: [{ id: 'trk_v1', kind: 'video', clips: [] }],
    assets: [{ id: 'ast_a', kind: 'video', path: 'assets/ast_a.mp4', duration: 10, width: 320, height: 180 }],
    revision,
    updatedAt: new Date(0).toISOString(),
  });

async function writeProject(path: string, project: ReturnType<typeof document>): Promise<void> {
  await mkdir(join(path, 'assets'), { recursive: true });
  await writeFile(join(path, 'assets', 'ast_a.mp4'), 'not real media');
  await writeFile(join(path, 'project.json'), serializeProject(project));
}

function text(result: unknown): string {
  const content = (result as { content?: Array<{ type: string; text?: string }> }).content ?? [];
  return content.find((part) => part.type === 'text')?.text ?? '';
}

async function connect(deps: ServerDeps): Promise<Harness> {
  const server = await createServer(deps);
  const client = new Client({ name: 'xuemint-test', version: '0.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint mcp '));
  dir = join(root, 'film');
  await writeProject(dir, document());
  harness = await connect({
    storeFor: (path) => ProjectStore.open(path, { probe: stubProbe }),
    render: renderProject,
    version: '0.0.0',
    author: { kind: 'agent', name: 'test' },
  });
});

afterEach(async () => {
  await harness.close();
  await rm(root, { recursive: true, force: true });
});

describe('the MCP surface', () => {
  it('maps an operation name to a tool name', () => {
    expect(toolName('clip.setText')).toBe('clip_set_text');
    expect(toolName('clip.split')).toBe('clip_split');
  });

  it('lists a tool per operation plus the batch and project tools', async () => {
    const names = (await harness.client.listTools()).tools.map((tool) => tool.name);
    const expected = [
      ...opNames().map(toolName),
      'canvas_apply',
      'canvas_read',
      'film_inspect',
      'motion_init',
      'motion_list',
      'motion_remove',
      'motion_render',
      'motion_score',
      'motion_stage',
      'motion_still',
      'motion_write',
      'preset_apply',
      'project_apply',
      'project_read',
      'project_render',
      'project_undo',
    ];
    expect(names.sort()).toEqual(expected.sort());
  });

  it('adds a clip through the operation layer and bumps the revision', async () => {
    const response = await harness.client.callTool({
      name: 'clip_add',
      arguments: { project: dir, trackId: 'trk_v1', assetId: 'ast_a', start: 0, duration: 2 },
    });
    expect(response.isError).toBeFalsy();
    const body = JSON.parse(text(response)) as { ok: boolean; revision: number; data: { project: { tracks: Array<{ clips: unknown[] }> } } };
    expect(body).toMatchObject({ ok: true, revision: 1 });
    expect(body.data.project.tracks[0]!.clips).toHaveLength(1);
  });

  it('takes tool-style operation names and a repeated project inside a batch', async () => {
    await harness.client.callTool({
      name: 'clip_add',
      arguments: { project: dir, trackId: 'trk_v1', assetId: 'ast_a', start: 0, duration: 2, id: 'clp_x' },
    });
    const response = await harness.client.callTool({
      name: 'project_apply',
      /* The tool list spells it clip_set_text, and the directory rides along inside the args. */
      arguments: {
        ops: [
          { op: 'clip_add', args: { id: 'clp_t', trackId: 'trk_v1', start: 3, duration: 2, text: { value: 'Hi' }, project: dir } },
          { op: 'clip_set_text', args: { clipId: 'clp_t', value: 'Go', project: dir, baseRevision: 1 } },
        ],
      },
    });
    expect(response.isError).toBeFalsy();
    const body = JSON.parse(text(response)) as { ok: boolean; revision: number; data: { project: { tracks: Array<{ clips: Array<{ text: { value: string } | null }> }> } } };
    expect(body).toMatchObject({ ok: true, revision: 2 });
    expect(body.data.project.tracks[0]!.clips.find((clip) => clip.text !== null)?.text?.value).toBe('Go');
  });

  it('returns STALE_REVISION as a tool error with the current revision', async () => {
    await harness.client.callTool({
      name: 'clip_add',
      arguments: { project: dir, trackId: 'trk_v1', assetId: 'ast_a', start: 0, duration: 2 },
    });
    const response = await harness.client.callTool({
      name: 'clip_add',
      arguments: { project: dir, baseRevision: 0, trackId: 'trk_v1', start: 0, duration: 1 },
    });
    expect(response.isError).toBe(true);
    const body = JSON.parse(text(response)) as { ok: boolean; code: string; details: { currentRevision: number } };
    expect(body).toMatchObject({ ok: false, code: 'STALE_REVISION', details: { currentRevision: 1 } });
  });

  it('reads the document without changing it', async () => {
    const response = await harness.client.callTool({ name: 'project_read', arguments: { project: dir } });
    expect(response.isError).toBeFalsy();
    const body = JSON.parse(text(response)) as { ok: boolean; revision: number; data: { project: { id: string } } };
    expect(body).toMatchObject({ ok: true, revision: 0, data: { project: { id: 'prj_test' } } });
    const tools = (await harness.client.listTools()).tools;
    expect(tools.find((tool) => tool.name === 'project_read')?.annotations).toMatchObject({ readOnlyHint: true });
  });

  it('marks only the deletions and the replacement as destructive', async () => {
    const tools = (await harness.client.listTools()).tools;
    const destructive = tools.filter((tool) => tool.annotations?.destructiveHint === true).map((tool) => tool.name).sort();
    expect(destructive).toEqual(['asset_remove', 'clip_remove', 'motion_remove', 'project_replace', 'track_remove']);
    const readers = new Set(['project_read', 'canvas_read', 'motion_list', 'motion_still', 'film_inspect']);
    expect(tools.every((tool) => tool.annotations?.readOnlyHint === readers.has(tool.name))).toBe(true);
  });

  it('undoes the last change and then has nothing left to undo', async () => {
    await harness.client.callTool({
      name: 'clip_add',
      arguments: { project: dir, trackId: 'trk_v1', assetId: 'ast_a', start: 0, duration: 2 },
    });
    const undone = await harness.client.callTool({ name: 'project_undo', arguments: { project: dir } });
    expect(undone.isError).toBeFalsy();
    const body = JSON.parse(text(undone)) as { ok: boolean; revision: number; data: { project: { tracks: Array<{ clips: unknown[] }> } } };
    expect(body.data.project.tracks[0]!.clips).toHaveLength(0);
    expect(body.revision).toBe(2);

    const again = await harness.client.callTool({ name: 'project_undo', arguments: { project: dir } });
    expect(again.isError).toBe(true);
    expect(JSON.parse(text(again))).toMatchObject({ ok: false, code: 'NOTHING_TO_UNDO' });
  });

  it('places a named text preset and a sticker through one call each', async () => {
    const title = await harness.client.callTool({
      name: 'preset_apply',
      arguments: { project: dir, preset: 'text-punch', at: 1, value: 'THE WORLD IS YOURS' },
    });
    expect(title.isError).toBeFalsy();
    const titled = JSON.parse(text(title)) as { ok: boolean; data: { project: { tracks: Array<{ kind: string; clips: Array<{ text: { value: string } | null }> }> } } };
    const caption = titled.data.project.tracks.find((track) => track.kind === 'caption');
    expect(caption?.clips[0]?.text?.value).toBe('THE WORLD IS YOURS');

    const sticker = await harness.client.callTool({
      name: 'preset_apply',
      arguments: { project: dir, preset: 'sticker-star', at: 0 },
    });
    expect(sticker.isError).toBeFalsy();
    const placed = JSON.parse(text(sticker)) as { ok: boolean; data: { project: { tracks: Array<{ clips: Array<{ assetId: string | null }> }> } } };
    expect(placed.data.project.tracks.some((track) => track.clips.some((clip) => clip.assetId !== null && clip.assetId !== 'ast_a'))).toBe(true);
  });

  it('renders at a preset', async () => {
    const presetDir = join(root, 'preset');
    const presetProject = parseProject({
      schemaVersion: 1,
      id: 'prj_preset',
      name: 'Preset film',
      width: 320,
      height: 180,
      fps: 10,
      background: '#0F1F1B',
      tracks: [
        {
          id: 'trk_c',
          kind: 'caption',
          clips: [{ id: 'clp_c', start: 0, duration: 1, text: { value: 'Hi', align: 'center', fontSize: 32, color: '#FFFFFF' } }],
        },
      ],
      assets: [],
      revision: 0,
      updatedAt: new Date(0).toISOString(),
    });
    await mkdir(presetDir, { recursive: true });
    await writeFile(join(presetDir, 'project.json'), serializeProject(presetProject));

    const response = await harness.client.callTool({ name: 'project_render', arguments: { project: presetDir, preset: '720p' } });
    expect(response.isError).toBeFalsy();
    const body = JSON.parse(text(response)) as { ok: boolean; data: { out: string; frames: number } };
    expect(body.data.frames).toBeGreaterThan(0);
    const probe = await probeMedia(body.data.out);
    expect({ width: probe.width, height: probe.height }).toEqual({ width: 1280, height: 720 });
  });

  it('passes a preset and a loudness target to the renderer', async () => {
    const calls: Array<Record<string, unknown>> = [];
    const stubRender = async (_project: unknown, options: Record<string, unknown>) => {
      calls.push(options);
      return { outPath: join(root, 'stub.mp4'), duration: 0, frames: 0 };
    };
    const stub = await connect({
      storeFor: (path) => ProjectStore.open(path, { probe: stubProbe }),
      render: stubRender as unknown as typeof renderProject,
      version: '0.0.0',
      author: { kind: 'agent', name: 'test' },
    });
    try {
      const response = await stub.client.callTool({ name: 'project_render', arguments: { project: dir, preset: 'vertical-1080', loudness: -14 } });
      expect(response.isError).toBeFalsy();
      const ranged = await stub.client.callTool({ name: 'project_render', arguments: { project: dir, range: { start: 1, end: 3 } } });
      expect(ranged.isError).toBeFalsy();
    } finally {
      await stub.close();
    }
    expect(calls[0]).toMatchObject({ preset: 'vertical-1080', loudness: -14 });
    expect(calls[1]).toMatchObject({ range: { start: 1, end: 3 } });
  });

  it('lists the new editing operations', async () => {
    const names = (await harness.client.listTools()).tools.map((tool) => tool.name);
    expect(names).toEqual(expect.arrayContaining(['clip_update', 'track_update', 'clip_duplicate', 'asset_remove']));
  });

  it('advertises keyframes on clip tools, reports them in the timeline and clears them with {}', async () => {
    const listed = (await harness.client.listTools()).tools;
    for (const name of ['clip_update', 'clip_add']) {
      const tool = listed.find((candidate) => candidate.name === name);
      expect(JSON.stringify(tool?.inputSchema)).toContain('keyframes');
      expect(tool?.description).toContain('keyframes');
    }
    const added = await harness.client.callTool({
      name: 'clip_add',
      arguments: { project: dir, trackId: 'trk_v1', assetId: 'ast_a', start: 0, duration: 2, id: 'clp_k' },
    });
    expect(added.isError).toBeFalsy();
    const keyed = await harness.client.callTool({
      name: 'clip_update',
      arguments: {
        project: dir,
        clipId: 'clp_k',
        keyframes: {
          scale: [{ at: 0, value: 1 }, { at: 2, value: 1.5, ease: 'ease-in-out' }],
          speed: [{ at: 0, value: 1, ease: 'linear' }, { at: 2, value: 3, ease: 'linear' }],
        },
      },
    });
    expect(keyed.isError).toBeFalsy();
    const body = JSON.parse(text(keyed)) as {
      ok: boolean;
      data: { timeline: string; project: { tracks: Array<{ clips: Array<{ keyframes: { scale?: unknown[]; speed?: unknown[] } }> }> } };
    };
    expect(body.data.project.tracks[0]!.clips[0]!.keyframes.scale).toHaveLength(2);
    expect(body.data.project.tracks[0]!.clips[0]!.keyframes.speed).toHaveLength(2);
    expect(body.data.timeline).toContain('keys scale(2),speed(2)');

    const cleared = await harness.client.callTool({ name: 'clip_update', arguments: { project: dir, clipId: 'clp_k', keyframes: {} } });
    expect(cleared.isError).toBeFalsy();
    const clearedBody = JSON.parse(text(cleared)) as {
      data: { timeline: string; project: { tracks: Array<{ clips: Array<{ keyframes: Record<string, unknown> }> }> } };
    };
    expect(clearedBody.data.project.tracks[0]!.clips[0]!.keyframes).toEqual({});
    expect(clearedBody.data.timeline).not.toContain('keys ');
  });

  it('advertises invert and the colour key, reports them in the timeline and clears the key with null', async () => {
    const listed = (await harness.client.listTools()).tools;
    for (const name of ['clip_update', 'clip_add']) {
      const tool = listed.find((candidate) => candidate.name === name);
      expect(JSON.stringify(tool?.inputSchema)).toContain('selective');
      expect(JSON.stringify(tool?.inputSchema)).toContain('invert');
    }
    const added = await harness.client.callTool({
      name: 'clip_add',
      arguments: { project: dir, trackId: 'trk_v1', assetId: 'ast_a', start: 0, duration: 2, id: 'clp_s' },
    });
    expect(added.isError).toBeFalsy();
    const updated = await harness.client.callTool({
      name: 'clip_update',
      arguments: {
        project: dir,
        clipId: 'clp_s',
        invert: 0.5,
        selective: { target: '#0000FF', hue: -120, saturation: 0.2, region: { shape: 'rect' } },
      },
    });
    expect(updated.isError).toBeFalsy();
    const body = JSON.parse(text(updated)) as {
      data: {
        timeline: string;
        project: { tracks: Array<{ clips: Array<{ invert: number; selective: { target: string; region: { shape: string } } | null }> }> };
      };
    };
    expect(body.data.project.tracks[0]!.clips[0]!.invert).toBe(0.5);
    expect(body.data.project.tracks[0]!.clips[0]!.selective).toMatchObject({ target: '#0000ff', region: { shape: 'rect' } });
    expect(body.data.timeline).toContain('invert 0.5 key #0000ff hue -120 sat 0.2 region rect');

    const cleared = await harness.client.callTool({
      name: 'clip_update',
      arguments: { project: dir, clipId: 'clp_s', selective: null, invert: 0 },
    });
    expect(cleared.isError).toBeFalsy();
    const clearedBody = JSON.parse(text(cleared)) as {
      data: { timeline: string; project: { tracks: Array<{ clips: Array<{ invert: number; selective: unknown }> }> } };
    };
    expect(clearedBody.data.project.tracks[0]!.clips[0]).toMatchObject({ invert: 0, selective: null });
    expect(clearedBody.data.timeline).not.toContain('key #0000ff');
    expect(clearedBody.data.timeline).not.toContain('invert ');
  });

  it('advertises frame bars, reports them in the timeline and clears them with zeros', async () => {
    const listed = (await harness.client.listTools()).tools;
    for (const name of ['clip_update', 'clip_add']) {
      const tool = listed.find((candidate) => candidate.name === name);
      expect(JSON.stringify(tool?.inputSchema)).toContain('bars');
    }
    const added = await harness.client.callTool({
      name: 'clip_add',
      arguments: { project: dir, trackId: 'trk_v1', assetId: 'ast_a', start: 0, duration: 2, id: 'clp_bars' },
    });
    expect(added.isError).toBeFalsy();
    const updated = await harness.client.callTool({
      name: 'clip_update',
      arguments: { project: dir, clipId: 'clp_bars', bars: { top: 0.12, bottom: 0.12, color: '#FFFFFF' } },
    });
    expect(updated.isError).toBeFalsy();
    const body = JSON.parse(text(updated)) as {
      data: {
        timeline: string;
        project: {
          tracks: Array<{ clips: Array<{ bars: { top: number; right: number; bottom: number; left: number; color: string } }> }>;
        };
      };
    };
    expect(body.data.project.tracks[0]!.clips[0]!.bars).toEqual({ top: 0.12, right: 0, bottom: 0.12, left: 0, color: '#ffffff' });
    expect(body.data.timeline).toContain('bars 0.12/0/0.12/0 #ffffff');

    const cleared = await harness.client.callTool({
      name: 'clip_update',
      arguments: { project: dir, clipId: 'clp_bars', bars: { top: 0, right: 0, bottom: 0, left: 0, color: '#000000' } },
    });
    expect(cleared.isError).toBeFalsy();
    const clearedBody = JSON.parse(text(cleared)) as {
      data: { timeline: string; project: { tracks: Array<{ clips: Array<{ bars: unknown }> }> } };
    };
    expect(clearedBody.data.project.tracks[0]!.clips[0]!.bars).toEqual({ top: 0, right: 0, bottom: 0, left: 0, color: '#000000' });
    expect(clearedBody.data.timeline).not.toContain('0.12/0/0.12/0');
    expect(clearedBody.data.timeline).toContain('clp_bars 0→2 in 0');
  });

  it('advertises above-text layering, reports it in the timeline and clears it', async () => {
    const listed = (await harness.client.listTools()).tools;
    for (const name of ['clip_update', 'clip_add']) {
      const tool = listed.find((candidate) => candidate.name === name);
      expect(JSON.stringify(tool?.inputSchema)).toContain('aboveText');
    }
    const added = await harness.client.callTool({
      name: 'clip_add',
      arguments: { project: dir, trackId: 'trk_v1', assetId: 'ast_a', start: 0, duration: 2, id: 'clp_above' },
    });
    expect(added.isError).toBeFalsy();
    const updated = await harness.client.callTool({
      name: 'clip_update',
      arguments: { project: dir, clipId: 'clp_above', aboveText: true },
    });
    expect(updated.isError).toBeFalsy();
    const body = JSON.parse(text(updated)) as {
      data: {
        timeline: string;
        project: { tracks: Array<{ clips: Array<{ aboveText: boolean }> }> };
      };
    };
    expect(body.data.project.tracks[0]!.clips[0]!.aboveText).toBe(true);
    expect(body.data.timeline).toContain('clp_above 0→2 in 0 [above text]');

    const cleared = await harness.client.callTool({
      name: 'clip_update',
      arguments: { project: dir, clipId: 'clp_above', aboveText: false },
    });
    expect(cleared.isError).toBeFalsy();
    const clearedBody = JSON.parse(text(cleared)) as {
      data: { timeline: string; project: { tracks: Array<{ clips: Array<{ aboveText: boolean }> }> } };
    };
    expect(clearedBody.data.project.tracks[0]!.clips[0]!.aboveText).toBe(false);
    expect(clearedBody.data.timeline).not.toContain('above text');
    expect(clearedBody.data.timeline).toContain('clp_above 0→2 in 0');
  });

  it('renders the film to a file', async () => {
    const captionDir = join(root, 'captions');
    const captionProject = parseProject({
      schemaVersion: 1,
      id: 'prj_caption',
      name: 'Caption film',
      width: 320,
      height: 180,
      fps: 10,
      background: '#0F1F1B',
      tracks: [{ id: 'trk_c', kind: 'caption', clips: [{ id: 'clp_c', start: 0, duration: 1, text: { value: 'Hello', align: 'center', fontSize: 32, color: '#FFFFFF' } }] }],
      assets: [],
      revision: 0,
      updatedAt: new Date(0).toISOString(),
    });
    await mkdir(captionDir, { recursive: true });
    await writeFile(join(captionDir, 'project.json'), serializeProject(captionProject));

    const response = await harness.client.callTool({ name: 'project_render', arguments: { project: captionDir } });
    expect(response.isError).toBeFalsy();
    const body = JSON.parse(text(response)) as { ok: boolean; revision: number; data: { out: string; frames: number; duration: number } };
    expect(body).toMatchObject({ ok: true, revision: 0, data: { frames: 10 } });
    expect((await stat(body.data.out)).size).toBeGreaterThan(0);
  });

  it('accepts tool-style operation ids and cleans batch keys from op args', async () => {
    const response = await harness.client.callTool({
      name: 'project_apply',
      arguments: {
        project: dir,
        baseRevision: 0,
        ops: [
          {
            op: 'clip_add',
            args: { trackId: 'trk_v1', assetId: 'ast_a', start: 0, duration: 2, project: dir, baseRevision: 0 },
          },
        ],
      },
    });
    const body = JSON.parse(text(response)) as { ok: boolean; revision: number; data: { project: { tracks: Array<{ clips: unknown[] }> } } };
    expect(body).toMatchObject({ ok: true, revision: 1 });
    expect(body.data.project.tracks[0]?.clips).toHaveLength(1);
  });

  it('names the dotted form when an operation is unknown', async () => {
    const response = await harness.client.callTool({
      name: 'project_apply',
      arguments: { project: dir, ops: [{ op: 'clip_teleport', args: {} }] },
    });
    const body = JSON.parse(text(response)) as { ok: boolean; code: string; message: string };
    expect(body).toMatchObject({ ok: false, code: 'UNKNOWN_OP' });
    expect(body.message).toContain('dotted');
  });
});
