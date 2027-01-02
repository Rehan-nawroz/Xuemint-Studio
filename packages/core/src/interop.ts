import { readFileSync } from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import {
  SHAPE_MAX_ITEMS,
  SHAPE_MAX_KEYS,
  SHAPE_MAX_NODES,
  evaluateKeyframes,
  isNeutralAdvancedGrade,
  isNeutralEffects,
  isNeutralMasks,
  resolveTextStyle,
  type Clip,
  type Ease,
  type Keyframe,
  type Project,
  type ResolvedTextStyle,
  type ShapeGradient,
  type ShapeItem,
  type ShapeKey,
  type ShapeNode,
  type ShapePoint,
  type ShapeTrim,
  type ShapeTrimKey,
  type Track,
} from '@xuemint/schema';

/* ------------------------------------------------------------------ shared helpers */

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function rgbToHex(r: number, g: number, b: number): string {
  const to = (v: number) => clamp(Math.round(v <= 1 ? v * 255 : v), 0, 255).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`.toUpperCase();
}

const NAMED_COLORS: Record<string, string> = {
  black: '#000000',
  white: '#FFFFFF',
  red: '#FF0000',
  green: '#008000',
  blue: '#0000FF',
  yellow: '#FFFF00',
  cyan: '#00FFFF',
  magenta: '#FF00FF',
  orange: '#FFA500',
  purple: '#800080',
  gray: '#808080',
  grey: '#808080',
  none: 'none',
  transparent: 'none',
};

function cssColor(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const value = raw.trim().toLowerCase();
  if (value === '' || value === 'none' || value === 'transparent') return null;
  if (value.startsWith('#')) {
    const hex = value.slice(1);
    if (hex.length === 3) return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`.toUpperCase();
    if (hex.length === 6) return `#${hex.toUpperCase()}`;
    return null;
  }
  const named = NAMED_COLORS[value];
  if (named !== undefined) return named === 'none' ? null : named;
  const rgb = /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/.exec(value);
  if (rgb !== null) return rgbToHex(Number(rgb[1]), Number(rgb[2]), Number(rgb[3]));
  return null;
}

/* ------------------------------------------------------------------ Lottie import */

type LottieProp = { a?: number; k?: unknown };

function lottieValue(prop: unknown, fallback: number): number {
  if (prop === null || typeof prop !== 'object') return fallback;
  const p = prop as LottieProp;
  let k = p.k;
  if (p.a === 1 && Array.isArray(k) && k.length > 0) {
    const first = k[0] as { s?: unknown };
    k = first.s ?? k;
  }
  if (typeof k === 'number') return k;
  if (Array.isArray(k) && typeof k[0] === 'number') return k[0] as number;
  if (Array.isArray(k) && Array.isArray(k[0])) return (k[0] as number[])[0] ?? fallback;
  return fallback;
}

function lottieVec(prop: unknown, fallback: [number, number]): [number, number] {
  if (prop === null || typeof prop !== 'object') return fallback;
  const p = prop as LottieProp;
  let k = p.k;
  if (p.a === 1 && Array.isArray(k) && k.length > 0) {
    const first = k[0] as { s?: unknown };
    k = first.s ?? k;
  }
  if (Array.isArray(k) && typeof k[0] === 'number') return [k[0] as number, (k[1] as number | undefined) ?? (k[0] as number)];
  if (Array.isArray(k) && Array.isArray(k[0])) {
    const inner = k[0] as number[];
    return [inner[0] ?? fallback[0], inner[1] ?? fallback[1]];
  }
  return fallback;
}

function lottieColor(prop: unknown, fallback: [number, number, number]): [number, number, number] {
  if (prop === null || typeof prop !== 'object') return fallback;
  const p = prop as LottieProp;
  let k = p.k;
  if (p.a === 1 && Array.isArray(k) && k.length > 0) {
    const first = k[0] as { s?: unknown };
    k = first.s ?? k;
  }
  if (Array.isArray(k) && typeof k[0] === 'number') {
    return [k[0] as number, (k[1] as number | undefined) ?? 0, (k[2] as number | undefined) ?? 0];
  }
  return fallback;
}

type LottieTransform = { p: [number, number]; s: [number, number]; r: number; o: number; a: [number, number] };

function lottieTransform(raw: unknown): LottieTransform {
  const tr = (raw ?? {}) as Record<string, unknown>;
  return {
    p: lottieVec(tr.p, [0, 0]),
    s: lottieVec(tr.s, [100, 100]),
    r: lottieValue(tr.r, 0),
    o: lottieValue(tr.o, 100),
    a: lottieVec(tr.a, [0, 0]),
  };
}

function applyTransform(x: number, y: number, tr: LottieTransform): [number, number] {
  const sx = tr.s[0] / 100;
  const sy = tr.s[1] / 100;
  let px = (x - tr.a[0]) * sx;
  let py = (y - tr.a[1]) * sy;
  if (tr.r !== 0) {
    const rad = (tr.r * Math.PI) / 180;
    const dx = px;
    const dy = py;
    px = dx * Math.cos(rad) - dy * Math.sin(rad);
    py = dx * Math.sin(rad) + dy * Math.cos(rad);
  }
  return [px + tr.p[0], py + tr.p[1]];
}

/* --- dotLottie archive (ZIP) reading and writing --- */

const ZIP_LOCAL = 0x04034b50;
const ZIP_CENTRAL = 0x02014b50;
const ZIP_EOCD = 0x06054b50;

function zipEntries(bytes: Uint8Array): Array<{ name: string; data: Uint8Array }> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65557); offset -= 1) {
    if (view.getUint32(offset, true) === ZIP_EOCD) {
      eocd = offset;
      break;
    }
  }
  if (eocd < 0) throw new Error('dotLottie archive is not a ZIP file.');
  const count = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  const entries: Array<{ name: string; data: Uint8Array }> = [];
  for (let index = 0; index < count; index += 1) {
    if (offset + 46 > bytes.length || view.getUint32(offset, true) !== ZIP_CENTRAL) break;
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    offset += 46 + nameLength + extraLength + commentLength;
    if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== ZIP_LOCAL) continue;
    const localName = view.getUint16(localOffset + 26, true);
    const localExtra = view.getUint16(localOffset + 28, true);
    const start = localOffset + 30 + localName + localExtra;
    const raw = bytes.subarray(start, start + compressedSize);
    if (method === 0) entries.push({ name, data: raw });
    else if (method === 8) entries.push({ name, data: new Uint8Array(inflateRawSync(raw)) });
  }
  return entries;
}

/**
 * Read a Lottie document from raw bytes: plain JSON, or a `.lottie` dotLottie ZIP archive (stored
 * or deflated entries) holding `animations/<id>.json` (or any JSON other than `manifest.json`).
 */
export function parseLottieBytes(bytes: Uint8Array): unknown {
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const entries = zipEntries(bytes);
    const entry =
      entries.find((item) => item.name.startsWith('animations/') && item.name.endsWith('.json')) ??
      entries.find((item) => item.name.endsWith('.json') && item.name !== 'manifest.json');
    if (entry === undefined) throw new Error('dotLottie archive has no JSON animation.');
    return JSON.parse(new TextDecoder().decode(entry.data)) as unknown;
  }
  return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Package a Lottie document as a dotLottie archive (`manifest.json` + `animations/<id>.json`, stored entries). */
export function packDotLottie(json: Record<string, unknown>, id = 'animation'): Uint8Array {
  const clean = id.replace(/[^A-Za-z0-9_-]/g, '_') || 'animation';
  const encoder = new TextEncoder();
  const files = [
    { name: 'manifest.json', data: encoder.encode(JSON.stringify({ version: '1', generator: 'Xuemint Studio', author: '', animations: [{ id: clean, speed: 1, loop: true }] })) },
    { name: `animations/${clean}.json`, data: encoder.encode(JSON.stringify(json)) },
  ];
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const crc = crc32(file.data);
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, ZIP_LOCAL, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, file.data.length, true);
    lv.setUint32(22, file.data.length, true);
    lv.setUint16(26, name.length, true);
    lv.setUint16(28, 0, true);
    local.set(name, 30);
    localParts.push(local, file.data);
    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, ZIP_CENTRAL, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, file.data.length, true);
    cv.setUint32(24, file.data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    central.set(name, 46);
    centralParts.push(central);
    offset += local.length + file.data.length;
  }
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, ZIP_EOCD, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);
  const parts = [...localParts, ...centralParts, eocd];
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let cursor = 0;
  for (const part of parts) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out;
}

/* --- Lottie easing and keyframes --- */

function firstNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (Array.isArray(value) && typeof value[0] === 'number' && Number.isFinite(value[0])) return value[0] as number;
  return undefined;
}

type LottieKeyframe = { t?: number; s?: unknown; e?: unknown; h?: number; o?: { x?: unknown; y?: unknown }; i?: { x?: unknown; y?: unknown } };

/** Map a Lottie keyframe's outgoing Bezier tangents (`o` out of this key, `i` into the next) to our ease names. */
function lottieEaseOf(key: LottieKeyframe): Ease {
  if (key.h === 1) return 'hold';
  const ox = firstNumber(key.o?.x) ?? 1 / 3;
  const oy = firstNumber(key.o?.y) ?? 1 / 3;
  const ix = firstNumber(key.i?.x) ?? 2 / 3;
  const iy = firstNumber(key.i?.y) ?? 2 / 3;
  const startSlow = oy < ox - 0.05;
  const endSlow = iy > ix + 0.05;
  if (startSlow && endSlow) return 'ease-in-out';
  if (startSlow) return 'ease-in';
  if (endSlow) return 'ease-out';
  return 'linear';
}

