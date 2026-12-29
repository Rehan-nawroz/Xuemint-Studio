import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ProjectStore } from '@xuemint/core';
import { parseProject, serializeProject } from '@xuemint/schema';
import { createServer } from '../src/server.js';
import { renderProject } from '@xuemint/render';

const stubProbe = async () => ({ kind: 'video' as const, duration: 10, width: 320, height: 180 });

let root: string;
let dir: string;
let client: Client;
let close: () => Promise<void>;

const document = () =>
  parseProject({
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

type ToolResult = { content?: Array<{ type: string; text?: string }>; isError?: boolean };

async function call(name: string, args: Record<string, unknown>): Promise<{ ok: boolean; revision?: number; data?: Record<string, unknown>; code?: string; message?: string; error?: { code: string; message: string } }> {
  const response = (await client.callTool({ name, arguments: args })) as ToolResult;
  const body = JSON.parse(response.content?.find((part) => part.type === 'text')?.text ?? '{}') as {
    ok: boolean;
    revision?: number;
    data?: Record<string, unknown>;
    code?: string;
    message?: string;
    error?: { code: string; message: string };
  };
  return body;
}

function u16(v: number): number[] {
  return [(v >> 8) & 255, v & 255];
}
function u32(v: number): number[] {
  return [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
}
function ascii(s: string): number[] {
  return [...s].map((c) => c.charCodeAt(0));
}
function pascal4(name: string): number[] {
  const out = [name.length, ...ascii(name)];
  while (out.length % 4 !== 0) out.push(0);
  return out;
}
function block(key: string, data: number[]): number[] {
  const out = [...ascii('8BIM'), ...ascii(key), ...u32(data.length), ...data];
  if (data.length % 2 === 1) out.push(0);
  return out;
}
function luni(name: string): number[] {
  return block('luni', [...u32(name.length), ...[...name].flatMap((c) => u16(c.charCodeAt(0)))]);
}
function descriptorString(s: string): number[] {
  const out = [...u32(s.length), ...ascii(s)];
  while (out.length % 4 !== 0) out.push(0);
  return out;
}
function doub(v: number): number[] {
  const buf = new ArrayBuffer(8);
  new DataView(buf).setFloat64(0, v);
  return [...new Uint8Array(buf)];
}
function tysh(text: string): number[] {
  const chars = [...text].flatMap((c) => u16(c.charCodeAt(0)));
  const descriptor = [...descriptorString('TxLr'), ...u32(1), ...descriptorString('Txt '), ...ascii('TEXT'), ...u32(text.length + 1), ...chars, 0, 0];
  return [...u16(1), ...new Array<number>(48).fill(0), ...u32(1), ...u32(16), ...descriptor];
}
function soco(r: number, g: number, b: number): number[] {
  const rgbc = [
    ...descriptorString('RGBC'),
    ...u32(3),
    ...descriptorString('Rd  '),
    ...ascii('doub'),
    ...doub(r),
    ...descriptorString('Grn '),
    ...ascii('doub'),
    ...doub(g),
    ...descriptorString('Bl  '),
    ...ascii('doub'),
    ...doub(b),
  ];
  return [...u32(16), ...u32(16), ...descriptorString('SoCo'), ...u32(1), ...descriptorString('Clr '), ...ascii('Objc'), ...rgbc];
}

function makePsd(): Buffer {
  const red = [255, 0, 0, 255];
  const green = [0, 255, 0, 0];
  const blue = [0, 0, 255, 0];
  const alpha = [255, 255, 128, 0];
  const raw = (bytes: number[]) => [0, 0, ...bytes];
  const empty = [0, 0];
  const layers = [
    {
      name: 'Red',
      bounds: [0, 0, 2, 2],
      channels: [
        { id: 0, data: raw(red) },
        { id: 1, data: raw(green) },
        { id: 2, data: raw(blue) },
        { id: -1, data: raw(alpha) },
      ],
      blocks: [luni('Red')],
    },
    { name: 'Title', bounds: [0, 0, 0, 0], channels: [{ id: 0, data: empty }], blocks: [luni('Title'), block('TySh', tysh('Hello PSD'))] },
    { name: 'BG', bounds: [0, 0, 0, 0], channels: [{ id: 0, data: empty }], blocks: [luni('BG'), block('SoCo', soco(1, 0.5, 0.25))] },
  ];
  const records = layers
    .map((spec) => {
      const out = [...u32(spec.bounds[0]!), ...u32(spec.bounds[1]!), ...u32(spec.bounds[2]!), ...u32(spec.bounds[3]!), ...u16(spec.channels.length)];
      for (const channel of spec.channels) out.push(...u16(channel.id & 0xffff), ...u32(channel.data.length));
      out.push(...ascii('8BIM'), ...ascii('norm'), 255, 0, 0, 0);
      const extra = [...u32(0), ...u32(0), ...pascal4(spec.name), ...spec.blocks.flat()];
      out.push(...u32(extra.length), ...extra);
      return out;
    })
    .flat();
  const channelData = layers.flatMap((layer) => layer.channels.flatMap((channel) => channel.data));
  const layerInfo = [...u16(layers.length), ...records, ...channelData];
  const section = [...u32(layerInfo.length), ...layerInfo, ...u32(0)];
  const resources = [...ascii('8BIM'), ...u16(0x03ed), 0, 0, ...u32(16), ...u32(300 * 65536), ...u16(1), ...u16(1), ...u32(300 * 65536), ...u16(1), ...u16(1)];
  const header = [...ascii('8BPS'), ...u16(1), ...new Array<number>(6).fill(0), ...u16(4), ...u32(2), ...u32(2), ...u16(8), ...u16(3)];
  const composite = [0, 0, ...red, ...green, ...blue, ...alpha];
  return Buffer.from([...header, ...u32(0), ...u32(resources.length), ...resources, ...u32(section.length), ...section, ...composite]);
}

function makePdf(): Buffer {
  const content = ['q 0 0 1 rg 0 0 50 20 re f Q', 'BT /F1 12 Tf 10 80 Td (Hello PDF) Tj ET'].join('\n');
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    'trailer\n<< /Root 1 0 R >>\n%%EOF\n',
  ];
  return Buffer.from(`%PDF-1.4\n${objects.join('')}`, 'latin1');
}

const lottieDoc = {
  v: '5.12.0',
  w: 320,
  h: 180,
  fr: 10,
  ip: 0,
  op: 20,
  fonts: { list: [{ fName: 'Inter-Bold', fFamily: 'Inter', fStyle: 'Bold' }] },
  layers: [
    {
      ty: 4,
      nm: 'box',
      ks: { p: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 }, a: { a: 0, k: [0, 0] } },
      shapes: [
        {
          ty: 'gr',
          it: [
            { ty: 'rc', p: { a: 0, k: [80, 90] }, s: { a: 0, k: [80, 60] }, r: { a: 0, k: 0 } },
            { ty: 'fl', c: { a: 0, k: [1, 0, 0, 1] }, o: { a: 0, k: 100 } },
            { ty: 'tr', p: { a: 0, k: [0, 0] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } },
          ],
        },
      ],
    },
    {
      ty: 5,
      nm: 'title',
      ks: { p: { a: 0, k: [160, 60] }, o: { a: 0, k: 100 } },
      t: { d: { k: [{ s: { t: 'Lottie MCP', s: 24, fc: [1, 1, 1], f: 'Inter-Bold', j: 0 } }] } },
    },
  ],
};

const figmaJson = {
  name: 'Card',
  document: {
    id: '0:0',
    type: 'DOCUMENT',
    children: [
      {
        id: '0:1',
        type: 'CANVAS',
        children: [
          {
            id: '1:1',
            type: 'FRAME',
            name: 'Card',
            absoluteBoundingBox: { x: 0, y: 0, width: 400, height: 200 },
            fills: [{ type: 'SOLID', color: { r: 0.1, g: 0.2, b: 0.3 }, opacity: 1 }],
            children: [
              {
                id: '1:2',
                type: 'RECTANGLE',
                name: 'Bar',
                absoluteBoundingBox: { x: 20, y: 20, width: 100, height: 40 },
                fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0 }, opacity: 1 }],
              },
              {
                id: '1:3',
                type: 'TEXT',
                name: 'Label',
                characters: 'Hello Figma',
                absoluteBoundingBox: { x: 20, y: 100, width: 200, height: 30 },
                style: { fontSize: 24, textAlignHorizontal: 'LEFT', fills: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 }, opacity: 1 }] },
              },
            ],
          },
        ],
      },
    ],
  },
};

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint mcp interop '));
  dir = join(root, 'film');
  await mkdir(join(dir, 'assets'), { recursive: true });
  await mkdir(join(dir, 'out'), { recursive: true });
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

