import { inflateSync } from 'node:zlib';
import type { Blend } from '@xuemint/schema';

/* ------------------------------------------------------------------ Photoshop PSD / PSB import (BM4) */

export type PsdBounds = { top: number; left: number; bottom: number; right: number };

export type PsdText = { value: string; fontSize?: number; color?: string; fontName?: string };

export type PsdLayerKind = 'pixel' | 'solid' | 'text' | 'group' | 'adjustment' | 'empty';

export type PsdLayer = {
  name: string;
  bounds: PsdBounds;
  opacity: number;
  blend: Blend;
  blendKey: string;
  visible: boolean;
  clipping: boolean;
  isGroup: boolean;
  groupOpen: boolean;
  kind: PsdLayerKind;
  text?: PsdText;
  solidColor?: string;
  mask?: PsdBounds & { defaultColor: number; disabled: boolean };
  effects: string[];
  pixels?: { width: number; height: number; rgba: Uint8Array };
};

export type PsdDocument = {
  width: number;
  height: number;
  depth: number;
  mode: string;
  channels: number;
  layers: PsdLayer[];
  composite?: { width: number; height: number; rgba: Uint8Array };
  resolution?: { dpiX: number; dpiY: number };
  warnings: string[];
};

export type PsdImportLayer = {
  name: string;
  kind: PsdLayerKind;
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: number;
  blend: Blend;
  visible: boolean;
  groupPath: string[];
  text?: PsdText;
  solidColor?: string;
  pixels?: { width: number; height: number; rgba: Uint8Array };
};

export type PsdImport = {
  width: number;
  height: number;
  depth: number;
  mode: string;
  layers: PsdImportLayer[];
  skipped: string[];
};

class Reader {
  readonly bytes: Uint8Array;
  readonly view: DataView;
  pos: number;

  constructor(bytes: Uint8Array, pos = 0) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.pos = pos;
  }

  get remaining(): number {
    return this.bytes.length - this.pos;
  }

  need(count: number): void {
    if (count < 0 || this.pos + count > this.bytes.length) throw new Error('PSD: unexpected end of file');
  }

  u8(): number {
    this.need(1);
    return this.bytes[this.pos++]!;
  }

  u16(): number {
    this.need(2);
    const value = this.view.getUint16(this.pos);
    this.pos += 2;
    return value;
  }

  i16(): number {
    this.need(2);
    const value = this.view.getInt16(this.pos);
    this.pos += 2;
    return value;
  }

  u32(): number {
    this.need(4);
    const value = this.view.getUint32(this.pos);
    this.pos += 4;
    return value;
  }

  i32(): number {
    this.need(4);
    const value = this.view.getInt32(this.pos);
    this.pos += 4;
    return value;
  }

  u64(): number {
    this.need(8);
    const value = Number(this.view.getBigUint64(this.pos));
    this.pos += 8;
    return value;
  }

  f64(): number {
    this.need(8);
    const value = this.view.getFloat64(this.pos);
    this.pos += 8;
    return value;
  }

  skip(count: number): void {
    this.need(count);
    this.pos += count;
  }

  take(count: number): Uint8Array {
    this.need(count);
    const out = this.bytes.subarray(this.pos, this.pos + count);
    this.pos += count;
    return out;
  }

  ascii(count: number): string {
    const raw = this.take(count);
    let out = '';
    for (let i = 0; i < raw.length; i += 1) out += String.fromCharCode(raw[i]!);
    return out;
  }

  sub(count: number): Reader {
    return new Reader(this.take(count));
  }
}

const BLEND_KEYS: Record<string, Blend> = {
  norm: 'normal',
  diss: 'normal',
  pass: 'normal',
  dark: 'darken',
  mul: 'multiply',
  idiv: 'divide',
  lbrn: 'darken',
  dkCl: 'darken',
  lite: 'lighten',
  scrn: 'screen',
  div: 'divide',
  lddg: 'dodge',
  sLit: 'softlight',
  hLit: 'hardlight',
  vLit: 'vividlight',
  lLit: 'linearlight',
  pLit: 'pinlight',
  hMix: 'hardlight',
  diff: 'difference',
  smud: 'exclusion',
  fsub: 'subtract',
  fdiv: 'divide',
  over: 'overlay',
  excl: 'exclusion',
  ld: 'dodge',
  'dk ': 'darken',
  'lt ': 'lighten',
  'md ': 'grainmerge',
  'lg ': 'lighten',
  'sm ': 'softlight',
  'hm ': 'hardlight',
  'vl ': 'vividlight',
  'll ': 'linearlight',
  'pl ': 'pinlight',
  'hmx': 'hardlight',
  'fst': 'normal',
};

