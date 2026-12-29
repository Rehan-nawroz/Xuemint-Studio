/* ------------------------------------------------------------------ Compound File Binary writer (BM4) */

const SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const DIFSECT = 0xfffffffc;
const FATSECT = 0xfffffffd;
const ENDOFCHAIN = 0xfffffffe;
const FREESECT = 0xffffffff;
const NOSTREAM = 0xffffffff;
const MINI_STREAM_CUTOFF = 4096;
const MINI_SECTOR_SIZE = 64;
const MAX_NAME_LEN = 31;

export type CfbNodeInput = {
  name: string;
  kind: 'root' | 'storage' | 'stream';
  clsid?: Uint8Array;
  data?: Uint8Array;
  children?: CfbNodeInput[];
};

type Node = {
  name: string;
  kind: 'root' | 'storage' | 'stream';
  clsid: Uint8Array;
  data: Uint8Array;
  children: number[];
};

function upperUnit(unit: number): number {
  if (unit >= 0x61 && unit <= 0x7a) return unit - 32;
  if (unit < 0x80) return unit;
  const ch = String.fromCharCode(unit);
  const up = ch.toUpperCase();
  return up.length === 1 ? up.charCodeAt(0) : unit;
}

function utf16Units(text: string): number[] {
  const units: number[] = [];
  for (let i = 0; i < text.length; i += 1) units.push(text.charCodeAt(i));
  return units;
}

function compareNames(a: string, b: string): number {
  const ua = utf16Units(a);
  const ub = utf16Units(b);
  if (ua.length !== ub.length) return ua.length - ub.length;
  for (let i = 0; i < ua.length; i += 1) {
    const diff = upperUnit(ua[i]!) - upperUnit(ub[i]!);
    if (diff !== 0) return diff;
  }
  return 0;
}

function validateName(name: string): void {
  const units = utf16Units(name).length;
  if (units === 0 || units > MAX_NAME_LEN || /[/\\:!]/.test(name)) {
    throw new Error(`CFB: invalid entry name ${JSON.stringify(name)}`);
  }
}

function u16le(value: number): number[] {
  return [value & 255, (value >> 8) & 255];
}

function u32le(value: number): number[] {
  return [value & 255, (value >>> 8) & 255, (value >>> 16) & 255, (value >>> 24) & 255];
}

function u64le(value: number): number[] {
  const low = value >>> 0;
  const high = Math.floor(value / 0x100000000) >>> 0;
  return [...u32le(low), ...u32le(high)];
}

function ceilDiv(a: number, b: number): number {
  return Math.floor((a + b - 1) / b);
}

/**
 * Write a Compound File Binary (structured storage) file: the container of AAF documents.
 * Version 3 uses 512-byte sectors, version 4 uses 4096-byte sectors; streams under 4096 bytes
 * live in the mini stream, and each storage's children form a balanced red-black tree.
 */
