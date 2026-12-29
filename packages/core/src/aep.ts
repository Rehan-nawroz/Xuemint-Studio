import type { Blend } from '@xuemint/schema';

/* ------------------------------------------------------------------ After Effects AEP import (BM4) */

export type AepChunk = {
  type: string;
  listType?: string;
  data?: Uint8Array;
  children?: AepChunk[];
};

export type AepProperty = {
  matchName: string;
  name: string;
  dimensions: number;
  value: number[];
  animated: boolean;
  expression?: string;
};

export type AepTransform = {
  anchorPoint?: number[];
  position?: number[];
  scale?: number[];
  rotation?: number;
  opacity?: number;
  xRotation?: number;
  yRotation?: number;
  orientation?: number[];
};

export type AepText = { value: string; fontSize?: number; color?: string; fontFamily?: string };

export type AepLayerKind = 'text' | 'shape' | 'camera' | 'light' | 'null' | 'adjustment' | 'solid' | 'footage' | 'av';

export type AepLayer = {
  index: number;
  id: number;
  name: string;
  sourceId: number;
  kind: AepLayerKind;
  threeD: boolean;
  adjustment: boolean;
  enabled: boolean;
  locked: boolean;
  solo: boolean;
  shy: boolean;
  inPoint: number;
  outPoint: number;
  startTime: number;
  stretch: number;
  blend: Blend;
  blendCode: number;
  transform: AepTransform;
  text?: AepText;
  effects: string[];
};

export type AepComposition = {
  id: number;
  name: string;
  width: number;
  height: number;
  fps: number;
  duration: number;
  background: string;
  layers: AepLayer[];
};

export type AepItem = {
  id: number;
  name: string;
  type: 'folder' | 'composition' | 'footage';
  width?: number;
  height?: number;
  fps?: number;
  duration?: number;
  children?: AepItem[];
};

export type AepProject = {
  depth: number;
  expressionEngine: string;
  root: AepItem;
  items: AepItem[];
  compositions: AepComposition[];
};

export type AepImportLayer = {
  name: string;
  kind: AepLayerKind;
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: number;
  rotation: number;
  scale: [number, number];
  blend: Blend;
  visible: boolean;
  threeD: boolean;
  inPoint: number;
  outPoint: number;
  startTime: number;
  text?: AepText;
  effects: string[];
};

export type AepImportComposition = {
  name: string;
  width: number;
  height: number;
  fps: number;
  duration: number;
  background: string;
  layers: AepImportLayer[];
};

export type AepImport = {
  depth: number;
  expressionEngine: string;
  compositions: AepImportComposition[];
  footage: Array<{ name: string; width: number; height: number; fps: number; duration: number }>;
};

function fourcc(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(bytes[offset] ?? 0, bytes[offset + 1] ?? 0, bytes[offset + 2] ?? 0, bytes[offset + 3] ?? 0);
}

function u16(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
}

function u32(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] ?? 0) * 0x1000000 + ((bytes[offset + 1] ?? 0) << 16) + ((bytes[offset + 2] ?? 0) << 8) + (bytes[offset + 3] ?? 0)) >>> 0;
}

function i32(bytes: Uint8Array, offset: number): number {
  return u32(bytes, offset) | 0;
}

function f64(bytes: Uint8Array, offset: number): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 8);
  return view.getFloat64(0);
}

function textOf(bytes: Uint8Array | undefined): string {
  if (bytes === undefined) return '';
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    const code = bytes[i]!;
    if (code === 0) break;
    out += String.fromCharCode(code);
  }
  return out;
}

function utf8Text(bytes: Uint8Array | undefined): string {
  if (bytes === undefined) return '';
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end -= 1;
  return Buffer.from(bytes.subarray(0, end)).toString('utf8');
}

function parseChunks(bytes: Uint8Array, start: number, end: number): AepChunk[] {
  const chunks: AepChunk[] = [];
  let pos = start;
  while (pos + 8 <= end) {
    const type = fourcc(bytes, pos);
    const length = u32(bytes, pos + 4);
    pos += 8;
    const dataEnd = Math.min(end, pos + length);
    if (type === 'LIST' || type === 'FOLD') {
      const listType = fourcc(bytes, pos);
      const children = parseChunks(bytes, pos + 4, dataEnd);
      chunks.push({ type, listType, children });
    } else {
      chunks.push({ type, data: bytes.subarray(pos, dataEnd) });
    }
    pos = dataEnd;
    if (length % 2 === 1 && pos < end) pos += 1;
  }
  return chunks;
}