function blendFromKey(key: string): Blend {
  return BLEND_KEYS[key.trim().toLowerCase()] ?? BLEND_KEYS[key] ?? 'normal';
}

function hex(r: number, g: number, b: number): string {
  const to = (v: number) => Math.min(255, Math.max(0, Math.round(v))).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`.toUpperCase();
}

function decodeUtf16Be(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    out += String.fromCharCode((bytes[i]! << 8) | bytes[i + 1]!);
  }
  return out;
}

function readPascalPadded(r: Reader, pad: number): string {
  const length = r.u8();
  const raw = r.take(length);
  const total = length + 1;
  const padding = (pad - (total % pad)) % pad;
  r.skip(padding);
  let out = '';
  for (let i = 0; i < raw.length; i += 1) out += String.fromCharCode(raw[i]!);
  return out;
}

/* ------------------------------------------------------------------ descriptors */

type DescriptorValue = string | number | boolean | Uint8Array | DescriptorValue[] | { [key: string]: DescriptorValue };

function readDescriptorString(r: Reader): string {
  const length = r.u32();
  const raw = r.take(length);
  const padding = (4 - (length % 4)) % 4;
  r.skip(padding);
  let out = '';
  for (let i = 0; i < raw.length; i += 1) out += String.fromCharCode(raw[i]!);
  return out;
}

function readDescriptorValue(r: Reader, type: string): DescriptorValue {
  if (type === 'TEXT') {
    const count = r.u32();
    const raw = r.take(count * 2);
    return decodeUtf16Be(raw).replace(/\u0000+$/, '');
  }
  if (type === 'doub') return r.f64();
  if (type === 'long') return r.i32();
  if (type === 'bool') return r.u8() !== 0;
  if (type === 'enum') {
    const enumType = readDescriptorString(r);
    const enumValue = readDescriptorString(r);
    return `${enumType}:${enumValue}`;
  }
  if (type === 'UntF') {
    const unit = r.ascii(4);
    const value = r.f64();
    return `${unit}:${value}`;
  }
  if (type === 'Objc' || type === 'GlbO') return readDescriptor(r);
  if (type === 'VlLs') {
    const count = r.u32();
    const list: DescriptorValue[] = [];
    for (let i = 0; i < count; i += 1) {
      const itemType = r.ascii(4);
      list.push(readDescriptorValue(r, itemType));
    }
    return list;
  }
  if (type === 'tdta' || type === 'alis') {
    const length = r.u32();
    return r.take(length);
  }
  if (type === 'Pth ') {
    const length = r.u32();
    r.skip(length);
    return new Uint8Array(0);
  }
  if (type === 'comp') {
    r.skip(8);
    return 0;
  }
  if (type === 'ObAr') {
    const length = r.u32();
    r.skip(length);
    return new Uint8Array(0);
  }
  throw new Error(`PSD: unsupported descriptor type ${type}`);
}

function readDescriptor(r: Reader): { [key: string]: DescriptorValue } {
  const classId = readDescriptorString(r);
  const count = r.u32();
  const out: { [key: string]: DescriptorValue } = { __class: classId };
  for (let i = 0; i < count; i += 1) {
    const key = readDescriptorString(r);
    const type = r.ascii(4);
    out[key] = readDescriptorValue(r, type);
  }
  return out;
}

function descriptorText(descriptor: { [key: string]: DescriptorValue }): PsdText | null {
  const raw = descriptor['Txt '];
  if (typeof raw !== 'string') return null;
  const value = raw.replace(/\r$/g, '').replace(/\u0000/g, '');
  const text: PsdText = { value };
  const engine = descriptor['EngineData'];
  if (engine instanceof Uint8Array) {
    const source = Buffer.from(engine).toString('latin1');
    const size = /\/FontSize\s+([0-9.]+)/.exec(source);
    if (size !== null) text.fontSize = Number(size[1]);
    const font = /\/Font\s+(\d+)/.exec(source);
    if (font !== null) {
      const index = Number(font[1]);
      const names = [...source.matchAll(/\/Name\s*\(([^)]*)\)/g)].map((match) => match[1]!);
      if (names[index] !== undefined) text.fontName = names[index];
    }
    const fill = /\/FillColor\s*\/Values\s*\[\s*([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)\s*\]/.exec(source);
    if (fill !== null) text.color = hex(Number(fill[1]) * 255, Number(fill[2]) * 255, Number(fill[3]) * 255);
  }
  return text;
}

function descriptorSolidColor(descriptor: { [key: string]: DescriptorValue }): string | null {
  const color = descriptor['Clr '];
  if (color === null || typeof color !== 'object' || Array.isArray(color) || color instanceof Uint8Array) return null;
  const r = color['Rd  '];
  const g = color['Grn '];
  const b = color['Bl  '];
  if (typeof r !== 'number' || typeof g !== 'number' || typeof b !== 'number') return null;
  return hex(r * 255, g * 255, b * 255);
}

/* ------------------------------------------------------------------ pixel decoding */

function unpackBitsRow(src: Uint8Array, offset: number, out: Uint8Array, outOffset: number, width: number): number {
  let i = offset;
  let o = outOffset;
  const end = outOffset + width;
  while (o < end && i < src.length) {
    const header = (src[i++]! << 24) >> 24;
    if (header >= 0) {
      const count = Math.min(header + 1, end - o);
      for (let k = 0; k < count; k += 1) out[o++] = src[i++]!;
    } else if (header !== -128) {
      const count = Math.min(1 - header, end - o);
      const value = src[i++]!;
      for (let k = 0; k < count; k += 1) out[o++] = value;
    }
  }
  return i;
}

function decodeChannel(data: Uint8Array, width: number, height: number, depth: number, psb: boolean): Uint8Array {
  const r = new Reader(data);
  const compression = r.u16();
  const bytesPerSample = depth === 8 ? 1 : depth === 16 ? 2 : depth === 32 ? 4 : 1;
  const rowBytes = width * bytesPerSample;
  const total = rowBytes * height;
  if (compression === 0) {
    const out = new Uint8Array(total);
    out.set(r.take(Math.min(total, r.remaining)));
    return out;
  }
  if (compression === 1) {
    const counts: number[] = [];
    for (let y = 0; y < height; y += 1) counts.push(psb ? r.u32() : r.u16());
    const out = new Uint8Array(total);
    let offset = r.pos;
    for (let y = 0; y < height; y += 1) {
      const count = counts[y]!;
      const row = r.bytes.subarray(offset, offset + count);
      unpackBitsRow(row, 0, out, y * rowBytes, rowBytes);
      offset += count;
    }
    return out;
  }
  if (compression === 2 || compression === 3) {
    const inflated = new Uint8Array(inflateSync(r.take(r.remaining)));
    if (compression === 2) return inflated.subarray(0, total);
    const out = new Uint8Array(total);
    for (let y = 0; y < height; y += 1) {
      let prev = 0;
      for (let x = 0; x < width; x += 1) {
        const at = y * rowBytes + x * bytesPerSample;
        let value = 0;
        for (let b = 0; b < bytesPerSample; b += 1) value = (value << 8) | (inflated[at + b] ?? 0);
        value = (value + prev) & (bytesPerSample === 1 ? 0xff : bytesPerSample === 2 ? 0xffff : 0xffffffff);
        prev = value;
        for (let b = 0; b < bytesPerSample; b += 1) out[at + b] = (value >>> (8 * (bytesPerSample - 1 - b))) & 0xff;
      }
    }
    return out;
  }
  throw new Error(`PSD: unsupported channel compression ${compression}`);
}

function sampleAt(data: Uint8Array, index: number, depth: number): number {
  if (depth === 8) return data[index] ?? 0;
  if (depth === 16) return ((data[index * 2] ?? 0) << 8) | (data[index * 2 + 1] ?? 0);
  if (depth === 32) {
    const view = new DataView(data.buffer, data.byteOffset + index * 4, 4);
    const value = view.getFloat32(0);
    return Math.min(255, Math.max(0, value * 255));
  }
  return data[index] ?? 0;
}

function to8(value: number, depth: number): number {
  if (depth === 8) return value;
  if (depth === 16) return Math.round(value / 257);
  return Math.round(value);
}

type ChannelMap = Map<number, Uint8Array>;

function channelsToRgba(channels: ChannelMap, width: number, height: number, depth: number, mode: string): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  const count = width * height;
  const get = (id: number, index: number): number => {
    const data = channels.get(id);
    return data === undefined ? 0 : to8(sampleAt(data, index, depth), depth);
  };
  const alphaData = channels.get(-1);
  for (let i = 0; i < count; i += 1) {
    let r = 0;
    let g = 0;
    let b = 0;
    if (mode === 'grayscale' || mode === 'bitmap' || mode === 'duotone') {
      r = g = b = get(0, i);
    } else if (mode === 'cmyk') {
      const c = get(0, i) / 255;
      const m = get(1, i) / 255;
      const y = get(2, i) / 255;
      const k = get(3, i) / 255;
      r = Math.round(255 * (1 - c) * (1 - k));
      g = Math.round(255 * (1 - m) * (1 - k));
      b = Math.round(255 * (1 - y) * (1 - k));
    } else if (mode === 'lab') {
      const l = get(0, i);
      const a = get(1, i) - 128;
      const bb = get(2, i) - 128;
      r = Math.min(255, Math.max(0, Math.round(l + a * 1.4)));
      g = Math.min(255, Math.max(0, Math.round(l - a * 0.4 - bb * 0.4)));
      b = Math.min(255, Math.max(0, Math.round(l + bb * 1.8)));
    } else {
      r = get(0, i);
      g = get(1, i);
      b = get(2, i);
    }
    rgba[i * 4] = r;
    rgba[i * 4 + 1] = g;
    rgba[i * 4 + 2] = b;
    rgba[i * 4 + 3] = alphaData === undefined ? 255 : to8(sampleAt(alphaData, i, depth), depth);
  }
  return rgba;
}

/* ------------------------------------------------------------------ parsing */

const MODE_NAMES: Record<number, string> = {
  0: 'bitmap',
  1: 'grayscale',
  2: 'indexed',
  3: 'rgb',
  4: 'cmyk',
  7: 'multichannel',
  8: 'duotone',
  9: 'lab',
};

const PSB_LONG_KEYS = new Set(['LMsk', 'Lr16', 'Lr32', 'Layr', 'Mt16', 'Mt32', 'Mtrn', 'Alph', 'FMsk', 'lnk2', 'FEid', 'FXid', 'PxSD']);

export function isPsd(bytes: Uint8Array): boolean {
  if (bytes.length < 6) return false;
  const sig = String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!);
  const version = (bytes[4]! << 8) | bytes[5]!;
  return sig === '8BPS' && (version === 1 || version === 2);
}

type LayerRecord = {
  layer: PsdLayer;
  channels: Array<{ id: number; length: number }>;
};

function parseLayerInfo(r: Reader, psb: boolean, depth: number, mode: string, warnings: string[]): LayerRecord[] {
  const countRaw = r.i16();
  const count = Math.abs(countRaw);
  const records: LayerRecord[] = [];
  for (let i = 0; i < count; i += 1) {
    const top = r.i32();
    const left = r.i32();
    const bottom = r.i32();
    const right = r.i32();
    const channelCount = r.u16();
    const channels: Array<{ id: number; length: number }> = [];
    for (let c = 0; c < channelCount; c += 1) {
      const id = r.i16();
      const length = psb ? r.u64() : r.u32();
      channels.push({ id, length });
    }
    const sig = r.ascii(4);
    if (sig !== '8BIM') warnings.push(`layer ${i}: unexpected blend signature ${sig}`);
    const blendKey = r.ascii(4);
    const opacity = r.u8() / 255;
    const clipping = r.u8() !== 0;
    const flags = r.u8();
    r.u8();
    const extraLength = r.u32();
    const extra = r.sub(extraLength);
    let mask: PsdLayer['mask'];
    const maskLength = extra.u32();
    if (maskLength >= 18) {
      const maskReader = extra.sub(maskLength);
      const mTop = maskReader.i32();
      const mLeft = maskReader.i32();
      const mBottom = maskReader.i32();
      const mRight = maskReader.i32();
      const defaultColor = maskReader.u8();
      const maskFlags = maskReader.u8();
      mask = { top: mTop, left: mLeft, bottom: mBottom, right: mRight, defaultColor, disabled: (maskFlags & 2) !== 0 };
    } else if (maskLength > 0) {
      extra.skip(maskLength);
    }
    const rangesLength = extra.u32();
    extra.skip(rangesLength);
    let name = readPascalPadded(extra, 4);
    let isGroup = false;
    let groupOpen = false;
    let kind: PsdLayerKind = 'pixel';
    let text: PsdText | undefined;
    let solidColor: string | undefined;
    const effects: string[] = [];
    while (extra.remaining >= 12) {
      const blockSig = extra.ascii(4);
      if (blockSig !== '8BIM' && blockSig !== '8B64') break;
      const key = extra.ascii(4);
      const length = psb && PSB_LONG_KEYS.has(key) ? extra.u64() : extra.u32();
      const data = extra.sub(length);
      if (key === 'luni') {
        const chars = data.u32();
        const raw = data.take(chars * 2);
        name = decodeUtf16Be(raw).replace(/\u0000+$/, '');
      } else if (key === 'lsct' || key === 'lsdk') {
        const type = data.u32();
        if (type === 1 || type === 2) {
          isGroup = true;
          groupOpen = type === 1;
          kind = 'group';
        } else if (type === 3) {
          isGroup = true;
          groupOpen = false;
          kind = 'group';
        }
      } else if (key === 'TySh') {
        try {
          data.u16();
          data.skip(48);
          data.u32();
          data.u32();
          const descriptor = readDescriptor(data);
          const parsed = descriptorText(descriptor);
          if (parsed !== null) {
            text = parsed;
            kind = 'text';
          }
        } catch (error) {
          warnings.push(`layer ${name}: text descriptor could not be read (${String(error)})`);
        }
      } else if (key === 'SoCo') {
        try {
          data.u32();
          data.u32();
          const descriptor = readDescriptor(data);
          const color = descriptorSolidColor(descriptor);
          if (color !== null) {
            solidColor = color;
            kind = 'solid';
          }
        } catch (error) {
          warnings.push(`layer ${name}: solid colour descriptor could not be read (${String(error)})`);
        }
      } else if (key === 'lfx2' || key === 'lrFX' || key === 'lmfx') {
        effects.push(key);
      } else if (key === 'vmsk' || key === 'vsms') {
        effects.push(key);
      }
      if (length % 2 === 1 && extra.remaining > 0) extra.skip(1);
    }
    const layer: PsdLayer = {
      name,
      bounds: { top, left, bottom, right },
      opacity,
      blend: blendFromKey(blendKey),
      blendKey,
      visible: (flags & 2) === 0,
      clipping,
      isGroup,
      groupOpen,
      kind,
      effects,
    };
    if (text !== undefined) layer.text = text;
    if (solidColor !== undefined) layer.solidColor = solidColor;
    if (mask !== undefined) layer.mask = mask;
    records.push({ layer, channels });
  }
  for (const record of records) {
    const width = Math.max(0, record.layer.bounds.right - record.layer.bounds.left);
    const height = Math.max(0, record.layer.bounds.bottom - record.layer.bounds.top);
    const decoded: ChannelMap = new Map();
    for (const channel of record.channels) {
      const raw = r.take(Math.min(channel.length, r.remaining));
      if (width === 0 || height === 0) continue;
      try {
        decoded.set(channel.id, decodeChannel(raw, width, height, depth, psb));
      } catch (error) {
        warnings.push(`layer ${record.layer.name}: channel ${channel.id} could not be decoded (${String(error)})`);
      }
    }
    if (width > 0 && height > 0 && decoded.size > 0) {
      const hasColor = decoded.has(0) || decoded.has(1) || decoded.has(2);
      if (hasColor) {
        record.layer.pixels = { width, height, rgba: channelsToRgba(decoded, width, height, depth, mode) };
        if (record.layer.kind === 'pixel') record.layer.kind = 'pixel';
      } else if (record.layer.kind === 'pixel') {
        record.layer.kind = 'empty';
      }
    }
  }
  return records;
}

/**
 * Parse a Photoshop PSD or PSB document: header, resolution, layer records (names, bounds,
 * opacity, blend mode, visibility, groups, masks, text layers, solid colour fills, layer
 * effects) and decoded 8-bit RGBA pixels for every pixel layer and the merged composite.
 */
export function parsePsd(bytes: Uint8Array): PsdDocument {
  if (!isPsd(bytes)) throw new Error('PSD: not a Photoshop document (missing 8BPS signature)');
  const r = new Reader(bytes);
  r.ascii(4);
  const version = r.u16();
  const psb = version === 2;
  r.skip(6);
  const channels = r.u16();
  const height = r.u32();
  const width = r.u32();
  const depth = r.u16();
  const modeCode = r.u16();
  const mode = MODE_NAMES[modeCode] ?? `mode${modeCode}`;
  const warnings: string[] = [];
  if (width === 0 || height === 0) throw new Error('PSD: document has no pixels');
  if (![1, 8, 16, 32].includes(depth)) throw new Error(`PSD: unsupported bit depth ${depth}`);

  const colorModeLength = r.u32();
  r.skip(colorModeLength);
  const resourcesLength = r.u32();
  const resources = r.sub(resourcesLength);
  let resolution: PsdDocument['resolution'];
  while (resources.remaining >= 12) {
    const sig = resources.ascii(4);
    if (sig !== '8BIM') break;
    const id = resources.u16();
    readPascalPadded(resources, 2);
    const size = resources.u32();
    const data = resources.sub(size);
    if (id === 0x03ed && size >= 16) {
      const hRes = data.u32() / 65536;
      data.u16();
      data.u16();
      const vRes = data.u32() / 65536;
      resolution = { dpiX: Math.round(hRes), dpiY: Math.round(vRes) };
    }
    if (size % 2 === 1) resources.skip(1);
  }

  const layers: PsdLayer[] = [];
  const layerMaskLength = psb ? r.u64() : r.u32();
  if (layerMaskLength > 0 && r.remaining > 0) {
    const section = r.sub(Math.min(layerMaskLength, r.remaining));
    const layerInfoLength = psb ? section.u64() : section.u32();
    if (layerInfoLength > 0 && section.remaining > 0) {
      const info = section.sub(Math.min(layerInfoLength, section.remaining));
      try {
        for (const record of parseLayerInfo(info, psb, depth, mode, warnings)) layers.push(record.layer);
      } catch (error) {
        warnings.push(`layer section could not be read (${String(error)})`);
      }
    }
    if (section.remaining >= 4) {
      const globalMaskLength = section.u32();
      section.skip(Math.min(globalMaskLength, section.remaining));
    }
    while (section.remaining >= 12) {
      const sig = section.ascii(4);
      if (sig !== '8BIM' && sig !== '8B64') break;
      const key = section.ascii(4);
      const length = psb && PSB_LONG_KEYS.has(key) ? section.u64() : section.u32();
      const data = section.sub(Math.min(length, section.remaining));
      if ((key === 'Lr16' || key === 'Lr32') && layers.length === 0) {
        try {
          for (const record of parseLayerInfo(data, psb, key === 'Lr16' ? 16 : 32, mode, warnings)) layers.push(record.layer);
        } catch (error) {
          warnings.push(`layer section ${key} could not be read (${String(error)})`);
        }
      }
    }
  }

  let composite: PsdDocument['composite'];
  if (r.remaining >= 2) {
    try {
      const compression = r.u16();
      const planeBytes = width * height * (depth === 8 ? 1 : depth === 16 ? 2 : 4);
      const planes: Uint8Array[] = [];
      if (compression === 0) {
        for (let c = 0; c < channels; c += 1) planes.push(r.take(Math.min(planeBytes, r.remaining)));
      } else if (compression === 1) {
        const counts: number[] = [];
        for (let c = 0; c < channels; c += 1) {
          for (let y = 0; y < height; y += 1) counts.push(psb ? r.u32() : r.u16());
        }
        let offset = r.pos;
        for (let c = 0; c < channels; c += 1) {
          const plane = new Uint8Array(planeBytes);
          const rowBytes = width * (depth === 8 ? 1 : depth === 16 ? 2 : 4);
          for (let y = 0; y < height; y += 1) {
            const count = counts[c * height + y]!;
            unpackBitsRow(r.bytes.subarray(offset, offset + count), 0, plane, y * rowBytes, rowBytes);
            offset += count;
          }
          planes.push(plane);
        }
      } else if (compression === 2 || compression === 3) {
        const inflated = new Uint8Array(inflateSync(r.take(r.remaining)));
        for (let c = 0; c < channels; c += 1) planes.push(inflated.subarray(c * planeBytes, (c + 1) * planeBytes));
      }
      if (planes.length >= Math.min(channels, 3)) {
        const map: ChannelMap = new Map();
        for (let c = 0; c < planes.length; c += 1) map.set(c, planes[c]!);
        if (channels >= 4 && planes[3] !== undefined) map.set(-1, planes[3]!);
        composite = { width, height, rgba: channelsToRgba(map, width, height, depth, mode) };
      }
    } catch (error) {
      warnings.push(`merged image could not be decoded (${String(error)})`);
    }
  }

  return { width, height, depth, mode, channels, layers, ...(composite === undefined ? {} : { composite }), ...(resolution === undefined ? {} : { resolution }), warnings };
}

/**
 * Import a PSD/PSB document as editable layers: pixel layers carry decoded RGBA, text layers
 * carry their string and style, solid colour layers their colour, and groups keep their nesting
 * in `groupPath`. Bounds are normalised to canvas fractions.
 */
export function importPsd(bytes: Uint8Array): PsdImport {
  const doc = parsePsd(bytes);
  const skipped: string[] = [];
  type Frame = { name: string; entries: Array<PsdImportLayer | Frame> };
  const root: Frame = { name: '', entries: [] };
  const stack: Frame[] = [root];
  for (const layer of doc.layers) {
    if (layer.isGroup) {
      if (!layer.groupOpen) {
        stack.push({ name: '', entries: [] });
      } else {
        const frame = stack.length > 1 ? stack.pop()! : { name: '', entries: [] };
        frame.name = layer.name;
        stack[stack.length - 1]!.entries.push(frame);
      }
      continue;
    }
    const kind = layer.kind;
    if (kind === 'adjustment' || (kind === 'pixel' && layer.pixels === undefined)) {
      skipped.push(layer.name);
      continue;
    }
    const entry: PsdImportLayer = {
      name: layer.name,
      kind,
      x: layer.bounds.left / doc.width,
      y: layer.bounds.top / doc.height,
      width: (layer.bounds.right - layer.bounds.left) / doc.width,
      height: (layer.bounds.bottom - layer.bounds.top) / doc.height,
      opacity: layer.opacity,
      blend: layer.blend,
      visible: layer.visible,
      groupPath: [],
    };
    if (layer.text !== undefined) entry.text = layer.text;
    if (layer.solidColor !== undefined) entry.solidColor = layer.solidColor;
    if (layer.pixels !== undefined) entry.pixels = layer.pixels;
    stack[stack.length - 1]!.entries.push(entry);
  }
  while (stack.length > 1) {
    const frame = stack.pop()!;
    stack[stack.length - 1]!.entries.push(frame);
  }
  const layers: PsdImportLayer[] = [];
  const flatten = (frame: Frame, path: string[]): void => {
    for (const item of frame.entries) {
      if ('entries' in item) {
        flatten(item, item.name === '' ? path : [...path, item.name]);
      } else {
        item.groupPath = [...path];
        layers.push(item);
      }
    }
  };
  flatten(root, []);
  return { width: doc.width, height: doc.height, depth: doc.depth, mode: doc.mode, layers, skipped };
}