export type LottieTextLayer = {
  value: string;
  x: number;
  y: number;
  fontSize: number;
  color: string;
  fontFamily?: string;
  align?: 'left' | 'center' | 'right';
};

export type LottieImport = {
  width: number;
  height: number;
  fps: number;
  duration: number;
  shapes: ShapeItem[];
  texts: LottieTextLayer[];
  skipped: string[];
};

type ShapeGradientRaw = { type: 'linear' | 'radial'; from: [number, number]; to: [number, number]; color2: string };

type ShapeStyle = {
  fill: string;
  fillOpacity: number;
  stroke: string | null;
  strokeOpacity: number;
  strokeWidth: number;
  gradient: ShapeGradientRaw | null;
};

function defaultStyle(): ShapeStyle {
  return { fill: '#FFFFFF', fillOpacity: 1, stroke: null, strokeOpacity: 1, strokeWidth: 0.01, gradient: null };
}

function gradientStops(item: Record<string, unknown>): number[] | null {
  const g = item.g;
  if (g === null || typeof g !== 'object') return null;
  let stops = (g as Record<string, unknown>).k;
  if (stops !== null && typeof stops === 'object' && !Array.isArray(stops)) {
    const prop = stops as LottieProp;
    let k = prop.k;
    if (prop.a === 1 && Array.isArray(k) && k.length > 0) k = (k[0] as { s?: unknown }).s ?? k;
    stops = k;
  }
  if (!Array.isArray(stops)) return null;
  const numbers = stops.filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  return numbers.length >= 8 ? numbers : null;
}