export function writeCfb(root: CfbNodeInput, version: 3 | 4 = 4): Uint8Array {
  const ss = version === 3 ? 512 : 4096;
  const perSector = ss / 4;
  const nodes: Node[] = [];
  const add = (input: CfbNodeInput, parent: number | null): number => {
    if (input.kind !== 'root') validateName(input.name);
    const id = nodes.length;
    nodes.push({
      name: input.name,
      kind: input.kind,
      clsid: input.clsid ?? new Uint8Array(16),
      data: input.data ?? new Uint8Array(0),
      children: [],
    });
    if (parent !== null) nodes[parent]!.children.push(id);
    for (const child of input.children ?? []) add(child, id);
    return id;
  };
  add({ ...root, kind: 'root', name: 'Root Entry' }, null);

  const order: number[] = [];
  const stack = [0];
  while (stack.length > 0) {
    const n = stack.pop()!;
    order.push(n);
    const children = nodes[n]!.children;
    for (let i = children.length - 1; i >= 0; i -= 1) stack.push(children[i]!);
  }
  const dirIndex = new Array<number>(nodes.length).fill(0);
  order.forEach((n, i) => {
    dirIndex[n] = i;
  });

  const start = new Array<number>(nodes.length).fill(ENDOFCHAIN);
  let nextSector = 0;
  const bigChains: Array<[number, number]> = [];
  for (const n of order) {
    const node = nodes[n]!;
    if (node.kind === 'stream' && node.data.length >= MINI_STREAM_CUTOFF) {
      const count = ceilDiv(node.data.length, ss);
      start[n] = nextSector;
      bigChains.push([nextSector, count]);
      nextSector += count;
    }
  }
  let nextMini = 0;
  const miniChains: Array<[number, number]> = [];
  for (const n of order) {
    const node = nodes[n]!;
    if (node.kind === 'stream' && node.data.length > 0 && node.data.length < MINI_STREAM_CUTOFF) {
      const count = ceilDiv(node.data.length, MINI_SECTOR_SIZE);
      start[n] = nextMini;
      miniChains.push([nextMini, count]);
      nextMini += count;
    }
  }
  const miniBytes = nextMini * MINI_SECTOR_SIZE;
  const miniStreamSectors = ceilDiv(miniBytes, ss);
  const miniStreamStart = miniStreamSectors > 0 ? nextSector : ENDOFCHAIN;
  nextSector += miniStreamSectors;
  const minifatSectors = ceilDiv(nextMini * 4, ss);
  const minifatStart = minifatSectors > 0 ? nextSector : ENDOFCHAIN;
  nextSector += minifatSectors;
  const dirSectors = ceilDiv(order.length * 128, ss);
  const dirStart = nextSector;
  nextSector += dirSectors;
  const base = nextSector;
  let fatN = 1;
  let difatN = 0;
  for (;;) {
    const total = base + fatN + difatN;
    const needFat = ceilDiv(total, perSector);
    const needDifat = needFat > 109 ? ceilDiv(needFat - 109, perSector - 1) : 0;
    if (needFat === fatN && needDifat === difatN) break;
    fatN = Math.max(needFat, fatN);
    difatN = Math.max(needDifat, difatN);
  }
  const fatStart = nextSector;
  const difatStart = fatStart + fatN;
  const total = base + fatN + difatN;

  const fat = new Array<number>(fatN * perSector).fill(FREESECT);
  const chain = (first: number, count: number) => {
    for (let i = 0; i < count; i += 1) fat[first + i] = i + 1 === count ? ENDOFCHAIN : first + i + 1;
  };
  for (const [f, c] of bigChains) chain(f, c);
  if (miniStreamSectors > 0) chain(miniStreamStart, miniStreamSectors);
  if (minifatSectors > 0) chain(minifatStart, minifatSectors);
  chain(dirStart, dirSectors);
  for (let i = 0; i < fatN; i += 1) fat[fatStart + i] = FATSECT;
  for (let i = 0; i < difatN; i += 1) fat[difatStart + i] = DIFSECT;

  const minifat = new Array<number>(minifatSectors * perSector).fill(FREESECT);
  for (const [f, c] of miniChains) {
    for (let i = 0; i < c; i += 1) minifat[f + i] = i + 1 === c ? ENDOFCHAIN : f + i + 1;
  }

  const tree = nodes.map(() => ({ left: NOSTREAM, right: NOSTREAM, child: NOSTREAM, colour: 1 }));
  const buildTree = (kids: number[], depth: number, perfect: boolean, height: number): number => {
    if (kids.length === 0) return NOSTREAM;
    const mid = Math.floor(kids.length / 2);
    const n = kids[mid]!;
    const left = buildTree(kids.slice(0, mid), depth + 1, perfect, height);
    const right = buildTree(kids.slice(mid + 1), depth + 1, perfect, height);
    tree[n]!.left = left;
    tree[n]!.right = right;
    tree[n]!.colour = !perfect && depth === height ? 0 : 1;
    return dirIndex[n]!;
  };
  nodes.forEach((node, p) => {
    if (node.kind === 'stream' || node.children.length === 0) return;
    const kids = [...node.children].sort((a, b) => compareNames(nodes[a]!.name, nodes[b]!.name));
    const height = Math.floor(Math.log2(kids.length + 1));
    const perfect = 2 ** height - 1 === kids.length;
    tree[p]!.child = buildTree(kids, 0, perfect, height);
  });

  const dir: number[] = [];
  for (const n of order) {
    const node = nodes[n]!;
    const entry = new Array<number>(128).fill(0);
    const units = utf16Units(node.name);
    units.forEach((unit, i) => {
      entry[i * 2] = unit & 255;
      entry[i * 2 + 1] = (unit >> 8) & 255;
    });
    const nameLen = (units.length + 1) * 2;
    entry[64] = nameLen & 255;
    entry[65] = (nameLen >> 8) & 255;
    entry[66] = node.kind === 'root' ? 5 : node.kind === 'storage' ? 1 : 2;
    const t = tree[n]!;
    entry[67] = node.kind === 'root' ? 1 : t.colour;
    const put32 = (at: number, value: number) => {
      entry[at] = value & 255;
      entry[at + 1] = (value >>> 8) & 255;
      entry[at + 2] = (value >>> 16) & 255;
      entry[at + 3] = (value >>> 24) & 255;
    };
    put32(68, t.left);
    put32(72, t.right);
    put32(76, t.child);
    for (let i = 0; i < 16; i += 1) entry[80 + i] = node.clsid[i] ?? 0;
    let st = 0;
    let size = 0;
    if (node.kind === 'root') {
      st = miniStreamStart;
      size = miniBytes;
    } else if (node.kind === 'stream') {
      st = node.data.length === 0 ? ENDOFCHAIN : start[n]!;
      size = node.data.length;
    }
    put32(116, st);
    const low = size >>> 0;
    const high = Math.floor(size / 0x100000000) >>> 0;
    put32(120, low);
    put32(124, high);
    dir.push(...entry);
  }
  while (dir.length < dirSectors * ss) {
    const entry = new Array<number>(128).fill(0);
    for (let i = 68; i < 80; i += 1) entry[i] = 0xff;
    dir.push(...entry);
  }

  const out: number[] = [];
  const append = (target: number[], source: ArrayLike<number>): void => {
    for (let i = 0; i < source.length; i += 1) target.push(source[i]!);
  };
  out.push(...SIGNATURE, ...new Array<number>(16).fill(0));
  out.push(...u16le(0x003e));
  out.push(...u16le(version === 3 ? 3 : 4));
  out.push(...u16le(0xfffe));
  out.push(...u16le(version === 3 ? 9 : 12));
  out.push(...u16le(6));
  out.push(...new Array<number>(6).fill(0));
  out.push(...u32le(version === 3 ? 0 : dirSectors));
  out.push(...u32le(fatN));
  out.push(...u32le(dirStart));
  out.push(...u32le(0));
  out.push(...u32le(MINI_STREAM_CUTOFF));
  out.push(...u32le(minifatStart));
  out.push(...u32le(minifatSectors));
  out.push(...u32le(difatN > 0 ? difatStart : ENDOFCHAIN));
  out.push(...u32le(difatN));
  for (let i = 0; i < 109; i += 1) out.push(...u32le(i < fatN ? fatStart + i : FREESECT));
  while (out.length < ss) out.push(0);

  const pad = () => {
    const r = out.length % ss;
    if (r !== 0) for (let i = 0; i < ss - r; i += 1) out.push(0);
  };
  for (const n of order) {
    const node = nodes[n]!;
    if (node.kind === 'stream' && node.data.length >= MINI_STREAM_CUTOFF) {
      append(out, node.data);
      pad();
    }
  }
  for (const n of order) {
    const node = nodes[n]!;
    if (node.kind === 'stream' && node.data.length > 0 && node.data.length < MINI_STREAM_CUTOFF) {
      append(out, node.data);
      const r = node.data.length % MINI_SECTOR_SIZE;
      if (r !== 0) for (let i = 0; i < MINI_SECTOR_SIZE - r; i += 1) out.push(0);
    }
  }
  pad();
  for (const v of minifat) out.push(...u32le(v));
  append(out, dir);
  for (const v of fat) out.push(...u32le(v));
  const remaining: number[] = [];
  for (let i = 109; i < fatN; i += 1) remaining.push(fatStart + i);
  for (let i = 0; i < difatN; i += 1) {
    const sector: number[] = [];
    const take = Math.min(remaining.length, perSector - 1);
    for (let k = 0; k < take; k += 1) sector.push(...u32le(remaining.shift()!));
    while (sector.length < ss - 4) sector.push(...u32le(FREESECT));
    sector.push(...u32le(i + 1 < difatN ? difatStart + i + 1 : ENDOFCHAIN));
    append(out, sector);
  }
  return Uint8Array.from(out);
}