describe('BM4 interop tool: PSD, PDF, Figma, AAF, OMF and Blender', () => {
  it('imports PSD pixel, solid and text layers', async () => {
    await writeFile(join(dir, 'assets', 'card.psd'), makePsd());
    const body = await call('interop', { project: dir, action: 'psd', file: 'assets/card.psd', duration: 2 });
    expect(body.ok).toBe(true);
    expect(body.data?.layers).toBe(3);
    expect(body.data?.textClipIds).toHaveLength(1);
    expect(body.data?.shapeClipIds).toHaveLength(1);
    expect(body.data?.imageClipIds).toHaveLength(1);
    const project = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as { tracks: Array<{ kind: string; clips: Array<{ text?: { value: string } }> }> };
    const textClip = project.tracks.flatMap((track) => track.clips).find((clip) => clip.text?.value === 'Hello PSD');
    expect(textClip).toBeDefined();
  });

  it('imports PDF shapes and text', async () => {
    await writeFile(join(dir, 'assets', 'page.pdf'), makePdf());
    const body = await call('interop', { project: dir, action: 'pdf', file: 'assets/page.pdf', duration: 2 });
    expect(body.ok).toBe(true);
    expect(body.data?.shapes).toBe(1);
    expect(body.data?.texts).toBe(1);
    expect(body.data?.shapeClipIds).toHaveLength(1);
    expect(body.data?.textClipIds).toHaveLength(1);
  });

  it('imports Figma frames, shapes and text from a local JSON export', async () => {
    await writeFile(join(dir, 'assets', 'card.json'), JSON.stringify(figmaJson));
    const body = await call('interop', { project: dir, action: 'figma', file: 'assets/card.json', duration: 2 });
    expect(body.ok).toBe(true);
    expect(body.data?.width).toBe(400);
    expect(body.data?.height).toBe(200);
    expect(body.data?.shapes).toBeGreaterThanOrEqual(2);
    expect(body.data?.texts).toBe(1);
  });

  it('exports AAF and OMF as base64 or to a file', async () => {
    const aaf = await call('interop', { project: dir, action: 'aaf' });
    expect(aaf.ok).toBe(true);
    expect(aaf.data?.format).toBe('aaf');
    const aafBytes = Buffer.from(String(aaf.data?.base64), 'base64');
    expect(aafBytes.subarray(0, 8).toString('hex')).toBe('d0cf11e0a1b11ae1');
    const omf = await call('interop', { project: dir, action: 'omf', out: 'out/timeline.omf' });
    expect(omf.ok).toBe(true);
    expect(omf.data?.out).toBe('out/timeline.omf');
    const omfBytes = await readFile(join(dir, 'out', 'timeline.omf'));
    expect(omfBytes.length).toBeGreaterThan(100);
  });

  it('exports a Blender camera script as text or to a file', async () => {
    const script = await call('interop', { project: dir, action: 'blender', name: 'ShotCam', lights: true });
    expect(script.ok).toBe(true);
    expect(String(script.data?.text)).toContain('ShotCam');
    const written = await call('interop', { project: dir, action: 'blender', out: 'out/camera.py' });
    expect(written.ok).toBe(true);
    expect(written.data?.out).toBe('out/camera.py');
    expect(await readFile(join(dir, 'out', 'camera.py'), 'utf8')).toContain('bpy');
  });

  it('imports and exports Lottie JSON and dotLottie archives', async () => {
    await writeFile(join(dir, 'assets', 'intro.json'), JSON.stringify(lottieDoc));
    const imported = await call('interop', { project: dir, action: 'lottie', file: 'assets/intro.json', duration: 2 });
    expect(imported.ok).toBe(true);
    expect(imported.data?.shapes).toBe(1);
    expect(imported.data?.texts).toBe(1);
    const project = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ clips: Array<{ text?: { value: string; fontFamily?: string; align?: string } }> }>;
    };
    const title = project.tracks.flatMap((track) => track.clips).find((clip) => clip.text?.value === 'Lottie MCP');
    expect(title?.text).toMatchObject({ fontFamily: 'Inter', align: 'left' });

    const raw = await call('interop', { project: dir, action: 'lottie-export', name: 'Intro' });
    expect(raw.ok).toBe(true);
    expect(raw.data?.format).toBe('lottie');
    const doc = JSON.parse(String(raw.data?.text)) as { nm: string; layers: Array<{ ty: number }> };
    expect(doc.nm).toBe('Intro');
    expect(doc.layers.some((layer) => layer.ty === 4)).toBe(true);
    expect(doc.layers.some((layer) => layer.ty === 5)).toBe(true);
    expect(Array.isArray(raw.data?.warnings)).toBe(true);

    const jsonOut = await call('interop', { project: dir, action: 'lottie-export', out: 'out/anim.json' });
    expect(jsonOut.ok).toBe(true);
    expect(jsonOut.data).toMatchObject({ format: 'lottie', out: 'out/anim.json' });
    expect(JSON.parse(await readFile(join(dir, 'out', 'anim.json'), 'utf8'))).toMatchObject({ v: '5.12.0', w: 320, h: 180 });

    const packed = await call('interop', { project: dir, action: 'lottie-export', out: 'out/anim.lottie' });
    expect(packed.ok).toBe(true);
    expect(packed.data).toMatchObject({ format: 'dotlottie', out: 'out/anim.lottie' });
    expect(Number(packed.data?.layers)).toBeGreaterThanOrEqual(2);
    const bytes = await readFile(join(dir, 'out', 'anim.lottie'));
    expect(bytes.subarray(0, 2).toString('latin1')).toBe('PK');

    const reimported = await call('interop', { project: dir, action: 'lottie', file: 'out/anim.lottie', at: 5, duration: 1 });
    expect(reimported.ok).toBe(true);
    expect(reimported.data?.texts).toBe(1);

    await writeFile(join(dir, 'assets', 'bad.lottie'), 'not lottie');
    const bad = await call('interop', { project: dir, action: 'lottie', file: 'assets/bad.lottie' });
    expect(bad.ok).toBe(false);
    expect(bad.code).toBe('INVALID_ARGS');
    expect(bad.message).toContain('not valid JSON');
    await writeFile(join(dir, 'assets', 'empty.lottie'), Buffer.from('PK\x03\x04broken'));
    const broken = await call('interop', { project: dir, action: 'lottie', file: 'assets/empty.lottie' });
    expect(broken.ok).toBe(false);
    expect(broken.code).toBe('INVALID_ARGS');
    expect(broken.message).toContain('dotLottie archive is not a ZIP file');
  });
});