/** Parse the RIFX `Egg!` container of an After Effects project into a chunk tree. */
export function parseRifx(bytes: Uint8Array): AepChunk[] {
  if (bytes.length < 12 || fourcc(bytes, 0) !== 'RIFX') throw new Error('AEP: not a RIFX file');
  if (fourcc(bytes, 8) !== 'Egg!') throw new Error('AEP: RIFX file is not an After Effects project (missing Egg! form type)');
  const total = Math.min(bytes.length, u32(bytes, 4));
  return parseChunks(bytes, 12, total);
}

function findChunk(chunks: AepChunk[], type: string): AepChunk | undefined {
  return chunks.find((chunk) => chunk.type === type);
}

function findList(chunks: AepChunk[], listType: string): AepChunk | undefined {
  return chunks.find((chunk) => (chunk.type === 'LIST' || chunk.type === 'FOLD') && chunk.listType === listType);
}

function filterLists(chunks: AepChunk[], listType: string): AepChunk[] {
  return chunks.filter((chunk) => (chunk.type === 'LIST' || chunk.type === 'FOLD') && chunk.listType === listType);
}

const BLEND_CODES: Record<number, Blend> = {
  0: 'normal',
  1: 'normal',
  2: 'normal',
  3: 'darken',
  4: 'multiply',
  5: 'multiply',
  6: 'multiply',
  7: 'multiply',
  8: 'darken',
  9: 'add',
  10: 'lighten',
  11: 'screen',
  12: 'dodge',
  13: 'dodge',
  14: 'add',
  15: 'lighten',
  16: 'overlay',
  17: 'softlight',
  18: 'hardlight',
  19: 'linearlight',
  20: 'vividlight',
  21: 'pinlight',
  22: 'hardlight',
  23: 'difference',
  24: 'difference',
  25: 'exclusion',
  26: 'subtract',
  27: 'divide',
};

function blendFromCode(code: number): Blend {
  return BLEND_CODES[code] ?? 'normal';
}

type PropertyGroup = { matchName: string; chunks: AepChunk[] };

function groupByMatchName(chunks: AepChunk[]): PropertyGroup[] {
  const groups: PropertyGroup[] = [];
  let current: PropertyGroup | null = null;
  for (const chunk of chunks) {
    if (chunk.type === 'tdmn') {
      const matchName = textOf(chunk.data);
      if (matchName === 'ADBE Group End' || matchName === 'ADBE Effect Built In Params') {
        current = null;
        continue;
      }
      current = { matchName, chunks: [] };
      groups.push(current);
    } else if (current !== null) {
      current.chunks.push(chunk);
    }
  }
  return groups;
}

function parseProperty(group: PropertyGroup): AepProperty | null {
  const tdb4 = group.chunks.find((chunk) => chunk.type === 'tdb4');
  if (tdb4 === undefined || tdb4.data === undefined) return null;
  const data = tdb4.data;
  const dimensions = data.length >= 4 ? u16(data, 2) : 0;
  const animated = data.length > 68 ? data[68] !== 0 : false;
  const expressionEnabled = data.length > 119 ? (data[119]! & 1) === 0 : false;
  const cdat = group.chunks.find((chunk) => chunk.type === 'cdat');
  const value: number[] = [];
  if (cdat?.data !== undefined) {
    for (let offset = 0; offset + 8 <= cdat.data.length; offset += 8) value.push(f64(cdat.data, offset));
  }
  const prop: AepProperty = { matchName: group.matchName, name: group.matchName, dimensions, value, animated };
  if (expressionEnabled) {
    const utf8 = group.chunks.find((chunk) => chunk.type === 'Utf8');
    const expression = utf8Text(utf8?.data);
    if (expression !== '') prop.expression = expression;
  }
  return prop;
}

function parseTransform(group: PropertyGroup): AepTransform {
  const transform: AepTransform = {};
  const nested = group.chunks.find((chunk) => (chunk.type === 'LIST' || chunk.type === 'FOLD') && chunk.listType === 'tdgp');
  const inner = nested?.children ?? group.chunks;
  for (const sub of groupByMatchName(inner)) {
    const prop = parseProperty(sub);
    if (prop === null) continue;
    switch (sub.matchName) {
      case 'ADBE Anchor Point':
        transform.anchorPoint = prop.value;
        break;
      case 'ADBE Position':
        transform.position = prop.value;
        break;
      case 'ADBE Scale':
        transform.scale = prop.value;
        break;
      case 'ADBE Rotate Z':
        transform.rotation = prop.value[0] ?? 0;
        break;
      case 'ADBE Opacity':
        transform.opacity = prop.value[0] ?? 100;
        break;
      case 'ADBE Rotate X':
        transform.xRotation = prop.value[0] ?? 0;
        break;
      case 'ADBE Rotate Y':
        transform.yRotation = prop.value[0] ?? 0;
        break;
      case 'ADBE Orientation':
        transform.orientation = prop.value;
        break;
      default:
        break;
    }
  }
  return transform;
}

