import { execFile } from 'node:child_process';
import { createServer as createHttpServer } from 'node:http';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ALL_TEXT_PRESETS, ProjectStore } from '@xuemint/core';
import { getOp, opNames } from '@xuemint/core';
import { PluginHost } from '@xuemint/plugins';
import { findChrome, probeMedia, renderProject } from '@xuemint/render';
import { parseProject, serializeProject, EXPORT_TEMPLATE_IDS } from '@xuemint/schema';
import { createServer, type ServerDeps } from '../src/server.js';
import { BATCH_ONLY_OPS, timelineOf, toolName } from '../src/tools.js';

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

/* Minimal sfnt with one Windows UTF-16BE `name` table record (nameID 1, English). */
function ttf(family: string): Buffer {
  const bytes = Buffer.alloc(family.length * 2);
  for (let i = 0; i < family.length; i++) bytes.writeUInt16BE(family.charCodeAt(i), i * 2);
  const nameHeader = Buffer.alloc(6);
  nameHeader.writeUInt16BE(0, 0);
  nameHeader.writeUInt16BE(1, 2);
  nameHeader.writeUInt16BE(18, 4);
  const record = Buffer.alloc(12);
  record.writeUInt16BE(3, 0);
  record.writeUInt16BE(1, 2);
  record.writeUInt16BE(0x0409, 4);
  record.writeUInt16BE(1, 6);
  record.writeUInt16BE(bytes.length, 8);
  record.writeUInt16BE(0, 10);
  const nameTable = Buffer.concat([nameHeader, record, bytes]);
  const directory = Buffer.alloc(12 + 16);
  directory.writeUInt32BE(0x00010000, 0);
  directory.writeUInt16BE(1, 4);
  directory.write('name', 12, 'ascii');
  directory.writeUInt32BE(0, 16);
  directory.writeUInt32BE(28, 20);
  directory.writeUInt32BE(nameTable.length, 24);
  return Buffer.concat([directory, nameTable]);
}

