import { describe, expect, it } from 'vitest';
import { encodePng } from '../src/png.js';
import { importPsd, isPsd, parsePsd } from '../src/psd.js';

function u16(v: number): number[] {
  return [(v >> 8) & 255, v & 255];
}
function u32(v: number): number[] {
  return [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
}
function ascii(s: string): number[] {
  return [...s].map((c) => c.charCodeAt(0));
}
function concat(...parts: number[][]): Uint8Array {
  return Uint8Array.from(parts.flat());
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
  const chars = [...name].flatMap((c) => u16(c.charCodeAt(0)));
  return block('luni', [...u32(name.length), ...chars]);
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
  const descriptor = [
    ...descriptorString('TxLr'),
    ...u32(1),
    ...descriptorString('Txt '),
    ...ascii('TEXT'),
    ...u32(text.length + 1),
    ...chars,
    0,
    0,
  ];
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
function lsct(type: number): number[] {
  return block('lsct', [...u32(type), ...ascii('8BIM'), ...ascii('pass')]);
}

type LayerSpec = {
  name: string;
  bounds: [number, number, number, number];
  channels: Array<{ id: number; data: number[] }>;
  blend?: string;
  opacity?: number;
  flags?: number;
  blocks?: number[][];
};

function layerRecord(spec: LayerSpec): number[] {
  const out = [
    ...u32(spec.bounds[0] >>> 0),
    ...u32(spec.bounds[1] >>> 0),
    ...u32(spec.bounds[2] >>> 0),
    ...u32(spec.bounds[3] >>> 0),
    ...u16(spec.channels.length),
  ];
  for (const channel of spec.channels) out.push(...u16(channel.id & 0xffff), ...u32(channel.data.length));
  out.push(...ascii('8BIM'), ...ascii(spec.blend ?? 'norm'), spec.opacity ?? 255, 0, spec.flags ?? 0, 0);
  const extra = [...u32(0), ...u32(0), ...pascal4(spec.name), ...(spec.blocks ?? []).flat()];
  out.push(...u32(extra.length), ...extra);
  return out;
}

function makePsd(): Uint8Array {
  const red = [255, 0, 0, 255];
  const green = [0, 255, 0, 0];
  const blue = [0, 0, 255, 0];
  const alpha = [255, 255, 128, 0];
  const raw = (bytes: number[]) => [0, 0, ...bytes];
  const empty = [0, 0];
  const layers: LayerSpec[] = [
    { name: 'Bounding', bounds: [0, 0, 0, 0], channels: [{ id: 0, data: empty }], blocks: [lsct(3)] },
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
    { name: 'Folder', bounds: [0, 0, 0, 0], channels: [{ id: 0, data: empty }], blocks: [lsct(1), luni('Folder')] },
    {
      name: 'BG',
      bounds: [0, 0, 0, 0],
      channels: [{ id: 0, data: empty }],
      blocks: [luni('BG'), block('SoCo', soco(1, 0.5, 0.25))],
    },
    {
      name: 'Hidden',
      bounds: [0, 0, 2, 2],
      flags: 2,
      opacity: 128,
      blend: 'mul ',
      channels: [
        { id: 0, data: raw(red) },
        { id: 1, data: raw(green) },
        { id: 2, data: raw(blue) },
      ],
      blocks: [luni('Hidden')],
    },
  ];
  const records = layers.map(layerRecord).flat();
  const channelData = layers.flatMap((layer) => layer.channels.flatMap((channel) => channel.data));
  const layerInfo = [...u16(layers.length), ...records, ...channelData];
  const section = [...u32(layerInfo.length), ...layerInfo, ...u32(0)];
  const resources = [
    ...ascii('8BIM'),
    ...u16(0x03ed),
    0,
    0,
    ...u32(16),
    ...u32(300 * 65536),
    ...u16(1),
    ...u16(1),
    ...u32(300 * 65536),
    ...u16(1),
    ...u16(1),
  ];
  const composite = [0, 0, ...red, ...green, ...blue, ...alpha];
  return concat(
    ascii('8BPS'),
    u16(1),
    new Array<number>(6).fill(0),
    u16(4),
    u32(2),
    u32(2),
    u16(8),
    u16(3),
    u32(0),
    u32(resources.length),
    resources,
    u32(section.length),
    section,
    composite,
  );
}

describe('BM4 interop: PSD/PSB import', () => {
  it('recognises PSD signatures and rejects other data', () => {
    const bytes = makePsd();
    expect(isPsd(bytes)).toBe(true);
    expect(isPsd(Uint8Array.from(ascii('PNG')))).toBe(false);
    expect(() => parsePsd(Uint8Array.from(ascii('not a psd')))).toThrow(/8BPS/);
  });

  it('parses the header, resolution, layers, text, solid colour, groups and pixels', () => {
    const doc = parsePsd(makePsd());
    expect(doc.width).toBe(2);
    expect(doc.height).toBe(2);
    expect(doc.depth).toBe(8);
    expect(doc.mode).toBe('rgb');
    expect(doc.resolution).toEqual({ dpiX: 300, dpiY: 300 });
    expect(doc.layers.map((layer) => layer.name)).toEqual(['Bounding', 'Red', 'Title', 'Folder', 'BG', 'Hidden']);
    const red = doc.layers[1]!;
    expect(red.kind).toBe('pixel');
    expect(red.pixels?.width).toBe(2);
    expect(red.pixels?.height).toBe(2);
    expect([...(red.pixels?.rgba ?? [])]).toEqual([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 128, 255, 0, 0, 0]);
    const title = doc.layers[2]!;
    expect(title.kind).toBe('text');
    expect(title.text?.value).toBe('Hello PSD');
    const folder = doc.layers[3]!;
    expect(folder.isGroup).toBe(true);
    expect(folder.groupOpen).toBe(true);
    const bg = doc.layers[4]!;
    expect(bg.kind).toBe('solid');
    expect(bg.solidColor).toBe('#FF8040');
    const hidden = doc.layers[5]!;
    expect(hidden.visible).toBe(false);
    expect(hidden.opacity).toBeCloseTo(128 / 255, 4);
    expect(hidden.blend).toBe('multiply');
    expect(doc.composite?.rgba.length).toBe(16);
    expect([...(doc.composite?.rgba ?? [])].slice(0, 4)).toEqual([255, 0, 0, 255]);
  });

  it('imports layers with group paths and normalised bounds', () => {
    const imported = importPsd(makePsd());
    expect(imported.width).toBe(2);
    expect(imported.height).toBe(2);
    expect(imported.layers.map((layer) => layer.name)).toEqual(['Red', 'Title', 'BG', 'Hidden']);
    const red = imported.layers[0]!;
    expect(red.groupPath).toEqual(['Folder']);
    expect(red.kind).toBe('pixel');
    expect(red.x).toBe(0);
    expect(red.width).toBe(1);
    expect(red.pixels?.rgba.length).toBe(16);
    const title = imported.layers[1]!;
    expect(title.kind).toBe('text');
    expect(title.text?.value).toBe('Hello PSD');
    expect(title.groupPath).toEqual(['Folder']);
    const bg = imported.layers[2]!;
    expect(bg.kind).toBe('solid');
    expect(bg.solidColor).toBe('#FF8040');
    expect(bg.groupPath).toEqual([]);
    const hidden = imported.layers[3]!;
    expect(hidden.visible).toBe(false);
    expect(hidden.blend).toBe('multiply');
  });

  it('encodes RGBA pixels as a PNG', () => {
    const png = encodePng(2, 1, Uint8Array.from([255, 0, 0, 255, 0, 255, 0, 128]));
    expect([...png.slice(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(String.fromCharCode(...png.slice(12, 16))).toBe('IHDR');
    expect(String.fromCharCode(...png.slice(png.length - 8, png.length - 4))).toBe('IEND');
    expect(() => encodePng(2, 2, new Uint8Array(4))).toThrow(/expected/);
  });
});
