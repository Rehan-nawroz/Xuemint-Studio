import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { parseProject } from '@xuemint/schema';
import {
  exportEdl,
  exportFcpxml,
  exportLottie,
  exportOtio,
  importLottie,
  importSvg,
  packDotLottie,
  parseLottieBytes,
  parseSvgPath,
  timecode,
} from '../src/interop.js';

const lottie = {
  v: '5.7.4',
  w: 400,
  h: 200,
  fr: 30,
  ip: 0,
  op: 90,
  layers: [
    {
      ty: 4,
      nm: 'shapes',
      ks: { p: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 }, a: { a: 0, k: [0, 0] } },
      shapes: [
        { ty: 'gr', it: [
          { ty: 'rc', p: { a: 0, k: [100, 100] }, s: { a: 0, k: [80, 40] }, r: { a: 0, k: 10 } },
          { ty: 'fl', c: { a: 0, k: [1, 0, 0, 1] }, o: { a: 0, k: 100 } },
          { ty: 'tr', p: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 }, a: { a: 0, k: [0, 0] } },
        ] },
        { ty: 'el', p: { a: 0, k: [300, 100] }, s: { a: 0, k: [60, 60] } },
        { ty: 'sh', ks: { a: 0, k: { v: [[10, 10], [50, 10], [50, 50]], i: [[0, 0], [0, 0], [-10, 0]], o: [[0, 0], [10, 0], [0, 0]], c: true } } },
        { ty: 'st', c: { a: 0, k: [0, 0, 1, 1] }, o: { a: 0, k: 100 }, w: { a: 0, k: 4 } },
      ],
    },
    {
      ty: 5,
      nm: 'title',
      ks: { p: { a: 0, k: [200, 100] }, o: { a: 0, k: 100 } },
      t: { d: { k: [{ s: { t: 'Hello Lottie', s: 36, fc: [1, 1, 1] } }] } },
    },
    { ty: 2, nm: 'photo', refId: 'image_0' },
  ],
};

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">
  <rect x="10" y="20" width="40" height="20" rx="5" fill="#ff0000"/>
  <circle cx="100" cy="50" r="10" fill="blue" stroke="black" stroke-width="2"/>
  <polygon points="150,10 190,10 170,40" fill="rgb(0, 128, 0)"/>
  <path d="M 10 80 L 50 80 C 60 80 60 95 50 95 Z" fill="none" stroke="#00ff00" stroke-width="3"/>