function styleFromItems(items: unknown[], base: ShapeStyle): ShapeStyle {
  const style = { ...base };
  for (const raw of items) {
    if (raw === null || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    if (item.ty === 'fl') {
      const [r, g, b] = lottieColor(item.c, [1, 1, 1]);
      style.fill = rgbToHex(r, g, b);
      style.fillOpacity = clamp(lottieValue(item.o, 100) / 100, 0, 1);
      style.gradient = null;
    } else if (item.ty === 'st') {
      const [r, g, b] = lottieColor(item.c, [1, 1, 1]);
      style.stroke = rgbToHex(r, g, b);
      style.strokeOpacity = clamp(lottieValue(item.o, 100) / 100, 0, 1);
      style.strokeWidth = lottieValue(item.w, 2);
    } else if (item.ty === 'gf') {
      const stops = gradientStops(item);
      if (stops === null) continue;
      const first = [stops[1]!, stops[2]!, stops[3]!] as [number, number, number];
      const last = stops.length - 4;
      style.fill = rgbToHex(first[0], first[1], first[2]);
      style.fillOpacity = clamp(lottieValue(item.o, 100) / 100, 0, 1);
      style.gradient = {
        type: item.t === 2 ? 'radial' : 'linear',
        from: lottieVec(item.s, [0, 0]),
        to: lottieVec(item.e, [100, 0]),
        color2: rgbToHex(stops[last + 1]!, stops[last + 2]!, stops[last + 3]!),
      };
    }
  }
  return style;
}

function shapeGradientOut(style: ShapeStyle, width: number, height: number, tr: LottieTransform): ShapeGradient | null {
  if (style.gradient === null) return null;
  const [fx, fy] = applyTransform(style.gradient.from[0], style.gradient.from[1], tr);
  const [tx, ty] = applyTransform(style.gradient.to[0], style.gradient.to[1], tr);
  return {
    type: style.gradient.type,
    from: { x: round(clamp(fx / width, -2, 3)), y: round(clamp(fy / height, -2, 3)) },
    to: { x: round(clamp(tx / width, -2, 3)), y: round(clamp(ty / height, -2, 3)) },
    color2: style.gradient.color2,
  };
}

function lottieTrim(item: Record<string, unknown>, fps: number): ShapeTrim {
  const fields = [
    { key: 's', name: 'start', min: 0, max: 100 },
    { key: 'e', name: 'end', min: 0, max: 100 },
    { key: 'o', name: 'offset', min: -100, max: 100 },
  ] as const;
  const merged = new Map<number, { start?: number; end?: number; offset?: number; outEase?: Ease }>();
  for (const field of fields) {
    const prop = item[field.key];
    if (prop === null || typeof prop !== 'object') continue;
    const p = prop as LottieProp;
    if (p.a !== 1 || !Array.isArray(p.k)) continue;
    for (const raw of p.k) {
      if (raw === null || typeof raw !== 'object') continue;
      const k = raw as LottieKeyframe;
      const at = round(Math.max(0, (Number(k.t) || 0) / fps), 3);
      const rawValue = k.s ?? k.e;
      const value = typeof rawValue === 'number' ? rawValue : Array.isArray(rawValue) ? Number(rawValue[0]) : NaN;
      const entry = merged.get(at) ?? {};
      if (Number.isFinite(value)) entry[field.name] = round(clamp(value, field.min, field.max), 3);
      entry.outEase ??= lottieEaseOf(k);
      merged.set(at, entry);
    }
  }
  const trim: ShapeTrim = {
    kind: 'trim',
    start: round(clamp(lottieValue(item.s, 0), 0, 100), 3),
    end: round(clamp(lottieValue(item.e, 100), 0, 100), 3),
    offset: round(clamp(lottieValue(item.o, 0), -100, 100), 3),
    keys: [],
  };
  const times = [...merged.keys()].sort((a, b) => a - b);
  let previousOut: Ease = 'linear';
  for (let index = 0; index < times.length && trim.keys.length < SHAPE_MAX_KEYS; index += 1) {
    const at = times[index]!;
    const entry = merged.get(at)!;
    if (trim.keys.length > 0 && trim.keys[trim.keys.length - 1]!.at >= at) continue;
    trim.keys.push({
      at,
      ...(entry.start === undefined ? {} : { start: entry.start }),
      ...(entry.end === undefined ? {} : { end: entry.end }),
      ...(entry.offset === undefined ? {} : { offset: entry.offset }),
      ease: index === 0 ? 'linear' : previousOut,
    });
    previousOut = entry.outEase ?? 'linear';
  }
  return trim;
}

type LottieShapeValue = { v?: number[][]; i?: number[][]; o?: number[][]; c?: boolean };

function lottieShapeValue(raw: unknown): LottieShapeValue | null {
  let value = raw;
  if (Array.isArray(value) && value.length > 0) value = value[0];
  if (value === null || typeof value !== 'object') return null;
  const shape = value as LottieShapeValue;
  if (!Array.isArray(shape.v)) return null;
  return shape;
}

function nodesFromShape(shape: LottieShapeValue, width: number, height: number, tr: LottieTransform): { nodes: ShapeNode[]; closed: boolean } | null {
  const vertices = shape.v ?? [];
  if (vertices.length < 2) return null;
  const nodes: ShapeNode[] = [];
  for (let index = 0; index < Math.min(vertices.length, SHAPE_MAX_NODES); index += 1) {
    const v = vertices[index]!;
    const [tx, ty] = applyTransform(v[0]!, v[1]!, tr);
    const node: ShapeNode = { x: round(tx / width), y: round(ty / height) };
    const out = shape.o?.[index];
    const inn = shape.i?.[index];
    if (out !== undefined && (out[0] !== 0 || out[1] !== 0)) {
      node.out = { x: round(out[0]! / width), y: round(out[1]! / height) };
    }
    if (inn !== undefined && (inn[0] !== 0 || inn[1] !== 0)) {
      node.in = { x: round(inn[0]! / width), y: round(inn[1]! / height) };
    }
    nodes.push(node);
  }
  return { nodes, closed: shape.c !== false };
}

function lottiePath(
  raw: unknown,
  width: number,
  height: number,
  tr: LottieTransform,
  fps: number,
): { nodes: ShapeNode[]; closed: boolean; keys: ShapeKey[] } | null {
  if (raw === null || typeof raw !== 'object') return null;
  const ks = (raw as Record<string, unknown>).ks;
  if (ks === null || typeof ks !== 'object') return null;
  const prop = ks as LottieProp;
  const k = prop.k;
  if (prop.a === 1 && Array.isArray(k) && k.length > 0 && k[0] !== null && typeof k[0] === 'object' && !Array.isArray(k[0])) {
    const frames = k as LottieKeyframe[];
    const baseShape = lottieShapeValue(frames[0]?.s ?? frames[0]?.e);
    const base = baseShape === null ? null : nodesFromShape(baseShape, width, height, tr);
    if (base === null) return null;
    const keys: ShapeKey[] = [];
    let previousOut: Ease = 'linear';
    for (let index = 0; index < frames.length && keys.length < SHAPE_MAX_KEYS; index += 1) {
      const frame = frames[index]!;
      const shape = lottieShapeValue(frame.s ?? frame.e);
      const parsed = shape === null ? null : nodesFromShape(shape, width, height, tr);
      const outEase = lottieEaseOf(frame);
      if (parsed !== null && parsed.nodes.length === base.nodes.length) {
        const at = round(Math.max(0, (Number(frame.t) || 0) / fps), 3);
        if (keys.length === 0 || keys[keys.length - 1]!.at < at) {
          keys.push({ at, nodes: parsed.nodes, ease: index === 0 ? 'linear' : previousOut });
        }
      }
      previousOut = outEase;
    }
    return { ...base, keys };
  }
  let shape = lottieShapeValue(k);
  if (shape === null && Array.isArray(k) && k.length >= 2 && Array.isArray(k[0]) && typeof (k[0] as unknown[])[0] === 'number') {
    shape = { v: k as number[][], c: true };
  }
  const parsed = shape === null ? null : nodesFromShape(shape, width, height, tr);
  return parsed === null ? null : { ...parsed, keys: [] };
}

function lottieShapeItems(
  items: unknown[],
  width: number,
  height: number,
  tr: LottieTransform,
  style: ShapeStyle,
  out: ShapeItem[],
  skipped: string[],
  fps: number,
): void {
  const localStyle = styleFromItems(items, style);
  const trims: ShapeTrim[] = [];
  for (const raw of items) {
    if (raw === null || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    if (item.ty === 'tm') trims.push(lottieTrim(item, fps));
  }
  for (const raw of items) {
    if (out.length >= SHAPE_MAX_ITEMS) {
      skipped.push('shape limit reached');
      return;
    }
    if (raw === null || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const ty = item.ty;
    if (ty === 'gr') {
      const children = Array.isArray(item.it) ? (item.it as unknown[]) : [];
      const trItem = children.find((child) => child !== null && typeof child === 'object' && (child as Record<string, unknown>).ty === 'tr');
      const groupTr = lottieTransform(trItem);
      const dx = (groupTr.p[0] - tr.a[0]) * (tr.s[0] / 100);
      const dy = (groupTr.p[1] - tr.a[1]) * (tr.s[1] / 100);
      const rad = (tr.r * Math.PI) / 180;
      const offsetX = tr.r === 0 ? dx : dx * Math.cos(rad) - dy * Math.sin(rad);
      const offsetY = tr.r === 0 ? dy : dx * Math.sin(rad) + dy * Math.cos(rad);
      const combined: LottieTransform = {
        p: [tr.p[0] + offsetX, tr.p[1] + offsetY],
        s: [(tr.s[0] * groupTr.s[0]) / 100, (tr.s[1] * groupTr.s[1]) / 100],
        r: tr.r + groupTr.r,
        o: (tr.o * groupTr.o) / 100,
        a: groupTr.a,
      };
      lottieShapeItems(children, width, height, combined, localStyle, out, skipped, fps);
      continue;
    }
    if (ty === 'rc' || ty === 'el') {
      const center = lottieVec(item.p, [0, 0]);
      const size = lottieVec(item.s, [0, 0]);
      const [tx, ty2] = applyTransform(center[0], center[1], tr);
      const sx = tr.s[0] / 100;
      const sy = tr.s[1] / 100;
      const w = Math.abs(size[0] * sx) / width;
      const h = Math.abs(size[1] * sy) / height;
      if (w < 0.001 || h < 0.001) continue;
      const roundness = ty === 'rc' ? clamp(lottieValue(item.r, 0) / Math.max(1, Math.min(Math.abs(size[0] * sx), Math.abs(size[1] * sy))), 0, 0.5) : 0;
      out.push({
        kind: ty === 'rc' ? 'rect' : 'ellipse',
        center: { x: round(clamp(tx / width, -1, 2)), y: round(clamp(ty2 / height, -1, 2)) },
        size: { w: round(clamp(w, 0.001, 4)), h: round(clamp(h, 0.001, 4)) },
        roundness: round(roundness),
        closed: true,
        fill: {
          enabled: true,
          color: localStyle.fill,
          opacity: round(localStyle.fillOpacity * clamp(tr.o / 100, 0, 1)),
          gradient: shapeGradientOut(localStyle, width, height, tr),
        },
        stroke: {
          enabled: localStyle.stroke !== null,
          color: localStyle.stroke ?? '#FFFFFF',
          width: round(clamp(localStyle.strokeWidth / Math.min(width, height), 0.0005, 0.5)),
          opacity: round(localStyle.strokeOpacity),
          cap: 'round',
        },
        operators: trims.map((trim) => ({ ...trim, keys: [...trim.keys] })),
        keys: [],
      });
      continue;
    }
    if (ty === 'sh') {
      const path = lottiePath(item, width, height, tr, fps);
      if (path === null) continue;
      out.push({
        kind: 'path',
        nodes: path.nodes,
        closed: path.closed,
        roundness: 0,
        fill: {
          enabled: true,
          color: localStyle.fill,
          opacity: round(localStyle.fillOpacity * clamp(tr.o / 100, 0, 1)),
          gradient: shapeGradientOut(localStyle, width, height, tr),
        },
        stroke: {
          enabled: localStyle.stroke !== null,
          color: localStyle.stroke ?? '#FFFFFF',
          width: round(clamp(localStyle.strokeWidth / Math.min(width, height), 0.0005, 0.5)),
          opacity: round(localStyle.strokeOpacity),
          cap: 'round',
        },
        operators: trims.map((trim) => ({ ...trim, keys: [...trim.keys] })),
        keys: path.keys,
      });
      continue;
    }
    if (ty === 'fl' || ty === 'st' || ty === 'tr' || ty === 'tm' || ty === 'rd' || ty === 'rp' || ty === 'mm' || ty === 'gf') continue;
    skipped.push(`shape item ${String(ty)}`);
  }
}

/**
 * Convert a Lottie animation (`.json` body, or the document inside a `.lottie` archive read with
 * `parseLottieBytes`) into Xuemint shape items and text drafts. Shape layers (rect, ellipse,
 * path, groups, fills, strokes, gradient fills, trim paths, path keyframes) and solid layers
 * become shape items in canvas fractions; text layers become text drafts (with the font family
 * from the document fonts list and alignment when given); image and precomp layers are reported
 * as skipped.
 */
export function importLottie(data: unknown): LottieImport {
  if (data === null || typeof data !== 'object') {
    throw new Error('Lottie data must be a JSON object.');
  }
  const doc = data as Record<string, unknown>;
  const width = Math.max(1, Number(doc.w ?? 512));
  const height = Math.max(1, Number(doc.h ?? 512));
  const fps = Math.max(1, Number(doc.fr ?? 30));
  const ip = Number(doc.ip ?? 0);
  const op = Number(doc.op ?? fps);
  const duration = Math.max(0.01, (op - ip) / fps);
  const layers = Array.isArray(doc.layers) ? (doc.layers as unknown[]) : [];
  const fonts = new Map<string, string>();
  const fontList = (doc.fonts as { list?: unknown } | undefined)?.list;
  if (Array.isArray(fontList)) {
    for (const raw of fontList) {
      if (raw === null || typeof raw !== 'object') continue;
      const font = raw as { fName?: unknown; fFamily?: unknown };
      if (typeof font.fName === 'string' && typeof font.fFamily === 'string') fonts.set(font.fName, font.fFamily);
    }
  }
  const shapes: ShapeItem[] = [];
  const texts: LottieTextLayer[] = [];
  const skipped: string[] = [];
  for (const raw of layers) {
    if (raw === null || typeof raw !== 'object') continue;
    const layer = raw as Record<string, unknown>;
    const ty = layer.ty;
    const name = typeof layer.nm === 'string' ? layer.nm : `layer ${String(ty)}`;
    if (ty === 4) {
      const ks = (layer.ks ?? {}) as Record<string, unknown>;
      const tr = lottieTransform(ks);
      const items = Array.isArray(layer.shapes) ? (layer.shapes as unknown[]) : [];
      lottieShapeItems(items, width, height, tr, defaultStyle(), shapes, skipped, fps);
    } else if (ty === 1) {
      const ks = (layer.ks ?? {}) as Record<string, unknown>;
      const tr = lottieTransform(ks);
      const sw = Number(layer.sw ?? width);
      const sh = Number(layer.sh ?? height);
      const color = cssColor(typeof layer.sc === 'string' ? layer.sc : undefined) ?? '#FFFFFF';
      const [tx, ty2] = applyTransform(tr.p[0], tr.p[1], tr);
      if (shapes.length < SHAPE_MAX_ITEMS) {
        shapes.push({
          kind: 'rect',
          center: { x: round(clamp((tx + sw / 2) / width, -1, 2)), y: round(clamp((ty2 + sh / 2) / height, -1, 2)) },
          size: { w: round(clamp(sw / width, 0.001, 4)), h: round(clamp(sh / height, 0.001, 4)) },
          roundness: 0,
          closed: true,
          fill: { enabled: true, color, opacity: round(clamp(tr.o / 100, 0, 1)), gradient: null },
          stroke: { enabled: false, color: '#FFFFFF', width: 0.01, opacity: 1, cap: 'round' },
          operators: [],
          keys: [],
        });
      }
    } else if (ty === 5) {
      const t = (layer.t ?? {}) as Record<string, unknown>;
      const d = (t.d ?? {}) as Record<string, unknown>;
      const keys = Array.isArray(d.k) ? (d.k as unknown[]) : [];
      const first = (keys[0] ?? {}) as { s?: Record<string, unknown> };
      const s = first.s ?? {};
      const text = typeof s.t === 'string' ? s.t : '';
      if (text === '') {
        skipped.push(`text layer ${name} (no text)`);
        continue;
      }
      const ks = (layer.ks ?? {}) as Record<string, unknown>;
      const pos = lottieVec(ks.p, [width / 2, height / 2]);
      const fc = Array.isArray(s.fc) ? (s.fc as number[]) : [1, 1, 1];
      const fontKey = typeof s.f === 'string' ? s.f : undefined;
      const fontFamily = fontKey === undefined ? undefined : fonts.get(fontKey);
      const j = s.j;
      const align = j === 0 ? 'left' : j === 1 ? 'right' : j === 2 ? 'center' : undefined;
      texts.push({
        value: text,
        x: round(clamp(pos[0] / width, 0, 1)),
        y: round(clamp(pos[1] / height, 0, 1)),
        fontSize: Math.max(8, Math.round(Number(s.s ?? 48))),
        color: rgbToHex(fc[0] ?? 1, fc[1] ?? 1, fc[2] ?? 1),
        ...(fontFamily === undefined ? {} : { fontFamily }),
        ...(align === undefined ? {} : { align }),
      });
    } else {
      skipped.push(`layer ${name} (type ${String(ty)})`);
    }
  }
  return { width, height, fps, duration, shapes, texts, skipped };
}

/* ------------------------------------------------------------------ SVG import */

type SvgContext = { vbX: number; vbY: number; vbW: number; vbH: number };

function svgAttr(tag: string, name: string): string | undefined {
  const match = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`).exec(tag);
  return match === null ? undefined : (match[2] ?? match[3]);
}

function svgNum(tag: string, name: string, fallback = 0): number {
  const raw = svgAttr(tag, name);
  if (raw === undefined) return fallback;
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) ? value : fallback;
}

function svgStyle(tag: string): { fill: string | null; fillOpacity: number; stroke: string | null; strokeOpacity: number; strokeWidth: number } {
  const styleAttr = svgAttr(tag, 'style') ?? '';
  const styleMap = new Map<string, string>();
  for (const part of styleAttr.split(';')) {
    const [key, value] = part.split(':');
    if (key !== undefined && value !== undefined) styleMap.set(key.trim(), value.trim());
  }
  const pick = (name: string) => styleMap.get(name) ?? svgAttr(tag, name);
  const fillRaw = pick('fill');
  const strokeRaw = pick('stroke');
  const fill = fillRaw === undefined ? '#000000' : cssColor(fillRaw);
  const stroke = strokeRaw === undefined ? null : cssColor(strokeRaw);
  const opacity = Number.parseFloat(pick('opacity') ?? '1');
  const fillOpacity = Number.parseFloat(pick('fill-opacity') ?? '1') * (Number.isFinite(opacity) ? opacity : 1);
  const strokeOpacity = Number.parseFloat(pick('stroke-opacity') ?? '1') * (Number.isFinite(opacity) ? opacity : 1);
  const strokeWidth = Number.parseFloat(pick('stroke-width') ?? '1');
  return {
    fill,
    fillOpacity: Number.isFinite(fillOpacity) ? clamp(fillOpacity, 0, 1) : 1,
    stroke,
    strokeOpacity: Number.isFinite(strokeOpacity) ? clamp(strokeOpacity, 0, 1) : 1,
    strokeWidth: Number.isFinite(strokeWidth) ? strokeWidth : 1,
  };
}

function svgPoint(x: number, y: number, ctx: SvgContext): ShapePoint {
  return { x: round(clamp((x - ctx.vbX) / ctx.vbW, -1, 2)), y: round(clamp((y - ctx.vbY) / ctx.vbH, -1, 2)) };
}

function svgShapeBase(tag: string, ctx: SvgContext): Pick<ShapeItem, 'fill' | 'stroke' | 'roundness' | 'closed' | 'operators' | 'keys'> {
  const style = svgStyle(tag);
  return {
    roundness: 0,
    closed: true,
    fill: { enabled: style.fill !== null, color: style.fill ?? '#FFFFFF', opacity: round(style.fillOpacity), gradient: null },
    stroke: {
      enabled: style.stroke !== null,
      color: style.stroke ?? '#FFFFFF',
      width: round(clamp(style.strokeWidth / Math.min(ctx.vbW, ctx.vbH), 0.0005, 0.5)),
      opacity: round(style.strokeOpacity),
      cap: 'round',
    },
    operators: [],
    keys: [],
  };
}

/** Parse an SVG path `d` attribute into our path nodes (first subpath, cubic segments). */
export function parseSvgPath(d: string, ctx: SvgContext): { nodes: ShapeNode[]; closed: boolean } | null {
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) ?? [];
  let index = 0;
  let command = '';
  let cx = 0;
  let cy = 0;
  let startX = 0;
  let startY = 0;
  let lastControl: [number, number] | null = null;
  let lastCommand = '';
  const nodes: ShapeNode[] = [];
  let closed = false;
  const pushNode = (x: number, y: number) => {
    if (nodes.length >= SHAPE_MAX_NODES) return;
    nodes.push({ ...svgPoint(x, y, ctx) });
  };
  const num = (): number => Number.parseFloat(tokens[index++] ?? '0');
  const isCommand = (token: string | undefined) => token !== undefined && /^[a-zA-Z]$/.test(token);
  while (index < tokens.length) {
    if (isCommand(tokens[index])) {
      command = tokens[index]!;
      index += 1;
    } else if (command === '') {
      break;
    }
    const relative = command === command.toLowerCase();
    const upper = command.toUpperCase();
    if (upper === 'Z') {
      closed = true;
      cx = startX;
      cy = startY;
      lastControl = null;
      lastCommand = 'Z';
      continue;
    }
    if (upper === 'M') {
      const x = num() + (relative ? cx : 0);
      const y = num() + (relative ? cy : 0);
      if (nodes.length > 0) break;
      cx = x;
      cy = y;
      startX = x;
      startY = y;
      pushNode(x, y);
      command = relative ? 'l' : 'L';
      lastControl = null;
      lastCommand = 'M';
      continue;
    }
    if (upper === 'L') {
      const x = num() + (relative ? cx : 0);
      const y = num() + (relative ? cy : 0);
      cx = x;
      cy = y;
      pushNode(x, y);
      lastControl = null;
      lastCommand = 'L';
      continue;
    }
    if (upper === 'H') {
      const x = num() + (relative ? cx : 0);
      cx = x;
      pushNode(cx, cy);
      lastControl = null;
      lastCommand = 'H';
      continue;
    }
    if (upper === 'V') {
      const y = num() + (relative ? cy : 0);
      cy = y;
      pushNode(cx, cy);
      lastControl = null;
      lastCommand = 'V';
      continue;
    }
    if (upper === 'C' || upper === 'S') {
      let c1x: number;
      let c1y: number;
      if (upper === 'C') {
        c1x = num() + (relative ? cx : 0);
        c1y = num() + (relative ? cy : 0);
      } else if (lastControl !== null && (lastCommand === 'C' || lastCommand === 'S')) {
        c1x = 2 * cx - lastControl[0];
        c1y = 2 * cy - lastControl[1];
      } else {
        c1x = cx;
        c1y = cy;
      }
      const c2x = num() + (relative ? cx : 0);
      const c2y = num() + (relative ? cy : 0);
      const x = num() + (relative ? cx : 0);
      const y = num() + (relative ? cy : 0);
      const prev = nodes[nodes.length - 1];
      if (prev !== undefined) {
        const out = svgPoint(c1x, c1y, ctx);
        prev.out = { x: round(out.x - prev.x), y: round(out.y - prev.y) };
      }
      pushNode(x, y);
      const node = nodes[nodes.length - 1];
      if (node !== undefined) {
        const inn = svgPoint(c2x, c2y, ctx);
        node.in = { x: round(inn.x - node.x), y: round(inn.y - node.y) };
      }
      lastControl = [c2x, c2y];
      cx = x;
      cy = y;
      lastCommand = upper;
      continue;
    }
    if (upper === 'Q' || upper === 'T') {
      let qx: number;
      let qy: number;
      if (upper === 'Q') {
        qx = num() + (relative ? cx : 0);
        qy = num() + (relative ? cy : 0);
      } else if (lastControl !== null && (lastCommand === 'Q' || lastCommand === 'T')) {
        qx = 2 * cx - lastControl[0];
        qy = 2 * cy - lastControl[1];
      } else {
        qx = cx;
        qy = cy;
      }
      const x = num() + (relative ? cx : 0);
      const y = num() + (relative ? cy : 0);
      const c1x = cx + (2 / 3) * (qx - cx);
      const c1y = cy + (2 / 3) * (qy - cy);
      const c2x = x + (2 / 3) * (qx - x);
      const c2y = y + (2 / 3) * (qy - y);
      const prev = nodes[nodes.length - 1];
      if (prev !== undefined) {
        const out = svgPoint(c1x, c1y, ctx);
        prev.out = { x: round(out.x - prev.x), y: round(out.y - prev.y) };
      }
      pushNode(x, y);
      const node = nodes[nodes.length - 1];
      if (node !== undefined) {
        const inn = svgPoint(c2x, c2y, ctx);
        node.in = { x: round(inn.x - node.x), y: round(inn.y - node.y) };
      }
      lastControl = [qx, qy];
      cx = x;
      cy = y;
      lastCommand = upper;
      continue;
    }
    index += 1;
  }
  if (nodes.length < 2) return null;
  return { nodes, closed };
}

/**
 * Convert the shapes of an SVG document (rect, circle, ellipse, polygon, polyline, path) into
 * Xuemint shape items in canvas fractions of the viewBox. Text, images, gradients and nested
 * transforms are not converted.
 */
export function importSvg(svg: string): { shapes: ShapeItem[]; width: number; height: number; viewBox: [number, number, number, number] } {
  const viewBoxRaw = /viewBox\s*=\s*["']([^"']+)["']/.exec(svg)?.[1];
  const svgTag = /<svg\b[^>]*>/i.exec(svg)?.[0] ?? '';
  const width = svgNum(svgTag, 'width', 0) || 512;
  const height = svgNum(svgTag, 'height', 0) || 512;
  let vb: [number, number, number, number] = [0, 0, width, height];
  if (viewBoxRaw !== undefined) {
    const parts = viewBoxRaw.trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts.every((n) => Number.isFinite(n)) && parts[2]! > 0 && parts[3]! > 0) {
      vb = [parts[0]!, parts[1]!, parts[2]!, parts[3]!];
    }
  }
  const ctx: SvgContext = { vbX: vb[0], vbY: vb[1], vbW: vb[2], vbH: vb[3] };
  const shapes: ShapeItem[] = [];
  const tags = svg.match(/<(rect|circle|ellipse|polygon|polyline|path)\b[^>]*>/gi) ?? [];
  for (const tag of tags) {
    if (shapes.length >= SHAPE_MAX_ITEMS) break;
    const name = /^<(\w+)/.exec(tag)?.[1]?.toLowerCase() ?? '';
    const base = svgShapeBase(tag, ctx);
    if (name === 'rect') {
      const x = svgNum(tag, 'x');
      const y = svgNum(tag, 'y');
      const w = svgNum(tag, 'width');
      const h = svgNum(tag, 'height');
      if (w <= 0 || h <= 0) continue;
      const rx = Math.min(svgNum(tag, 'rx', 0), svgNum(tag, 'ry', svgNum(tag, 'rx', 0)));
      const center = svgPoint(x + w / 2, y + h / 2, ctx);
      shapes.push({
        ...base,
        kind: 'rect',
        center,
        size: { w: round(clamp(w / ctx.vbW, 0.001, 4)), h: round(clamp(h / ctx.vbH, 0.001, 4)) },
        roundness: round(clamp(rx / Math.max(1, Math.min(w, h)), 0, 0.5)),
      });
    } else if (name === 'circle' || name === 'ellipse') {
      const cx = svgNum(tag, 'cx');
      const cy = svgNum(tag, 'cy');
      const rx = name === 'circle' ? svgNum(tag, 'r') : svgNum(tag, 'rx');
      const ry = name === 'circle' ? svgNum(tag, 'r') : svgNum(tag, 'ry');
      if (rx <= 0 || ry <= 0) continue;
      shapes.push({
        ...base,
        kind: 'ellipse',
        center: svgPoint(cx, cy, ctx),
        size: { w: round(clamp((2 * rx) / ctx.vbW, 0.001, 4)), h: round(clamp((2 * ry) / ctx.vbH, 0.001, 4)) },
      });
    } else if (name === 'polygon' || name === 'polyline') {
      const raw = svgAttr(tag, 'points') ?? '';
      const nums = raw.trim().split(/[\s,]+/).map(Number).filter((n) => Number.isFinite(n));
      const points: ShapePoint[] = [];
      for (let i = 0; i + 1 < nums.length && points.length < SHAPE_MAX_NODES; i += 2) {
        points.push(svgPoint(nums[i]!, nums[i + 1]!, ctx));
      }
      if (points.length < 3) continue;
      shapes.push({ ...base, kind: 'polygon', points, closed: name === 'polygon' });
    } else if (name === 'path') {
      const d = svgAttr(tag, 'd') ?? '';
      const parsed = parseSvgPath(d, ctx);
      if (parsed === null) continue;
      shapes.push({ ...base, kind: 'path', nodes: parsed.nodes, closed: parsed.closed });
    }
  }
  return { shapes, width: vb[2], height: vb[3], viewBox: vb };
}

/* ------------------------------------------------------------------ timeline export */

function xmlEscape(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** HH:MM:SS:FF timecode for a time in seconds at a frame rate. */
export function timecode(seconds: number, fps: number): string {
  const totalFrames = Math.max(0, Math.round(seconds * fps));
  const frames = totalFrames % Math.round(fps);
  const totalSeconds = Math.floor(totalFrames / Math.round(fps));
  const secs = totalSeconds % 60;
  const mins = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(hours)}:${pad(mins)}:${pad(secs)}:${pad(frames)}`;
}

function projectDuration(project: Project): number {
  let end = 0;
  for (const track of project.tracks) for (const clip of track.clips) end = Math.max(end, clip.start + clip.duration);
  return end;
}

function assetPath(project: Project, assetId: string | null): string {
  if (assetId === null) return '';
  return project.assets.find((asset) => asset.id === assetId)?.path ?? '';
}

/** FCPXML 1.9 export of the root timeline (video clips in the spine, audio clips on lane -1). */
export function exportFcpxml(project: Project): string {
  const fps = project.fps;
  const frameDuration = `1/${Math.round(fps)}s`;
  const total = projectDuration(project);
  const lines: string[] = [];
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push('<!DOCTYPE fcpxml>');
  lines.push('<fcpxml version="1.9">');
  lines.push('  <resources>');
  lines.push(`    <format id="r1" name="FFVideoFormat${project.width}x${project.height}p${Math.round(fps)}" frameDuration="${frameDuration}" width="${project.width}" height="${project.height}"/>`);
  const assetIds = new Map<string, string>();
  let nextRef = 2;
  for (const asset of project.assets) {
    const ref = `r${nextRef++}`;
    assetIds.set(asset.id, ref);
    const duration = asset.duration ?? total;
    lines.push(
      `    <asset id="${ref}" name="${xmlEscape(asset.path.split('/').pop() ?? asset.id)}" src="file://${xmlEscape(asset.path)}" start="0s" duration="${round(duration, 3)}s" hasVideo="${asset.kind === 'audio' ? 0 : 1}" hasAudio="${asset.kind === 'audio' || asset.hasAudio === true ? 1 : 0}"/>`,
    );
  }
  lines.push('  </resources>');
  lines.push('  <library>');
  lines.push(`    <event name="${xmlEscape(project.name)}">`);
  lines.push(`      <project name="${xmlEscape(project.name)}">`);
  lines.push(`        <sequence format="r1" duration="${round(total, 3)}s" tcStart="0s" tcFormat="NDF">`);
  lines.push('          <spine>');
  const videoClips = project.tracks
    .filter((track) => track.kind === 'video')
    .flatMap((track) => track.clips)
    .sort((a, b) => a.start - b.start);
  let cursor = 0;
  for (const clip of videoClips) {
    if (clip.start > cursor + 1e-6) {
      lines.push(`            <gap offset="${round(cursor, 3)}s" duration="${round(clip.start - cursor, 3)}s"/>`);
    }
    const ref = clip.assetId === null ? null : assetIds.get(clip.assetId);
    const offset = round(clip.start, 3);
    if (ref === null) {
      lines.push(`            <gap offset="${offset}s" duration="${round(clip.duration, 3)}s"/>`);
    } else {
      lines.push(
        `            <asset-clip ref="${ref}" offset="${offset}s" name="${xmlEscape(clip.id)}" start="${round(clip.in, 3)}s" duration="${round(clip.duration, 3)}s"/>`,
      );
    }
    cursor = Math.max(cursor, clip.start + clip.duration);
  }
  for (const track of project.tracks.filter((entry) => entry.kind === 'audio')) {
    for (const clip of track.clips) {
      const ref = clip.assetId === null ? null : assetIds.get(clip.assetId);
      if (ref === null) continue;
      lines.push(
        `            <asset-clip ref="${ref}" lane="-1" offset="${round(clip.start, 3)}s" name="${xmlEscape(clip.id)}" start="${round(clip.in, 3)}s" duration="${round(clip.duration, 3)}s"/>`,
      );
    }
  }
  lines.push('          </spine>');
  lines.push('        </sequence>');
  lines.push('      </project>');
  lines.push('    </event>');
  lines.push('  </library>');
  lines.push('</fcpxml>');
  return `${lines.join('\n')}\n`;
}

/** OpenTimelineIO JSON export of the root timeline (one track per project track). */
export function exportOtio(project: Project): string {
  const fps = project.fps;
  const rational = (seconds: number) => ({ OTIO_SCHEMA: 'RationalTime.1', rate: fps, value: round(seconds * fps, 3) });
  const tracks = project.tracks.map((track) => ({
    OTIO_SCHEMA: 'Track.1',
    name: track.id,
    kind: track.kind === 'audio' ? 'Audio' : 'Video',
    metadata: { xuemint: { kind: track.kind } },
    source_range: null,
    children: track.clips.map((clip) => ({
      OTIO_SCHEMA: 'Clip.1',
      name: clip.id,
      source_range: {
        OTIO_SCHEMA: 'TimeRange.1',
        start_time: rational(clip.in),
        duration: rational(clip.duration),
      },
      media_reference:
        clip.assetId === null
          ? { OTIO_SCHEMA: 'MissingReference.1', metadata: {} }
          : {
              OTIO_SCHEMA: 'ExternalReference.1',
              target_url: assetPath(project, clip.assetId),
              available_range: null,
              metadata: {},
            },
      metadata: {
        xuemint: {
          start: clip.start,
          duration: clip.duration,
          in: clip.in,
          speed: clip.speed,
          volume: clip.volume,
        },
      },
    })),
  }));
  const timeline = {
    OTIO_SCHEMA: 'Timeline.1',
    name: project.name,
    global_start_time: rational(0),
    metadata: { xuemint: { width: project.width, height: project.height, fps } },
    tracks: {
      OTIO_SCHEMA: 'Stack.1',
      name: 'tracks',
      source_range: null,
      metadata: {},
      children: tracks,
    },
  };
  return `${JSON.stringify(timeline, null, 2)}\n`;
}

/** CMX3600 EDL export of the root timeline (video clips as events, audio as B-roll events). */
export function exportEdl(project: Project, options: { title?: string } = {}): string {
  const fps = project.fps;
  const lines: string[] = [];
  lines.push(`TITLE: ${options.title ?? project.name}`);
  lines.push('FCM: NON-DROP FRAME');
  lines.push('');
  let event = 1;
  const pad = (n: number) => String(n).padStart(3, '0');
  for (const track of project.tracks) {
    const kind = track.kind === 'audio' ? 'A' : 'V';
    for (const clip of track.clips) {
      const srcIn = timecode(clip.in, fps);
      const srcOut = timecode(clip.in + clip.duration * clip.speed, fps);
      const recIn = timecode(clip.start, fps);
      const recOut = timecode(clip.start + clip.duration, fps);
      lines.push(`${pad(event)}  AX       ${kind}     C        ${srcIn} ${srcOut} ${recIn} ${recOut}`);
      lines.push(`* FROM CLIP NAME: ${clip.id}${clip.assetId === null ? '' : ` (${assetPath(project, clip.assetId)})`}`);
      event += 1;
    }
  }
  return `${lines.join('\n')}\n`;
}
/* ------------------------------------------------------------------ Lottie export */

export type LottieExportOptions = {
  /** Project directory used to read image assets and embed them as base64 data URIs; without it image clips become hidden null layers with a warning. */
  projectDir?: string;
  /** Include text and caption clips as text layers; default true. */
  includeText?: boolean;
  /** Document name; defaults to the project name. */
  name?: string;
};

export type LottieExport = {
  json: Record<string, unknown>;
  text: string;
  warnings: string[];
  width: number;
  height: number;
  fps: number;
  layers: number;
};

/* Lottie layer/shape blend mode codes (bm): the modes Lottie players implement. */
const LOTTIE_BLEND: Record<string, number> = {
  normal: 0,
  multiply: 1,
  screen: 2,
  overlay: 3,
  darken: 4,
  lighten: 5,
  dodge: 6,
  hardlight: 8,
  softlight: 9,
  difference: 10,
  exclusion: 11,
  add: 16,
};

/* Normalised cubic-bezier tangents for each ease name: o leaves the key, i enters the next one. */
const EASE_TANGENTS: Record<Ease, { o: { x: number; y: number }; i: { x: number; y: number } }> = {
  linear: { o: { x: 0.333, y: 0.333 }, i: { x: 0.667, y: 0.667 } },
  'ease-in': { o: { x: 0.42, y: 0 }, i: { x: 1, y: 1 } },
  'ease-out': { o: { x: 0, y: 0 }, i: { x: 0.58, y: 1 } },
  'ease-in-out': { o: { x: 0.42, y: 0 }, i: { x: 0.58, y: 1 } },
  back: { o: { x: 0.34, y: 1.56 }, i: { x: 0.64, y: 1 } },
  hold: { o: { x: 0.333, y: 0.333 }, i: { x: 0.667, y: 0.667 } },
};

function hexRgb(hex: string): [number, number, number] {
  const match = /^#([0-9a-fA-F]{6})$/.exec(hex);
  if (match === null) return [1, 1, 1];
  const value = parseInt(match[1]!, 16);
  return [round(((value >> 16) & 255) / 255, 4), round(((value >> 8) & 255) / 255, 4), round((value & 255) / 255, 4)];
}

function lottieFillColor(hex: string): number[] {
  const [r, g, b] = hexRgb(hex);
  return [round(r, 4), round(g, 4), round(b, 4), 1];
}

function lottieKeyedEase(frame: Record<string, unknown>, ease: Ease, dims: number): void {
  if (ease === 'hold') {
    frame.h = 1;
    return;
  }
  const tangent = EASE_TANGENTS[ease];
  frame.o = { x: Array.from({ length: dims }, () => tangent.o.x), y: Array.from({ length: dims }, () => tangent.o.y) };
  frame.i = { x: Array.from({ length: dims }, () => tangent.i.x), y: Array.from({ length: dims }, () => tangent.i.y) };
}

function scalarProp(
  keys: readonly Keyframe[] | undefined,
  fps: number,
  convert: (value: number) => number,
  fallback: number,
  dims = 1,
): Record<string, unknown> {
  if (keys === undefined || keys.length === 0) {
    const value = round(convert(fallback), 4);
    return { a: 0, k: dims === 1 ? value : Array.from({ length: dims }, () => value) };
  }
  return {
    a: 1,
    k: keys.map((key, index) => {
      const next = keys[index + 1];
      const value = round(convert(key.value), 4);
      const frame: Record<string, unknown> = { t: round(key.at * fps, 3), s: Array.from({ length: dims }, () => value) };
      if (next !== undefined) lottieKeyedEase(frame, next.ease, dims);
      return frame;
    }),
  };
}

function positionProp(
  clip: Clip,
  width: number,
  height: number,
  fps: number,
  baseX: number,
  baseY: number,
  offsetY = 0,
): Record<string, unknown> {
  const xKeys = clip.keyframes.x;
  const yKeys = clip.keyframes.y;
  const xAnimated = xKeys !== undefined && xKeys.length > 0;
  const yAnimated = yKeys !== undefined && yKeys.length > 0;
  if (!xAnimated && !yAnimated) {
    return { a: 0, k: [round(baseX * width, 3), round(baseY * height + offsetY, 3)] };
  }
  const times = [...new Set([...(xKeys ?? []).map((key) => key.at), ...(yKeys ?? []).map((key) => key.at)])].sort((a, b) => a - b);
  return {
    a: 1,
    k: times.map((at, index) => {
      const x = evaluateKeyframes(xKeys, baseX, at) * width;
      const y = evaluateKeyframes(yKeys, baseY, at) * height + offsetY;
      const frame: Record<string, unknown> = { t: round(at * fps, 3), s: [round(x, 3), round(y, 3)] };
      const next = times[index + 1];
      if (next !== undefined) {
        const nextKey =
          (xKeys ?? []).find((key) => Math.abs(key.at - next) < 1e-6) ?? (yKeys ?? []).find((key) => Math.abs(key.at - next) < 1e-6);
        lottieKeyedEase(frame, nextKey?.ease ?? 'linear', 2);
      }
      return frame;
    }),
  };
}

function layerTransform(
  anchor: [number, number],
  position: Record<string, unknown>,
  scale: Record<string, unknown>,
  rotation: Record<string, unknown>,
  opacity: Record<string, unknown>,
): Record<string, unknown> {
  return {
    a: { a: 0, k: [round(anchor[0], 3), round(anchor[1], 3)] },
    p: position,
    s: scale,
    r: rotation,
    o: opacity,
  };
}

function shapePathValue(nodes: readonly ShapeNode[], closed: boolean, width: number, height: number): Record<string, unknown> {
  return {
    c: closed,
    v: nodes.map((node) => [round(node.x * width, 3), round(node.y * height, 3)]),
    i: nodes.map((node) => [round((node.in?.x ?? 0) * width, 3), round((node.in?.y ?? 0) * height, 3)]),
    o: nodes.map((node) => [round((node.out?.x ?? 0) * width, 3), round((node.out?.y ?? 0) * height, 3)]),
  };
}

function shapeKeysProp(item: ShapeItem, width: number, height: number, fps: number): Record<string, unknown> | null {
  if (item.keys.length === 0) return null;
  return {
    a: 1,
    k: item.keys.map((key, index) => {
      const next = item.keys[index + 1];
      const frame: Record<string, unknown> = { t: round(key.at * fps, 3), s: [shapePathValue(key.nodes, item.closed, width, height)] };
      if (next !== undefined) {
        frame.e = [shapePathValue(next.nodes, item.closed, width, height)];
        lottieKeyedEase(frame, next.ease, 1);
      }
      return frame;
    }),
  };
}

function trimProp(base: number, keys: readonly ShapeTrimKey[], pick: (key: ShapeTrimKey) => number | undefined, fps: number): Record<string, unknown> {
  if (keys.length === 0) return { a: 0, k: round(base, 3) };
  let current = base;
  return {
    a: 1,
    k: keys.map((key, index) => {
      current = pick(key) ?? current;
      const next = keys[index + 1];
      const frame: Record<string, unknown> = { t: round(key.at * fps, 3), s: [round(current, 3)] };
      if (next !== undefined) lottieKeyedEase(frame, next.ease, 1);
      return frame;
    }),
  };
}

function lottieShapeGroup(item: ShapeItem, width: number, height: number, fps: number, warn: (message: string) => void): Record<string, unknown> {
  const items: Record<string, unknown>[] = [];
  if (item.kind === 'rect' || item.kind === 'ellipse') {
    const center = item.center ?? { x: 0.5, y: 0.5 };
    const size = item.size ?? { w: 0.1, h: 0.1 };
    const w = size.w * width;
    const h = size.h * height;
    if (item.kind === 'rect') {
      items.push({
        ty: 'rc',
        d: 1,
        nm: 'Rectangle',
        p: { a: 0, k: [round(center.x * width, 3), round(center.y * height, 3)] },
        s: { a: 0, k: [round(w, 3), round(h, 3)] },
        r: { a: 0, k: round(item.roundness * Math.min(Math.abs(w), Math.abs(h)), 3) },
      });
    } else {
      items.push({
        ty: 'el',
        d: 1,
        nm: 'Ellipse',
        p: { a: 0, k: [round(center.x * width, 3), round(center.y * height, 3)] },
        s: { a: 0, k: [round(w, 3), round(h, 3)] },
      });
    }
  } else {
    const nodes: ShapeNode[] =
      item.kind === 'polygon' ? (item.points ?? []).map((point) => ({ x: point.x, y: point.y })) : (item.nodes ?? []);
    const animated = shapeKeysProp(item, width, height, fps);
    items.push({
      ty: 'sh',
      d: 1,
      nm: 'Path',
      ks: animated ?? { a: 0, k: shapePathValue(nodes, item.closed, width, height) },
    });
  }
  for (const operator of item.operators) {
    if (operator.kind === 'trim') {
      items.push({
        ty: 'tm',
        nm: 'Trim Paths',
        s: trimProp(operator.start, operator.keys, (key) => key.start, fps),
        e: trimProp(operator.end, operator.keys, (key) => key.end, fps),
        o: trimProp(operator.offset, operator.keys, (key) => key.offset, fps),
        m: 1,
      });
    } else if (operator.kind === 'repeater') {
      items.push({
        ty: 'rp',
        nm: 'Repeater',
        c: { a: 0, k: operator.copies },
        o: { a: 0, k: 0 },
        m: 1,
        tr: {
          ty: 'tr',
          p: { a: 0, k: [round(operator.offsetX * width, 3), round(operator.offsetY * height, 3)] },
          a: { a: 0, k: [0, 0] },
          s: { a: 0, k: [round(operator.scale * 100, 3), round(operator.scale * 100, 3)] },
          r: { a: 0, k: round(operator.rotation, 3) },
          o: { a: 0, k: round(operator.opacity * 100, 3) },
        },
      });
    } else {
      warn(`shape ${item.id ?? item.kind}: ${operator.kind} operator is not part of Lottie (skipped)`);
    }
  }
  if (item.fill.enabled) {
    const opacity = { a: 0, k: round(item.fill.opacity * 100, 3) };
    if (item.fill.gradient !== null) {
      const gradient = item.fill.gradient;
      const [r1, g1, b1] = hexRgb(item.fill.color);
      const [r2, g2, b2] = hexRgb(gradient.color2);
      items.push({
        ty: 'gf',
        nm: 'Gradient Fill',
        t: gradient.type === 'radial' ? 2 : 1,
        s: { a: 0, k: [round(gradient.from.x * width, 3), round(gradient.from.y * height, 3)] },
        e: { a: 0, k: [round(gradient.to.x * width, 3), round(gradient.to.y * height, 3)] },
        g: {
          p: 2,
          k: { a: 0, k: [0, round(r1, 4), round(g1, 4), round(b1, 4), 1, round(r2, 4), round(g2, 4), round(b2, 4)] },
        },
        o: opacity,
      });
    } else {
      items.push({ ty: 'fl', nm: 'Fill', c: { a: 0, k: lottieFillColor(item.fill.color) }, o: opacity, r: 1 });
    }
  }
  if (item.stroke.enabled) {
    items.push({
      ty: 'st',
      nm: 'Stroke',
      c: { a: 0, k: lottieFillColor(item.stroke.color) },
      o: { a: 0, k: round(item.stroke.opacity * 100, 3) },
      w: { a: 0, k: round(item.stroke.width * Math.min(width, height), 3) },
      lc: item.stroke.cap === 'butt' ? 1 : item.stroke.cap === 'square' ? 3 : 2,
      lj: 2,
      ml: 4,
    });
  }
  items.push({
    ty: 'tr',
    nm: 'Transform',
    p: { a: 0, k: [0, 0] },
    a: { a: 0, k: [0, 0] },
    s: { a: 0, k: [100, 100] },
    r: { a: 0, k: 0 },
    o: { a: 0, k: 100 },
    sk: { a: 0, k: 0 },
    sa: { a: 0, k: 0 },
  });
  return { ty: 'gr', nm: item.id ?? item.kind, it: items };
}

function imageMimeOf(bytes: Uint8Array): string | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'image/gif';
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

function clipLabel(project: Project, clip: Clip): string {
  if (clip.text !== null) {
    const value = clip.text.value.trim().replace(/\s+/g, ' ');
    return value === '' ? clip.id : value.slice(0, 32);
  }
  if (clip.shape !== null) return clip.shape.shapes[0]?.id ?? 'Shape';
  const asset = project.assets.find((candidate) => candidate.id === clip.assetId);
  return asset === undefined ? clip.id : basename(asset.path);
}

function textAnchor(style: ResolvedTextStyle, clip: Clip, width: number, height: number): { x: number; y: number } {
  const align = clip.text?.align ?? 'center';
  const x = style.x ?? (align === 'left' ? style.margin / width : align === 'right' ? 1 - style.margin / width : 0.5);
  if (style.y !== null) return { x, y: style.y };
  const offset = (style.margin + style.fontSize * 0.6) / height;
  if (style.position === 'top') return { x, y: clamp(offset, 0, 1) };
  if (style.position === 'center') return { x, y: 0.5 };
  return { x, y: clamp(1 - offset, 0, 1) };
}

function exportLottieLayer(
  project: Project,
  track: Track,
  clip: Clip,
  ind: number,
  width: number,
  height: number,
  fps: number,
  options: LottieExportOptions,
  assets: Map<string, Record<string, unknown>>,
  fonts: Map<string, { fName: string; fFamily: string; fStyle: string }>,
  warn: (message: string) => void,
): Record<string, unknown> | null {
  const label = clipLabel(project, clip);
  const asset = clip.assetId === null ? undefined : project.assets.find((candidate) => candidate.id === clip.assetId);
  if (asset?.kind === 'audio' || (track.kind === 'audio' && clip.shape === null && clip.text === null)) return null;
  const ip = round(clip.start * fps, 3);
  const op = round((clip.start + clip.duration) * fps, 3);
  const base: Record<string, unknown> = {
    ddd: 0,
    ind,
    ty: 3,
    nm: label,
    sr: 1,
    ks: layerTransform([0, 0], { a: 0, k: [0, 0] }, { a: 0, k: [100, 100] }, { a: 0, k: 0 }, { a: 0, k: 100 }),
    ao: 0,
    ip,
    op,
    st: ip,
  };
  const bm = LOTTIE_BLEND[clip.blend];
  if (bm === undefined) {
    if (clip.blend !== 'normal') warn(`${label}: blend mode ${clip.blend} has no Lottie equivalent (normal used)`);
    base.bm = 0;
  } else base.bm = bm;

  const unsupported: string[] = [];
  if (!isNeutralEffects(clip.effects)) unsupported.push('effects');
  if (
    !isNeutralAdvancedGrade(clip.grade) ||
    clip.look !== 'none' ||
    clip.brightness !== 0 ||
    clip.contrast !== 0 ||
    clip.saturation !== 0 ||
    clip.temperature !== 0 ||
    clip.invert !== 0
  ) {
    unsupported.push('grade');
  }
  if (!isNeutralMasks(clip.masks)) unsupported.push('masks');
  if (clip.mask.length > 0) unsupported.push('shape masks');
  if (clip.matte !== null) unsupported.push('matte');
  if (clip.transition !== null) unsupported.push('transition');
  if (clip.crop.left !== 0 || clip.crop.top !== 0 || clip.crop.right !== 0 || clip.crop.bottom !== 0) unsupported.push('crop');
  if (clip.flipH || clip.flipV) unsupported.push('flip');
  if (clip.fadeIn > 0 || clip.fadeOut > 0) unsupported.push('fades');
  if (clip.motion !== 'none') unsupported.push('motion');
  if (clip.blend !== 'normal') {
    /* Blend layers fill the canvas with cover scaling; a plain Lottie layer keeps its own box. */
    unsupported.push('blend cover fit');
  }
  if (unsupported.length > 0) warn(`${label}: ${unsupported.join(', ')} not exported`);

  if (clip.nullObject) {
    base.ks = layerTransform(
      [width / 2, height / 2],
      positionProp(clip, width, height, fps, clip.x, clip.y),
      scalarProp(clip.keyframes.scale, fps, (value) => value * 100, clip.scale, 2),
      scalarProp(clip.keyframes.rotation, fps, (value) => value, clip.rotation),
      scalarProp(clip.keyframes.opacity, fps, (value) => value * 100, clip.opacity),
    );
    return base;
  }

  if (clip.shape !== null) {
    base.ty = 4;
    base.shapes = clip.shape.shapes.map((item) => lottieShapeGroup(item, width, height, fps, warn));
    base.ks = layerTransform(
      [width / 2, height / 2],
      positionProp(clip, width, height, fps, clip.x, clip.y),
      scalarProp(clip.keyframes.scale, fps, (value) => value * 100, clip.scale, 2),
      scalarProp(clip.keyframes.rotation, fps, (value) => value, clip.rotation),
      scalarProp(clip.keyframes.opacity, fps, (value) => value * 100, clip.opacity),
    );
    return base;
  }

  if (clip.text !== null) {
    if (options.includeText === false) {
      base.hd = true;
      return base;
    }
    const style = resolveTextStyle(track, clip);
    const text = clip.text;
    if (style.path !== null) warn(`${label}: text on a path is not exported`);
    if (style.curve !== 0) warn(`${label}: curved text is not exported`);
    if (text.animators !== undefined && text.animators.length > 0) warn(`${label}: text animators are not exported (plain text layer)`);
    if (style.animation !== 'none' || style.reveal !== 'none' || style.exitAnimation !== 'none') {
      warn(`${label}: text animation is not exported`);
    }
    if (style.fill !== 'solid') warn(`${label}: gradient text fill is not exported (solid colour used)`);
    if (
      style.shadow > 0 ||
      style.glow > 0 ||
      style.extrude > 0 ||
      style.bevel > 0 ||
      style.outline2Width > 0 ||
      style.rgbSplit > 0 ||
      style.frame !== 'none' ||
      style.box
    ) {
      warn(`${label}: text effects are not exported`);
    }
    const family = style.fontFamily;
    const fontStyle = style.bold && style.italic ? 'Bold Italic' : style.bold ? 'Bold' : style.italic ? 'Italic' : 'Regular';
    const fName = `${family.replace(/\s+/g, '')}-${fontStyle.replace(/\s+/g, '')}`;
    if (!fonts.has(fName)) fonts.set(fName, { fName, fFamily: family, fStyle: fontStyle });
    const align = text.align ?? 'center';
    const justify = align === 'left' ? 0 : align === 'right' ? 1 : 2;
    const value = (style.uppercase ? text.value.toUpperCase() : text.value).replace(/\r\n/g, '\r').replace(/\n/g, '\r');
    const doc: Record<string, unknown> = {
      s: round(style.fontSize, 3),
      f: fName,
      t: value,
      j: justify,
      tr: round((style.letterSpacing / Math.max(1, style.fontSize)) * 1000, 3),
      lh: round(style.fontSize * 1.2, 3),
      ls: 0,
      fc: hexRgb(style.color),
    };
    if (style.outlineWidth > 0) {
      doc.sc = hexRgb(style.outlineColor);
      doc.sw = round(style.outlineWidth, 3);
    }
    base.ty = 5;
    base.t = { d: { k: [{ s: doc, t: 0 }] }, p: {}, m: { g: 1, a: [0, 0] }, a: [] };
    const anchor = textAnchor(style, clip, width, height);
    const baseline = style.fontSize * 0.35;
    base.ks = layerTransform(
      [0, 0],
      positionProp(clip, width, height, fps, anchor.x, anchor.y, baseline),
      scalarProp(clip.keyframes.scale, fps, (value) => value * 100, clip.scale, 2),
      scalarProp(clip.keyframes.rotation, fps, (value) => value, clip.rotation),
      scalarProp(clip.keyframes.opacity, fps, (value) => value * 100, clip.opacity),
    );
    return base;
  }

  if (clip.compId !== null) {
    warn(`${label}: compositions are not part of Lottie export (hidden null layer)`);
    base.hd = true;
    return base;
  }

  if (asset?.kind === 'image') {
    if (options.projectDir === undefined) {
      warn(`${label}: image assets are embedded only when the project directory is given (hidden null layer)`);
      base.hd = true;
      return base;
    }
    let bytes: Uint8Array | null = null;
    try {
      const file = isAbsolute(asset.path) ? asset.path : join(options.projectDir, asset.path);
      bytes = new Uint8Array(readFileSync(file));
    } catch {
      bytes = null;
    }
    const mime = bytes === null ? null : imageMimeOf(bytes);
    if (bytes === null || mime === null) {
      warn(`${label}: image "${asset.path}" could not be read as PNG, JPEG, GIF or WebP (hidden null layer)`);
      base.hd = true;
      return base;
    }
    const aw = asset.width ?? width;
    const ah = asset.height ?? height;
    const id = `image_${asset.id}`;
    if (!assets.has(id)) {
      assets.set(id, { id, w: aw, h: ah, u: '', p: `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`, e: 1 });
    }
    const fit = Math.min(width / aw, height / ah);
    base.ty = 2;
    base.refId = id;
    base.ks = layerTransform(
      [aw / 2, ah / 2],
      positionProp(clip, width, height, fps, clip.x, clip.y),
      scalarProp(clip.keyframes.scale, fps, (value) => value * fit * 100, clip.scale, 2),
      scalarProp(clip.keyframes.rotation, fps, (value) => value, clip.rotation),
      scalarProp(clip.keyframes.opacity, fps, (value) => value * 100, clip.opacity),
    );
    return base;
  }

  if (clip.model !== null || clip.particles !== null || clip.waveform !== null || asset?.kind === 'model' || asset?.kind === 'html') {
    warn(`${label}: 3D, particle, waveform and HTML layers are not part of Lottie (hidden null layer)`);
    base.hd = true;
    return base;
  }
  if (asset?.kind === 'video') {
    warn(`${label}: video assets are not part of Lottie (hidden null layer)`);
    base.hd = true;
    return base;
  }
  if (clip.adjustment) {
    warn(`${label}: adjustment layers are not part of Lottie (hidden null layer)`);
    base.hd = true;
    return base;
  }
  return null;
}

/**
 * Export the film as a Lottie document: shape clips become shape layers (rectangles, ellipses,
 * paths with handles, fills, strokes, gradient fills, trim paths, repeaters and path keyframes),
 * text and caption clips become text layers (font list, size, colour, tracking, outline and
 * alignment), still image clips are embedded as base64 data URI assets when `projectDir` is
 * given, null objects become null layers (with parenting) and clip transforms and x/y/scale/
 * rotation/opacity keyframes become Lottie keyframes. Video, composition, 3D, particle, effect,
 * grade, mask, matte, transition, crop, flip, fade and motion features Lottie cannot express are
 * listed in `warnings`.
 */
export function exportLottie(project: Project, options: LottieExportOptions = {}): LottieExport {
  const width = Math.max(1, project.width);
  const height = Math.max(1, project.height);
  const fps = Math.max(1, project.fps);
  const duration = Math.max(1 / fps, projectDuration(project));
  const warnings: string[] = [];
  const warn = (message: string): void => {
    if (warnings.length < 200 && !warnings.includes(message)) warnings.push(message);
  };
  const assets = new Map<string, Record<string, unknown>>();
  const fonts = new Map<string, { fName: string; fFamily: string; fStyle: string }>();
  const ordered: Array<{ track: Track; clip: Clip }> = [];
  let hasAudio = false;
  for (const track of project.tracks) {
    if (track.hidden) continue;
    const clips = [...track.clips].sort((a, b) => a.start - b.start);
    const under = clips.filter((clip) => clip.text === null && !clip.aboveText);
    const text = clips.filter((clip) => clip.text !== null);
    const over = clips.filter((clip) => clip.text === null && clip.aboveText);
    for (const clip of under) ordered.push({ track, clip });
    for (const clip of text) ordered.push({ track, clip });
    for (const clip of over) ordered.push({ track, clip });
    if (
      track.kind === 'audio' ||
      clips.some((clip) => project.assets.find((candidate) => candidate.id === clip.assetId)?.kind === 'audio')
    ) {
      hasAudio = true;
    }
  }
  if (hasAudio) warn('Audio is not part of Lottie (omitted)');
  const layers: Record<string, unknown>[] = [];
  const indexByClip = new Map<string, number>();
  let ind = 0;
  for (const { track, clip } of [...ordered].reverse()) {
    const layer = exportLottieLayer(project, track, clip, ind + 1, width, height, fps, options, assets, fonts, warn);
    if (layer === null) continue;
    ind += 1;
    layers.push(layer);
    indexByClip.set(clip.id, ind);
  }
  for (const { clip } of ordered) {
    if (clip.parentId === null) continue;
    const parent = indexByClip.get(clip.parentId);
    const own = indexByClip.get(clip.id);
    if (parent === undefined || own === undefined) continue;
    const layer = layers.find((entry) => entry.ind === own);
    if (layer !== undefined) layer.parent = parent;
  }
  const json: Record<string, unknown> = {
    v: '5.12.0',
    fr: fps,
    ip: 0,
    op: Math.max(1, Math.round(duration * fps)),
    w: width,
    h: height,
    nm: options.name ?? project.name,
    ddd: 0,
    assets: [...assets.values()],
    layers,
    markers: [],
    ...(fonts.size > 0 ? { fonts: { list: [...fonts.values()].map((font) => ({ ...font, ascent: 75 })) } } : {}),
  };
  return { json, text: JSON.stringify(json), warnings, width, height, fps, layers: layers.length };
}