function findTextValue(chunks: AepChunk[], depth = 0): string {
  if (depth > 6) return '';
  for (const chunk of chunks) {
    if (chunk.type === 'Utf8') {
      const value = utf8Text(chunk.data);
      if (value.trim() !== '') return value;
    }
    if (chunk.children !== undefined) {
      const nested = findTextValue(chunk.children, depth + 1);
      if (nested !== '') return nested;
    }
  }
  return '';
}

function parseLayer(chunks: AepChunk[], index: number): AepLayer | null {
  const ldta = findChunk(chunks, 'ldta');
  if (ldta?.data === undefined || ldta.data.length < 64) return null;
  const data = ldta.data;
  const id = u32(data, 0);
  const stretchDividend = i32(data, 8);
  const startTime = u32(data, 16) > 0 ? i32(data, 12) / u32(data, 16) : 0;
  const inRaw = u32(data, 24) > 0 ? i32(data, 20) / u32(data, 24) : 0;
  const outRaw = u32(data, 32) > 0 ? i32(data, 28) / u32(data, 32) : 0;
  const fb2 = data[38] ?? 0;
  const fb3 = data[39] ?? 0;
  const sourceId = u32(data, 40);
  const name = utf8Text(findChunk(chunks, 'Utf8')?.data) || textOf(data.subarray(64, 96));
  const blendCode = data.length > 99 ? data[99]! : 0;
  const layer: AepLayer = {
    index,
    id,
    name,
    sourceId,
    kind: 'av',
    threeD: (fb2 & 0x04) !== 0,
    adjustment: (fb2 & 0x02) !== 0,
    enabled: (fb3 & 0x01) !== 0,
    locked: (fb3 & 0x20) !== 0,
    solo: (fb2 & 0x08) !== 0,
    shy: (fb3 & 0x40) !== 0,
    inPoint: startTime + inRaw,
    outPoint: startTime + outRaw,
    startTime,
    stretch: stretchDividend !== 0 ? (stretchDividend / 16384) * 100 : 100,
    blend: blendFromCode(blendCode),
    blendCode,
    transform: {},
    effects: [],
  };
  if ((fb2 & 0x80) !== 0) layer.kind = 'null';
  if (layer.adjustment) layer.kind = 'adjustment';
  const tdgp = findList(chunks, 'tdgp');
  if (tdgp?.children !== undefined) {
    for (const group of groupByMatchName(tdgp.children)) {
      if (group.matchName === 'ADBE Root Vectors Group') layer.kind = 'shape';
      else if (group.matchName === 'ADBE Text Properties') {
        layer.kind = 'text';
        const value = findTextValue(group.chunks);
        if (value !== '') layer.text = { value };
      } else if (group.matchName === 'ADBE Camera Options Group') layer.kind = 'camera';
      else if (group.matchName === 'ADBE Light Options Group') layer.kind = 'light';
      else if (group.matchName === 'ADBE Transform Group') layer.transform = parseTransform(group);
      else if (group.matchName === 'ADBE Effect Parade') {
        const nested = group.chunks.find((chunk) => (chunk.type === 'LIST' || chunk.type === 'FOLD') && chunk.listType === 'tdgp');
        if (nested?.children !== undefined) {
          for (const effect of groupByMatchName(nested.children)) {
            if (effect.matchName !== 'ADBE Effect Built In Params') layer.effects.push(effect.matchName);
          }
        }
      }
    }
  }
  return layer;
}