</svg>`;

describe('BM4 interop: Lottie and SVG import', () => {
  it('imports Lottie shape, solid and text layers and reports skipped layers', () => {
    const imported = importLottie(lottie);
    expect(imported.width).toBe(400);
    expect(imported.height).toBe(200);
    expect(imported.fps).toBe(30);
    expect(imported.duration).toBe(3);
    expect(imported.shapes.length).toBe(3);
    const [rect, ellipse, path] = imported.shapes;
    expect(rect!.kind).toBe('rect');
    expect(rect!.center).toEqual({ x: 0.25, y: 0.5 });
    expect(rect!.size).toEqual({ w: 0.2, h: 0.2 });
    expect(rect!.fill.color).toBe('#FF0000');
    expect(rect!.roundness).toBeCloseTo(0.25, 3);
    expect(ellipse!.kind).toBe('ellipse');
    expect(ellipse!.center).toEqual({ x: 0.75, y: 0.5 });
    expect(path!.kind).toBe('path');
    expect(path!.nodes.length).toBe(3);
    expect(path!.nodes[2]!.in).toEqual({ x: -0.025, y: 0 });
    expect(path!.stroke.enabled).toBe(true);
    expect(path!.stroke.color).toBe('#0000FF');
    expect(imported.texts).toEqual([{ value: 'Hello Lottie', x: 0.5, y: 0.5, fontSize: 36, color: '#FFFFFF' }]);
    expect(imported.skipped).toEqual(['layer photo (type 2)']);
  });

  it('imports SVG rect, circle, polygon and path into canvas fractions', () => {
    const imported = importSvg(svg);
    expect(imported.viewBox).toEqual([0, 0, 200, 100]);
    expect(imported.shapes.length).toBe(4);
    const [rect, circle, polygon, path] = imported.shapes;
    expect(rect!.kind).toBe('rect');
    expect(rect!.center).toEqual({ x: 0.15, y: 0.3 });
    expect(rect!.size).toEqual({ w: 0.2, h: 0.2 });
    expect(rect!.fill.color).toBe('#FF0000');
    expect(rect!.roundness).toBeCloseTo(0.25, 3);
    expect(circle!.kind).toBe('ellipse');
    expect(circle!.center).toEqual({ x: 0.5, y: 0.5 });
    expect(circle!.size).toEqual({ w: 0.1, h: 0.2 });
    expect(circle!.fill.color).toBe('#0000FF');
    expect(circle!.stroke.enabled).toBe(true);
    expect(circle!.stroke.color).toBe('#000000');
    expect(polygon!.kind).toBe('polygon');
    expect(polygon!.points).toEqual([
      { x: 0.75, y: 0.1 },
      { x: 0.95, y: 0.1 },
      { x: 0.85, y: 0.4 },
    ]);
    expect(polygon!.fill.color).toBe('#008000');
    expect(path!.kind).toBe('path');
    expect(path!.closed).toBe(true);
    expect(path!.nodes.length).toBe(3);
    expect(path!.fill.enabled).toBe(false);
    expect(path!.stroke.color).toBe('#00FF00');
    expect(path!.nodes[1]!.out).toEqual({ x: 0.05, y: 0 });
    expect(path!.nodes[2]!.in).toEqual({ x: 0.05, y: 0 });
  });

  it('parses relative and quadratic SVG path commands', () => {
    const ctx = { vbX: 0, vbY: 0, vbW: 100, vbH: 100 };
    const parsed = parseSvgPath('m 10 10 l 20 0 q 10 10 0 20 z', ctx);
    expect(parsed).not.toBeNull();
    expect(parsed!.closed).toBe(true);
    expect(parsed!.nodes.length).toBe(3);
    expect(parsed!.nodes[1]!.x).toBeCloseTo(0.3, 4);
    expect(parsed!.nodes[2]!.y).toBeCloseTo(0.3, 4);
  });
});

describe('BM4 interop: timeline export', () => {
  const project = parseProject({
    schemaVersion: 1,
    id: 'prj_interop1',
    name: 'Interop',
    width: 1920,
    height: 1080,
    fps: 30,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      { id: 'ast_a', kind: 'video', path: 'assets/a.mp4', duration: 10, width: 1920, height: 1080, hasAudio: true },
      { id: 'ast_m', kind: 'audio', path: 'assets/m.m4a', duration: 20, width: null, height: null },
    ],
    compositions: [],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [
          { id: 'clp_1', assetId: 'ast_a', start: 0, duration: 2, in: 1, speed: 1, volume: 1, text: null },
          { id: 'clp_2', assetId: 'ast_a', start: 3, duration: 1.5, in: 4, speed: 1, volume: 1, text: null },
        ],
      },
      {
        id: 'trk_a1',
        kind: 'audio',
        clips: [{ id: 'clp_m', assetId: 'ast_m', start: 0.5, duration: 4, in: 0, speed: 1, volume: 1, text: null }],
      },
    ],
  });

  it('exports FCPXML 1.9 with assets, gaps and clips', () => {
    const xml = exportFcpxml(project);
    expect(xml).toContain('<fcpxml version="1.9">');
    expect(xml).toContain('<format id="r1"');
    expect(xml).toContain('width="1920" height="1080"');
    expect(xml).toContain('src="file://assets/a.mp4"');
    expect(xml).toContain('<gap offset="2s" duration="1s"/>');
    expect(xml).toContain('<asset-clip ref="r2" offset="0s" name="clp_1" start="1s" duration="2s"/>');
    expect(xml).toContain('<asset-clip ref="r3" lane="-1" offset="0.5s" name="clp_m" start="0s" duration="4s"/>');
    expect(xml).toContain('duration="4.5s"');
  });

  it('exports OpenTimelineIO JSON with tracks, clips and source ranges', () => {
    const otio = JSON.parse(exportOtio(project)) as Record<string, any>;
    expect(otio.OTIO_SCHEMA).toBe('Timeline.1');
    expect(otio.name).toBe('Interop');
    expect(otio.tracks.OTIO_SCHEMA).toBe('Stack.1');
    expect(otio.tracks.children.length).toBe(2);
    const video = otio.tracks.children[0];
    expect(video.kind).toBe('Video');
    expect(video.children.length).toBe(2);
    expect(video.children[0].OTIO_SCHEMA).toBe('Clip.1');
    expect(video.children[0].source_range.start_time).toEqual({ OTIO_SCHEMA: 'RationalTime.1', rate: 30, value: 30 });
    expect(video.children[0].media_reference.target_url).toBe('assets/a.mp4');
    expect(otio.tracks.children[1].kind).toBe('Audio');
  });

  it('exports a CMX3600 EDL with timecoded events', () => {
    const edl = exportEdl(project);
    expect(edl).toContain('TITLE: Interop');
    expect(edl).toContain('FCM: NON-DROP FRAME');
    expect(edl).toContain('001  AX       V     C        00:00:01:00 00:00:03:00 00:00:00:00 00:00:02:00');
    expect(edl).toContain('* FROM CLIP NAME: clp_1 (assets/a.mp4)');
    expect(edl).toContain('003  AX       A     C        00:00:00:00 00:00:04:00 00:00:00:15 00:00:04:15');
    expect(timecode(1.5, 30)).toBe('00:00:01:15');
    expect(timecode(3661, 30)).toBe('01:01:01:00');
  });
});

const richLottie = {
  v: '5.12.0',
  w: 400,
  h: 200,
  fr: 20,
  ip: 0,
  op: 40,
  fonts: { list: [{ fName: 'Inter-Bold', fFamily: 'Inter', fStyle: 'Bold' }] },
  layers: [
    {
      ty: 4,
      nm: 'gradient',
      ks: { p: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 }, a: { a: 0, k: [0, 0] } },
      shapes: [
        {
          ty: 'gr',
          it: [
            { ty: 'rc', p: { a: 0, k: [100, 100] }, s: { a: 0, k: [80, 40] }, r: { a: 0, k: 0 } },
            {
              ty: 'gf',
              t: 2,
              s: { a: 0, k: [60, 80] },
              e: { a: 0, k: [140, 120] },
              g: { p: 2, k: { a: 0, k: [0, 1, 0, 0, 1, 1, 0, 0, 1] } },
              o: { a: 0, k: 80 },
            },
            {
              ty: 'tm',
              s: {
                a: 1,
                k: [
                  { t: 0, s: [0], e: [100], o: { x: [0.42], y: [0] }, i: { x: [0.58], y: [1] } },
                  { t: 20, s: [100] },
                ],
              },
              e: { a: 0, k: 100 },
              o: { a: 0, k: 0 },
            },
            { ty: 'tr', p: { a: 0, k: [0, 0] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } },
          ],
        },
      ],
    },
    {
      ty: 4,
      nm: 'morph',
      ks: { p: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 }, a: { a: 0, k: [0, 0] } },
      shapes: [
        {
          ty: 'sh',
          ks: {
            a: 1,
            k: [
              {
                t: 0,
                s: [{ c: true, v: [[10, 10], [50, 10], [50, 50]], i: [[0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0]] }],
                e: [{ c: true, v: [[30, 10], [70, 10], [70, 50]], i: [[0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0]] }],
              },
              { t: 10, s: [{ c: true, v: [[30, 10], [70, 10], [70, 50]], i: [[0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0]] }] },
            ],
          },
        },
        { ty: 'fl', c: { a: 0, k: [1, 0, 0, 1] }, o: { a: 0, k: 100 } },
      ],
    },
    {
      ty: 5,
      nm: 'caption',
      ks: { p: { a: 0, k: [200, 100] }, o: { a: 0, k: 100 } },
      t: { d: { k: [{ s: { t: 'Styled', s: 32, fc: [1, 0.5, 0], f: 'Inter-Bold', j: 1 } }] } },
    },
  ],
};

function deflateZip(files: Array<{ name: string; data: Buffer }>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name, 'utf8');
    const compressed = deflateRawSync(file.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(file.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, compressed);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(file.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + compressed.length;
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, eocd]);
}

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

function lottieProject(): ReturnType<typeof parseProject> {
  return parseProject({
    schemaVersion: 1,
    id: 'prj_lottie_out',
    name: 'Lottie Out',
    width: 320,
    height: 180,
    fps: 10,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      { id: 'ast_img', kind: 'image', path: 'assets/logo.png', duration: 5, width: 64, height: 32, hasAudio: false },
      { id: 'ast_vid', kind: 'video', path: 'assets/clip.mp4', duration: 5, width: 320, height: 180, hasAudio: true },
      { id: 'ast_aud', kind: 'audio', path: 'assets/music.m4a', duration: 5, width: null, height: null, hasAudio: true },
    ],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [
          {
            id: 'clp_null',
            start: 0,
            duration: 4,
            nullObject: true,
            x: 0.25,
            y: 0.75,
            keyframes: {
              x: [
                { at: 0, value: 0.25, ease: 'linear' },
                { at: 2, value: 0.5, ease: 'linear' },
              ],
              y: [
                { at: 0, value: 0.75, ease: 'linear' },
                { at: 1, value: 0.25, ease: 'linear' },
              ],
            },
          },
          {
            id: 'clp_shape',
            start: 1,
            duration: 2,
            parentId: 'clp_null',
            x: 0.4,
            y: 0.6,
            scale: 1.5,
            rotation: 15,
            opacity: 0.8,
            keyframes: {
              opacity: [
                { at: 0, value: 1, ease: 'linear' },
                { at: 1, value: 0.5, ease: 'hold' },
                { at: 2, value: 1, ease: 'linear' },
              ],
            },
            shape: {
              shapes: [
                {
                  id: 'box',
                  kind: 'rect',
                  center: { x: 0.5, y: 0.5 },
                  size: { w: 0.25, h: 0.5 },
                  roundness: 0.25,
                  fill: {
                    enabled: true,
                    color: '#FF0000',
                    opacity: 0.9,
                    gradient: { type: 'linear', from: { x: 0.2, y: 0.3 }, to: { x: 0.8, y: 0.7 }, color2: '#0000FF' },
                  },
                  stroke: { enabled: true, color: '#00FF00', width: 0.05, opacity: 0.75, cap: 'square' },
                  operators: [
                    {
                      kind: 'trim',
                      start: 10,
                      end: 90,
                      offset: 0,
                      keys: [
                        { at: 0, start: 0, ease: 'linear' },
                        { at: 1, end: 50, ease: 'ease-in-out' },
                      ],
                    },
                  ],
                },
                {
                  id: 'curve',
                  kind: 'path',
                  nodes: [
                    { x: 0.1, y: 0.1, out: { x: 0.05, y: 0 } },
                    { x: 0.4, y: 0.1, in: { x: -0.05, y: 0 } },
                    { x: 0.4, y: 0.4 },
                  ],
                  closed: false,
                  fill: { enabled: false, color: '#FFFFFF', opacity: 1, gradient: null },
                  stroke: { enabled: true, color: '#FFFFFF', width: 0.02, opacity: 1, cap: 'butt' },
                  keys: [
                    {
                      at: 0,
                      nodes: [
                        { x: 0.1, y: 0.1, out: { x: 0.05, y: 0 } },
                        { x: 0.4, y: 0.1, in: { x: -0.05, y: 0 } },
                        { x: 0.4, y: 0.4 },
                      ],
                      ease: 'linear',
                    },
                    {
                      at: 1,
                      nodes: [
                        { x: 0.2, y: 0.2 },
                        { x: 0.5, y: 0.2 },
                        { x: 0.5, y: 0.5 },
                      ],
                      ease: 'ease-out',
                    },
                  ],
                },
              ],
            },
          },
          {
            id: 'clp_text',
            start: 0.5,
            duration: 2,
            text: { value: 'Hello Export', fontSize: 24, color: '#FFAA00', align: 'left', fontFamily: 'Inter', bold: true, x: 0.2, y: 0.3, outlineWidth: 0 },
          },
          { id: 'clp_img', assetId: 'ast_img', start: 0, duration: 2, x: 0.5, y: 0.5, blend: 'multiply' },
          { id: 'clp_vid', assetId: 'ast_vid', start: 0, duration: 1 },
        ],
      },
      {
        id: 'trk_c1',
        kind: 'caption',
        clips: [{ id: 'clp_cap', start: 0, duration: 2, text: { value: 'Subtitle', fontSize: 18, color: '#FFFFFF', outlineWidth: 0 } }],
      },
      {
        id: 'trk_a1',
        kind: 'audio',
        clips: [{ id: 'clp_aud', assetId: 'ast_aud', start: 0, duration: 3 }],
      },
    ],
  });
}

describe('BM4 interop: Lottie gradient, trim, path keys, fonts and dotLottie', () => {
  it('imports gradient fills, trim paths, path keyframes, font families and alignment', () => {
    const imported = importLottie(richLottie);
    expect(imported.shapes.length).toBe(2);
    const [rect, path] = imported.shapes;
    expect(rect!.kind).toBe('rect');
    expect(rect!.fill.color).toBe('#FF0000');
    expect(rect!.fill.opacity).toBeCloseTo(0.8, 3);
    expect(rect!.fill.gradient).toEqual({ type: 'radial', from: { x: 0.15, y: 0.4 }, to: { x: 0.35, y: 0.6 }, color2: '#0000FF' });
    expect(rect!.operators).toHaveLength(1);
    const trim = rect!.operators[0]!;
    expect(trim.kind).toBe('trim');
    if (trim.kind === 'trim') {
      expect(trim.start).toBe(0);
      expect(trim.end).toBe(100);
      expect(trim.keys).toHaveLength(2);
      expect(trim.keys[0]).toMatchObject({ at: 0, start: 0, ease: 'linear' });
      expect(trim.keys[1]).toMatchObject({ at: 1, start: 100, ease: 'ease-in-out' });
    }
    expect(path!.kind).toBe('path');
    expect(path!.closed).toBe(true);
    expect(path!.nodes.length).toBe(3);
    expect(path!.nodes[0]).toMatchObject({ x: 0.025, y: 0.05 });
    expect(path!.keys).toHaveLength(2);
    expect(path!.keys[0]!.at).toBe(0);
    expect(path!.keys[0]!.nodes[0]).toMatchObject({ x: 0.025, y: 0.05 });
    expect(path!.keys[1]!.at).toBe(0.5);
    expect(path!.keys[1]!.nodes[0]).toMatchObject({ x: 0.075, y: 0.05 });
    expect(path!.keys[1]!.ease).toBe('linear');
    expect(imported.texts).toEqual([
      { value: 'Styled', x: 0.5, y: 0.5, fontSize: 32, color: '#FF8000', fontFamily: 'Inter', align: 'right' },
    ]);
  });

  it('reads and writes dotLottie archives and plain JSON bytes', () => {
    const doc = { v: '5.12.0', w: 100, h: 50, fr: 25, ip: 0, op: 25, layers: [] };
    const bytes = packDotLottie(doc, 'intro');
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    expect(parseLottieBytes(bytes)).toEqual(doc);
    expect(parseLottieBytes(new Uint8Array(Buffer.from(JSON.stringify(doc))))).toEqual(doc);
    const deflated = deflateZip([
      { name: 'manifest.json', data: Buffer.from(JSON.stringify({ version: '1', animations: [{ id: 'scene' }] })) },
      { name: 'animations/scene.json', data: Buffer.from(JSON.stringify({ ...doc, nm: 'Deflated' })) },
    ]);
    expect(parseLottieBytes(new Uint8Array(deflated))).toEqual({ ...doc, nm: 'Deflated' });
    const empty = deflateZip([{ name: 'manifest.json', data: Buffer.from('{}') }]);
    expect(() => parseLottieBytes(new Uint8Array(empty))).toThrow(/dotLottie archive has no JSON animation/);
    expect(() => parseLottieBytes(new Uint8Array(Buffer.from('not json')))).toThrow();
  });
});

describe('BM4 interop: Lottie export', () => {
  it('exports shape, text, image, null and hidden layers with keyframes, fonts and warnings', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'xuemint-lottie-'));
    try {
      const project = lottieProject();
      await mkdir(join(dir, 'assets'), { recursive: true });
      await writeFile(join(dir, 'assets', 'logo.png'), PNG_1X1);
      const exported = exportLottie(project, { projectDir: dir });
      expect(JSON.parse(exported.text)).toEqual(exported.json);
      expect(exported.width).toBe(320);
      expect(exported.height).toBe(180);
      expect(exported.fps).toBe(10);
      expect(exported.layers).toBe(6);
      const doc = exported.json as {
        v: string;
        fr: number;
        ip: number;
        op: number;
        w: number;
        h: number;
        nm: string;
        assets: Array<Record<string, unknown>>;
        layers: Array<Record<string, any>>;
        fonts?: { list: Array<Record<string, unknown>> };
      };
      expect(doc.v).toBe('5.12.0');
      expect(doc.fr).toBe(10);
      expect(doc.op).toBe(40);
      expect(doc.nm).toBe('Lottie Out');
      expect(doc.assets).toHaveLength(1);
      expect(doc.assets[0]).toMatchObject({ id: 'image_ast_img', w: 64, h: 32, e: 1 });
      expect(String(doc.assets[0]!.p)).toMatch(/^data:image\/png;base64,/);
      expect(exported.warnings).toEqual([
        'Audio is not part of Lottie (omitted)',
        'clip.mp4: video assets are not part of Lottie (hidden null layer)',
        'logo.png: blend cover fit not exported',
      ]);

      const byName = (name: string) => doc.layers.find((layer) => layer.nm === name)!;
      const shape = byName('box');
      expect(shape.ty).toBe(4);
      expect(shape.bm).toBe(0);
      expect(shape.ip).toBe(10);
      expect(shape.op).toBe(30);
      expect(shape.parent).toBe(byName('clp_null').ind);
      expect(shape.ks.a.k).toEqual([160, 90]);
      expect(shape.ks.p.k).toEqual([128, 108]);
      expect(shape.ks.s.k).toEqual([150, 150]);
      expect(shape.ks.r.k).toBe(15);
      expect(shape.ks.o.a).toBe(1);
      expect(shape.ks.o.k).toHaveLength(3);
      expect(shape.ks.o.k[0]).toMatchObject({ t: 0, s: [100], h: 1 });
      expect(shape.ks.o.k[1]).toMatchObject({ t: 10, s: [50] });
      expect(shape.ks.o.k[1].o).toEqual({ x: [0.333], y: [0.333] });
      const group = shape.shapes[0];
      expect(group.ty).toBe('gr');
      expect(group.it.map((item: { ty: string }) => item.ty)).toEqual(['rc', 'tm', 'gf', 'st', 'tr']);
      const rect = group.it[0];
      expect(rect.p.k).toEqual([160, 90]);
      expect(rect.s.k).toEqual([80, 90]);
      expect(rect.r.k).toBe(20);
      const trim = group.it[1];
      expect(trim.s.a).toBe(1);
      expect(trim.s.k[0]).toMatchObject({ t: 0, s: [0] });
      expect(trim.s.k[1]).toMatchObject({ t: 10, s: [0] });
      expect(trim.e.k[0]).toMatchObject({ t: 0, s: [90] });
      expect(trim.e.k[1]).toMatchObject({ t: 10, s: [50] });
      expect(trim.e.k[0].o).toEqual({ x: [0.42], y: [0] });
      expect(trim.e.k[0].i).toEqual({ x: [0.58], y: [1] });
      const gradient = group.it[2];
      expect(gradient.t).toBe(1);
      expect(gradient.s.k).toEqual([64, 54]);
      expect(gradient.e.k).toEqual([256, 126]);
      expect(gradient.g.k.k).toEqual([0, 1, 0, 0, 1, 0, 0, 1]);
      expect(gradient.o.k).toBe(90);
      const stroke = group.it[3];
      expect(stroke.c.k).toEqual([0, 1, 0, 1]);
      expect(stroke.w.k).toBe(9);
      expect(stroke.lc).toBe(3);
      expect(stroke.o.k).toBe(75);
      const curve = shape.shapes[1];
      const pathItem = curve.it[0];
      expect(pathItem.ty).toBe('sh');
      expect(pathItem.ks.a).toBe(1);
      expect(pathItem.ks.k[0].s[0].v[0]).toEqual([32, 18]);
      expect(pathItem.ks.k[1].s[0].v[0]).toEqual([64, 36]);
      expect(pathItem.ks.k[0].o).toEqual({ x: [0], y: [0] });
      expect(pathItem.ks.k[0].i).toEqual({ x: [0.58], y: [1] });

      const nullLayer = byName('clp_null');
      expect(nullLayer.ty).toBe(3);
      expect(nullLayer.hd).toBeUndefined();
      expect(nullLayer.ks.p.a).toBe(1);
      expect(nullLayer.ks.p.k.map((key: { t: number }) => key.t)).toEqual([0, 10, 20]);
      expect(nullLayer.ks.p.k[0].s).toEqual([80, 135]);
      expect(nullLayer.ks.p.k[1].s).toEqual([120, 45]);
      expect(nullLayer.ks.p.k[2].s).toEqual([160, 45]);

      const text = byName('Hello Export');
      expect(text.ty).toBe(5);
      const textDoc = text.t.d.k[0].s;
      expect(textDoc).toMatchObject({ s: 24, f: 'Inter-Bold', t: 'Hello Export', j: 0, tr: 0, lh: 28.8 });
      expect(textDoc.fc).toEqual([1, 0.6667, 0]);
      expect(textDoc.sc).toBeUndefined();
      expect(text.ks.p.k).toEqual([64, 62.4]);
      expect(text.ks.a.k).toEqual([0, 0]);
      expect(doc.fonts!.list).toEqual([
        { fName: 'Arial-Regular', fFamily: 'Arial', fStyle: 'Regular', ascent: 75 },
        { fName: 'Inter-Bold', fFamily: 'Inter', fStyle: 'Bold', ascent: 75 },
      ]);

      const caption = byName('Subtitle');
      expect(caption.ty).toBe(5);
      expect(caption.t.d.k[0].s.j).toBe(2);
      expect(caption.ks.p.k[0]).toBe(160);
      expect(caption.ks.p.k[1]).toBeCloseTo(165.5, 3);

      const image = byName('logo.png');
      expect(image.ty).toBe(2);
      expect(image.bm).toBe(1);
      expect(image.refId).toBe('image_ast_img');
      expect(image.ks.a.k).toEqual([32, 16]);
      expect(image.ks.p.k).toEqual([160, 90]);
      expect(image.ks.s.k).toEqual([500, 500]);

      const video = byName('clip.mp4');
      expect(video.ty).toBe(3);
      expect(video.hd).toBe(true);

      const hiddenText = exportLottie(project, { projectDir: dir, includeText: false, name: 'Silent' });
      const hiddenDoc = hiddenText.json as { nm: string; layers: Array<Record<string, any>> };
      expect(hiddenDoc.nm).toBe('Silent');
      expect(hiddenDoc.layers.filter((layer) => layer.ty === 5).every((layer) => layer.hd === true)).toBe(true);

      const noDir = exportLottie(project);
      expect(noDir.warnings).toContain('logo.png: image assets are embedded only when the project directory is given (hidden null layer)');
      expect((noDir.json as { layers: Array<Record<string, any>> }).layers.find((layer) => layer.nm === 'logo.png')!.hd).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('round-trips exported shapes and text through importLottie', () => {
    const shapes = lottieProject().tracks[0]!.clips.find((clip) => clip.id === 'clp_shape')!.shape!.shapes;
    const project = parseProject({
      schemaVersion: 1,
      id: 'prj_round',
      name: 'Round',
      width: 320,
      height: 180,
      fps: 10,
      background: '#000000',
      revision: 0,
      updatedAt: '2026-01-01T00:00:00.000Z',
      assets: [],
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            { id: 'clp_shape', start: 1, duration: 2, shape: { shapes } },
            {
              id: 'clp_text',
              start: 0.5,
              duration: 2,
              text: { value: 'Hello Export', fontSize: 24, color: '#FFAA00', align: 'left', fontFamily: 'Inter', bold: true, x: 0.2, y: 0.3, outlineWidth: 0 },
            },
          ],
        },
        {
          id: 'trk_c1',
          kind: 'caption',
          clips: [{ id: 'clp_cap', start: 0, duration: 2, text: { value: 'Subtitle', fontSize: 18, color: '#FFFFFF', outlineWidth: 0 } }],
        },
      ],
    });
    const exported = exportLottie(project);
    expect(exported.warnings).toEqual([]);
    const reimported = importLottie(exported.json);
    expect(reimported.width).toBe(320);
    expect(reimported.height).toBe(180);
    expect(reimported.fps).toBe(10);
    expect(reimported.duration).toBe(3);
    expect(reimported.shapes.length).toBe(2);
    const [rect, path] = reimported.shapes;
    expect(rect!.kind).toBe('rect');
    expect(rect!.center).toEqual({ x: 0.5, y: 0.5 });
    expect(rect!.size).toEqual({ w: 0.25, h: 0.5 });
    expect(rect!.roundness).toBeCloseTo(0.25, 3);
    expect(rect!.fill.color).toBe('#FF0000');
    expect(rect!.fill.gradient).toEqual({ type: 'linear', from: { x: 0.2, y: 0.3 }, to: { x: 0.8, y: 0.7 }, color2: '#0000FF' });
    expect(rect!.stroke.enabled).toBe(true);
    expect(rect!.stroke.color).toBe('#00FF00');
    expect(rect!.stroke.width).toBeCloseTo(0.05, 3);
    const trim = rect!.operators[0]!;
    expect(trim.kind).toBe('trim');
    if (trim.kind === 'trim') {
      expect(trim.keys).toHaveLength(2);
      expect(trim.keys[0]).toMatchObject({ at: 0, start: 0, end: 90, ease: 'linear' });
      expect(trim.keys[1]).toMatchObject({ at: 1, start: 0, end: 50, ease: 'ease-in-out' });
    }
    expect(path!.kind).toBe('path');
    expect(path!.closed).toBe(false);
    expect(path!.nodes[0]).toMatchObject({ x: 0.1, y: 0.1 });
    expect(path!.nodes[0]!.out).toEqual({ x: 0.05, y: 0 });
    expect(path!.keys).toHaveLength(2);
    expect(path!.keys[1]!.at).toBe(1);
    expect(path!.keys[1]!.nodes[0]).toMatchObject({ x: 0.2, y: 0.2 });
    expect(path!.keys[1]!.ease).toBe('ease-out');
    const title = reimported.texts.find((entry) => entry.value === 'Hello Export')!;
    expect(title).toMatchObject({ x: 0.2, fontSize: 24, color: '#FFAA00', fontFamily: 'Inter', align: 'left' });
    expect(title.y).toBeCloseTo(0.3 + (24 * 0.35) / 180, 3);
    const caption = reimported.texts.find((entry) => entry.value === 'Subtitle')!;
    expect(caption).toMatchObject({ x: 0.5, fontSize: 18, color: '#FFFFFF', fontFamily: 'Arial', align: 'center' });
    expect(caption.y).toBeCloseTo((180 - 20.8 + 18 * 0.35) / 180, 3);
    expect(reimported.skipped).toEqual([]);
  });

  it('warns for features Lottie cannot express', () => {
    const project = parseProject({
      schemaVersion: 1,
      id: 'prj_lottie_warn',
      name: 'Warn',
      width: 160,
      height: 90,
      fps: 10,
      background: '#000000',
      revision: 0,
      updatedAt: '2026-01-01T00:00:00.000Z',
      assets: [],
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            {
              id: 'clp_1',
              start: 0,
              duration: 2,
              fadeIn: 0.5,
              flipH: true,
              crop: { left: 0.1, top: 0, right: 0, bottom: 0 },
              shape: {
                shapes: [
                  {
                    kind: 'ellipse',
                    center: { x: 0.5, y: 0.5 },
                    size: { w: 0.5, h: 0.5 },
                    operators: [{ kind: 'round', radius: 0.1 }],
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    const exported = exportLottie(project);
    expect(exported.layers).toBe(1);
    expect(exported.warnings).toEqual([
      'Shape: crop, flip, fades not exported',
      'shape ellipse: round operator is not part of Lottie (skipped)',
    ]);
    const layer = (exported.json as { layers: Array<Record<string, any>> }).layers[0]!;
    expect(layer.ty).toBe(4);
    expect(layer.nm).toBe('Shape');
    expect(layer.shapes[0].it.map((item: { ty: string }) => item.ty)).toEqual(['el', 'fl', 'tr']);
  });
});