/* Minimal sfnt with a Windows UTF-16BE `name` table and an `fvar` table declaring wght 100..900. */
function variableTtf(family: string): Buffer {
  const strings: Array<{ id: number; text: string }> = [
    { id: 1, text: family },
    { id: 2, text: 'Regular' },
    { id: 4, text: `${family} Regular` },
    { id: 6, text: `${family}-Regular` },
    { id: 256, text: 'Weight' },
  ];
  const encoded = strings.map((entry) => {
    const bytes = Buffer.alloc(entry.text.length * 2);
    for (let i = 0; i < entry.text.length; i += 1) bytes.writeUInt16BE(entry.text.charCodeAt(i), i * 2);
    return { id: entry.id, bytes };
  });
  const nameHeader = Buffer.alloc(6 + encoded.length * 12);
  nameHeader.writeUInt16BE(0, 0);
  nameHeader.writeUInt16BE(encoded.length, 2);
  nameHeader.writeUInt16BE(6 + encoded.length * 12, 4);
  let offset = 0;
  encoded.forEach((entry, index) => {
    const at = 6 + index * 12;
    nameHeader.writeUInt16BE(3, at);
    nameHeader.writeUInt16BE(1, at + 2);
    nameHeader.writeUInt16BE(0x0409, at + 4);
    nameHeader.writeUInt16BE(entry.id, at + 6);
    nameHeader.writeUInt16BE(entry.bytes.length, at + 8);
    nameHeader.writeUInt16BE(offset, at + 10);
    offset += entry.bytes.length;
  });
  const nameTable = Buffer.concat([nameHeader, ...encoded.map((entry) => entry.bytes)]);
  const fvar = Buffer.alloc(36);
  fvar.writeUInt16BE(1, 0);
  fvar.writeUInt16BE(0, 2);
  fvar.writeUInt16BE(16, 4);
  fvar.writeUInt16BE(2, 6);
  fvar.writeUInt16BE(1, 8);
  fvar.writeUInt16BE(20, 10);
  fvar.writeUInt16BE(0, 12);
  fvar.writeUInt16BE(8, 14);
  fvar.write('wght', 16, 'ascii');
  fvar.writeInt32BE(100 * 65536, 20);
  fvar.writeInt32BE(400 * 65536, 24);
  fvar.writeInt32BE(900 * 65536, 28);
  fvar.writeUInt16BE(0, 32);
  fvar.writeUInt16BE(256, 34);
  const tables = [
    { tag: 'fvar', data: fvar },
    { tag: 'name', data: nameTable },
  ];
  const directory = Buffer.alloc(12 + tables.length * 16);
  directory.writeUInt32BE(0x00010000, 0);
  directory.writeUInt16BE(tables.length, 4);
  let dataOffset = 12 + tables.length * 16;
  const chunks: Buffer[] = [];
  tables.forEach((table, index) => {
    const at = 12 + index * 16;
    directory.write(table.tag, at, 'ascii');
    directory.writeUInt32BE(0, at + 4);
    directory.writeUInt32BE(dataOffset, at + 8);
    directory.writeUInt32BE(table.data.length, at + 12);
    chunks.push(table.data);
    dataOffset += table.data.length;
  });
  return Buffer.concat([directory, ...chunks]);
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
      /* Marker operations ride project_apply batches instead of taking their own tool slots. */
      ...opNames().filter((name) => !BATCH_ONLY_OPS.has(name) && getOp(name).expose !== false).map(toolName),
      'asset_import',
      'asset_list',
      'audio_beats',
      'audio_fx',
      'audio_rhythm',
      'audio_sections',
      'batch_render',
      'canvas_apply',
      'captions',
      'canvas_read',
      'carve',
      'control',
      'describe_command',
      'execute_command',
      'expression_eval',
      'film_inspect',
      'font_import',
      'get_state',
      'interop',
      'landmarks',
      'leveller',
      'list_commands',
      'library_import',
      'library_list',
      'lut_import',
      'motion_init',
      'motion_list',
      'motion_remove',
      'motion_render',
      'motion_score',
      'motion_stage',
      'motion_still',
      'motion_write',
      'normalize_audio',
      'preset_apply',
      'project_apply',
      'project_create',
      'project_lint',
      'project_read',
      'project_render',
      'project_still',
      'project_undo',
      'recut',
      'registry_install',
      'registry_list',
      'render_distribute',
      'render_frame',
      'reverse_plan',
      'run_script',
      'screenshot',
      'script_run',
      'style_sample',
      'track',
      'stabilize',
      'subject',
      'timecode',
      'vfx_list',
      'warp',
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
    const body = JSON.parse(text(response)) as {
      ok: boolean;
      revision: number;
      data: { project: { id: string }; timeline: string };
    };
    expect(body).toMatchObject({ ok: true, revision: 0, data: { project: { id: 'prj_test' } } });
    /* The compact timeline matches the one write tools report, so a reader needs no extra call. */
    expect(body.data.timeline).toBe(timelineOf(body.data.project));
    expect(body.data.timeline).toContain('Test film: 0s at 10 fps');
    const tools = (await harness.client.listTools()).tools;
    const readTool = tools.find((tool) => tool.name === 'project_read');
    expect(readTool?.annotations).toMatchObject({ readOnlyHint: true });
    expect(readTool?.description).toContain('timeline');

    const added = await harness.client.callTool({
      name: 'clip_add',
      arguments: { project: dir, trackId: 'trk_v1', assetId: 'ast_a', start: 0, duration: 2 },
    });
    const write = JSON.parse(text(added)) as { ok: boolean; revision: number; data: { timeline: string } };
    expect(write).toMatchObject({ ok: true, revision: 1 });
    const after = JSON.parse(text(await harness.client.callTool({ name: 'project_read', arguments: { project: dir } }))) as {
      revision: number;
      data: { project: { revision: number }; timeline: string };
    };
    expect(after.revision).toBe(1);
    expect(after.data.project.revision).toBe(1);
    expect(after.data.timeline).toBe(write.data.timeline);
    expect(after.data.timeline).toContain('clp_');
  });

  it('sets a track matte through clip_add/clip_update and notes it in the timeline', async () => {
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await harness.client.callTool({ name, arguments: args });
      return { isError: response.isError === true, body: JSON.parse(text(response)) as Record<string, unknown> };
    };
    const src = await call('clip_add', { project: dir, id: 'clp_src', trackId: 'trk_v1', assetId: 'ast_a', start: 0, duration: 2 });
    expect(src.isError).toBe(false);
    const tgt = await call('clip_add', {
      project: dir,
      id: 'clp_tgt',
      trackId: 'trk_v1',
      assetId: 'ast_a',
      start: 0,
      duration: 2,
      matte: { clipId: 'clp_src', mode: 'luma' },
    });
    expect(tgt.isError).toBe(false);
    const timeline = (tgt.body.data as { timeline: string }).timeline;
    expect(timeline).toContain('matte→clp_src luma');
    expect(timeline).toContain('matte layer');
    const cleared = await call('clip_update', { project: dir, clipId: 'clp_tgt', matte: null });
    expect(cleared.isError).toBe(false);
    expect((cleared.body.data as { timeline: string }).timeline).not.toContain('matte→');
    const bad = await call('clip_update', { project: dir, clipId: 'clp_tgt', matte: { clipId: 'clp_tgt' } });
    expect(bad.isError).toBe(true);
    expect(bad.body.code).toBe('INVALID_ARGS');
  });

  it('adds a vector shape layer through clip_add, edits it through project_apply and notes it in the timeline', async () => {
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await harness.client.callTool({ name, arguments: args });
      return { isError: response.isError === true, body: JSON.parse(text(response)) as Record<string, unknown> };
    };
    const added = await call('clip_add', {
      project: dir,
      id: 'clp_shape',
      trackId: 'trk_v1',
      start: 0,
      duration: 2,
      shape: {
        shapes: [
          {
            kind: 'rect',
            center: { x: 0.5, y: 0.5 },
            size: { w: 0.4, h: 0.4 },
            fill: { enabled: true, color: '#FF0000', opacity: 1, gradient: null },
            operators: [{ kind: 'repeater', copies: 3, offsetX: 0.2, offsetY: 0, rotation: 0, scale: 1, opacity: 1 }],
          },
        ],
      },
    });
    expect(added.isError).toBe(false);
    const timeline = (added.body.data as { timeline: string }).timeline;
    expect(timeline).toContain('shape rect ops repeater');
    const applied = await call('project_apply', {
      project: dir,
      ops: [
        {
          op: 'clip.setShape',
          args: {
            clipId: 'clp_shape',
            shape: {
              shapes: [
                {
                  kind: 'ellipse',
                  center: { x: 0.5, y: 0.5 },
                  size: { w: 0.3, h: 0.3 },
                  fill: { enabled: true, color: '#00FF00', opacity: 1, gradient: null },
                },
              ],
            },
          },
        },
      ],
    });
    expect(applied.isError).toBe(false);
    expect((applied.body.data as { timeline: string }).timeline).toContain('shape ellipse');
    const bad = await call('project_apply', {
      project: dir,
      ops: [
        {
          op: 'clip.setShape',
          args: {
            clipId: 'clp_shape',
            shape: {
              shapes: [
                {
                  kind: 'rect',
                  center: { x: 0.5, y: 0.5 },
                  size: { w: 0.3, h: 0.3 },
                  points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }],
                },
              ],
            },
          },
        },
      ],
    });
    expect(bad.isError).toBe(true);
    const media = await call('clip_add', { project: dir, id: 'clp_media', trackId: 'trk_v1', assetId: 'ast_a', start: 2, duration: 2 });
    expect(media.isError).toBe(false);
    const refused = await call('project_apply', {
      project: dir,
      ops: [
        {
          op: 'clip.setShape',
          args: {
            clipId: 'clp_media',
            shape: { shapes: [{ kind: 'rect', center: { x: 0.5, y: 0.5 }, size: { w: 0.3, h: 0.3 } }] },
          },
        },
      ],
    });
    expect(refused.isError).toBe(true);
    expect(refused.body.code).toBe('NOT_SHAPE_CLIP');
  });

  it('creates a null object, parents clips through clip_add/clip_update and notes them in the timeline', async () => {
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await harness.client.callTool({ name, arguments: args });
      return { isError: response.isError === true, body: JSON.parse(text(response)) as Record<string, unknown> };
    };
    const controller = await call('clip_add', {
      project: dir,
      id: 'clp_null',
      trackId: 'trk_v1',
      nullObject: true,
      start: 0,
      duration: 2,
      x: 0.3,
      keyframes: { x: [{ at: 0, value: 0.3 }, { at: 2, value: 0.7 }] },
    });
    expect(controller.isError).toBe(false);
    const timeline = (controller.body.data as { timeline: string }).timeline;
    expect(timeline).toContain('null object');
    const child = await call('clip_add', {
      project: dir,
      id: 'clp_child',
      trackId: 'trk_v1',
      assetId: 'ast_a',
      start: 0,
      duration: 2,
      parentId: 'clp_null',
    });
    expect(child.isError).toBe(false);
    const childTimeline = (child.body.data as { timeline: string }).timeline;
    expect(childTimeline).toContain('parent→clp_null');
    expect(childTimeline).toContain('parent of 1');
    const bad = await call('clip_update', { project: dir, clipId: 'clp_null', parentId: 'clp_child' });
    expect(bad.isError).toBe(true);
    expect(bad.body.code).toBe('INVALID_ARGS');
    const cleared = await call('clip_update', { project: dir, clipId: 'clp_child', parentId: null });
    expect(cleared.isError).toBe(false);
    expect((cleared.body.data as { timeline: string }).timeline).not.toContain('parent→');
    const tools = (await harness.client.listTools()).tools;
    expect(tools).toHaveLength(79);
  });

  it('groups clips through project_apply, joins with clip_update and notes groups in the timeline', async () => {
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await harness.client.callTool({ name, arguments: args });
      return { isError: response.isError === true, body: JSON.parse(text(response)) as Record<string, unknown> };
    };
    const nullClip = await call('clip_add', { project: dir, id: 'clp_null', trackId: 'trk_v1', nullObject: true, start: 0, duration: 2 });
    expect(nullClip.isError).toBe(false);
    const childClip = await call('clip_add', { project: dir, id: 'clp_child', trackId: 'trk_v1', assetId: 'ast_a', start: 0, duration: 2 });
    expect(childClip.isError).toBe(false);
    const added = await call('project_apply', {
      project: dir,
      ops: [
        { op: 'group.add', args: { id: 'grp_rig', name: 'Rig', clipIds: ['clp_null'] } },
        { op: 'group.update', args: { groupId: 'grp_rig', x: 0.3, opacity: 0.5, look: 'warm', collapsed: true } },
      ],
    });
    expect(added.isError).toBe(false);
    const timeline = (added.body.data as { timeline: string }).timeline;
    expect(timeline).toContain('groups: grp_rig "Rig" 1 clip');
    expect(timeline).toContain('collapsed');
    expect(timeline).toContain('x 0.3');
    expect(timeline).toContain('opacity 0.5');
    expect(timeline).toContain('look warm');
    expect(timeline).toContain('group grp_rig');
    const joined = await call('clip_update', { project: dir, clipId: 'clp_child', groupId: 'grp_rig' });
    expect(joined.isError).toBe(false);
    expect((joined.body.data as { timeline: string }).timeline).toContain('groups: grp_rig "Rig" 2 clips');
    const bad = await call('clip_update', { project: dir, clipId: 'clp_child', groupId: 'grp_nope' });
    expect(bad.isError).toBe(true);
    expect(bad.body.code).toBe('INVALID_ARGS');
    const tools = (await harness.client.listTools()).tools;
    expect(tools).toHaveLength(79);
  });

  it('links properties through project_apply and notes links in the timeline', async () => {
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await harness.client.callTool({ name, arguments: args });
      return { isError: response.isError === true, body: JSON.parse(text(response)) as Record<string, unknown> };
    };
    const clip = await call('clip_add', { project: dir, id: 'clp_link', trackId: 'trk_v1', assetId: 'ast_a', start: 0, duration: 2 });
    expect(clip.isError).toBe(false);
    const added = await call('project_apply', {
      project: dir,
      ops: [
        { op: 'link.add', args: { id: 'lnk_x', target: { kind: 'clip', clipId: 'clp_link', property: 'x' }, source: { kind: 'wiggle', frequency: 2, amplitude: 0.05, seed: 1 } } },
      ],
    });
    expect(added.isError).toBe(false);
    const timeline = (added.body.data as { timeline: string }).timeline;
    expect(timeline).toContain('links: lnk_x clp_link.x ← wiggle 2Hz ±0.05 seed 1');
    expect(timeline).toContain('link x');
    const updated = await call('project_apply', {
      project: dir,
      ops: [{ op: 'link.update', args: { linkId: 'lnk_x', source: { kind: 'ramp', from: 0.2, to: 0.8, start: 0, end: 2 }, map: { scale: 1, offset: 0 } } }],
    });
    expect(updated.isError).toBe(false);
    expect((updated.body.data as { timeline: string }).timeline).toContain('clp_link.x ← ramp 0.2→0.8 0→2s');
    const bad = await call('project_apply', {
      project: dir,
      ops: [{ op: 'link.add', args: { target: { kind: 'clip', clipId: 'clp_link', property: 'x' }, source: { kind: 'oscillate' } } }],
    });
    expect(bad.isError).toBe(true);
    expect(bad.body.code).toBe('INVALID_ARGS');
    const removed = await call('project_apply', { project: dir, ops: [{ op: 'link.remove', args: { linkId: 'lnk_x' } }] });
    expect(removed.isError).toBe(false);
    expect((removed.body.data as { timeline: string }).timeline).not.toContain('links:');
    const tools = (await harness.client.listTools()).tools;
    expect(tools).toHaveLength(79);
  });

  it('stores data series through project_apply and links counter and data sources', async () => {
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await harness.client.callTool({ name, arguments: args });
      return { isError: response.isError === true, body: JSON.parse(text(response)) as Record<string, unknown> };
    };
    const clip = await call('clip_add', { project: dir, id: 'clp_gen', trackId: 'trk_v1', assetId: 'ast_a', start: 0, duration: 2 });
    expect(clip.isError).toBe(false);
    const stored = await call('project_apply', {
      project: dir,
      ops: [{ op: 'data.set', args: { key: 'levels', values: [0.2, 0.8, 0.5, 1] } }],
    });
    expect(stored.isError).toBe(false);
    expect((stored.body.data as { timeline: string }).timeline).toContain('data: levels [0.2, 0.8, 0.5, 1]');
    const linked = await call('project_apply', {
      project: dir,
      ops: [
        { op: 'link.add', args: { id: 'lnk_d', target: { kind: 'clip', clipId: 'clp_gen', property: 'opacity' }, source: { kind: 'data', key: 'levels', hold: 0.5, loop: true } } },
        { op: 'link.add', args: { id: 'lnk_c', target: { kind: 'clip', clipId: 'clp_gen', property: 'scale' }, source: { kind: 'counter', from: 0, to: 100, start: 0, end: 2, step: 10, ease: 'ease-out' } } },
      ],
    });
    expect(linked.isError).toBe(false);
    const timeline = (linked.body.data as { timeline: string }).timeline;
    expect(timeline).toContain('links: lnk_d clp_gen.opacity ← data levels hold 0.5s loop · lnk_c clp_gen.scale ← counter 0→100 0→2s step 10 ease-out');
    const refused = await call('project_apply', { project: dir, ops: [{ op: 'data.remove', args: { key: 'levels' } }] });
    expect(refused.isError).toBe(true);
    expect(refused.body.code).toBe('INVALID_ARGS');
    expect(String(refused.body.message)).toContain('read by 1 link');
    const missing = await call('project_apply', { project: dir, ops: [{ op: 'data.remove', args: { key: 'nope' } }] });
    expect(missing.isError).toBe(true);
    expect(missing.body.code).toBe('DATA_NOT_FOUND');
    const badLink = await call('project_apply', {
      project: dir,
      ops: [{ op: 'link.add', args: { id: 'lnk_bad', target: { kind: 'clip', clipId: 'clp_gen', property: 'x' }, source: { kind: 'data', key: 'missing' } } }],
    });
    expect(badLink.isError).toBe(true);
    const removed = await call('project_apply', {
      project: dir,
      ops: [
        { op: 'link.remove', args: { linkId: 'lnk_d' } },
        { op: 'data.remove', args: { key: 'levels' } },
      ],
    });
    expect(removed.isError).toBe(false);
    const after = (removed.body.data as { timeline: string }).timeline;
    expect(after).not.toContain('data: levels');
    expect(after).toContain('lnk_c clp_gen.scale ← counter 0→100 0→2s step 10 ease-out');
    const tools = (await harness.client.listTools()).tools;
    expect(tools).toHaveLength(79);
  });

  it('marks only the deletions and the replacement as destructive', async () => {
    const tools = (await harness.client.listTools()).tools;
    const destructive = tools.filter((tool) => tool.annotations?.destructiveHint === true).map((tool) => tool.name).sort();
    expect(destructive).toEqual(['asset_remove', 'clip_remove', 'motion_remove', 'project_replace', 'timeline_clear', 'track_remove']);
    /* audio_beats writes only with store: true, so it is not advertised as read-only. */
    const readers = new Set(['project_read', 'project_lint', 'timecode', 'expression_eval', 'asset_list', 'library_list', 'registry_list', 'audio_rhythm', 'audio_sections', 'canvas_read', 'motion_list', 'motion_still', 'project_still', 'film_inspect', 'vfx_list', 'landmarks', 'list_commands', 'describe_command', 'get_state', 'render_frame']);
    expect(tools.every((tool) => tool.annotations?.readOnlyHint === readers.has(tool.name))).toBe(true);
  });

  it('rebuilds a whole timeline in two calls: timeline_clear then one project_apply', async () => {
    type Timeline = { tracks: Array<{ id: string; kind: string; name: string; clips: Array<{ id: string }> }> };
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await harness.client.callTool({ name, arguments: args });
      return { isError: response.isError === true, body: JSON.parse(text(response)) as Record<string, unknown> };
    };

    const added = await call('clip_add', { project: dir, id: 'clp_old', trackId: 'trk_v1', assetId: 'ast_a', start: 0, duration: 2 });
    expect(added.body).toMatchObject({ ok: true, revision: 1 });

    /* A stale baseRevision is refused and the document is untouched. */
    const stale = await call('timeline_clear', { project: dir, baseRevision: 0 });
    expect(stale.isError).toBe(true);
    expect(stale.body).toMatchObject({ ok: false, code: 'STALE_REVISION' });

    /* keepTracks empties every track and leaves its id, kind, name and flags in place. */
    const kept = await call('timeline_clear', { project: dir, keepTracks: true });
    expect(kept.isError).toBe(false);
    expect(kept.body.revision).toBe(2);
    expect((kept.body.data as { project: Timeline }).project.tracks).toEqual([
      expect.objectContaining({ id: 'trk_v1', kind: 'video', clips: [] }),
    ]);

    /* A plain clear drops the tracks too, then one project_apply adds every track and clip. */
    const cleared = await call('timeline_clear', { project: dir });
    expect(cleared.isError).toBe(false);
    expect(cleared.body.revision).toBe(3);
    expect((cleared.body.data as { project: Timeline }).project.tracks).toEqual([]);
    const rebuilt = await call('project_apply', {
      project: dir,
      baseRevision: 3,
      ops: [
        { op: 'track_add', args: { id: 'trk_film', kind: 'video', name: 'Film' } },
        { op: 'track_add', args: { id: 'trk_titles', kind: 'caption', name: 'Titles' } },
        { op: 'clip_add', args: { id: 'clp_new', trackId: 'trk_film', assetId: 'ast_a', start: 0, duration: 2 } },
        { op: 'clip_add', args: { id: 'clp_title', trackId: 'trk_titles', start: 0, duration: 2, text: { value: 'APP' } } },
      ],
    });
    expect(rebuilt.isError).toBe(false);
    expect(rebuilt.body.revision).toBe(4);
    const timeline = rebuilt.body.data as { project: Timeline; timeline: string };
    expect(timeline.project.tracks.map((track) => [track.id, track.name, track.clips.map((clip) => clip.id)])).toEqual([
      ['trk_film', 'Film', ['clp_new']],
      ['trk_titles', 'Titles', ['clp_title']],
    ]);
    expect(timeline.timeline).toContain('trk_film video: clp_new 0→2 in 0');
    expect(timeline.timeline).toContain('trk_titles caption: clp_title 0→2 in 0 "APP"');

    /* One undo takes back the whole batch in one step: the empty timeline from before it returns. */
    const undoBatch = await call('project_undo', { project: dir });
    expect(undoBatch.isError).toBe(false);
    expect(undoBatch.body.revision).toBe(5);
    expect((undoBatch.body.data as { project: Timeline }).project.tracks).toEqual([]);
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

    /* The enum carries the whole catalogue: 212 text looks in nineteen categories, the A19 effect looks included. */
    const listed = (await harness.client.listTools()).tools;
    const apply = listed.find((candidate) => candidate.name === 'preset_apply');
    const presetEnum = (apply?.inputSchema as { properties?: { preset?: { enum?: string[] } } }).properties?.preset?.enum ?? [];
    const textIds = presetEnum.filter((id) => id.startsWith('text-'));
    expect(textIds).toHaveLength(212);
    expect(textIds).toEqual(
      expect.arrayContaining([
        'text-punch',
        'text-block-stack',
        'text-arc-banner',
        'text-kinetic-glitch',
        'text-kinetic-karaoke',
        ...ALL_TEXT_PRESETS.filter((preset) => preset.category === 'glow').map((preset) => preset.id),
        ...ALL_TEXT_PRESETS.filter((preset) => preset.category === 'motion').map((preset) => preset.id),
      ]),
    );
    expect(JSON.stringify(apply?.description)).toContain('212 looks');

    const styled = await harness.client.callTool({
      name: 'preset_apply',
      arguments: { project: dir, preset: 'text-block-stack', at: 0.5 },
    });
    expect(styled.isError).toBeFalsy();
    const styledBody = JSON.parse(text(styled)) as {
      data: {
        project: {
          tracks: Array<{
            kind: string;
            clips: Array<{ text: { value: string; runs: unknown[]; animation: string } | null; start: number }>;
          }>;
        };
      };
    };
    const styledClip = styledBody.data.project.tracks
      .flatMap((track) => track.clips)
      .find((clip) => clip.text?.value === 'MAKE IT LOUD');
    expect(styledClip?.text).toMatchObject({ value: 'MAKE IT LOUD', animation: 'stamp' });
    expect(styledClip?.text?.runs.length).toBeGreaterThan(0);

    const arc = await harness.client.callTool({
      name: 'preset_apply',
      arguments: { project: dir, preset: 'text-arc-banner', at: 3 },
    });
    expect(arc.isError).toBeFalsy();
    const arcBody = JSON.parse(text(arc)) as { data: { project: { tracks: Array<{ clips: Array<{ text: { curve: number; fill: string } | null }> }> } } };
    const arcClip = arcBody.data.project.tracks.flatMap((track) => track.clips).find((clip) => (clip.text?.curve ?? 0) !== 0);
    expect(arcClip?.text?.fill).toBe('gradient');
    expect(arcClip?.text?.curve).toBeGreaterThan(0);
  });

  it('applies a sticker preset with a base revision in one call and defaults it to three seconds', async () => {
    const read = async () => {
      const response = await harness.client.callTool({ name: 'project_read', arguments: { project: dir } });
      return (JSON.parse(text(response)) as { revision: number; data: { project: { revision: number; assets: unknown[] } } }).data.project;
    };
    const before = await read();
    const placed = await harness.client.callTool({
      name: 'preset_apply',
      arguments: { project: dir, preset: 'sticker-star', at: 1, baseRevision: before.revision },
    });
    expect(placed.isError).toBeFalsy();
    const body = JSON.parse(text(placed)) as {
      ok: boolean;
      revision: number;
      data: { project: { assets: unknown[]; tracks: Array<{ clips: Array<{ assetId: string | null; start: number; duration: number }> }> } };
    };
    expect(body.ok).toBe(true);
    expect(body.data.project.assets.length).toBe(before.assets.length + 1);
    const sticker = body.data.project.tracks.flatMap((track) => track.clips).find((clip) => clip.assetId !== null && clip.assetId !== 'ast_a');
    expect(sticker).toMatchObject({ start: 1, duration: 3 });
    /* A stale base revision is refused before the sticker asset is imported. */
    const stale = await harness.client.callTool({
      name: 'preset_apply',
      arguments: { project: dir, preset: 'sticker-star', at: 2, baseRevision: before.revision },
    });
    expect(stale.isError).toBe(true);
    expect(JSON.parse(text(stale))).toMatchObject({ ok: false, code: 'STALE_REVISION' });
    const after = await read();
    expect(after.revision).toBe(body.revision);
    expect(after.assets.length).toBe(before.assets.length + 1);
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

  it('renders one frame as a png through project_still without touching the project', async () => {
    const stillDir = join(root, 'still');
    const stillProject = parseProject({
      schemaVersion: 1,
      id: 'prj_still',
      name: 'Still film',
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
    await mkdir(stillDir, { recursive: true });
    await writeFile(join(stillDir, 'project.json'), serializeProject(stillProject));

    const response = await harness.client.callTool({ name: 'project_still', arguments: { project: stillDir, at: 0.5 } });
    expect(response.isError).toBeFalsy();
    const body = JSON.parse(text(response)) as {
      ok: boolean;
      revision: number;
      data: { out: string; file: string; at: number; time: number; width: number; height: number; bytes: number };
    };
    expect(body).toMatchObject({
      ok: true,
      revision: 0,
      data: { file: 'out/still-0.5s.png', at: 0.5, time: 0.5, width: 320, height: 180 },
    });
    const png = await readFile(body.data.out);
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(png.length).toBe(body.data.bytes);
    expect(png.readUInt32BE(16)).toBe(320);
    expect(png.readUInt32BE(20)).toBe(180);
    const cached = await harness.client.callTool({ name: 'project_still', arguments: { project: stillDir, at: 0.5 } });
    expect(cached.isError).toBeFalsy();
    const cachedBody = JSON.parse(text(cached)) as { data: { out: string; bytes: number; cached?: boolean } };
    expect(cachedBody.data.cached).toBe(true);
    expect(cachedBody.data.bytes).toBe(body.data.bytes);
    const fresh = await harness.client.callTool({ name: 'project_still', arguments: { project: stillDir, at: 0.5, cache: false } });
    expect(fresh.isError).toBeFalsy();
    expect((JSON.parse(text(fresh)) as { data: { cached?: boolean } }).data.cached).toBeUndefined();

    /* Width resizes with the aspect kept, a custom out stays inside the project, and past the end uses the last frame. */
    const resized = await harness.client.callTool({
      name: 'project_still',
      arguments: { project: stillDir, at: 99, width: 160, out: 'stills/small.png' },
    });
    expect(resized.isError).toBeFalsy();
    const resizedBody = JSON.parse(text(resized)) as { revision: number; data: { file: string; time: number; width: number; height: number } };
    expect(resizedBody).toMatchObject({ revision: 0, data: { file: 'stills/small.png', time: 0.9, width: 160, height: 90 } });
    expect((await harness.client.callTool({ name: 'project_read', arguments: { project: stillDir } })).isError).toBeFalsy();
    const read = JSON.parse(text(await harness.client.callTool({ name: 'project_read', arguments: { project: stillDir } }))) as { revision: number };
    expect(read.revision).toBe(0);

    const escaped = await harness.client.callTool({ name: 'project_still', arguments: { project: stillDir, at: 0, out: '../escape.png' } });
    expect(escaped.isError).toBe(true);
    expect(JSON.parse(text(escaped))).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
    const notPng = await harness.client.callTool({ name: 'project_still', arguments: { project: stillDir, at: 0, out: 'out/picture.jpg' } });
    expect(notPng.isError).toBe(true);
    expect(JSON.parse(text(notPng))).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
    const negative = await harness.client.callTool({ name: 'project_still', arguments: { project: stillDir, at: -1 } });
    expect(negative.isError).toBe(true);
    const tiny = await harness.client.callTool({ name: 'project_still', arguments: { project: stillDir, at: 0, width: 100 } });
    expect(tiny.isError).toBe(true);
  });

  it('detects beats and onsets through audio_beats from an asset or a project file', async () => {
    const beatDir = join(root, 'beats');
    const rate = 44100;
    const seconds = 8;
    const samples = new Int16Array(rate * seconds);
    for (let t = 0.25; t < seconds - 0.1; t += 0.5) {
      const start = Math.round(t * rate);
      for (let i = 0; i < Math.round(0.04 * rate); i += 1) {
        const x = i / rate;
        const value = Math.sin(2 * Math.PI * 1000 * x) * Math.exp(-x / 0.008) * 0.8;
        const index = start + i;
        if (index < samples.length) samples[index] = Math.round(Math.max(-1, Math.min(1, value)) * 32767);
      }
    }
    const wav = Buffer.alloc(44 + samples.length * 2);
    wav.write('RIFF', 0, 'ascii');
    wav.writeUInt32LE(36 + samples.length * 2, 4);
    wav.write('WAVE', 8, 'ascii');
    wav.write('fmt ', 12, 'ascii');
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(rate, 24);
    wav.writeUInt32LE(rate * 2, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write('data', 36, 'ascii');
    wav.writeUInt32LE(samples.length * 2, 40);
    for (let i = 0; i < samples.length; i += 1) wav.writeInt16LE(samples[i]!, 44 + i * 2);
    await mkdir(join(beatDir, 'assets'), { recursive: true });
    await writeFile(join(beatDir, 'assets', 'beat.wav'), wav);
    await writeFile(
      join(beatDir, 'project.json'),
      serializeProject(
        parseProject({
          ...document(),
          id: 'prj_beats',
          name: 'Beat film',
          assets: [
            { id: 'ast_beat', kind: 'audio', path: 'assets/beat.wav', duration: 8, width: 1, height: 1 },
            { id: 'ast_red', kind: 'video', path: 'assets/ast_red.mp4', duration: 4, width: 320, height: 180 },
          ],
        }),
      ),
    );

    const byAsset = await harness.client.callTool({ name: 'audio_beats', arguments: { project: beatDir, asset: 'ast_beat' } });
    expect(byAsset.isError).toBeFalsy();
    const body = JSON.parse(text(byAsset)) as {
      ok: boolean;
      revision: number;
      data: { source: string; asset: string | null; start: number; end: number; duration: number; bpm: number | null; beatInterval: number | null; beats: number[]; onsets: number[] };
    };
    expect(body).toMatchObject({ ok: true, revision: 0, data: { source: 'assets/beat.wav', asset: 'ast_beat', start: 0, duration: 8 } });
    expect(body.data.bpm).not.toBeNull();
    expect(body.data.bpm!).toBeGreaterThan(117.5);
    expect(body.data.bpm!).toBeLessThan(122.5);
    expect(body.data.beatInterval).toBeCloseTo(60 / body.data.bpm!, 3);
    expect(body.data.beats.length).toBeGreaterThanOrEqual(14);
    for (const expected of [0.25, 0.75, 1.25, 2.25]) {
      expect(Math.min(...body.data.beats.map((beat) => Math.abs(beat - expected)))).toBeLessThan(0.05);
    }
    expect(body.data.onsets.length).toBeGreaterThanOrEqual(14);

    /* A project-relative file over a window reports source-clock times and leaves the revision alone. */
    const window = await harness.client.callTool({
      name: 'audio_beats',
      arguments: { project: beatDir, file: 'assets/beat.wav', start: 2, end: 5 },
    });
    expect(window.isError).toBeFalsy();
    const windowBody = JSON.parse(text(window)) as { revision: number; data: { source: string; asset: string | null; start: number; end: number; duration: number; bpm: number | null; beats: number[] } };
    expect(windowBody).toMatchObject({ revision: 0, data: { source: 'assets/beat.wav', asset: null, start: 2, end: 5, duration: 3 } });
    expect(windowBody.data.bpm!).toBeGreaterThan(117.5);
    expect(windowBody.data.bpm!).toBeLessThan(122.5);
    for (const beat of windowBody.data.beats) {
      expect(beat).toBeGreaterThanOrEqual(1.9);
      expect(beat).toBeLessThanOrEqual(5.05);
      expect(Math.min(...body.data.beats.map((other) => Math.abs(other - beat)))).toBeLessThan(0.05);
    }
    const read = JSON.parse(text(await harness.client.callTool({ name: 'project_read', arguments: { project: beatDir } }))) as { revision: number };
    expect(read.revision).toBe(0);

    /* store: true saves the analysis and energy envelope on the project and notes it in the timeline. */
    const needsAsset = await harness.client.callTool({ name: 'audio_beats', arguments: { project: beatDir, file: 'assets/beat.wav', store: true } });
    expect(needsAsset.isError).toBe(true);
    expect(JSON.parse(text(needsAsset))).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
    const stored = await harness.client.callTool({ name: 'audio_beats', arguments: { project: beatDir, asset: 'ast_beat', store: true } });
    expect(stored.isError).toBeFalsy();
    const storedBody = JSON.parse(text(stored)) as {
      revision: number;
      data: {
        stored: boolean;
        energy: { start: number; hop: number; samples: number } | null;
        project: { audio: Array<{ assetId: string; bpm: number | null; beats: number[]; onsets: number[]; energy: { start: number; hop: number; values: number[] } | null }> };
        timeline: string;
      };
    };
    expect(storedBody.revision).toBe(1);
    expect(storedBody.data.stored).toBe(true);
    expect(storedBody.data.energy).toEqual({ start: 0, hop: 0.05, samples: 160 });
    expect(storedBody.data.project.audio).toHaveLength(1);
    const analysis = storedBody.data.project.audio[0]!;
    expect(analysis.assetId).toBe('ast_beat');
    expect(analysis.bpm).toBeCloseTo(body.data.bpm!, 3);
    expect(analysis.beats).toEqual(body.data.beats);
    expect(analysis.energy!.values).toHaveLength(160);
    expect(Math.max(...analysis.energy!.values)).toBe(1);
    expect(storedBody.data.timeline).toContain(`audio: ast_beat bpm ${analysis.bpm} ${analysis.beats.length} beats ${analysis.onsets.length} onsets energy 160@0.05s`);
    const reread = JSON.parse(text(await harness.client.callTool({ name: 'project_read', arguments: { project: beatDir } }))) as {
      revision: number;
      data: { timeline: string; project: { audio: unknown[] } };
    };
    expect(reread.revision).toBe(1);
    expect(reread.data.project.audio).toHaveLength(1);
    expect(reread.data.timeline).toContain('audio: ast_beat');

    /* An audio-driven link reads the stored analysis and describes itself in the timeline. */
    const trackV = await harness.client.callTool({ name: 'track_add', arguments: { project: beatDir, id: 'trk_v', kind: 'video', name: 'V1' } });
    expect(trackV.isError).toBeFalsy();
    const trackA = await harness.client.callTool({ name: 'track_add', arguments: { project: beatDir, id: 'trk_a', kind: 'audio', name: 'A1' } });
    expect(trackA.isError).toBeFalsy();
    const red = await harness.client.callTool({ name: 'clip_add', arguments: { project: beatDir, id: 'clp_red', trackId: 'trk_v', assetId: 'ast_red', start: 0, duration: 2 } });
    expect(red.isError).toBeFalsy();
    const beatClip = await harness.client.callTool({ name: 'clip_add', arguments: { project: beatDir, id: 'clp_beat', trackId: 'trk_a', assetId: 'ast_beat', start: 0, duration: 8 } });
    expect(beatClip.isError).toBeFalsy();
    const linked = await harness.client.callTool({
      name: 'project_apply',
      arguments: {
        project: beatDir,
        ops: [
          { op: 'link.add', args: { id: 'lnk_beat', target: { kind: 'clip', clipId: 'clp_red', property: 'scale' }, source: { kind: 'audio', clipId: 'clp_beat', feature: 'beat' } } },
          { op: 'link.add', args: { id: 'lnk_energy', target: { kind: 'clip', clipId: 'clp_red', property: 'opacity' }, source: { kind: 'audio', clipId: 'clp_beat', feature: 'energy', delay: 0.25 } } },
        ],
      },
    });
    expect(linked.isError).toBeFalsy();
    const linkedTimeline = (JSON.parse(text(linked)).data as { timeline: string }).timeline;
    expect(linkedTimeline).toContain('links: lnk_beat clp_red.scale ← audio clp_beat beat decay 0.2s · lnk_energy clp_red.opacity ← audio clp_beat energy delay 0.25s');
    const badSource = await harness.client.callTool({
      name: 'project_apply',
      arguments: { project: beatDir, ops: [{ op: 'link.add', args: { target: { kind: 'clip', clipId: 'clp_red', property: 'scale' }, source: { kind: 'audio', clipId: 'clp_red', feature: 'beat' } } }] },
    });
    expect(badSource.isError).toBe(true);
    expect(JSON.parse(text(badSource))).toMatchObject({ ok: false, code: 'INVALID_ARGS' });

    const both = await harness.client.callTool({ name: 'audio_beats', arguments: { project: beatDir, asset: 'ast_beat', file: 'assets/beat.wav' } });
    expect(both.isError).toBe(true);
    expect(JSON.parse(text(both))).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
    const neither = await harness.client.callTool({ name: 'audio_beats', arguments: { project: beatDir } });
    expect(JSON.parse(text(neither))).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
    const missingAsset = await harness.client.callTool({ name: 'audio_beats', arguments: { project: beatDir, asset: 'ast_missing' } });
    expect(JSON.parse(text(missingAsset))).toMatchObject({ ok: false, code: 'ASSET_NOT_FOUND' });
    const escaped = await harness.client.callTool({ name: 'audio_beats', arguments: { project: beatDir, file: '../beat.wav' } });
    expect(JSON.parse(text(escaped))).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
    const badRange = await harness.client.callTool({ name: 'audio_beats', arguments: { project: beatDir, file: 'assets/beat.wav', start: 3, end: 2 } });
    expect(JSON.parse(text(badRange))).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
    const missingFile = await harness.client.callTool({ name: 'audio_beats', arguments: { project: beatDir, file: 'assets/nope.wav' } });
    expect(JSON.parse(text(missingFile))).toMatchObject({ ok: false, code: 'ASSET_UNREADABLE' });
    const negative = await harness.client.callTool({ name: 'audio_beats', arguments: { project: beatDir, file: 'assets/beat.wav', start: -1 } });
    expect(negative.isError).toBe(true);
  });

  it('advertises the 1440x1600 portrait preset on project_render', async () => {
    const listed = (await harness.client.listTools()).tools;
    const tool = listed.find((candidate) => candidate.name === 'project_render');
    const schema = tool?.inputSchema as { properties?: { preset?: { enum?: string[] } } };
    expect(schema.properties?.preset?.enum).toEqual([
      '1080p',
      '720p',
      'vertical-1080',
      'square-1080',
      'portrait-1440',
      'landscape-4k',
      'portrait-4k',
      'square-4k',
    ]);
  });

  it('advertises the delivery formats on project_render and defaults to the format-specific out path', async () => {
    const listed = (await harness.client.listTools()).tools;
    const tool = listed.find((candidate) => candidate.name === 'project_render');
    const schema = tool?.inputSchema as { properties?: { format?: { enum?: string[] }; alpha?: { type?: string }; out?: { description?: string }; workers?: { type?: string; maximum?: number }; cache?: { type?: string } } };
    expect(schema.properties?.format?.enum).toEqual(['h264', 'h265', 'av1', 'prores', 'prores4444', 'dnxhr', 'webm', 'hls', 'gif', 'png', 'exr', 'tiff', 'targa', 'jpeg']);
    expect(schema.properties?.alpha?.type).toBe('boolean');
    expect(schema.properties?.workers).toMatchObject({ type: 'integer', maximum: 8 });
    expect(schema.properties?.cache?.type).toBe('boolean');
    expect(tool?.description).toContain('Multi-Frame Rendering');
    expect(tool?.description).toContain('render cache');
    expect(schema.properties?.out?.description).toContain('frame-000001.png');
    expect(tool?.description).toContain('prores');
    expect(tool?.description).toContain('PNG');
    expect(tool?.description).toContain('alpha');
  });

  it('searches the sound library by tag and BPM and imports a sound as an asset', async () => {
    const audioProbe = async (file: string) =>
      file.endsWith('.mp3') ? { kind: 'audio' as const, duration: 4, width: null, height: null } : stubProbe();
    const library = await connect({
      storeFor: (path) => ProjectStore.open(path, { probe: audioProbe }),
      render: renderProject,
      version: '0.0.0',
      author: { kind: 'agent', name: 'test' },
    });
    try {
      const call = async (name: string, args: Record<string, unknown>) => {
        const response = await library.client.callTool({ name, arguments: args });
        return { isError: response.isError === true, body: JSON.parse(text(response)) as Record<string, unknown> };
      };
      const listed = await call('library_list', { tag: 'whoosh' });
      expect(listed.isError).toBe(false);
      const whooshes = (listed.body.data as { items: Array<{ id: string; kind: string; tags: string[]; category: string }> }).items;
      expect(whooshes.length).toBeGreaterThanOrEqual(4);
      expect(whooshes.every((item) => item.kind === 'audio' && item.tags.includes('whoosh') && item.category === 'whoosh')).toBe(true);

      const drums = await call('library_list', { category: 'drums', bpmMin: 100, bpmMax: 130 });
      expect(drums.isError).toBe(false);
      const loops = (drums.body.data as { items: Array<{ id: string; bpm: number | null; loop: boolean }> }).items;
      expect(loops.map((item) => item.bpm)).toEqual([100, 120, 128]);
      expect(loops.every((item) => item.loop)).toBe(true);

      const imported = await call('library_import', { project: dir, id: 'drums-120' });
      expect(imported.isError).toBe(false);
      const asset = (imported.body.data as { asset: { id: string; kind: string; path: string; duration: number | null; origin?: string; license?: string } }).asset;
      expect(asset).toMatchObject({ kind: 'audio', origin: 'library', license: 'CC0-1.0' });
      expect(asset.path).toMatch(/.mp3$/);
      expect(asset.duration).toBeGreaterThan(0);
      const assets = await call('asset_list', { project: dir });
      expect((assets.body.data as { assets: Array<{ id: string }> }).assets.map((entry) => entry.id)).toContain(asset.id);

      const missing = await call('library_import', { project: dir, id: 'no-such-sound' });
      expect(missing.isError).toBe(true);
      expect(missing.body.code).toBe('INVALID_ARGS');
    } finally {
      await library.close();
    }
  });

  it('searches the block registry and installs a composite block through registry_install', async () => {
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await harness.client.callTool({ name, arguments: args });
      return { isError: response.isError === true, body: JSON.parse(text(response)) as Record<string, unknown> };
    };
    const listed = await call('registry_list', { q: 'lower third' });
    expect(listed.isError).toBe(false);
    const data = listed.body.data as { count: number; entries: Array<{ id: string; kind: string }> };
    expect(data.entries[0]!.id).toBe('lower-third');
    expect(data.entries[0]!.kind).toBe('block');
    const installed = await call('registry_install', { project: dir, id: 'lower-third', at: 1, duration: 2, value: 'Maya' });
    expect(installed.isError).toBe(false);
    const result = installed.body.data as {
      entry: { id: string };
      ops: number;
      clipId: string;
      project: { tracks: Array<{ kind: string; clips: Array<{ text: { value: string } | null }> }> };
    };
    expect(result.entry.id).toBe('lower-third');
    expect(result.ops).toBeGreaterThan(1);
    const caption = result.project.tracks.find((track) => track.kind === 'caption')!;
    expect(caption.clips.some((clip) => clip.text?.value === 'Maya')).toBe(true);
    const missing = await call('registry_install', { project: dir, id: 'no-such-block' });
    expect(missing.isError).toBe(true);
    expect(missing.body.code).toBe('INVALID_ARGS');
  });

  it('lists, describes, executes and reads state through the control tool', async () => {
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await harness.client.callTool({ name, arguments: args });
      return { isError: response.isError === true, body: JSON.parse(text(response)) as Record<string, unknown> };
    };
    const listed = await call('control', { action: 'list', q: 'clip.add' });
    expect(listed.isError).toBe(false);
    const catalog = listed.body.data as { count: number; commands: Array<{ id: string }> };
    expect(catalog.commands.map((command) => command.id)).toContain('clip.add');

    const readers = await call('control', { action: 'list', readOnly: true });
    expect((readers.body.data as { commands: Array<{ id: string }> }).commands.map((command) => command.id)).toEqual([
      'project.status',
      'project.state',
    ]);

    const described = await call('control', { action: 'describe', command: 'clip.add' });
    expect(described.isError).toBe(false);
    expect((described.body.data as { schema: { required: string[] } }).schema.required).toEqual(['trackId', 'start', 'duration']);

    const executed = await call('control', { action: 'execute', project: dir, command: 'track.add', params: { kind: 'video', name: 'B-roll' } });
    expect(executed.isError).toBe(false);
    expect(executed.body.data).toMatchObject({ command: 'track.add', ops: 1 });
    expect((executed.body.data as { project: { tracks: Array<{ name: string }> } }).project.tracks.some((track) => track.name === 'B-roll')).toBe(true);

    const state = await call('control', { action: 'state', project: dir });
    expect(state.isError).toBe(false);
    const snapshot = state.body.data as { state: { tracks: Array<{ name: string }> } };
    expect(snapshot.state.tracks.some((track) => track.name === 'B-roll')).toBe(true);

    const missing = await call('control', { action: 'execute', project: dir, command: 'no.such.command' });
    expect(missing.isError).toBe(true);
    expect(missing.body.code).toBe('INVALID_ARGS');

    const noProject = await call('control', { action: 'state' });
    expect(noProject.isError).toBe(true);
    expect(noProject.body.code).toBe('INVALID_ARGS');
  });

  it('drives the EffectCraft-named automation tools', async () => {
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await harness.client.callTool({ name, arguments: args });
      return { isError: response.isError === true, body: JSON.parse(text(response)) as Record<string, unknown> };
    };
    const listed = await call('list_commands', { filter: 'layer.newSolid' });
    expect(listed.isError).toBe(false);
    expect((listed.body.data as { commands: Array<{ id: string }> }).commands.map((command) => command.id)).toEqual(['layer.newSolid']);

    const described = await call('describe_command', { command: 'prop.set' });
    expect(described.isError).toBe(false);
    expect((described.body.data as { schema: { required: string[] } }).schema.required).toEqual(['clipId', 'property', 'value']);
    const missing = await call('describe_command', { command: 'no.such.command' });
    expect(missing.isError).toBe(true);
    expect(missing.body.code).toBe('INVALID_ARGS');

    const created = await call('execute_command', { project: dir, command: 'layer.newSolid', params: { color: '#112233', at: 0, duration: 1 } });
    expect(created.isError).toBe(false);
    const clipId = (created.body.data as { result: { layer: string } }).result.layer;
    expect(clipId).toMatch(/^clp_/);

    const moved = await call('execute_command', { project: dir, command: 'prop.set', params: { clipId, property: 'position', value: [0.25, 0.75] } });
    expect(moved.isError).toBe(false);
    expect((moved.body.data as { result: unknown }).result).toEqual({ clipId, property: 'position', value: [0.25, 0.75] });

    const keyed = await call('execute_command', {
      project: dir,
      command: 'clip.update',
      params: { clipId, patch: { keyframes: { x: [{ at: 0, value: 0.2 }, { at: 0.5, value: 0.8 }] } } },
    });
    expect(keyed.isError).toBe(false);
    const eased = await call('execute_command', { project: dir, command: 'keys.easyEase', params: { clipId, property: 'x' } });
    expect(eased.isError).toBe(false);
    expect((eased.body.data as { result: unknown }).result).toEqual({ clipId, property: 'x', ease: 'ease-in-out', keys: 2 });

    const state = await call('get_state', { project: dir });
    expect(state.isError).toBe(false);
    const stateData = state.body.data as { state: { tracks: Array<{ clips: Array<{ id: string; start: number; duration: number }> }> }; app: { commands: number } };
    expect(stateData.app.commands).toBeGreaterThanOrEqual(32);
    expect(stateData.state.tracks[0]!.clips.find((clip) => clip.id === clipId)).toMatchObject({ id: clipId, start: 0, duration: 1 });

    const scripted = await call('run_script', {
      project: dir,
      code: `const layer = app.project.layer(${JSON.stringify(clipId)}); layer.property('x').setValue(0.4); return layer.property('x').value;`,
    });
    expect(scripted.isError).toBe(false);
    expect((scripted.body.data as { result: unknown }).result).toBe(0.4);
    expect(scripted.body.revision).toBeGreaterThan(0);

    const frame = await call('render_frame', { project: dir, at: 0, width: 160, out: 'out/frame.png' });
    expect(frame.isError).toBe(false);
    const frameData = frame.body.data as { out: string; width: number; height: number; bytes: number };
    expect(frameData).toMatchObject({ width: 160, height: 90 });
    const png = await readFile(frameData.out);
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');

    if (findChrome() !== null) {
      const pageServer = createHttpServer((_req, res) => {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><html><head><title>Shot</title></head><body><h1 data-automation-id="shot.title">Hi</h1></body></html>');
      });
      await new Promise<void>((resolveListen) => pageServer.listen(0, '127.0.0.1', () => resolveListen()));
      try {
        const address = pageServer.address();
        const port = typeof address === 'object' && address !== null ? address.port : 0;
        const shot = await call('screenshot', { project: dir, url: `http://127.0.0.1:${port}/`, width: 640, height: 360, waitMs: 100 });
        expect(shot.isError).toBe(false);
        const shotData = shot.body.data as { out: string; width: number; height: number; bytes: number };
        expect(shotData).toMatchObject({ width: 640, height: 360 });
        expect((await readFile(shotData.out)).subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
      } finally {
        await new Promise<void>((resolveClose) => pageServer.close(() => resolveClose()));
      }
    }
    const badUrl = await call('screenshot', { project: dir, url: 'file:///etc/passwd' });
    expect(badUrl.isError).toBe(true);
    expect(badUrl.body.code).toBe('INVALID_ARGS');
  }, 60_000);

  it('lints a project through project_lint', async () => {
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await harness.client.callTool({ name, arguments: args });
      return { isError: response.isError === true, body: JSON.parse(text(response)) as Record<string, unknown> };
    };
    const clean = await call('project_lint', { project: dir });
    expect(clean.isError).toBe(false);
    const cleanData = clean.body.data as { ok: boolean; passed: boolean; ready: boolean; errors: number; warnings: number; infos: number; issues: Array<{ rule: string }> };
    expect(cleanData.ok).toBe(true);
    expect(cleanData.passed).toBe(true);
    expect(cleanData.ready).toBe(true);
    expect(cleanData.errors).toBe(0);
    expect(cleanData.issues.map((issue) => issue.rule)).toEqual(expect.arrayContaining(['empty-track', 'unused-asset']));

    const strict = await call('project_lint', { project: dir, strict: true });
    expect(strict.isError).toBe(false);
    expect((strict.body.data as { passed: boolean }).passed).toBe(false);

    const badDir = join(root, 'bad');
    const bad = parseProject({
      ...document(),
      schemaVersion: 4,
      background: '#FFFFFF',
      tracks: [
        { id: 'trk_v', kind: 'video', clips: [{ id: 'clp_bad', assetId: 'ast_missing', start: 0, duration: 2 }] },
        {
          id: 'trk_cap',
          kind: 'caption',
          clips: [{ id: 'clp_text', start: 0, duration: 2, text: { value: 'Low contrast', fontSize: 48, color: '#FFFFFF', x: 0.5, y: 0.5 } }],
        },
      ],
    });
    await writeProject(badDir, bad as ReturnType<typeof document>);
    const broken = await call('project_lint', { project: badDir });
    expect(broken.isError).toBe(false);
    const data = broken.body.data as { ok: boolean; passed: boolean; ready: boolean; errors: number; warnings: number; issues: Array<{ rule: string }> };
    expect(data.ok).toBe(false);
    expect(data.passed).toBe(false);
    expect(data.ready).toBe(false);
    expect(data.errors).toBe(1);
    expect(data.issues.map((issue) => issue.rule)).toEqual(expect.arrayContaining(['missing-asset', 'low-contrast']));
  });

  it('formats and parses timecode through the timecode tool', async () => {
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await harness.client.callTool({ name, arguments: args });
      return { isError: response.isError === true, body: JSON.parse(text(response)) as Record<string, unknown> };
    };
    const formatted = await call('timecode', { action: 'format', value: 60, fps: 29.97 });
    expect(formatted.isError).toBe(false);
    expect(formatted.body.data).toMatchObject({
      timecode: '00;00;59;28',
      frames: 1798,
      dropFrame: true,
      rate: { num: 30000, den: 1001 },
    });
    const parsed = await call('timecode', { action: 'parse', value: '00;01;00;02', fps: 29.97 });
    expect(parsed.isError).toBe(false);
    expect(parsed.body.data).toMatchObject({ frames: 1800, dropFrame: true });
    const bad = await call('timecode', { action: 'parse', value: 'nope', fps: 30 });
    expect(bad.isError).toBe(true);
    expect(bad.body.code).toBe('INVALID_ARGS');
  });

  it('analyses a reference video with reverse_plan and style_sample', async () => {
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await harness.client.callTool({ name, arguments: args });
      return { isError: response.isError === true, body: JSON.parse(text(response)) as Record<string, unknown> };
    };
    const ref = join(root, 'ref.mp4');
    await new Promise<void>((resolve, reject) => {
      execFile(
        'ffmpeg',
        [
          '-y',
          '-v',
          'error',
          '-f',
          'lavfi',
          '-i',
          'smptebars=s=160x120:r=20:d=1[a];testsrc2=s=160x120:r=20:d=1[b];[a][b]concat=n=2:v=1:a=0',
          '-pix_fmt',
          'yuv420p',
          '-c:v',
          'mpeg4',
          '-q:v',
          '4',
          ref,
        ],
        (error) => (error ? reject(error) : resolve()),
      );
    });
    const plan = await call('reverse_plan', { project: dir, file: ref, fps: 20, threshold: 20, write: true });
    expect(plan.isError).toBe(false);
    const planData = plan.body.data as { shots: unknown[]; cuts: unknown[]; newProject: { width: number; height: number }; written: string };
    expect(planData.shots).toHaveLength(2);
    expect(planData.cuts).toHaveLength(1);
    expect(planData.newProject).toMatchObject({ width: 160, height: 120 });
    expect(planData.written).toBe('REVERSE.md');
    expect(await readFile(join(dir, 'REVERSE.md'), 'utf8')).toContain('# Reverse plan');
    const sheet = await call('style_sample', { project: dir, file: ref, fps: 20, threshold: 20, write: true });
    expect(sheet.isError).toBe(false);
    const sheetData = sheet.body.data as { pacing: { shots: number }; suggestions: { registry: string[] }; written: string };
    expect(sheetData.pacing.shots).toBe(2);
    expect(sheetData.suggestions.registry.length).toBeGreaterThan(0);
    expect(sheetData.written).toBe('STYLE.md');
  }, 60_000);

  it('imports captions and recuts a clip through the captions and recut tools', async () => {
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await harness.client.callTool({ name, arguments: args });
      return { isError: response.isError === true, body: JSON.parse(text(response)) as Record<string, unknown> };
    };
    const srt = join(root, 'captions.srt');
    await writeFile(srt, '1\n00:00:00,500 --> 00:00:02,000\nHello there\n\n2\n00:00:02,500 --> 00:00:04,000\nSecond line\n', 'utf8');
    const imported = await call('captions', { project: dir, action: 'import', file: srt, style: 'caption-clean' });
    expect(imported.isError).toBe(false);
    const importedData = imported.body.data as {
      trackId: string;
      cues: number;
      clipIds: string[];
      project: { tracks: Array<{ kind: string; clips: Array<{ text: { value: string } | null }> }> };
    };
    expect(importedData.cues).toBe(2);
    expect(importedData.clipIds).toHaveLength(2);
    const caption = importedData.project.tracks.find((track) => track.kind === 'caption')!;
    expect(caption.clips.map((clip) => clip.text!.value)).toEqual(['Hello there', 'Second line']);

    const media = join(root, 'talk.mp4');
    await new Promise<void>((resolve, reject) => {
      execFile(
        'ffmpeg',
        [
          '-y',
          '-v',
          'error',
          '-f',
          'lavfi',
          '-i',
          'color=c=0x224466:s=160x120:r=10:d=4',
          '-f',
          'lavfi',
          '-i',
          'aevalsrc=0.8*sin(2*PI*440*t)*(lt(t\\,1)+gte(t\\,2.5)):d=4:s=16000',
          '-shortest',
          '-c:v',
          'libx264',
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          media,
        ],
        (error) => (error ? reject(error) : resolve()),
      );
    });
    const asset = await call('asset_import', { project: dir, file: media });
    expect(asset.isError).toBe(false);
    const assetId = (asset.body.data as { asset: { id: string } }).asset.id;
    const added = await call('clip_add', { project: dir, id: 'clp_talk', trackId: 'trk_v1', assetId, start: 0, duration: 4 });
    expect(added.isError).toBe(false);
    const dry = await call('recut', { project: dir, clipId: 'clp_talk', minPause: 0.5, dryRun: true });
    expect(dry.isError).toBe(false);
    const dryData = dry.body.data as { removed: number; ranges: unknown[]; applied: boolean };
    expect(dryData.applied).toBe(false);
    expect(dryData.removed).toBeGreaterThan(0.8);
    expect(dryData.ranges.length).toBe(2);
    const recut = await call('recut', { project: dir, clipId: 'clp_talk', minPause: 0.5 });
    expect(recut.isError).toBe(false);
    const recutData = recut.body.data as { applied: boolean; pieces: string[] };
    expect(recutData.applied).toBe(true);
    expect(recutData.pieces.length).toBe(2);
  }, 60_000);

  it('applies audio FX presets, carves under voice and levels a clip through MCP tools', async () => {
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await harness.client.callTool({ name, arguments: args });
      return { isError: response.isError === true, body: JSON.parse(text(response)) as Record<string, unknown> };
    };
    const listed = await call('audio_fx', { project: dir, action: 'list' });
    expect(listed.isError).toBe(false);
    const listData = listed.body.data as { presets: Array<{ id: string }>; profiles: Array<{ name: string }> };
    expect(listData.presets.some((preset) => preset.id === 'voice-clean')).toBe(true);
    expect(listData.profiles.map((profile) => profile.name).sort()).toEqual(['music', 'sfx', 'voice']);

    const audioDir = join(root, 'audio-film');
    await mkdir(join(audioDir, 'assets'), { recursive: true });
    const voice = join(audioDir, 'assets', 'voice.wav');
    const music = join(audioDir, 'assets', 'music.wav');
    await new Promise<void>((resolve, reject) => {
      execFile(
        'ffmpeg',
        [
          '-y',
          '-v',
          'error',
          '-f',
          'lavfi',
          '-i',
          'aevalsrc=0.05*sin(2*PI*440*t):d=2:s=22050[a];aevalsrc=0.6*sin(2*PI*440*t):d=2:s=22050[b];[a][b]concat=n=2:v=0:a=1',
          voice,
        ],
        (error) => (error ? reject(error) : resolve()),
      );
    });
    await new Promise<void>((resolve, reject) => {
      execFile('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'aevalsrc=0.3*sin(2*PI*220*t):d=4:s=22050', music], (error) =>
        error ? reject(error) : resolve(),
      );
    });
    await writeProject(
      audioDir,
      parseProject({
        schemaVersion: 1,
        id: 'prj_audio1',
        name: 'Audio film',
        width: 320,
        height: 180,
        fps: 10,
        background: '#000000',
        tracks: [
          { id: 'trk_voice', kind: 'audio', clips: [{ id: 'clp_voice', assetId: 'ast_voice', start: 0, duration: 4 }] },
          { id: 'trk_music', kind: 'audio', clips: [{ id: 'clp_music', assetId: 'ast_music', start: 0, duration: 4 }] },
        ],
        assets: [
          { id: 'ast_voice', kind: 'audio', path: 'assets/voice.wav', duration: 4, width: null, height: null },
          { id: 'ast_music', kind: 'audio', path: 'assets/music.wav', duration: 4, width: null, height: null },
        ],
        revision: 0,
        updatedAt: new Date(0).toISOString(),
      }),
    );

    const applied = await call('audio_fx', { project: audioDir, action: 'apply', preset: 'voice-clean', clipId: 'clp_voice', profile: 'voice' });
    expect(applied.isError).toBe(false);
    const appliedData = applied.body.data as { clipIds: string[]; preset: { id: string } };
    expect(appliedData.clipIds).toEqual(['clp_voice']);
    expect(appliedData.preset.id).toBe('voice-clean');

    const carved = await call('carve', { project: audioDir, voiceTrackId: 'trk_voice', musicTrackId: 'trk_music', amount: 14 });
    expect(carved.isError).toBe(false);
    const carvedData = carved.body.data as { clipIds: string[]; duck: { by: string; amount: number } };
    expect(carvedData.clipIds).toEqual(['clp_music']);
    expect(carvedData.duck).toMatchObject({ by: 'trk_voice', amount: 14 });

    const levelled = await call('leveller', { project: audioDir, clipId: 'clp_voice', strength: 0.5 });
    expect(levelled.isError).toBe(false);
    const levelledData = levelled.body.data as { applied: boolean; points: number; summary: string };
    expect(levelledData.applied).toBe(true);
    expect(levelledData.points).toBeGreaterThan(3);
    expect(levelledData.summary).toContain('lifting');

    const sections = await call('audio_sections', { project: audioDir, file: voice, minSeconds: 1, snap: false });
    expect(sections.isError).toBe(false);
    const sectionsData = sections.body.data as { spans: Array<{ label: string }> };
    expect(sectionsData.spans.length).toBeGreaterThanOrEqual(1);
    const analyzed = await call('audio_sections', { project: audioDir, file: voice, analyze: true });
    expect(analyzed.isError).toBe(false);
    expect((analyzed.body.data as { loudness: { peakDb: number } }).loudness.peakDb).toBeLessThan(0);
  }, 60_000);

  it('renders a batch of rows and distributes a render through MCP tools', async () => {
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await harness.client.callTool({ name, arguments: args });
      return { isError: response.isError === true, body: JSON.parse(text(response)) as Record<string, unknown> };
    };
    expect((await call('track_add', { project: dir, id: 'trk_cap', kind: 'caption', name: 'Captions' })).isError).toBe(false);
    expect((await call('clip_add', { project: dir, id: 'clp_hello', trackId: 'trk_cap', start: 0, duration: 1, text: { value: 'Hello {{name}}', fontSize: 32 } })).isError).toBe(false);

    const batched = await call('batch_render', {
      project: dir,
      rows: [{ name: 'Ada' }, { name: 'Grace' }],
      out: 'renders/{index}-{name}.mp4',
      format: 'h264',
    });
    expect(batched.isError).toBe(false);
    const manifest = batched.body.data as { completed: number; failed: number; rows: Array<{ status: string; outputPath: string }> };
    expect(manifest.completed).toBe(2);
    expect(manifest.failed).toBe(0);
    expect(manifest.rows.map((row) => row.status)).toEqual(['completed', 'completed']);
    expect((await stat(manifest.rows[0]!.outputPath)).size).toBeGreaterThan(500);

    const distributed = await call('render_distribute', {
      project: dir,
      out: 'dist/out.mp4',
      queue: 'dist/queue',
      chunks: 2,
      format: 'h264',
      local: true,
    });
    expect(distributed.isError).toBe(false);
    const distData = distributed.body.data as { chunks: number; outPath: string; results: Array<{ ok: boolean }> };
    expect(distData.chunks).toBe(2);
    expect(distData.results.every((entry) => entry.ok)).toBe(true);
    expect((await stat(distData.outPath)).size).toBeGreaterThan(500);
  }, 120_000);

  it('notes reverb, compressor and multiband EQ on the timeline and clears them', async () => {
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await harness.client.callTool({ name, arguments: args });
      return { isError: response.isError === true, body: JSON.parse(text(response)) as Record<string, unknown> };
    };
    const added = await call('clip_add', { project: dir, id: 'clp_snd', trackId: 'trk_v1', assetId: 'ast_a', start: 0, duration: 2 });
    expect(added.isError).toBe(false);
    const updated = await call('clip_update', {
      project: dir,
      clipId: 'clp_snd',
      reverb: { send: 0.5, decay: 2, predelay: 20 },
      compressor: { threshold: -18, ratio: 4, attack: 20, release: 250, makeup: 0 },
      multiband: { lowHz: 200, highHz: 4000, low: { ratio: 4 }, mid: { ratio: 3 }, high: { ratio: 2 } },
    });
    expect(updated.isError).toBe(false);
    const timeline = (updated.body.data as { timeline: string }).timeline;
    expect(timeline).toContain('reverb 0.5/2s');
    expect(timeline).toContain('comp -18/4');
    expect(timeline).toContain('multiband 200/4000 4/3/2');

    const cleared = await call('clip_update', { project: dir, clipId: 'clp_snd', reverb: null, compressor: null, multiband: null });
    expect(cleared.isError).toBe(false);
    const after = (cleared.body.data as { timeline: string }).timeline;
    expect(after).not.toContain('reverb');
    expect(after).not.toContain('comp -18');
    expect(after).not.toContain('multiband');

    const refused = await harness.client.callTool({ name: 'clip_update', arguments: { project: dir, clipId: 'clp_snd', multiband: { lowHz: 4000, highHz: 200 } } });
    expect(refused.isError).toBe(true);
    expect(text(refused)).toContain('highHz');
  });

  it('passes a master compressor to the renderer and refuses a bad one', async () => {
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
      const ok = await stub.client.callTool({
        name: 'project_render',
        arguments: { project: dir, compressor: { threshold: -24, ratio: 6, attack: 5, release: 120, makeup: 3 } },
      });
      expect(ok.isError).toBeFalsy();
      const bad = await stub.client.callTool({ name: 'project_render', arguments: { project: dir, compressor: { ratio: 99 } } });
      expect(bad.isError).toBeTruthy();
    } finally {
      await stub.close();
    }
    expect(calls[0]).toMatchObject({ compressor: { threshold: -24, ratio: 6, attack: 5, release: 120, makeup: 3 } });
  });

  it('passes a preset and mastering controls to the renderer', async () => {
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
      const response = await stub.client.callTool({
        name: 'project_render',
        arguments: { project: dir, preset: 'vertical-1080', loudness: -3.5, truePeak: -1, masterGain: 4, sampleRate: 44100, loudnessRange: 6 },
      });
      expect(response.isError).toBeFalsy();
      const ranged = await stub.client.callTool({ name: 'project_render', arguments: { project: dir, range: { start: 1, end: 3 } } });
      expect(ranged.isError).toBeFalsy();
      const clipped = await stub.client.callTool({ name: 'project_render', arguments: { project: dir, truePeak: 2.8 } });
      expect(clipped.isError).toBeFalsy();
      const tooHot = await stub.client.callTool({ name: 'project_render', arguments: { project: dir, loudness: 1 } });
      expect(tooHot.isError).toBeTruthy();
      const badPeak = await stub.client.callTool({ name: 'project_render', arguments: { project: dir, truePeak: -12 } });
      expect(badPeak.isError).toBeTruthy();
      const badRate = await stub.client.callTool({ name: 'project_render', arguments: { project: dir, sampleRate: 22050 } });
      expect(badRate.isError).toBeTruthy();
      const badRange = await stub.client.callTool({ name: 'project_render', arguments: { project: dir, loudnessRange: 31 } });
      expect(badRange.isError).toBeTruthy();
      const prores = await stub.client.callTool({ name: 'project_render', arguments: { project: dir, format: 'prores', out: 'out/deliver.mov' } });
      expect(prores.isError).toBeFalsy();
      const png = await stub.client.callTool({ name: 'project_render', arguments: { project: dir, format: 'png' } });
      expect(png.isError).toBeFalsy();
      const prores4444 = await stub.client.callTool({ name: 'project_render', arguments: { project: dir, format: 'prores4444', alpha: true } });
      expect(prores4444.isError).toBeFalsy();
      const webm = await stub.client.callTool({ name: 'project_render', arguments: { project: dir, format: 'webm', alpha: true } });
      expect(webm.isError).toBeFalsy();
      const badAlpha = await stub.client.callTool({ name: 'project_render', arguments: { project: dir, format: 'h264', alpha: true } });
      expect(badAlpha.isError).toBeTruthy();
      const badFormat = await stub.client.callTool({ name: 'project_render', arguments: { project: dir, format: 'vp8' } });
      expect(badFormat.isError).toBeTruthy();
      const parallel = await stub.client.callTool({ name: 'project_render', arguments: { project: dir, workers: 2, cache: false } });
      expect(parallel.isError).toBeFalsy();
      const badWorkers = await stub.client.callTool({ name: 'project_render', arguments: { project: dir, workers: 9 } });
      expect(badWorkers.isError).toBeTruthy();
    } finally {
      await stub.close();
    }
    expect(calls[0]).toMatchObject({ preset: 'vertical-1080', loudness: -3.5, truePeak: -1, masterGain: 4, sampleRate: 44100, loudnessRange: 6, format: 'h264', cache: true });
    expect(calls[7]).toMatchObject({ workers: 2, cache: false });
    expect(calls[1]).toMatchObject({ range: { start: 1, end: 3 } });
    expect(calls[2]).toMatchObject({ truePeak: 2.8 });
    expect(calls[3]).toMatchObject({ format: 'prores' });
    expect(String(calls[3]!.outPath).replace(/\\/g, '/')).toMatch(/\/out\/deliver\.mov$/);
    expect(calls[4]).toMatchObject({ format: 'png' });
    expect(String(calls[4]!.outPath).replace(/\\/g, '/')).toMatch(/\/out\/film-frames$/);
    expect(calls[5]).toMatchObject({ format: 'prores4444', alpha: true });
    expect(String(calls[5]!.outPath).replace(/\\/g, '/')).toMatch(/\/out\/film\.mov$/);
    expect(calls[6]).toMatchObject({ format: 'webm', alpha: true });
    expect(String(calls[6]!.outPath).replace(/\\/g, '/')).toMatch(/\/out\/film\.webm$/);
    expect(calls).toHaveLength(8);
  });

  it('passes output module templates, crop, resize, pulldown and EXR options to the renderer', async () => {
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
      const listed = (await stub.client.listTools()).tools;
      const tool = listed.find((candidate) => candidate.name === 'project_render');
      const schema = tool?.inputSchema as {
        properties?: {
          template?: { enum?: string[] };
          fields?: { enum?: string[] };
          pulldown?: { enum?: string[] };
          crop?: { type?: string };
          resize?: { type?: string };
          exrCompression?: { enum?: string[] };
          exrBitDepth?: { enum?: string[] };
        };
      };
      expect(schema.properties?.template?.enum).toEqual([...EXPORT_TEMPLATE_IDS]);
      expect(schema.properties?.fields?.enum).toEqual(['progressive', 'upper', 'lower']);
      expect(schema.properties?.pulldown?.enum).toEqual(['off', 'wwssw', 'wssww']);
      expect(schema.properties?.exrCompression?.enum).toEqual(['none', 'rle', 'zip1', 'zip16']);
      expect(schema.properties?.exrBitDepth?.enum).toEqual(['half', 'float']);
      expect(schema.properties?.crop?.type).toBe('object');
      expect(schema.properties?.resize?.type).toBe('object');

      const exr = await stub.client.callTool({ name: 'project_render', arguments: { project: dir, template: 'frames-exr-half' } });
      expect(exr.isError).toBeFalsy();
      const prores = await stub.client.callTool({ name: 'project_render', arguments: { project: dir, template: 'master-prores4444-alpha' } });
      expect(prores.isError).toBeFalsy();
      const override = await stub.client.callTool({ name: 'project_render', arguments: { project: dir, template: 'frames-png', format: 'tiff' } });
      expect(override.isError).toBeFalsy();
      const alphaOverride = await stub.client.callTool({ name: 'project_render', arguments: { project: dir, template: 'master-prores4444-alpha', format: 'h264' } });
      expect(alphaOverride.isError).toBeFalsy();
      const module = await stub.client.callTool({
        name: 'project_render',
        arguments: {
          project: dir,
          fields: 'upper',
          pulldown: 'wwssw',
          crop: { x: 0, y: 0, width: 640, height: 360 },
          resize: { width: 320, height: 180, quality: 'low' },
          exrCompression: 'rle',
          exrBitDepth: 'half',
        },
      });
      expect(module.isError).toBeFalsy();
      const badTemplate = await stub.client.callTool({ name: 'project_render', arguments: { project: dir, template: 'web-vp8' } });
      expect(badTemplate.isError).toBeTruthy();
      const badPulldown = await stub.client.callTool({ name: 'project_render', arguments: { project: dir, pulldown: 'swwws' } });
      expect(badPulldown.isError).toBeTruthy();
      const badResize = await stub.client.callTool({ name: 'project_render', arguments: { project: dir, resize: { width: 0, height: 180 } } });
      expect(badResize.isError).toBeTruthy();
    } finally {
      await stub.close();
    }
    expect(calls[0]).toMatchObject({ format: 'exr', exrCompression: 'zip16', exrBitDepth: 'half' });
    expect(String(calls[0]!.outPath).replace(/\\/g, '/')).toMatch(/\/out\/film-frames$/);
    expect(calls[1]).toMatchObject({ format: 'prores4444', alpha: true });
    expect(String(calls[1]!.outPath).replace(/\\/g, '/')).toMatch(/\/out\/film\.mov$/);
    expect(calls[2]).toMatchObject({ format: 'tiff' });
    expect(calls[3]).toMatchObject({ format: 'h264' });
    expect(calls[3]!.alpha).toBeUndefined();
    expect(calls[4]).toMatchObject({
      fields: 'upper',
      pulldown: 'wwssw',
      crop: { x: 0, y: 0, width: 640, height: 360 },
      resize: { width: 320, height: 180, quality: 'low' },
      exrCompression: 'rle',
      exrBitDepth: 'half',
    });
    expect(calls).toHaveLength(5);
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

  it('advertises clip masks, reports them in the timeline and clears them with an empty list', async () => {
    const listed = (await harness.client.listTools()).tools;
    for (const name of ['clip_update', 'clip_add']) {
      const tool = listed.find((candidate) => candidate.name === name);
      expect(JSON.stringify(tool?.inputSchema)).toContain('masks');
    }
    const added = await harness.client.callTool({
      name: 'clip_add',
      arguments: { project: dir, trackId: 'trk_v1', assetId: 'ast_a', start: 0, duration: 2, id: 'clp_masks' },
    });
    expect(added.isError).toBeFalsy();
    const updated = await harness.client.callTool({
      name: 'clip_update',
      arguments: {
        project: dir,
        clipId: 'clp_masks',
        masks: [{ x: 0.6, y: 0.8, width: 0.4, height: 0.15, mode: 'paint', color: '#112233', strength: 20 }],
      },
    });
    expect(updated.isError).toBeFalsy();
    const body = JSON.parse(text(updated)) as {
      data: {
        timeline: string;
        project: {
          tracks: Array<{ clips: Array<{ masks: Array<{ x: number; y: number; width: number; height: number; mode: string; color: string; strength: number }> }> }>;
        };
      };
    };
    expect(body.data.project.tracks[0]!.clips[0]!.masks).toEqual([
      { x: 0.6, y: 0.8, width: 0.4, height: 0.15, mode: 'paint', color: '#112233', strength: 20 },
    ]);
    expect(body.data.timeline).toContain('masks paint@0.6,0.8,0.4x0.15');

    const cleared = await harness.client.callTool({
      name: 'clip_update',
      arguments: { project: dir, clipId: 'clp_masks', masks: [] },
    });
    expect(cleared.isError).toBeFalsy();
    const clearedBody = JSON.parse(text(cleared)) as {
      data: { timeline: string; project: { tracks: Array<{ clips: Array<{ masks: unknown[] }> }> } };
    };
    expect(clearedBody.data.project.tracks[0]!.clips[0]!.masks).toEqual([]);
    expect(clearedBody.data.timeline).not.toContain('masks paint@');
    expect(clearedBody.data.timeline).not.toContain('] masks');
    expect(clearedBody.data.timeline).toContain('clp_masks 0→2 in 0');
  });

  it('advertises shape masks, reports them in the timeline and clears them with an empty list', async () => {
    const listed = (await harness.client.listTools()).tools;
    for (const name of ['clip_update', 'clip_add']) {
      const tool = listed.find((candidate) => candidate.name === name);
      expect(JSON.stringify(tool?.inputSchema)).toContain('"mask"');
      expect(JSON.stringify(tool?.inputSchema)).toContain('polygon');
    }
    const added = await harness.client.callTool({
      name: 'clip_add',
      arguments: { project: dir, trackId: 'trk_v1', assetId: 'ast_a', start: 0, duration: 2, id: 'clp_roto' },
    });
    expect(added.isError).toBeFalsy();
    const updated = await harness.client.callTool({
      name: 'clip_update',
      arguments: {
        project: dir,
        clipId: 'clp_roto',
        mask: [
          {
            shape: 'ellipse',
            points: [{ x: 0.3, y: 0.3 }, { x: 0.7, y: 0.7 }],
            mode: 'blur',
            blurRadius: 20,
            keyframes: [
              { at: 0, points: [{ x: 0.3, y: 0.3 }, { x: 0.7, y: 0.7 }] },
              { at: 1, points: [{ x: 0.4, y: 0.4 }, { x: 0.8, y: 0.8 }] },
            ],
          },
          {
            shape: 'polygon',
            points: [{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.1 }, { x: 0.3, y: 0.5 }],
            mode: 'paint',
            color: '#ffcc00',
            invert: true,
          },
          {
            shape: 'rect',
            points: [{ x: 0.1, y: 0.1 }, { x: 0.3, y: 0.3 }],
            mode: 'inpaint',
            inpaintRadius: 0.25,
          },
        ],
      },
    });
    expect(updated.isError).toBeFalsy();
    type Shape = { shape: string; mode: string; color: string; invert: boolean; feather: number; opacity: number; blurRadius: number; inpaintRadius: number; keyframes: unknown[] };
    const body = JSON.parse(text(updated)) as {
      data: { timeline: string; project: { tracks: Array<{ clips: Array<{ mask: Shape[] }> }> } };
    };
    const shapes = body.data.project.tracks[0]!.clips[0]!.mask;
    expect(shapes).toHaveLength(3);
    expect(shapes[0]).toMatchObject({ shape: 'ellipse', mode: 'blur', blurRadius: 20, feather: 0.04, invert: false, opacity: 1 });
    expect(shapes[0]!.keyframes).toHaveLength(2);
    expect(shapes[1]).toMatchObject({ shape: 'polygon', mode: 'paint', color: '#ffcc00', invert: true });
    expect(shapes[2]).toMatchObject({ shape: 'rect', mode: 'inpaint', inpaintRadius: 0.25 });
    expect(body.data.timeline).toContain('mask ellipse blur k2, polygon paint invert, rect inpaint');

    const bad = await harness.client.callTool({
      name: 'clip_update',
      arguments: {
        project: dir,
        clipId: 'clp_roto',
        mask: [{ shape: 'ellipse', points: [{ x: 0.3, y: 0.3 }, { x: 0.4, y: 0.4 }, { x: 0.7, y: 0.7 }] }],
      },
    });
    expect(bad.isError).toBeTruthy();

    const cleared = await harness.client.callTool({
      name: 'clip_update',
      arguments: { project: dir, clipId: 'clp_roto', mask: [] },
    });
    expect(cleared.isError).toBeFalsy();
    const clearedBody = JSON.parse(text(cleared)) as {
      data: { timeline: string; project: { tracks: Array<{ clips: Array<{ mask: unknown[] }> }> } };
    };
    expect(clearedBody.data.project.tracks[0]!.clips[0]!.mask).toEqual([]);
    expect(clearedBody.data.timeline).not.toContain('mask ellipse');
    expect(clearedBody.data.timeline).toContain('clp_roto 0→2 in 0');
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

  it('creates adjustment layers, notes their grade and bypasses them', async () => {
    const listed = (await harness.client.listTools()).tools;
    expect(listed).toHaveLength(79);
    for (const name of ['clip_update', 'clip_add']) {
      const tool = listed.find((candidate) => candidate.name === name);
      expect(JSON.stringify(tool?.inputSchema)).toContain('adjustment');
      expect(tool?.description).toContain('adjustment layer');
    }
    const base = await harness.client.callTool({
      name: 'clip_add',
      arguments: { project: dir, trackId: 'trk_v1', assetId: 'ast_a', start: 0, duration: 4, id: 'clp_base' },
    });
    expect(base.isError).toBeFalsy();
    const added = await harness.client.callTool({
      name: 'clip_add',
      arguments: { project: dir, trackId: 'trk_v1', adjustment: true, start: 0, duration: 2, id: 'clp_adj' },
    });
    expect(added.isError).toBeFalsy();
    const addedBody = JSON.parse(text(added)) as {
      data: { timeline: string; project: { tracks: Array<{ clips: Array<{ adjustment: boolean; assetId: string | null }> }> } };
    };
    expect(addedBody.data.project.tracks[0]!.clips[1]).toMatchObject({ adjustment: true, assetId: null });
    expect(addedBody.data.timeline).toContain('clp_adj 0→2 in 0 [adjustment]');

    const styled = await harness.client.callTool({
      name: 'clip_update',
      arguments: { project: dir, clipId: 'clp_adj', invert: 0.5, grade: { exposure: 0.5 } },
    });
    expect(styled.isError).toBeFalsy();
    const styledBody = JSON.parse(text(styled)) as { data: { timeline: string } };
    expect(styledBody.data.timeline).toContain('[invert 0.5 adjustment grade exp 0.5]');

    const bypassed = await harness.client.callTool({
      name: 'clip_update',
      arguments: { project: dir, clipId: 'clp_adj', adjustment: false },
    });
    expect(bypassed.isError).toBeFalsy();
    const bypassedBody = JSON.parse(text(bypassed)) as {
      data: { timeline: string; project: { tracks: Array<{ clips: Array<{ adjustment: boolean; invert: number }> }> } };
    };
    expect(bypassedBody.data.project.tracks[0]!.clips[1]).toMatchObject({ adjustment: false, invert: 0.5 });
    expect(bypassedBody.data.timeline).not.toContain('adjustment');
    expect(bypassedBody.data.timeline).toContain('clp_adj 0→2 in 0 [invert 0.5 grade exp 0.5]');

    const track = await harness.client.callTool({
      name: 'track_add',
      arguments: { project: dir, id: 'trk_titles', kind: 'caption', name: 'Titles' },
    });
    expect(track.isError).toBeFalsy();
    const wrongTrack = await harness.client.callTool({
      name: 'clip_add',
      arguments: { project: dir, trackId: 'trk_titles', adjustment: true, start: 0, duration: 2, id: 'clp_bad' },
    });
    expect(wrongTrack.isError).toBe(true);
    expect(text(wrongTrack)).toContain('video track');
    const notEmpty = await harness.client.callTool({
      name: 'clip_update',
      arguments: { project: dir, clipId: 'clp_base', adjustment: true },
    });
    expect(notEmpty.isError).toBe(true);
    expect(text(notEmpty)).toContain('no media');
  });

  it('imports a bundled font, reports it in the timeline and removes it', async () => {
    const listed = (await harness.client.listTools()).tools;
    expect(listed.find((tool) => tool.name === 'font_import')?.description).toContain('font');
    expect(listed.map((tool) => tool.name)).toContain('font_remove');
    const file = join(root, 'Probe.ttf');
    await writeFile(file, ttf('Zmpct'));
    const imported = await harness.client.callTool({ name: 'font_import', arguments: { project: dir, file } });
    expect(imported.isError).toBeFalsy();
    const body = JSON.parse(text(imported)) as {
      ok: boolean;
      revision: number;
      data: {
        timeline: string;
        font: { id: string; family: string; path: string; sha256: string };
        project: { fonts: Array<{ id: string }> };
      };
    };
    expect(body.ok).toBe(true);
    expect(body.revision).toBe(1);
    expect(body.data.font).toMatchObject({ family: 'Zmpct', path: `fonts/${body.data.font.id}.ttf` });
    expect(body.data.font.sha256).toHaveLength(64);
    expect(body.data.project.fonts).toHaveLength(1);
    expect(body.data.timeline).toContain(`fonts: ${body.data.font.id} Zmpct`);

    const removed = await harness.client.callTool({
      name: 'font_remove',
      arguments: { project: dir, fontId: body.data.font.id },
    });
    expect(removed.isError).toBeFalsy();
    const removedBody = JSON.parse(text(removed)) as {
      data: { timeline: string; project: { fonts: unknown[] } };
    };
    expect(removedBody.data.project.fonts).toEqual([]);
    expect(removedBody.data.timeline).not.toContain('fonts:');
  });

  it('records variable-font axes on font_import and notes axis values on text clips', async () => {
    const file = join(root, 'Var.ttf');
    await writeFile(file, variableTtf('VarProbe'));
    const imported = await harness.client.callTool({ name: 'font_import', arguments: { project: dir, file } });
    expect(imported.isError).toBeFalsy();
    const body = JSON.parse(text(imported)) as {
      data: { font: { family: string; axes: Array<{ tag: string; min: number; default: number; max: number; name?: string }> } };
    };
    expect(body.data.font.family).toBe('VarProbe');
    expect(body.data.font.axes).toEqual([{ tag: 'wght', min: 100, default: 400, max: 900, name: 'Weight' }]);

    const added = await harness.client.callTool({
      name: 'clip_add',
      arguments: {
        project: dir,
        trackId: 'trk_v1',
        start: 0,
        duration: 1,
        text: { value: 'Var', fontFamily: 'VarProbe', fontVariations: [{ axis: 'wght', value: 700 }] },
      },
    });
    expect(added.isError).toBeFalsy();
    const addedBody = JSON.parse(text(added)) as {
      data: { timeline: string; project: { tracks: Array<{ clips: Array<{ id: string; text: { fontVariations: unknown } | null }> }> } };
    };
    const clip = addedBody.data.project.tracks[0]!.clips[0]!;
    expect(clip.text!.fontVariations).toEqual([{ axis: 'wght', value: 700 }]);
    expect(addedBody.data.timeline).toContain('var wght700');

    const edited = await harness.client.callTool({
      name: 'clip_set_text',
      arguments: { project: dir, clipId: clip.id, value: 'Var', fontVariations: [{ axis: 'wght', value: 300 }, { axis: 'wdth', value: 80 }] },
    });
    expect(edited.isError).toBeFalsy();
    expect((JSON.parse(text(edited)) as { data: { timeline: string } }).data.timeline).toContain('var wght300,wdth80');

    const cleared = await harness.client.callTool({
      name: 'clip_set_text',
      arguments: { project: dir, clipId: clip.id, value: 'Var', fontVariations: [] },
    });
    expect(cleared.isError).toBeFalsy();
    expect((JSON.parse(text(cleared)) as { data: { timeline: string } }).data.timeline).not.toContain('var ');
  });

  it('imports a .cube LUT, grades a clip with it, reports the grade and removes the LUT', async () => {
    const listed = (await harness.client.listTools()).tools;
    expect(listed.map((tool) => tool.name)).toContain('lut_remove');
    expect(listed.find((tool) => tool.name === 'lut_import')?.description).toContain('.cube');
    const schema = JSON.stringify(listed.find((tool) => tool.name === 'clip_update')?.inputSchema);
    expect(schema).toContain('"grade"');
    expect(schema).toContain('glowRadius');

    const clip = await harness.client.callTool({
      name: 'clip_add',
      arguments: { project: dir, trackId: 'trk_v1', assetId: 'ast_a', start: 0, duration: 2, id: 'clp_g' },
    });
    expect(clip.isError).toBeFalsy();

    const file = join(root, 'sepia.cube');
    await writeFile(
      file,
      ['TITLE "Sepia"', 'LUT_3D_SIZE 2', ...Array.from({ length: 8 }, () => '0.5 0.4 0.3')].join('\n'),
    );
    const imported = await harness.client.callTool({ name: 'lut_import', arguments: { project: dir, file, name: 'Warm' } });
    expect(imported.isError).toBeFalsy();
    const body = JSON.parse(text(imported)) as {
      ok: boolean;
      revision: number;
      data: {
        timeline: string;
        lut: { id: string; name: string; size: number; path: string; sha256: string };
        project: { luts: Array<{ id: string }> };
      };
    };
    expect(body.ok).toBe(true);
    expect(body.revision).toBe(2);
    expect(body.data.lut).toMatchObject({ name: 'Warm', size: 2, path: `luts/${body.data.lut.id}.cube` });
    expect(body.data.project.luts).toHaveLength(1);
    expect(body.data.timeline).toContain(`luts: ${body.data.lut.id} Warm`);

    const graded = await harness.client.callTool({
      name: 'clip_update',
      arguments: {
        project: dir,
        clipId: 'clp_g',
        grade: {
          exposure: 0.5,
          lut: { id: body.data.lut.id, intensity: 0.6 },
          effects: { vignette: 0.4 },
        },
      },
    });
    expect(graded.isError).toBeFalsy();
    const gradedBody = JSON.parse(text(graded)) as {
      data: { timeline: string; project: { tracks: Array<{ clips: Array<{ grade: { exposure: number; lut: { id: string; intensity: number } | null } }> }> } };
    };
    const saved = gradedBody.data.project.tracks[0]!.clips[0]!.grade;
    expect(saved.exposure).toBe(0.5);
    expect(saved.lut).toEqual({ id: body.data.lut.id, intensity: 0.6 });
    expect(gradedBody.data.timeline).toContain(`grade exp 0.5 lut ${body.data.lut.id} 0.6 fx vignette 0.4`);

    const removed = await harness.client.callTool({
      name: 'project_apply',
      arguments: { project: dir, ops: [{ op: 'lut.remove', args: { lutId: body.data.lut.id } }] },
    });
    expect(removed.isError).toBeFalsy();
    const removedBody = JSON.parse(text(removed)) as { data: { timeline: string; project: { luts: unknown[] } } };
    expect(removedBody.data.project.luts).toEqual([]);
    expect(removedBody.data.timeline).not.toContain('luts:');
  });

  it('advertises text runs, gradient fill, reveal, karaoke highlight, curve and the wider animation list, and reports them in the timeline', async () => {
    const listed = (await harness.client.listTools()).tools;
    for (const name of ['clip_add', 'clip_set_text']) {
      const schema = JSON.stringify(listed.find((candidate) => candidate.name === name)?.inputSchema);
      expect(schema).toContain('runs');
      expect(schema).toContain('fillColor2');
      expect(schema).toContain('revealInterval');
      expect(schema).toContain('highlightColor');
      expect(schema).toContain('curve');
      for (const animation of ['typewriter', 'karaoke', 'glitch', 'sway', 'slide-left', 'bounce']) {
        expect(schema).toContain(`"${animation}"`);
      }
    }
    const track = await harness.client.callTool({
      name: 'track_add',
      arguments: { project: dir, id: 'trk_c', kind: 'caption' },
    });
    expect(track.isError).toBeFalsy();
    const added = await harness.client.callTool({
      name: 'clip_add',
      arguments: {
        project: dir,
        id: 'clp_txt',
        trackId: 'trk_c',
        start: 0,
        duration: 2,
        text: {
          value: 'Hello world',
          runs: [{ start: 0, end: 5, bold: true }],
          fill: 'gradient',
          fillColor2: '#00FF00',
          fillAngle: 90,
          reveal: 'words',
          revealInterval: 0.2,
          animation: 'karaoke',
          highlightColor: '#FF0000',
          curve: 24,
        },
      },
    });
    expect(added.isError).toBeFalsy();
    const body = JSON.parse(text(added)) as {
      data: {
        timeline: string;
        project: {
          tracks: Array<{
            id: string;
            clips: Array<{ text: { runs: unknown[]; fill: string; reveal: string; animation: string; highlightColor: string; curve: number } }>;
          }>;
        };
      };
    };
    const clip = body.data.project.tracks.find((candidate) => candidate.id === 'trk_c');
    expect(clip?.clips[0]!.text).toMatchObject({ fill: 'gradient', reveal: 'words', animation: 'karaoke', curve: 24 });
    expect(clip?.clips[0]!.text.highlightColor.toUpperCase()).toBe('#FF0000');
    expect(clip?.clips[0]!.text.runs).toHaveLength(1);
    expect(body.data.timeline).toContain('runs 1 gradient #00FF00 90 reveal words 0.2 curve 24 highlight #FF0000');

    const bad = await harness.client.callTool({
      name: 'clip_set_text',
      arguments: { project: dir, clipId: 'clp_txt', value: 'Hello world', runs: [{ start: 0, end: 99, bold: true }] },
    });
    expect(bad.isError).toBe(true);

    const curved = await harness.client.callTool({
      name: 'clip_set_text',
      arguments: { project: dir, clipId: 'clp_txt', value: 'Hello world', animation: 'sway', curve: 45 },
    });
    expect(curved.isError).toBeFalsy();
    const curvedBody = JSON.parse(text(curved)) as { data: { timeline: string } };
    const clipLine = (timeline: string): string => {
      const line = timeline.split('\n').find((candidate) => candidate.includes('clp_txt ')) ?? '';
      return (line.split(' · ').find((segment) => segment.includes('clp_txt ')) ?? '').replace(/^[^:]*:\s*/, '');
    };
    expect(clipLine(curvedBody.data.timeline)).toContain('curve 45');
    expect(clipLine(curvedBody.data.timeline)).toContain('highlight #FF0000');

    const cleared = await harness.client.callTool({
      name: 'clip_set_text',
      arguments: {
        project: dir,
        clipId: 'clp_txt',
        value: 'Hello world',
        runs: [],
        fill: 'solid',
        reveal: 'none',
        curve: 0,
        highlightColor: '#FFD166',
        animation: 'none',
      },
    });
    expect(cleared.isError).toBeFalsy();
    const clearedBody = JSON.parse(text(cleared)) as { data: { timeline: string } };
    expect(clipLine(clearedBody.data.timeline)).toBe('clp_txt 0→2 in 0 "Hello world"');
  });

  it('sets composable text animators through clip_add and clip_set_text and reports them in the timeline', async () => {
    const listed = (await harness.client.listTools()).tools;
    for (const name of ['clip_add', 'clip_set_text']) {
      const schema = JSON.stringify(listed.find((candidate) => candidate.name === name)?.inputSchema);
      expect(schema).toContain('animators');
      for (const property of ['opacity', 'scale', 'rotation', 'x', 'y', 'blur', 'tracking']) expect(schema).toContain(`"${property}"`);
      for (const unit of ['range', 'chars', 'words', 'lines']) expect(schema).toContain(`"${unit}"`);
    }
    const track = await harness.client.callTool({ name: 'track_add', arguments: { project: dir, id: 'trk_anim', kind: 'caption' } });
    expect(track.isError).toBeFalsy();
    const animators = [
      { property: 'opacity', from: 0, to: 1, selector: { type: 'words', start: 0, end: 50 } },
      { property: 'y', from: 40, to: 0, selector: { type: 'chars', advanced: true } },
    ];
    const added = await harness.client.callTool({
      name: 'clip_add',
      arguments: { project: dir, id: 'clp_anim', trackId: 'trk_anim', start: 0, duration: 2, text: { value: 'Hello world', animators } },
    });
    expect(added.isError).toBeFalsy();
    const body = JSON.parse(text(added)) as {
      data: {
        timeline: string;
        project: { tracks: Array<{ id: string; clips: Array<{ text: { animators: unknown[] } | null }> }> };
      };
    };
    const clip = body.data.project.tracks.find((candidate) => candidate.id === 'trk_anim')?.clips[0];
    expect(clip?.text?.animators).toEqual([
      { property: 'opacity', from: 0, to: 1, selector: { type: 'words', start: 0, end: 50, offset: 0, advanced: false } },
      { property: 'y', from: 40, to: 0, selector: { type: 'chars', start: 0, end: 100, offset: 0, advanced: true } },
    ]);
    expect(body.data.timeline).toContain('animators 2');

    const cleared = await harness.client.callTool({
      name: 'clip_set_text',
      arguments: { project: dir, clipId: 'clp_anim', value: 'Hello world', animators: [] },
    });
    expect(cleared.isError).toBeFalsy();
    const clearedBody = JSON.parse(text(cleared)) as { data: { timeline: string } };
    expect(clearedBody.data.timeline).not.toContain('animators 2');

    const bad = await harness.client.callTool({
      name: 'clip_set_text',
      arguments: { project: dir, clipId: 'clp_anim', value: 'Hello world', animators: [{ property: 'opacity', from: 0, to: 5 }] },
    });
    expect(bad.isError).toBe(true);
  });

  it('documents text x/y as the ASS anchor (not the box corner) and names a track in track_add', async () => {
    const listed = (await harness.client.listTools()).tools;
    const addSchema = listed.find((candidate) => candidate.name === 'clip_add')?.inputSchema as {
      properties?: { text?: { properties?: { x?: { description?: string }; y?: { description?: string } } } };
    };
    for (const field of ['x', 'y'] as const) {
      const description = addSchema.properties?.text?.properties?.[field]?.description ?? '';
      expect(description).toContain('ASS anchor');
      expect(description).toContain('NOT the box corner');
    }
    const setSchema = listed.find((candidate) => candidate.name === 'clip_set_text')?.inputSchema as {
      properties?: { x?: { description?: string }; y?: { description?: string } };
    };
    expect(setSchema.properties?.x?.description).toContain('ASS anchor point');
    expect(setSchema.properties?.x?.description).toContain('\\an4');
    expect(setSchema.properties?.y?.description).toContain('NOT the box corner');
    expect(listed.find((candidate) => candidate.name === 'clip_set_text')?.description).toContain('ASS anchor');

    const track = await harness.client.callTool({
      name: 'track_add',
      arguments: { project: dir, id: 'trk_named', kind: 'caption', name: 'Titles' },
    });
    expect(track.isError).toBeFalsy();
    const body = JSON.parse(text(track)) as { data: { project: { tracks: Array<{ id: string; name: string }> } } };
    expect(body.data.project.tracks.find((candidate) => candidate.id === 'trk_named')?.name).toBe('Titles');
  });

  it('carries all 104 fx-* motion presets in preset_apply and applies a new camera motion', async () => {
    const listed = (await harness.client.listTools()).tools;
    const presetTool = listed.find((candidate) => candidate.name === 'preset_apply');
    expect(presetTool?.description).toContain('104 camera motions');
    const enumValues = (presetTool?.inputSchema as { properties?: { preset?: { enum?: string[] } } }).properties?.preset?.enum ?? [];
    const fxIds = enumValues.filter((id) => id.startsWith('fx-'));
    expect(fxIds).toHaveLength(104);
    expect(fxIds).toEqual(expect.arrayContaining(['fx-slow-zoom', 'fx-dutch-right', 'fx-snap-in', 'fx-swirl-in']));

    const added = await harness.client.callTool({
      name: 'clip_add',
      arguments: { project: dir, id: 'clp_fx', trackId: 'trk_v1', start: 0, duration: 2, assetId: 'ast_a' },
    });
    expect(added.isError).toBeFalsy();
    const applied = await harness.client.callTool({
      name: 'preset_apply',
      arguments: { project: dir, preset: 'fx-dutch-right', clipId: 'clp_fx' },
    });
    expect(applied.isError).toBeFalsy();
    const body = JSON.parse(text(applied)) as { data: { timeline: string } };
    expect(body.data.timeline).toContain('motion dutch-right');
  });

  it('carries the four ramp-* speed presets in preset_apply and accepts bezier speed keys', async () => {
    const listed = (await harness.client.listTools()).tools;
    const presetTool = listed.find((candidate) => candidate.name === 'preset_apply');
    expect(presetTool?.description).toContain('ramp-fast-in, ramp-slow-mo, ramp-freeze, ramp-whip');
    const enumValues = (presetTool?.inputSchema as { properties?: { preset?: { enum?: string[] } } }).properties?.preset?.enum ?? [];
    expect(enumValues.filter((id) => id.startsWith('ramp-'))).toEqual(['ramp-fast-in', 'ramp-slow-mo', 'ramp-freeze', 'ramp-whip']);

    const added = await harness.client.callTool({
      name: 'clip_add',
      arguments: { project: dir, id: 'clp_ramp', trackId: 'trk_v1', start: 0, duration: 2, assetId: 'ast_a' },
    });
    expect(added.isError).toBeFalsy();
    const applied = await harness.client.callTool({
      name: 'preset_apply',
      arguments: { project: dir, preset: 'ramp-slow-mo', clipId: 'clp_ramp' },
    });
    expect(applied.isError).toBeFalsy();
    const body = JSON.parse(text(applied)) as { data: { timeline: string; project: { tracks: Array<{ clips: Array<{ id: string; keyframes: { speed?: Array<{ at: number; value: number; bezier?: number[] }> } }> }> } } };
    expect(body.data.timeline).toContain('keys speed(4)');
    const clip = body.data.project.tracks.flatMap((track) => track.clips).find((candidate) => candidate.id === 'clp_ramp');
    expect(clip?.keyframes.speed?.map((key) => [key.at, key.value])).toEqual([[0, 1], [0.7, 0.25], [1.3, 0.25], [2, 1]]);
    expect(clip?.keyframes.speed?.[1]?.bezier).toEqual([0.42, 0, 0.58, 1]);

    const custom = await harness.client.callTool({
      name: 'clip_update',
      arguments: {
        project: dir,
        clipId: 'clp_ramp',
        keyframes: {
          speed: [
            { at: 0, value: 1, ease: 'linear' },
            { at: 2, value: 4, ease: 'linear', bezier: [0.42, 0, 0.58, 1] },
          ],
        },
      },
    });
    expect(custom.isError).toBeFalsy();
    const customBody = JSON.parse(text(custom)) as { data: { timeline: string } };
    expect(customBody.data.timeline).toContain('keys speed(2)');
    const read = await harness.client.callTool({ name: 'project_read', arguments: { project: dir } });
    const readBody = JSON.parse(text(read)) as { data: { project: { tracks: Array<{ clips: Array<{ id: string; keyframes: { speed?: Array<{ bezier?: number[] }> } }> }> } } };
    const stored = readBody.data.project.tracks.flatMap((track) => track.clips).find((candidate) => candidate.id === 'clp_ramp');
    expect(stored?.keyframes.speed?.[1]?.bezier).toEqual([0.42, 0, 0.58, 1]);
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

  it('advertises EQ, pitch, ducking and volume keys, reports them in the timeline and clears them', async () => {
    const listed = (await harness.client.listTools()).tools;
    for (const name of ['clip_update', 'clip_add']) {
      const schema = JSON.stringify(listed.find((candidate) => candidate.name === name)?.inputSchema);
      expect(schema).toContain('eq');
      expect(schema).toContain('pitch');
      expect(schema).toContain('duck');
      expect(schema).toContain('volume');
    }
    const audioDir = join(root, 'audio-film');
    await mkdir(audioDir, { recursive: true });
    await writeFile(
      join(audioDir, 'project.json'),
      serializeProject(
        parseProject({
          ...document(),
          assets: [
            { id: 'ast_a', kind: 'video', path: 'assets/ast_a.mp4', duration: 10, width: 320, height: 180, hasAudio: true },
          ],
        }),
      ),
    );
    const added = await harness.client.callTool({
      name: 'clip_add',
      arguments: { project: audioDir, trackId: 'trk_v1', assetId: 'ast_a', start: 0, duration: 2, id: 'clp_bed' },
    });
    expect(added.isError).toBeFalsy();
    const track = await harness.client.callTool({
      name: 'track_add',
      arguments: { project: audioDir, id: 'trk_voice', kind: 'audio' },
    });
    expect(track.isError).toBeFalsy();
    const updated = await harness.client.callTool({
      name: 'clip_update',
      arguments: {
        project: audioDir,
        clipId: 'clp_bed',
        eq: { low: 6, mid: -3, high: 2 },
        pitch: 4,
        volume: 2,
        duck: { by: 'trk_voice', amount: 10 },
        keyframes: { volume: [{ at: 0, value: 0.2 }, { at: 2, value: 1.5 }] },
      },
    });
    expect(updated.isError).toBeFalsy();
    const body = JSON.parse(text(updated)) as {
      data: {
        timeline: string;
        project: {
          tracks: Array<{
            clips: Array<{
              eq: { low: number; mid: number; high: number };
              pitch: number;
              duck: { by: string; amount: number } | null;
              keyframes: { volume?: unknown[] };
            }>;
          }>;
        };
      };
    };
    const clip = body.data.project.tracks[0]!.clips[0]!;
    expect(clip.eq).toMatchObject({ low: 6, mid: -3, high: 2 });
    expect(clip.pitch).toBe(4);
    expect(clip.duck).toMatchObject({ by: 'trk_voice', amount: 10 });
    expect(clip.keyframes.volume).toHaveLength(2);
    expect(body.data.timeline).toContain('[vol 2 eq 6/-3/2 pitch 4 duck by trk_voice 10dB keys volume(2)]');

    const cleared = await harness.client.callTool({
      name: 'clip_update',
      arguments: { project: audioDir, clipId: 'clp_bed', duck: null, pitch: 0, eq: { low: 0, mid: 0, high: 0 } },
    });
    expect(cleared.isError).toBeFalsy();
    const clearedBody = JSON.parse(text(cleared)) as { data: { timeline: string } };
    expect(clearedBody.data.timeline).not.toContain('duck by');
    expect(clearedBody.data.timeline).not.toContain('pitch ');
    expect(clearedBody.data.timeline).not.toContain('eq ');

    const missing = await harness.client.callTool({
      name: 'clip_update',
      arguments: { project: audioDir, clipId: 'clp_bed', duck: { by: 'trk_nope' } },
    });
    expect(missing.isError).toBe(true);
    expect(text(missing)).toContain('TRACK_NOT_FOUND');
    const own = await harness.client.callTool({
      name: 'clip_update',
      arguments: { project: audioDir, clipId: 'clp_bed', duck: { by: 'trk_v1' } },
    });
    expect(own.isError).toBe(true);
    expect(text(own)).toMatch(/own track/);
    const badPitch = await harness.client.callTool({
      name: 'clip_update',
      arguments: { project: audioDir, clipId: 'clp_bed', pitch: 13 },
    });
    expect(badPitch.isError).toBe(true);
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

  it('creates a new project directory with starter tracks and refuses to overwrite one', async () => {
    const target = join(root, 'brand-new');
    const created = await harness.client.callTool({
      name: 'project_create',
      arguments: { project: target, name: 'Brand new', width: 1920, height: 1080, fps: 30, background: '#101010', transparentBackground: true },
    });
    expect(created.isError).toBeFalsy();
    const body = JSON.parse(text(created)) as {
      ok: boolean;
      revision: number;
      data: {
        project: {
          name: string;
          revision: number;
          width: number;
          height: number;
          fps: number;
          background: string;
          transparentBackground: boolean;
          tracks: Array<{ kind: string; clips: unknown[] }>;
        };
        timeline: string;
      };
    };
    expect(body.ok).toBe(true);
    expect(body.revision).toBe(0);
    expect(body.data.project).toMatchObject({ name: 'Brand new', revision: 0, width: 1920, height: 1080, fps: 30, background: '#101010', transparentBackground: true });
    expect(body.data.project.tracks.map((track) => track.kind)).toEqual(['video', 'audio']);
    expect(body.data.project.tracks.every((track) => track.clips.length === 0)).toBe(true);
    expect(body.data.timeline).toContain('revision 0');
    await stat(join(target, 'project.json'));

    const again = await harness.client.callTool({ name: 'project_create', arguments: { project: target } });
    expect(again.isError).toBe(true);
    expect(JSON.parse(text(again))).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
  });

  it('creates and updates managed colour through project_create and project.update, and notes it in the timeline', async () => {
    const target = join(root, 'colour-film');
    const created = await harness.client.callTool({
      name: 'project_create',
      arguments: { project: target, color: { workingSpace: 'acescg', output: 'hdr10', float: true, hdr: { maxCll: 2000 } } },
    });
    expect(created.isError).toBeFalsy();
    const body = JSON.parse(text(created)) as {
      data: { project: { color: { workingSpace: string; output: string; float: boolean; hdr: { maxCll: number; maxFall: number } } }; timeline: string };
    };
    expect(body.data.project.color).toMatchObject({ workingSpace: 'acescg', output: 'hdr10', float: true });
    expect(body.data.project.color.hdr).toMatchObject({ maxCll: 2000, maxFall: 400 });
    expect(body.data.timeline).toContain('color: working acescg → output hdr10, float, MaxCLL 2000/400');

    const updated = await harness.client.callTool({
      name: 'project_apply',
      arguments: { project: dir, ops: [{ op: 'project.update', args: { color: { workingSpace: 'rec2020', output: 'rec709' } } }] },
    });
    expect(updated.isError).toBeFalsy();
    const updatedBody = JSON.parse(text(updated)) as {
      data: { project: { color: { workingSpace: string; output: string; float: boolean } }; timeline: string };
    };
    expect(updatedBody.data.project.color).toMatchObject({ workingSpace: 'rec2020', output: 'rec709', float: false });
    expect(updatedBody.data.timeline).toContain('color: working rec2020 → output rec709');

    const refused = await harness.client.callTool({
      name: 'project_apply',
      arguments: { project: dir, ops: [{ op: 'project.update', args: { color: { output: 'dolby' } } }] },
    });
    expect(refused.isError).toBe(true);
    expect(JSON.parse(text(refused))).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
  });

  it('toggles proxy media through project_create and project.update and notes it in the timeline', async () => {
    const target = join(root, 'proxy-film');
    const created = await harness.client.callTool({ name: 'project_create', arguments: { project: target, proxies: true } });
    expect(created.isError).toBeFalsy();
    const body = JSON.parse(text(created)) as { data: { project: { proxies: boolean }; timeline: string } };
    expect(body.data.project.proxies).toBe(true);
    expect(body.data.timeline).toContain('proxies: on');
    const off = await harness.client.callTool({
      name: 'project_apply',
      arguments: { project: target, ops: [{ op: 'project.update', args: { proxies: false } }] },
    });
    expect(off.isError).toBeFalsy();
    const offBody = JSON.parse(text(off)) as { data: { project: { proxies: boolean }; timeline: string } };
    expect(offBody.data.project.proxies).toBe(false);
    expect(offBody.data.timeline).not.toContain('proxies:');
    const on = await harness.client.callTool({
      name: 'project_apply',
      arguments: { project: dir, ops: [{ op: 'project.update', args: { proxies: true } }] },
    });
    expect(on.isError).toBeFalsy();
    expect((JSON.parse(text(on)) as { data: { timeline: string } }).data.timeline).toContain('proxies: on');
    const listed = (await harness.client.listTools()).tools;
    const createSchema = listed.find((candidate) => candidate.name === 'project_create')?.inputSchema as { properties?: { proxies?: { type?: string } } };
    expect(createSchema.properties?.proxies?.type).toBe('boolean');
    const stillSchema = listed.find((candidate) => candidate.name === 'project_still')?.inputSchema as { properties?: { cache?: { type?: string } } };
    expect(stillSchema.properties?.cache?.type).toBe('boolean');
  });

  it('defaults the project name to the directory and honours allowDir', async () => {
    const target = join(root, 'default-name');
    const created = await harness.client.callTool({ name: 'project_create', arguments: { project: target } });
    expect(created.isError).toBeFalsy();
    const body = JSON.parse(text(created)) as {
      data: { project: { name: string; width: number; height: number; fps: number; background: string; transparentBackground: boolean } };
    };
    expect(body.data.project).toMatchObject({ name: 'default-name', width: 1920, height: 1080, fps: 30, background: '#000000', transparentBackground: false });

    const guarded = await connect({
      storeFor: (path) => ProjectStore.open(path, { probe: stubProbe }),
      render: renderProject,
      version: '0.0.0',
      allowDir: (candidate) => candidate.startsWith(join(root, 'allowed')),
    });
    try {
      const refused = await guarded.client.callTool({
        name: 'project_create',
        arguments: { project: join(root, 'outside') },
      });
      expect(refused.isError).toBe(true);
      expect(JSON.parse(text(refused))).toMatchObject({ ok: false, code: 'FORBIDDEN_HOST' });
      const allowed = await guarded.client.callTool({
        name: 'project_create',
        arguments: { project: join(root, 'allowed', 'inside') },
      });
      expect(allowed.isError).toBeFalsy();
    } finally {
      await guarded.close();
    }
  });

  it('hides project_create from a chat scoped to one project', async () => {
    const chat = await connect({
      storeFor: (path) => ProjectStore.open(path, { probe: stubProbe }),
      render: renderProject,
      version: '0.0.0',
      projectCreate: false,
    });
    try {
      const names = (await chat.client.listTools()).tools.map((tool) => tool.name);
      expect(names).not.toContain('project_create');
      expect(names).toEqual(expect.arrayContaining(['asset_import', 'asset_list']));
    } finally {
      await chat.close();
    }
  });

  it('imports media, lists assets and dedupes the same bytes', async () => {
    const source = join(root, 'clip.mp4');
    await writeFile(source, 'video bytes');
    const imported = await harness.client.callTool({
      name: 'asset_import',
      arguments: {
        project: dir,
        file: source,
        origin: 'url',
        sourceUrl: 'https://example.com/clip.mp4',
        license: 'CC0',
        credit: 'Studio',
      },
    });
    expect(imported.isError).toBeFalsy();
    const body = JSON.parse(text(imported)) as {
      ok: boolean;
      revision: number;
      data: {
        asset: { id: string; kind: string; path: string; origin: string; sourceUrl: string; license: string; credit: string; sha256: string; duration: number; width: number; height: number };
        timeline: string;
      };
    };
    expect(body.ok).toBe(true);
    expect(body.revision).toBe(1);
    expect(body.data.asset).toMatchObject({
      kind: 'video',
      duration: 10,
      width: 320,
      height: 180,
      origin: 'url',
      sourceUrl: 'https://example.com/clip.mp4',
      license: 'CC0',
      credit: 'Studio',
    });
    expect(body.data.asset.path).toMatch(/^assets\/ast_.+\.mp4$/);
    expect(body.data.asset.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(body.data.timeline).toContain(body.data.asset.id);

    const again = await harness.client.callTool({ name: 'asset_import', arguments: { project: dir, file: source } });
    const againBody = JSON.parse(text(again)) as { revision: number; data: { asset: { id: string } } };
    expect(againBody.revision).toBe(1);
    expect(againBody.data.asset.id).toBe(body.data.asset.id);

    const listed = await harness.client.callTool({ name: 'asset_list', arguments: { project: dir } });
    const listedBody = JSON.parse(text(listed)) as { ok: boolean; revision: number; data: { assets: Array<{ id: string }> } };
    expect(listedBody).toMatchObject({ ok: true, revision: 1 });
    expect(listedBody.data.assets.map((asset) => asset.id)).toEqual(['ast_a', body.data.asset.id]);

    const missing = await harness.client.callTool({
      name: 'asset_import',
      arguments: { project: dir, file: join(root, 'nope.mp4') },
    });
    expect(missing.isError).toBe(true);
    expect(JSON.parse(text(missing))).toMatchObject({ ok: false, code: 'IO_FAILED' });
  });

  it('trims and reframes a source into a derived file on asset_import', async () => {
    const source = join(root, 'source.mp4');
    await new Promise<void>((resolvePromise, reject) => {
      execFile(
        'ffmpeg',
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-y',
          '-f',
          'lavfi',
          '-i',
          'testsrc=size=160x120:rate=10:duration=2',
          '-c:v',
          'libx264',
          '-pix_fmt',
          'yuv420p',
          source,
        ],
        (error) => (error ? reject(error) : resolvePromise()),
      );
    });
    const tools = (await harness.client.listTools()).tools;
    const schema = tools.find((tool) => tool.name === 'asset_import')?.inputSchema as {
      properties?: Record<string, unknown>;
      additionalProperties?: unknown;
    };
    expect(Object.keys(schema.properties ?? {})).toEqual(
      expect.arrayContaining(['file', 'trim', 'reframe', 'origin', 'license', 'credit', 'sourceUrl']),
    );

    const imported = await harness.client.callTool({
      name: 'asset_import',
      arguments: { project: dir, file: source, trim: { start: 0.4, duration: 1 }, reframe: { aspect: '9:16' } },
    });
    expect(imported.isError).toBeFalsy();
    const body = JSON.parse(text(imported)) as {
      ok: boolean;
      revision: number;
      data: {
        asset: { id: string; kind: string; path: string };
        prepared: { trimmed: boolean; reframed: boolean; width: number; height: number; duration: number };
      };
    };
    expect(body.ok).toBe(true);
    expect(body.revision).toBe(1);
    expect(body.data.asset.kind).toBe('video');
    expect(body.data.prepared).toMatchObject({ trimmed: true, reframed: true, width: 90, height: 160 });
    expect(body.data.prepared.duration).toBeGreaterThan(0.7);
    expect(body.data.prepared.duration).toBeLessThan(1.3);
    const stored = await probeMedia(join(dir, body.data.asset.path));
    expect(stored).toMatchObject({ kind: 'video', width: 90, height: 160 });

    const refusals: Array<[Record<string, unknown>, string]> = [
      [{ project: dir, file: source, trim: { start: 1, end: 0.5 } }, 'INVALID_ARGS'],
      [{ project: dir, file: source, reframe: { aspect: 'wide' } }, 'INVALID_ARGS'],
      [{ project: dir, file: source, reframe: { focusX: 0.4 } }, 'INVALID_ARGS'],
      [{ project: dir, file: join(root, 'nope.mp4'), trim: { start: 0, duration: 1 } }, 'IO_FAILED'],
    ];
    for (const [args, code] of refusals) {
      const refused = await harness.client.callTool({ name: 'asset_import', arguments: args });
      expect(refused.isError).toBe(true);
      expect(JSON.parse(text(refused))).toMatchObject({ ok: false, code });
    }
    const read = await harness.client.callTool({ name: 'project_read', arguments: { project: dir } });
    const readBody = JSON.parse(text(read)) as { revision: number; data: { project: { assets: Array<{ id: string }> } } };
    expect(readBody.revision).toBe(1);
    expect(readBody.data.project.assets.map((asset) => asset.id)).toEqual(['ast_a', body.data.asset.id]);
  }, 60_000);

  it('creates a composition through project_apply, plays it with clip_add and notes it in the timeline', async () => {
    const applied = await harness.client.callTool({
      name: 'project_apply',
      arguments: { project: dir, ops: [{ op: 'comp.add', args: { id: 'cmp_intro', name: 'Intro' } }] },
    });
    expect(applied.isError).toBeFalsy();
    const appliedBody = JSON.parse(text(applied)) as {
      revision: number;
      data: {
        project: { compositions: Array<{ id: string; name: string; tracks: Array<{ id: string; kind: string }> }> };
        timeline: string;
      };
    };
    expect(appliedBody.data.project.compositions[0]).toMatchObject({ id: 'cmp_intro', name: 'Intro' });
    expect(appliedBody.data.timeline).toContain('comps: cmp_intro "Intro" 0s 0 clips');
    const compTrack = appliedBody.data.project.compositions[0]!.tracks.find((track) => track.kind === 'video')!.id;
    const built = await harness.client.callTool({
      name: 'project_apply',
      arguments: {
        project: dir,
        ops: [
          { op: 'clip.add', args: { id: 'clp_in', trackId: compTrack, assetId: 'ast_a', start: 0, duration: 2 } },
          { op: 'clip.add', args: { id: 'clp_root', trackId: 'trk_v1', compId: 'cmp_intro', start: 0, duration: 2 } },
        ],
      },
    });
    expect(built.isError).toBeFalsy();
    const builtBody = JSON.parse(text(built)) as { data: { timeline: string } };
    expect(builtBody.data.timeline).toContain('comps: cmp_intro "Intro" 2s 1 clip');
    expect(builtBody.data.timeline).toContain('clp_root 0→2 in 0 [→ comp Intro]');
    const tools = (await harness.client.listTools()).tools;
    expect(tools).toHaveLength(79);
    expect(tools.some((tool) => tool.name.startsWith('comp_'))).toBe(false);
    expect(JSON.stringify(tools.find((tool) => tool.name === 'clip_add')?.inputSchema)).toContain('compId');
    expect(JSON.stringify(tools.find((tool) => tool.name === 'track_add')?.inputSchema)).toContain('"comp"');
    const refused = await harness.client.callTool({
      name: 'clip_add',
      arguments: { project: dir, trackId: 'trk_v1', compId: 'cmp_intro', assetId: 'ast_a', start: 0, duration: 1 },
    });
    expect(refused.isError).toBe(true);
    expect(JSON.parse(text(refused))).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
  });

  it('sets the 2.5D camera and lights through project_apply and notes them in the timeline', async () => {
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await harness.client.callTool({ name, arguments: args });
      return { isError: response.isError === true, body: JSON.parse(text(response)) as Record<string, unknown> };
    };
    const added = await call('clip_add', { project: dir, id: 'clp_3d', trackId: 'trk_v1', assetId: 'ast_a', start: 0, duration: 2, z: 0.5, rotateY: 20 });
    expect(added.isError).toBe(false);
    expect((added.body.data as { timeline: string }).timeline).toContain('clp_3d 0→2 in 0 [z 0.5 tilt 0/20]');
    const applied = await call('project_apply', {
      project: dir,
      ops: [
        { op: 'camera.set', args: { enabled: true, x: 0.4, aperture: 0.5 } },
        { op: 'light.add', args: { id: 'key', x: 0.5, y: 0.5, z: 1, color: '#FFD0A0', intensity: 1.5, radius: 3 } },
      ],
    });
    expect(applied.isError).toBe(false);
    const timeline = (applied.body.data as { timeline: string }).timeline;
    expect(timeline).toContain('camera: on at 0.4,0.5 focus 1 aperture 0.5');
    expect(timeline).toContain('lights: key 0.5,0.5,1 #FFD0A0 i1.5 r3');
    const updated = await call('project_apply', {
      project: dir,
      ops: [
        { op: 'camera.set', args: { keys: [{ at: 0, x: 0.2 }, { at: 2, x: 0.8 }] } },
        { op: 'light.update', args: { lightId: 'key', intensity: 0.5 } },
      ],
    });
    expect(updated.isError).toBe(false);
    expect((updated.body.data as { timeline: string }).timeline).toContain('keys 2');
    expect((updated.body.data as { timeline: string }).timeline).toContain('i0.5 r3');
    const removed = await call('project_apply', { project: dir, ops: [{ op: 'light.remove', args: { lightId: 'key' } }] });
    expect(removed.isError).toBe(false);
    expect((removed.body.data as { timeline: string }).timeline).not.toContain('lights:');
    const bad = await call('project_apply', { project: dir, ops: [{ op: 'light.remove', args: { lightId: 'key' } }] });
    expect(bad.isError).toBe(true);
    expect(bad.body).toMatchObject({ ok: false, code: 'LIGHT_NOT_FOUND' });
  });

  it('places a 3D model clip, edits it with clip.setModel and notes it in the timeline', async () => {
    const modelDir = join(root, 'model-project');
    const withModel = parseProject({
      ...document(),
      assets: [
        { id: 'ast_a', kind: 'video', path: 'assets/ast_a.mp4', duration: 10, width: 320, height: 180 },
        { id: 'ast_m', kind: 'model', path: 'assets/ast_m.obj', duration: null, width: null, height: null },
      ],
    });
    await writeProject(modelDir, withModel);
    await writeFile(join(modelDir, 'assets', 'ast_m.obj'), 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n');
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await harness.client.callTool({ name, arguments: args });
      return { isError: response.isError === true, body: JSON.parse(text(response)) as Record<string, unknown> };
    };
    const tools = (await harness.client.listTools()).tools;
    expect(tools).toHaveLength(79);
    expect(JSON.stringify(tools.find((tool) => tool.name === 'clip_add')?.inputSchema)).toContain('"model"');
    const added = await call('clip_add', { project: modelDir, id: 'clp_m', trackId: 'trk_v1', assetId: 'ast_m', start: 0, duration: 2 });
    expect(added.isError).toBe(false);
    expect((added.body.data as { timeline: string }).timeline).toContain('clp_m 0→2 in 0 [model 0/0/0]');
    const edited = await call('project_apply', {
      project: modelDir,
      ops: [
        {
          op: 'clip.setModel',
          args: {
            clipId: 'clp_m',
            model: { yaw: 45, pitch: 10, spin: 90, size: 0.6, wireframe: true, keys: [{ at: 0, yaw: 0 }, { at: 1, yaw: 90 }] },
          },
        },
      ],
    });
    expect(edited.isError).toBe(false);
    expect((edited.body.data as { timeline: string }).timeline).toContain('model 45/10/0 spin 90 size 0.6 wire keys 2');
    const refused = await call('clip_add', { project: modelDir, trackId: 'trk_v1', assetId: 'ast_a', start: 0, duration: 1, model: {} });
    expect(refused.isError).toBe(true);
    expect(refused.body).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
  });

  it('places a particle clip, edits it with clip.setParticles and notes it in the timeline', async () => {
    const particleDir = join(root, 'particle-project');
    await writeProject(particleDir, document());
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await harness.client.callTool({ name, arguments: args });
      return { isError: response.isError === true, body: JSON.parse(text(response)) as Record<string, unknown> };
    };
    const tools = (await harness.client.listTools()).tools;
    expect(tools).toHaveLength(79);
    expect(JSON.stringify(tools.find((tool) => tool.name === 'clip_add')?.inputSchema)).toContain('"particles"');
    const added = await call('clip_add', { project: particleDir, id: 'clp_p', trackId: 'trk_v1', start: 0, duration: 2, particles: { preset: 'snow' } });
    expect(added.isError).toBe(false);
    expect((added.body.data as { timeline: string }).timeline).toContain('clp_p 0→2 in 0 [particles snow x140]');
    const edited = await call('project_apply', {
      project: particleDir,
      ops: [{ op: 'clip.setParticles', args: { clipId: 'clp_p', particles: { preset: 'sparks', count: 40, seed: 7, shape: 'spark', blend: 'add' } } }],
    });
    expect(edited.isError).toBe(false);
    expect((edited.body.data as { timeline: string }).timeline).toContain('particles sparks x40');
    const refused = await call('clip_add', { project: particleDir, trackId: 'trk_v1', assetId: 'ast_a', start: 0, duration: 1, particles: {} });
    expect(refused.isError).toBe(true);
    expect(refused.body).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
  });

  it('lists plugin VFX, applies one through clip_update and refuses a missing plugin on stills', async () => {
    const source = join(root, 'vfx-plugin');
    await mkdir(source, { recursive: true });
    await writeFile(
      join(source, 'plugin.json'),
      JSON.stringify({
        schemaVersion: 1,
        id: 'acme.fx',
        name: 'Acme FX',
        version: '1.0.0',
        main: 'index.mjs',
        vfx: [
          {
            id: 'red-gain',
            title: 'Red gain',
            category: 'stylize',
            kind: 'ffmpeg',
            params: { gain: { type: 'number', default: 2, minimum: 0, maximum: 4 } },
            graph: "{in}format=gbrp,lutrgb=r='clip(val*{gain},0,255)':g='val':b='val',format=rgba{out}",
          },
        ],
      }),
    );
    await writeFile(join(source, 'index.mjs'), 'export function activate() { return {}; }\n');
    const host = new PluginHost({ root });
    await host.install(source, { enable: true });
    const pluginHarness = await connect({
      storeFor: (path) => ProjectStore.open(path, { probe: stubProbe }),
      render: renderProject,
      version: '0.0.0',
      author: { kind: 'agent', name: 'test' },
      pluginHost: host,
    });
    try {
      const call = async (name: string, args: Record<string, unknown>) => {
        const response = await pluginHarness.client.callTool({ name, arguments: args });
        return { isError: response.isError === true, body: JSON.parse(text(response)) as Record<string, unknown> };
      };
      const tools = (await pluginHarness.client.listTools()).tools;
      expect(tools).toHaveLength(79);
      expect(tools.map((tool) => tool.name)).toContain('vfx_list');
      const listed = await call('vfx_list', {});
      expect(listed.isError).toBe(false);
      expect((listed.body.data as { vfx: Array<{ key: string; kind: string; params: Record<string, unknown> }> }).vfx).toMatchObject([
        { key: 'acme.fx/red-gain', plugin: 'acme.fx', kind: 'ffmpeg', params: { gain: { type: 'number', default: 2 } } },
      ]);
      const added = await call('clip_add', {
        project: dir,
        id: 'clp_vfx',
        trackId: 'trk_v1',
        assetId: 'ast_a',
        start: 0,
        duration: 2,
        pluginEffects: [{ plugin: 'acme.fx', effect: 'red-gain', params: { gain: 2 } }],
      });
      expect(added.isError).toBe(false);
      expect((added.body.data as { timeline: string }).timeline).toContain('plugin acme.fx/red-gain gain=2');
      const cleared = await call('clip_update', { project: dir, clipId: 'clp_vfx', pluginEffects: [] });
      expect(cleared.isError).toBe(false);
      expect((cleared.body.data as { timeline: string }).timeline).not.toContain('plugin acme.fx');
      const badParam = await call('clip_update', { project: dir, clipId: 'clp_vfx', pluginEffects: [{ plugin: 'acme.fx', effect: 'red-gain', params: { gain: 99 } }] });
      expect(badParam.isError).toBe(false);
      const refusedStill = await call('project_still', { project: dir, at: 0.5, cache: false });
      expect(refusedStill.isError).toBe(true);
      expect(refusedStill.body).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
      expect(String(refusedStill.body.message)).toContain('must be at most 4');
      await call('clip_update', { project: dir, clipId: 'clp_vfx', pluginEffects: [{ plugin: 'acme.fx', effect: 'ghost' }] });
      const missing = await call('project_still', { project: dir, at: 0.5, cache: false });
      expect(missing.isError).toBe(true);
      expect(missing.body).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
      expect(String(missing.body.message)).toContain('not installed or not enabled');
      await call('clip_update', { project: dir, clipId: 'clp_vfx', pluginEffects: [{ plugin: 'acme.fx', effect: 'red-gain', params: { gain: 2 } }] });
      const resolved = await call('project_still', { project: dir, at: 0.5, cache: false });
      expect(resolved.isError).toBe(true);
      expect(resolved.body.code).not.toBe('INVALID_ARGS');
    } finally {
      await pluginHarness.close();
    }
  });

  it('exposes a composition as a template, places an instance with templateValues and prints both on the timeline', async () => {
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await harness.client.callTool({ name, arguments: args });
      return { isError: response.isError === true, body: JSON.parse(text(response)) as Record<string, unknown> };
    };
    const tools = (await harness.client.listTools()).tools;
    const clipAdd = tools.find((tool) => tool.name === 'clip_add')!;
    const clipUpdate = tools.find((tool) => tool.name === 'clip_update')!;
    expect(JSON.stringify(clipAdd.inputSchema)).toContain('templateValues');
    expect(JSON.stringify(clipUpdate.inputSchema)).toContain('templateValues');

    const comp = await call('project_apply', { project: dir, ops: [{ op: 'comp.add', args: { id: 'cmp_title', name: 'Title' } }] });
    expect(comp.isError).toBe(false);
    const compTrack = ((comp.body.data as { project: { compositions: Array<{ id: string; tracks: Array<{ id: string }> }> } }).project.compositions.find((candidate) => candidate.id === 'cmp_title'))!.tracks[0]!.id;
    const built = await call('project_apply', {
      project: dir,
      ops: [
        { op: 'clip.add', args: { id: 'clp_title', trackId: compTrack, start: 0, duration: 2, text: { value: 'Title', color: '#FFFFFF', fontSize: 64 } } },
        {
          op: 'template.add',
          args: {
            id: 'tpl_title',
            name: 'Title package',
            comp: 'cmp_title',
            properties: [
              { id: 'title', label: 'Title', target: { clipId: 'clp_title', property: 'text' } },
              { id: 'accent', label: 'Accent', target: { clipId: 'clp_title', property: 'textColor' }, default: '#FFCC00' },
              { id: 'size', label: 'Size', target: { clipId: 'clp_title', property: 'textSize' }, default: 64, minimum: 24, maximum: 120 },
            ],
          },
        },
      ],
    });
    expect(built.isError).toBe(false);
    expect((built.body.data as { timeline: string }).timeline).toContain('templates: tpl_title "Title package" comp cmp_title [title, accent, size]');

    const placed = await call('clip_add', {
      project: dir,
      id: 'clp_inst',
      trackId: 'trk_v1',
      compId: 'cmp_title',
      start: 0,
      duration: 2,
      templateValues: { title: 'Hello', accent: '#00FF00' },
    });
    expect(placed.isError).toBe(false);
    const timeline = (placed.body.data as { timeline: string }).timeline;
    expect(timeline).toContain('template Title package [title=Hello, accent=#00FF00]');
    const updated = await call('clip_update', { project: dir, clipId: 'clp_inst', templateValues: { title: 'World', size: 80 } });
    expect(updated.isError).toBe(false);
    expect((updated.body.data as { timeline: string }).timeline).toContain('template Title package [title=World, size=80]');
    const cleared = await call('clip_update', { project: dir, clipId: 'clp_inst', templateValues: null });
    expect(cleared.isError).toBe(false);
    expect((cleared.body.data as { timeline: string }).timeline).toContain('template Title package');
    expect((cleared.body.data as { timeline: string }).timeline).not.toContain('title=');

    const bad = await call('clip_update', { project: dir, clipId: 'clp_inst', templateValues: { ghost: 1 } });
    expect(bad.isError).toBe(true);
    expect(bad.body).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
    expect(String(bad.body.message)).toContain('no exposed property "ghost"');
    const badRange = await call('clip_update', { project: dir, clipId: 'clp_inst', templateValues: { size: 5 } });
    expect(badRange.isError).toBe(true);
    expect(String(badRange.body.message)).toContain('must be at least 24');
    const badTarget = await call('project_apply', {
      project: dir,
      ops: [{ op: 'template.add', args: { name: 'Bad', comp: 'cmp_title', properties: [{ id: 'x', label: 'X', target: { clipId: 'clp_title', property: 'fill' } }] } }],
    });
    expect(badTarget.isError).toBe(true);
    expect(String(badTarget.body.message)).toContain('already has template');
    const read = await call('project_read', { project: dir });
    expect((read.body.data as { project: { templates: Array<{ id: string }> } }).project.templates.map((template) => template.id)).toEqual(['tpl_title']);
    const removed = await call('project_apply', { project: dir, ops: [{ op: 'template.remove', args: { template: 'tpl_title' } }] });
    expect(removed.isError).toBe(false);
    const after = await call('project_read', { project: dir });
    expect((after.body.data as { project: { templates: unknown[] } }).project.templates).toEqual([]);
  });

  it('sets shutter-angle motion blur through clip_add and clip_update and prints it on the timeline', async () => {
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await harness.client.callTool({ name, arguments: args });
      return { isError: response.isError === true, body: JSON.parse(text(response)) as Record<string, unknown> };
    };
    const tools = (await harness.client.listTools()).tools;
    const clipAdd = tools.find((tool) => tool.name === 'clip_add')!;
    const clipUpdate = tools.find((tool) => tool.name === 'clip_update')!;
    expect(JSON.stringify(clipAdd.inputSchema)).toContain('shutterAngle');
    expect(JSON.stringify(clipUpdate.inputSchema)).toContain('shutterSamples');

    const added = await call('clip_add', { project: dir, id: 'clp_blur', trackId: 'trk_v1', assetId: 'ast_a', start: 0, duration: 2, shutterAngle: 180 });
    expect(added.isError).toBe(false);
    expect((added.body.data as { timeline: string }).timeline).toContain('shutter 180°');
    const custom = await call('clip_update', { project: dir, clipId: 'clp_blur', shutterAngle: 180, shutterSamples: 12, shutterPhase: 0 });
    expect(custom.isError).toBe(false);
    expect((custom.body.data as { timeline: string }).timeline).toContain('shutter 180° x12 0°');
    const cleared = await call('clip_update', { project: dir, clipId: 'clp_blur', shutterAngle: 0 });
    expect(cleared.isError).toBe(false);
    expect((cleared.body.data as { timeline: string }).timeline).not.toContain('shutter');
    const bad = await harness.client.callTool({ name: 'clip_update', arguments: { project: dir, clipId: 'clp_blur', shutterAngle: 400 } });
    expect(bad.isError).toBe(true);
    expect(text(bad)).toContain('shutterAngle');
  });
});