function parseItem(list: AepChunk, items: AepItem[], compositions: AepComposition[], isRoot: boolean): AepItem {
  const children = list.children ?? [];
  let name = isRoot ? 'root' : utf8Text(findChunk(children, 'Utf8')?.data);
  let id = 0;
  let type: AepItem['type'] = 'folder';
  if (!isRoot) {
    const idta = findChunk(children, 'idta')?.data;
    if (idta !== undefined && idta.length >= 20) {
      const code = u16(idta, 0);
      id = u32(idta, 16);
      if (code === 4) type = 'composition';
      else if (code === 7) type = 'footage';
      else type = 'folder';
    }
  }
  const item: AepItem = { id, name, type };
  if (type === 'composition') {
    const cdta = findChunk(children, 'cdta')?.data;
    if (cdta !== undefined && cdta.length >= 160) {
      const width = u16(cdta, 140);
      const height = u16(cdta, 142);
      const fpsInteger = u16(cdta, 156);
      const fpsFraction = u16(cdta, 158);
      const fps = fpsInteger + (fpsFraction > 0 ? fpsFraction / 65536 : 0);
      const durationDivisor = u32(cdta, 48);
      const duration = durationDivisor > 0 ? u32(cdta, 44) / durationDivisor : 0;
      const background = `#${[cdta[52] ?? 0, cdta[53] ?? 0, cdta[54] ?? 0].map((v) => v.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
      item.width = width;
      item.height = height;
      item.fps = fps;
      item.duration = duration;
      const layers: AepLayer[] = [];
      for (const layerList of filterLists(children, 'Layr')) {
        const layer = parseLayer(layerList.children ?? [], layers.length + 1);
        if (layer !== null) layers.push(layer);
      }
      compositions.push({ id, name, width, height, fps, duration, background, layers });
    }
  } else if (type === 'footage') {
    const pin = findList(children, 'Pin ');
    const sspc = pin?.children?.find((chunk) => chunk.type === 'sspc')?.data;
    if (sspc !== undefined && sspc.length >= 62) {
      item.width = u32(sspc, 30);
      item.height = u32(sspc, 34);
      const secondsDivisor = u32(sspc, 42);
      item.duration = secondsDivisor > 0 ? u32(sspc, 38) / secondsDivisor : 0;
      item.fps = u32(sspc, 56) + u16(sspc, 60) / 65536;
    }
    const opti = pin?.children?.find((chunk) => chunk.type === 'opti')?.data;
    if (opti !== undefined && opti.length >= 6) {
      const footageType = u16(opti, 4);
      if (footageType === 0x09 && opti.length >= 26) {
        const solidName = textOf(opti.subarray(26, Math.min(opti.length, 255)));
        if (solidName !== '') item.name = solidName;
      } else if (footageType === 0x02 && opti.length > 10) {
        const placeholder = textOf(opti.subarray(10));
        if (placeholder !== '') item.name = placeholder;
      }
    }
  }
  if (type === 'folder') {
    const childLists = [...filterLists(children, 'Item')];
    const sfdr = findList(children, 'Sfdr');
    if (sfdr?.children !== undefined) childLists.push(...filterLists(sfdr.children, 'Item'));
    item.children = childLists.map((child) => parseItem(child, items, compositions, false));
  }
  items.push(item);
  return item;
}

/**
 * Parse an After Effects `.aep` project: project depth, expression engine, the item tree
 * (folders, compositions, footage), composition settings and layers with their flags, timing,
 * blend mode, transform values, text content and effect names.
 */
export function parseAep(bytes: Uint8Array): AepProject {
  const chunks = parseRifx(bytes);
  const nhed = findChunk(chunks, 'nhed')?.data;
  const depth = nhed !== undefined && nhed.length > 15 ? nhed[15]! : 0;
  const exen = findList(chunks, 'ExEn');
  const expressionEngine = exen?.children !== undefined ? textOf(exen.children[0]?.data) : '';
  const items: AepItem[] = [];
  const compositions: AepComposition[] = [];
  const rootList = findList(chunks, 'Fold');
  const root: AepItem = rootList !== undefined ? parseItem(rootList, items, compositions, true) : { id: 0, name: 'root', type: 'folder', children: [] };
  return { depth, expressionEngine, root, items, compositions };
}

/**
 * Import an AEP project as compositions whose layers carry normalised positions, opacity,
 * rotation, scale, blend mode, timing, text content and effect names.
 */
export function importAep(bytes: Uint8Array): AepImport {
  const project = parseAep(bytes);
  const compositions: AepImportComposition[] = project.compositions.map((comp) => ({
    name: comp.name,
    width: comp.width,
    height: comp.height,
    fps: comp.fps,
    duration: comp.duration,
    background: comp.background,
    layers: comp.layers.map((layer) => {
      const position = layer.transform.position ?? [comp.width / 2, comp.height / 2];
      const scale = layer.transform.scale ?? [100, 100];
      const entry: AepImportLayer = {
        name: layer.name,
        kind: layer.kind,
        x: comp.width > 0 ? (position[0] ?? 0) / comp.width : 0.5,
        y: comp.height > 0 ? (position[1] ?? 0) / comp.height : 0.5,
        width: 0,
        height: 0,
        opacity: Math.min(1, Math.max(0, (layer.transform.opacity ?? 100) / 100)),
        rotation: layer.transform.rotation ?? 0,
        scale: [scale[0] ?? 100, scale[1] ?? 100],
        blend: layer.blend,
        visible: layer.enabled,
        threeD: layer.threeD,
        inPoint: layer.inPoint,
        outPoint: layer.outPoint,
        startTime: layer.startTime,
        effects: layer.effects,
      };
      if (layer.text !== undefined) entry.text = layer.text;
      return entry;
    }),
  }));
  const footage = project.items
    .filter((item) => item.type === 'footage')
    .map((item) => ({ name: item.name, width: item.width ?? 0, height: item.height ?? 0, fps: item.fps ?? 0, duration: item.duration ?? 0 }));
  return { depth: project.depth, expressionEngine: project.expressionEngine, compositions, footage };
}