/* ------------------------------------------------------------------ Compound File Binary reader */

export type CfbEntry = {
  name: string;
  kind: 'root' | 'storage' | 'stream';
  clsid: Uint8Array;
  data: Uint8Array;
  children: CfbEntry[];
};

/** Whether the bytes start with the compound file signature. */
export function isCfb(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  for (let i = 0; i < 8; i += 1) if (bytes[i] !== SIGNATURE[i]) return false;
  return true;
}

/** Read a compound file into its tree of storages and streams. */
export function readCfb(bytes: Uint8Array): CfbEntry {
  if (!isCfb(bytes)) throw new Error('CFB: not a compound file');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sectorShift = view.getUint16(30, true);
  const ss = 2 ** sectorShift;
  const miniShift = view.getUint16(32, true);
  const miniSize = 2 ** miniShift;
  const dirStart = view.getUint32(48, true);
  const fatCount = view.getUint32(44, true);
  const minifatStart = view.getUint32(60, true);
  const minifatCount = view.getUint32(64, true);
  const difatStart = view.getUint32(68, true);
  const difatCount = view.getUint32(72, true);
  const sector = (sid: number): Uint8Array => {
    const at = (sid + 1) * ss;
    if (at + ss > bytes.length) throw new Error('CFB: sector outside the file');
    return bytes.subarray(at, at + ss);
  };
  const fatSectors: number[] = [];
  for (let i = 0; i < 109 && fatSectors.length < fatCount; i += 1) fatSectors.push(view.getUint32(76 + i * 4, true));
  let difatSid = difatStart;
  for (let i = 0; i < difatCount && difatSid !== ENDOFCHAIN && difatSid !== FREESECT; i += 1) {
    const data = sector(difatSid);
    const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    for (let k = 0; k < ss / 4 - 1 && fatSectors.length < fatCount; k += 1) fatSectors.push(dv.getUint32(k * 4, true));
    difatSid = dv.getUint32(ss - 4, true);
  }
  const fat: number[] = [];
  for (const sid of fatSectors) {
    const data = sector(sid);
    const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    for (let i = 0; i < ss / 4; i += 1) fat.push(dv.getUint32(i * 4, true));
  }
  const chain = (start: number, table: number[]): number[] => {
    const out: number[] = [];
    let sid = start;
    while (sid !== ENDOFCHAIN && sid !== FREESECT && sid < table.length && out.length < table.length + 1) {
      out.push(sid);
      sid = table[sid]!;
    }
    return out;
  };
  const readChain = (start: number, table: number[], size?: number): Uint8Array => {
    const sids = chain(start, table);
    const out = new Uint8Array(size ?? sids.length * ss);
    let at = 0;
    for (const sid of sids) {
      const data = sector(sid);
      const take = Math.min(data.length, out.length - at);
      if (take <= 0) break;
      out.set(data.subarray(0, take), at);
      at += take;
    }
    return out;
  };
  const dirData = readChain(dirStart, fat);
  const entries: Array<{ name: string; kind: 'root' | 'storage' | 'stream'; clsid: Uint8Array; left: number; right: number; child: number; start: number; size: number }> = [];
  for (let at = 0; at + 128 <= dirData.length; at += 128) {
    const entry = dirData.subarray(at, at + 128);
    const dv = new DataView(entry.buffer, entry.byteOffset, entry.byteLength);
    const nameLen = dv.getUint16(64, true);
    let name = '';
    for (let i = 0; i + 1 < nameLen && i < 62; i += 2) {
      const unit = dv.getUint16(i, true);
      if (unit === 0) break;
      name += String.fromCharCode(unit);
    }
    const type = entry[66]!;
    if (type === 0) continue;
    const kind = type === 5 ? 'root' : type === 1 ? 'storage' : 'stream';
    entries.push({
      name,
      kind,
      clsid: entry.slice(80, 96),
      left: dv.getUint32(68, true),
      right: dv.getUint32(72, true),
      child: dv.getUint32(76, true),
      start: dv.getUint32(116, true),
      size: dv.getUint32(120, true) + dv.getUint32(124, true) * 0x100000000,
    });
  }
  const rootEntry = entries.find((entry) => entry.kind === 'root');
  if (rootEntry === undefined) throw new Error('CFB: no root entry');
  const miniStream = rootEntry.size > 0 ? readChain(rootEntry.start, fat, rootEntry.size) : new Uint8Array(0);
  const minifatData = minifatCount > 0 ? readChain(minifatStart, fat) : new Uint8Array(0);
  const minifat: number[] = [];
  for (let i = 0; i + 4 <= minifatData.length; i += 4) {
    minifat.push(new DataView(minifatData.buffer, minifatData.byteOffset + i, 4).getUint32(0, true));
  }
  const streamData = (entry: { start: number; size: number }): Uint8Array => {
    if (entry.size === 0) return new Uint8Array(0);
    if (entry.size < MINI_STREAM_CUTOFF) {
      const out = new Uint8Array(entry.size);
      let sid = entry.start;
      let at = 0;
      while (sid !== ENDOFCHAIN && sid !== FREESECT && sid < minifat.length && at < out.length) {
        const start = sid * miniSize;
        const take = Math.min(miniSize, out.length - at);
        out.set(miniStream.subarray(start, start + take), at);
        at += take;
        sid = minifat[sid]!;
      }
      return out;
    }
    return readChain(entry.start, fat, entry.size);
  };
  const build = (id: number): CfbEntry => {
    const entry = entries[id]!;
    const node: CfbEntry = { name: entry.name, kind: entry.kind, clsid: entry.clsid, data: entry.kind === 'stream' ? streamData(entry) : new Uint8Array(0), children: [] };
    const visit = (sibling: number): void => {
      if (sibling === NOSTREAM || sibling >= entries.length) return;
      const s = entries[sibling]!;
      visit(s.left);
      node.children.push(build(sibling));
      visit(s.right);
    };
    if (entry.kind !== 'stream') visit(entry.child);
    return node;
  };
  const rootId = entries.findIndex((entry) => entry.kind === 'root');
  return build(rootId);
}

/** Find a child entry by name (case-insensitive, as compound file names compare). */
export function cfbChild(entry: CfbEntry, name: string): CfbEntry | undefined {
  const lower = name.toLowerCase();
  return entry.children.find((child) => child.name.toLowerCase() === lower);
}

/** Find an entry by slash-separated path from the root. */
export function cfbFind(root: CfbEntry, path: string): CfbEntry | undefined {
  let cursor: CfbEntry | undefined = root;
  for (const part of path.split('/').filter((p) => p !== '')) {
    if (cursor === undefined) return undefined;
    cursor = cfbChild(cursor, part);
  }
  return cursor;
}
