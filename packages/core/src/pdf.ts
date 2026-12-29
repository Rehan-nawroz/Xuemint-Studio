import { inflateSync } from 'node:zlib';
import { SHAPE_MAX_ITEMS, SHAPE_MAX_NODES, type ShapeItem, type ShapeNode } from '@xuemint/schema';

/* ------------------------------------------------------------------ PDF / AI / EPS import (BM4) */

export type VectorText = { value: string; x: number; y: number; fontSize: number; color: string; fontName?: string };

export type VectorImage = {
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  pixelWidth: number;
  pixelHeight: number;
  format: 'rgba' | 'jpeg';
  rgba?: Uint8Array;
  jpeg?: Uint8Array;
};

export type VectorImport = {
  width: number;
  height: number;
  shapes: ShapeItem[];
  texts: VectorText[];
  images: VectorImage[];
  skipped: string[];
  pages: number;
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function hex(r: number, g: number, b: number): string {
  const to = (v: number) => clamp(Math.round(v * 255), 0, 255).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`.toUpperCase();
}

function latin1(bytes: Uint8Array): string {
  let out = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + chunk)));
  }
  return out;
}

function bytesOf(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) out[i] = text.charCodeAt(i) & 0xff;
  return out;
}

/* ------------------------------------------------------------------ PDF object model */

class PdfName {
  constructor(readonly name: string) {}
}

class PdfRef {
  constructor(readonly num: number, readonly gen: number) {}
}

class PdfDict {
  constructor(readonly map: Map<string, PdfObj>) {}
  get(key: string): PdfObj | undefined {
    return this.map.get(key);
  }
}

class PdfStream {
  constructor(readonly dict: PdfDict, readonly raw: Uint8Array) {}
}

type PdfObj = number | boolean | null | string | PdfName | PdfRef | PdfObj[] | PdfDict | PdfStream;

class PdfParser {
  pos = 0;

  constructor(readonly s: string) {}

  skipWs(): void {
    while (this.pos < this.s.length) {
      const ch = this.s[this.pos]!;
      if (ch === ' ' || ch === '\n' || ch === '\r' || ch === '\t' || ch === '\f' || ch === '\0') {
        this.pos += 1;
      } else if (ch === '%') {
        while (this.pos < this.s.length && this.s[this.pos] !== '\n' && this.s[this.pos] !== '\r') this.pos += 1;
      } else {
        break;
      }
    }
  }

  peek(): string {
    this.skipWs();
    return this.s[this.pos] ?? '';
  }

  word(): string {
    this.skipWs();
    const start = this.pos;
    while (this.pos < this.s.length && !/[\s()<>\[\]{}/%]/.test(this.s[this.pos]!)) this.pos += 1;
    return this.s.slice(start, this.pos);
  }

  name(): string {
    this.pos += 1;
    const start = this.pos;
    while (this.pos < this.s.length && !/[\s()<>\[\]{}/%]/.test(this.s[this.pos]!)) this.pos += 1;
    const raw = this.s.slice(start, this.pos);
    return raw.replace(/#([0-9a-fA-F]{2})/g, (_, code: string) => String.fromCharCode(parseInt(code, 16)));
  }

  literalString(): string {
    this.pos += 1;
    let depth = 1;
    let out = '';
    while (this.pos < this.s.length) {
      const ch = this.s[this.pos++]!;
      if (ch === '\\') {
        const next = this.s[this.pos++] ?? '';
        if (next === 'n') out += '\n';
        else if (next === 'r') out += '\r';
        else if (next === 't') out += '\t';
        else if (next === 'b') out += '\b';
        else if (next === 'f') out += '\f';
        else if (next === '\n') continue;
        else if (next === '\r') {
          if (this.s[this.pos] === '\n') this.pos += 1;
          continue;
        } else if (/[0-7]/.test(next)) {
          let oct = next;
          while (oct.length < 3 && /[0-7]/.test(this.s[this.pos] ?? '')) oct += this.s[this.pos++]!;
          out += String.fromCharCode(parseInt(oct, 8) & 0xff);
        } else out += next;
      } else if (ch === '(') {
        depth += 1;
        out += ch;
      } else if (ch === ')') {
        depth -= 1;
        if (depth === 0) break;
        out += ch;
      } else out += ch;
    }
    return out;
  }

  hexString(): string {
    this.pos += 1;
    const start = this.pos;
    while (this.pos < this.s.length && this.s[this.pos] !== '>') this.pos += 1;
    const raw = this.s.slice(start, this.pos).replace(/\s+/g, '');
    this.pos += 1;
    let out = '';
    for (let i = 0; i < raw.length; i += 2) {
      const pair = raw.slice(i, i + 2).padEnd(2, '0');
      out += String.fromCharCode(parseInt(pair, 16));
    }
    return out;
  }

  number(): number {
    const start = this.pos;
    if (this.s[this.pos] === '+' || this.s[this.pos] === '-') this.pos += 1;
    while (this.pos < this.s.length && /[0-9.]/.test(this.s[this.pos]!)) this.pos += 1;
    return Number(this.s.slice(start, this.pos));
  }

  object(): PdfObj {
    this.skipWs();
    const ch = this.s[this.pos];
    if (ch === undefined) return null;
    if (ch === '<' && this.s[this.pos + 1] === '<') {
      this.pos += 2;
      const map = new Map<string, PdfObj>();
      while (this.pos < this.s.length) {
        this.skipWs();
        if (this.s[this.pos] === '>' && this.s[this.pos + 1] === '>') {
          this.pos += 2;
          break;
        }
        if (this.s[this.pos] !== '/') break;
        const key = this.name();
        const value = this.object();
        map.set(key, value);
      }
      return new PdfDict(map);
    }
    if (ch === '<') return this.hexString();
    if (ch === '[') {
      this.pos += 1;
      const list: PdfObj[] = [];
      while (this.pos < this.s.length) {
        this.skipWs();
        if (this.s[this.pos] === ']') {
          this.pos += 1;
          break;
        }
        const before = this.pos;
        list.push(this.object());
        if (this.pos === before) break;
      }
      return list;
    }
    if (ch === '(') return this.literalString();
    if (ch === '/') return new PdfName(this.name());
    if (ch === ']' || ch === '>' || ch === ')' || ch === '}') {
      this.pos += 1;
      return null;
    }
    if (ch === '+' || ch === '-' || ch === '.' || (ch >= '0' && ch <= '9')) {
      const first = this.number();
      const save = this.pos;
      this.skipWs();
      if (/[0-9]/.test(this.s[this.pos] ?? '')) {
        const second = this.number();
        this.skipWs();
        if (this.s[this.pos] === 'R' && !/[A-Za-z]/.test(this.s[this.pos + 1] ?? '')) {
          this.pos += 1;
          return new PdfRef(first, second);
        }
      }
      this.pos = save;
      return first;
    }
    const word = this.word();
    if (word === 'true') return true;
    if (word === 'false') return false;
    if (word === 'null') return null;
    if (word === '') {
      this.pos += 1;
      return null;
    }
    return new PdfName(word);
  }
}

/* ------------------------------------------------------------------ stream filters */

function asciiHexDecode(data: Uint8Array): Uint8Array {
  const text = latin1(data).replace(/>.*$/s, '').replace(/\s+/g, '');
  const out = new Uint8Array(Math.ceil(text.length / 2));
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(text.slice(i * 2, i * 2 + 2).padEnd(2, '0'), 16);
  return out;
}

function ascii85Decode(data: Uint8Array): Uint8Array {
  const text = latin1(data).replace(/~>.*$/s, '').replace(/\s+/g, '');
  const out: number[] = [];
  let tuple = 0;
  let count = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === 'z' && count === 0) {
      out.push(0, 0, 0, 0);
      continue;
    }
    const value = ch.charCodeAt(0) - 33;
    if (value < 0 || value > 84) continue;
    tuple = tuple * 85 + value;
    count += 1;
    if (count === 5) {
      out.push((tuple >>> 24) & 255, (tuple >>> 16) & 255, (tuple >>> 8) & 255, tuple & 255);
      tuple = 0;
      count = 0;
    }
  }
  if (count > 0) {
    for (let i = count; i < 5; i += 1) tuple = tuple * 85 + 84;
    const bytes = [(tuple >>> 24) & 255, (tuple >>> 16) & 255, (tuple >>> 8) & 255, tuple & 255];
    out.push(...bytes.slice(0, count - 1));
  }
  return Uint8Array.from(out);
}

function runLengthDecode(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 0;
  while (i < data.length) {
    const length = data[i++]!;
    if (length === 128) break;
    if (length < 128) {
      for (let k = 0; k <= length && i < data.length; k += 1) out.push(data[i++]!);
    } else {
      const value = data[i++] ?? 0;
      for (let k = 0; k < 257 - length; k += 1) out.push(value);
    }
  }
  return Uint8Array.from(out);
}

function pngUnpredict(data: Uint8Array, columns: number, colors: number, bpc: number): Uint8Array {
  const bpp = Math.max(1, Math.ceil((colors * bpc) / 8));
  const rowLength = Math.ceil((columns * colors * bpc) / 8);
  const rows = Math.floor(data.length / (rowLength + 1));
  const out = new Uint8Array(rows * rowLength);
  let prev = new Uint8Array(rowLength);
  for (let y = 0; y < rows; y += 1) {
    const filter = data[y * (rowLength + 1)]!;
    const row = data.subarray(y * (rowLength + 1) + 1, (y + 1) * (rowLength + 1));
    const cur = new Uint8Array(rowLength);
    for (let x = 0; x < rowLength; x += 1) {
      const raw = row[x] ?? 0;
      const left = x >= bpp ? cur[x - bpp]! : 0;
      const up = prev[x] ?? 0;
      const upLeft = x >= bpp ? prev[x - bpp]! : 0;
      let value = raw;
      if (filter === 1) value = raw + left;
      else if (filter === 2) value = raw + up;
      else if (filter === 3) value = raw + ((left + up) >> 1);
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        value = raw + (pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft);
      }
      cur[x] = value & 0xff;
    }
    out.set(cur, y * rowLength);
    prev = cur;
  }
  return out;
}

type DecodedStream = { data: Uint8Array; jpeg: boolean };

function decodeStream(stream: PdfStream, resolve: (obj: PdfObj | undefined) => PdfObj | undefined): DecodedStream {
  const filterObj = resolve(stream.dict.get('Filter'));
  const filters: string[] = [];
  if (filterObj instanceof PdfName) filters.push(filterObj.name);
  else if (Array.isArray(filterObj)) {
    for (const item of filterObj) {
      const resolved = resolve(item);
      if (resolved instanceof PdfName) filters.push(resolved.name);
    }
  }
  const parmsObj = resolve(stream.dict.get('DecodeParms'));
  const parmsList: Array<PdfDict | null> = [];
  if (parmsObj instanceof PdfDict) parmsList.push(parmsObj);
  else if (Array.isArray(parmsObj)) {
    for (const item of parmsObj) {
      const resolved = resolve(item);
      parmsList.push(resolved instanceof PdfDict ? resolved : null);
    }
  }
  let data = stream.raw;
  let jpeg = false;
  for (let i = 0; i < filters.length; i += 1) {
    const filter = filters[i]!;
    const parms = parmsList[i] ?? null;
    if (filter === 'FlateDecode' || filter === 'Fl') {
      data = new Uint8Array(inflateSync(data));
      const predictor = parms === null ? 1 : Number(resolve(parms.get('Predictor')) ?? 1);
      if (predictor >= 10) {
        const columns = Number(resolve(parms?.get('Columns')) ?? 1);
        const colors = Number(resolve(parms?.get('Colors')) ?? 1);
        const bpc = Number(resolve(parms?.get('BitsPerComponent')) ?? 8);
        data = pngUnpredict(data, columns, colors, bpc);
      }
    } else if (filter === 'ASCIIHexDecode' || filter === 'AHx') {
      data = asciiHexDecode(data);
    } else if (filter === 'ASCII85Decode' || filter === 'A85') {
      data = ascii85Decode(data);
    } else if (filter === 'RunLengthDecode' || filter === 'RL') {
      data = runLengthDecode(data);
    } else if (filter === 'DCTDecode' || filter === 'DCT') {
      jpeg = true;
    } else {
      throw new Error(`unsupported PDF filter ${filter}`);
    }
  }
  return { data, jpeg };
}

/* ------------------------------------------------------------------ PDF document */

type PdfDocument = {
  objects: Map<number, PdfObj>;
  resolve: (obj: PdfObj | undefined) => PdfObj | undefined;
  pages: PdfDict[];
};

function parsePdfObjects(text: string): Map<number, PdfObj> {
  const objects = new Map<number, PdfObj>();
  const pattern = /(\d+)\s+(\d+)\s+obj\b/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const num = Number(match[1]);
    const parser = new PdfParser(text);
    parser.pos = pattern.lastIndex;
    let value: PdfObj;
    try {
      value = parser.object();
    } catch {
      continue;
    }
    parser.skipWs();
    if (text.startsWith('stream', parser.pos) && value instanceof PdfDict) {
      let start = parser.pos + 6;
      if (text[start] === '\r') start += 1;
      if (text[start] === '\n') start += 1;
      let length = -1;
      const lengthObj = value.get('Length');
      if (typeof lengthObj === 'number') length = lengthObj;
      let end = length >= 0 ? start + length : text.indexOf('endstream', start);
      if (end < 0 || end > text.length) end = text.indexOf('endstream', start);
      if (end < 0) end = text.length;
      const raw = bytesOf(text.slice(start, end));
      objects.set(num, new PdfStream(value, raw));
      const after = text.indexOf('endstream', end);
      pattern.lastIndex = after >= 0 ? after + 9 : end;
    } else {
      objects.set(num, value);
      pattern.lastIndex = parser.pos;
    }
  }
  return objects;
}

function loadPdf(bytes: Uint8Array): PdfDocument {
  const text = latin1(bytes);
  if (!text.startsWith('%PDF')) throw new Error('not a PDF file');
  const objects = parsePdfObjects(text);
  const resolve = (obj: PdfObj | undefined, depth = 0): PdfObj | undefined => {
    let current = obj;
    let guard = depth;
    while (current instanceof PdfRef && guard < 16) {
      current = objects.get(current.num);
      guard += 1;
    }
    return current;
  };
  // Object streams (/Type /ObjStm) hold compressed objects.
  for (const value of [...objects.values()]) {
    if (!(value instanceof PdfStream)) continue;
    const type = resolve(value.dict.get('Type'));
    if (!(type instanceof PdfName) || type.name !== 'ObjStm') continue;
    try {
      const decoded = decodeStream(value, resolve).data;
      const count = Number(resolve(value.dict.get('N')) ?? 0);
      const first = Number(resolve(value.dict.get('First')) ?? 0);
      const header = latin1(decoded.subarray(0, first)).trim().split(/\s+/).map(Number);
      for (let i = 0; i < count; i += 1) {
        const num = header[i * 2];
        const offset = header[i * 2 + 1];
        if (num === undefined || offset === undefined) continue;
        const parser = new PdfParser(latin1(decoded.subarray(first + offset)));
        try {
          objects.set(num, parser.object());
        } catch {
          // skip broken object
        }
      }
    } catch {
      // skip broken object stream
    }
  }
  // Pages: find the catalog, then walk the page tree.
  const pages: PdfDict[] = [];
  const collect = (node: PdfObj | undefined, inherited: Map<string, PdfObj>, depth: number): void => {
    if (depth > 32) return;
    const resolved = resolve(node);
    if (!(resolved instanceof PdfDict)) return;
    const merged = new Map(inherited);
    for (const key of ['MediaBox', 'CropBox', 'Resources', 'Rotate']) {
      const value = resolved.get(key);
      if (value !== undefined) merged.set(key, value);
    }
    const type = resolve(resolved.get('Type'));
    const typeName = type instanceof PdfName ? type.name : '';
    if (typeName === 'Pages' || resolved.get('Kids') !== undefined) {
      const kids = resolve(resolved.get('Kids'));
      if (Array.isArray(kids)) for (const kid of kids) collect(kid, merged, depth + 1);
      return;
    }
    if (typeName === 'Page') {
      const page = new PdfDict(new Map([...merged, ...resolved.map]));
      pages.push(page);
    }
  };
  let catalog: PdfDict | null = null;
  for (const value of objects.values()) {
    if (value instanceof PdfDict) {
      const type = resolve(value.get('Type'));
      if (type instanceof PdfName && type.name === 'Catalog') {
        catalog = value;
        break;
      }
    }
  }
  if (catalog !== null) collect(catalog.get('Pages'), new Map(), 0);
  if (pages.length === 0) {
    for (const value of objects.values()) {
      if (value instanceof PdfDict) {
        const type = resolve(value.get('Type'));
        if (type instanceof PdfName && type.name === 'Page') pages.push(value);
      }
    }
  }
  return { objects, resolve, pages };
}

/* ------------------------------------------------------------------ content stream interpreter */

type Matrix = [number, number, number, number, number, number];

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

function mulMatrix(a: Matrix, b: Matrix): Matrix {
  return [
    a[0] * b[0] + a[1] * b[2],
    a[0] * b[1] + a[1] * b[3],
    a[2] * b[0] + a[3] * b[2],
    a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4],
    a[4] * b[1] + a[5] * b[3] + b[5],
  ];
}

function applyMatrix(m: Matrix, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

type SubPath = { nodes: ShapeNode[]; closed: boolean };

type InterpreterContext = {
  pageWidth: number;
  pageHeight: number;
  pageX: number;
  pageY: number;
  shapes: ShapeItem[];
  texts: VectorText[];
  images: VectorImage[];
  skipped: string[];
  resolve: (obj: PdfObj | undefined) => PdfObj | undefined;
  maxShapes: number;
};

type GraphicsState = {
  ctm: Matrix;
  fill: string;
  stroke: string;
  lineWidth: number;
  fontName: string;
  fontSize: number;
};

function cloneState(state: GraphicsState): GraphicsState {
  return { ...state, ctm: [...state.ctm] as Matrix };
}

function toCanvas(ctx: InterpreterContext, x: number, y: number): { x: number; y: number } {
  return {
    x: round(clamp((x - ctx.pageX) / ctx.pageWidth, -1, 2)),
    y: round(clamp(1 - (y - ctx.pageY) / ctx.pageHeight, -1, 2)),
  };
}

function colorFromOperands(values: number[]): string {
  if (values.length >= 4) {
    const [c, m, y, k] = values as [number, number, number, number];
    return hex((1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k));
  }
  if (values.length === 3) return hex(values[0]!, values[1]!, values[2]!);
  if (values.length === 1) return hex(values[0]!, values[0]!, values[0]!);
  return '#000000';
}

function emitPath(ctx: InterpreterContext, subpaths: SubPath[], state: GraphicsState, fill: boolean, stroke: boolean): void {
  const minSide = Math.min(ctx.pageWidth, ctx.pageHeight);
  for (const subpath of subpaths) {
    if (ctx.shapes.length >= ctx.maxShapes) return;
    if (subpath.nodes.length < 2) continue;
    const nodes = subpath.nodes.map((node) => {
      const p = toCanvas(ctx, node.x, node.y);
      const out: ShapeNode = { x: p.x, y: p.y };
      if (node.in !== undefined) {
        const q = toCanvas(ctx, node.x + node.in.x, node.y + node.in.y);
        out.in = { x: round(q.x - p.x), y: round(q.y - p.y) };
      }
      if (node.out !== undefined) {
        const q = toCanvas(ctx, node.x + node.out.x, node.y + node.out.y);
        out.out = { x: round(q.x - p.x), y: round(q.y - p.y) };
      }
      return out;
    });
    const hasHandles = nodes.some((node) => node.in !== undefined || node.out !== undefined);
    const xs = subpath.nodes.map((node) => node.x);
    const ys = subpath.nodes.map((node) => node.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const uniqueX = new Set(subpath.nodes.map((node) => Math.round(node.x * 1000)));
    const uniqueY = new Set(subpath.nodes.map((node) => Math.round(node.y * 1000)));
    const axisRect = !hasHandles && subpath.closed && subpath.nodes.length === 4 && uniqueX.size === 2 && uniqueY.size === 2;
    const fillStyle: ShapeItem['fill'] = { enabled: fill, color: state.fill, opacity: 1, gradient: null };
    const strokeStyle: ShapeItem['stroke'] = {
      enabled: stroke,
      color: state.stroke,
      width: round(clamp(state.lineWidth / Math.max(1, minSide), 0.0005, 0.5)),
      opacity: 1,
      cap: 'round',
    };
    if (axisRect) {
      const a = toCanvas(ctx, minX, minY);
      const b = toCanvas(ctx, maxX, maxY);
      ctx.shapes.push({
        kind: 'rect',
        center: { x: round((a.x + b.x) / 2), y: round((a.y + b.y) / 2) },
        size: { w: round(clamp(Math.abs(b.x - a.x), 0.001, 4)), h: round(clamp(Math.abs(b.y - a.y), 0.001, 4)) },
        roundness: 0,
        closed: true,
        fill: fillStyle,
        stroke: strokeStyle,
        operators: [],
        keys: [],
      });
      continue;
    }
    ctx.shapes.push({
      kind: 'path',
      nodes: nodes.slice(0, SHAPE_MAX_NODES),
      closed: subpath.closed,
      roundness: 0,
      fill: fillStyle,
      stroke: strokeStyle,
      operators: [],
      keys: [],
    });
  }
}

function imageFromXObject(ctx: InterpreterContext, name: string, stream: PdfStream, state: GraphicsState): void {
  const width = Number(ctx.resolve(stream.dict.get('Width')) ?? 0);
  const height = Number(ctx.resolve(stream.dict.get('Height')) ?? 0);
  if (width <= 0 || height <= 0) return;
  const colorSpaceObj = ctx.resolve(stream.dict.get('ColorSpace'));
  let colorSpace = 'DeviceRGB';
  if (colorSpaceObj instanceof PdfName) colorSpace = colorSpaceObj.name;
  else if (Array.isArray(colorSpaceObj)) {
    const first = ctx.resolve(colorSpaceObj[0]);
    if (first instanceof PdfName) colorSpace = first.name;
  }
  const bpc = Number(ctx.resolve(stream.dict.get('BitsPerComponent')) ?? 8);
  const corners = [
    applyMatrix(state.ctm, 0, 0),
    applyMatrix(state.ctm, 1, 0),
    applyMatrix(state.ctm, 1, 1),
    applyMatrix(state.ctm, 0, 1),
  ];
  const xs = corners.map((c) => c[0]);
  const ys = corners.map((c) => c[1]);
  const a = toCanvas(ctx, Math.min(...xs), Math.max(...ys));
  const b = toCanvas(ctx, Math.max(...xs), Math.min(...ys));
  try {
    const decoded = decodeStream(stream, ctx.resolve);
    if (decoded.jpeg) {
      ctx.images.push({
        name,
        x: a.x,
        y: a.y,
        width: round(b.x - a.x),
        height: round(b.y - a.y),
        pixelWidth: width,
        pixelHeight: height,
        format: 'jpeg',
        jpeg: decoded.data,
      });
      return;
    }
    if (bpc !== 8) {
      ctx.skipped.push(`image ${name}: ${bpc}-bit`);
      return;
    }
    const rgba = new Uint8Array(width * height * 4);
    const channels = colorSpace === 'DeviceGray' ? 1 : colorSpace === 'DeviceCMYK' ? 4 : 3;
    for (let i = 0; i < width * height; i += 1) {
      const r = decoded.data[i * channels] ?? 0;
      const g = channels === 1 ? r : decoded.data[i * channels + 1] ?? 0;
      const bl = channels === 1 ? r : decoded.data[i * channels + 2] ?? 0;
      if (channels === 4) {
        const k = decoded.data[i * channels + 3] ?? 0;
        rgba[i * 4] = Math.round(r * (1 - k / 255));
        rgba[i * 4 + 1] = Math.round(g * (1 - k / 255));
        rgba[i * 4 + 2] = Math.round(bl * (1 - k / 255));
      } else {
        rgba[i * 4] = r;
        rgba[i * 4 + 1] = g;
        rgba[i * 4 + 2] = bl;
      }
      rgba[i * 4 + 3] = 255;
    }
    ctx.images.push({
      name,
      x: a.x,
      y: a.y,
      width: round(b.x - a.x),
      height: round(b.y - a.y),
      pixelWidth: width,
      pixelHeight: height,
      format: 'rgba',
      rgba,
    });
  } catch (error) {
    ctx.skipped.push(`image ${name}: ${String(error)}`);
  }
}

function interpretContent(content: string, ctx: InterpreterContext, resources: PdfDict | null, initial: GraphicsState, depth: number): void {
  if (depth > 8) return;
  const parser = new PdfParser(content);
  const operands: PdfObj[] = [];
  let state = cloneState(initial);
  const stack: GraphicsState[] = [];
  let subpaths: SubPath[] = [];
  let current: SubPath | null = null;
  let textMatrix: Matrix = [...IDENTITY] as Matrix;
  let lineMatrix: Matrix = [...IDENTITY] as Matrix;
  const nums = (): number[] => operands.filter((o): o is number => typeof o === 'number');
  const lastNum = (index = -1): number => {
    const list = nums();
    return list.at(index) ?? 0;
  };
  const addNode = (x: number, y: number): ShapeNode => {
    if (current === null) {
      current = { nodes: [], closed: false };
      subpaths.push(current);
    }
    const node: ShapeNode = { x, y };
    current.nodes.push(node);
    return node;
  };
  const ensureCurrent = (): SubPath => {
    if (current === null) {
      current = { nodes: [], closed: false };
      subpaths.push(current);
    }
    return current;
  };
  const showText = (text: string): void => {
    if (text.length === 0) return;
    const combined = mulMatrix(textMatrix, state.ctm);
    const [px, py] = applyMatrix(combined, 0, 0);
    const scale = Math.hypot(combined[0], combined[1]);
    const p = toCanvas(ctx, px, py);
    const fontSize = round(state.fontSize * scale);
    ctx.texts.push({
      value: text,
      x: p.x,
      y: p.y,
      fontSize: fontSize > 0 ? fontSize : 12,
      color: state.fill,
      ...(state.fontName === '' ? {} : { fontName: state.fontName }),
    });
    textMatrix = mulMatrix([1, 0, 0, 1, state.fontSize * 0.5 * text.length, 0], textMatrix);
  };

  while (parser.pos < content.length) {
    parser.skipWs();
    if (parser.pos >= content.length) break;
    const ch = content[parser.pos]!;
    if (ch === '/' || ch === '(' || ch === '<' || ch === '[' || ch === '+' || ch === '-' || ch === '.' || (ch >= '0' && ch <= '9')) {
      const before = parser.pos;
      const value = parser.object();
      if (parser.pos === before) parser.pos += 1;
      operands.push(value);
      continue;
    }
    const op = parser.word();
    if (op === '') {
      parser.pos += 1;
      continue;
    }
    const list = nums();
    switch (op) {
      case 'q':
        stack.push(cloneState(state));
        break;
      case 'Q':
        if (stack.length > 0) state = stack.pop()!;
        break;
      case 'cm': {
        const m = list.slice(-6);
        if (m.length === 6) state.ctm = mulMatrix(m as Matrix, state.ctm);
        break;
      }
      case 'w':
        state.lineWidth = lastNum();
        break;
      case 'rg':
      case 'sc':
      case 'scn':
        state.fill = colorFromOperands(list.slice(-4));
        break;
      case 'RG':
      case 'SC':
      case 'SCN':
        state.stroke = colorFromOperands(list.slice(-4));
        break;
      case 'g':
        state.fill = colorFromOperands([lastNum()]);
        break;
      case 'G':
        state.stroke = colorFromOperands([lastNum()]);
        break;
      case 'k':
        state.fill = colorFromOperands(list.slice(-4));
        break;
      case 'K':
        state.stroke = colorFromOperands(list.slice(-4));
        break;
      case 'm': {
        const [x, y] = applyMatrix(state.ctm, lastNum(-2), lastNum(-1));
        current = { nodes: [{ x, y }], closed: false };
        subpaths.push(current);
        break;
      }
      case 'l': {
        const [x, y] = applyMatrix(state.ctm, lastNum(-2), lastNum(-1));
        addNode(x, y);
        break;
      }
      case 'c': {
        const [x1, y1] = applyMatrix(state.ctm, lastNum(-6), lastNum(-5));
        const [x2, y2] = applyMatrix(state.ctm, lastNum(-4), lastNum(-3));
        const [x3, y3] = applyMatrix(state.ctm, lastNum(-2), lastNum(-1));
        const path = ensureCurrent();
        const prev = path.nodes.at(-1);
        if (prev !== undefined) prev.out = { x: x1 - prev.x, y: y1 - prev.y };
        path.nodes.push({ x: x3, y: y3, in: { x: x2 - x3, y: y2 - y3 } });
        break;
      }
      case 'v': {
        const [x2, y2] = applyMatrix(state.ctm, lastNum(-4), lastNum(-3));
        const [x3, y3] = applyMatrix(state.ctm, lastNum(-2), lastNum(-1));
        const path = ensureCurrent();
        const prev = path.nodes.at(-1);
        if (prev !== undefined) prev.out = { x: prev.x - prev.x, y: prev.y - prev.y };
        path.nodes.push({ x: x3, y: y3, in: { x: x2 - x3, y: y2 - y3 } });
        break;
      }
      case 'y': {
        const [x1, y1] = applyMatrix(state.ctm, lastNum(-4), lastNum(-3));
        const [x3, y3] = applyMatrix(state.ctm, lastNum(-2), lastNum(-1));
        const path = ensureCurrent();
        const prev = path.nodes.at(-1);
        if (prev !== undefined) prev.out = { x: x1 - prev.x, y: y1 - prev.y };
        path.nodes.push({ x: x3, y: y3, in: { x: x3 - x3, y: y3 - y3 } });
        break;
      }
      case 're': {
        const x = lastNum(-4);
        const y = lastNum(-3);
        const w = lastNum(-2);
        const h = lastNum(-1);
        const corners: Array<[number, number]> = [
          [x, y],
          [x + w, y],
          [x + w, y + h],
          [x, y + h],
        ];
        const nodes = corners.map(([cx, cy]) => {
          const [tx, ty] = applyMatrix(state.ctm, cx, cy);
          return { x: tx, y: ty };
        });
        subpaths.push({ nodes, closed: true });
        current = null;
        break;
      }
      case 'h':
        if (current !== null) current.closed = true;
        break;
      case 'S':
      case 's':
        if (op === 's' && current !== null) current.closed = true;
        emitPath(ctx, subpaths, state, false, true);
        subpaths = [];
        current = null;
        break;
      case 'f':
      case 'F':
      case 'f*':
        emitPath(ctx, subpaths, state, true, false);
        subpaths = [];
        current = null;
        break;
      case 'B':
      case 'B*':
      case 'b':
      case 'b*':
        emitPath(ctx, subpaths, state, true, true);
        subpaths = [];
        current = null;
        break;
      case 'n':
        subpaths = [];
        current = null;
        break;
      case 'BT':
        textMatrix = [...IDENTITY] as Matrix;
        lineMatrix = [...IDENTITY] as Matrix;
        break;
      case 'ET':
        break;
      case 'Tf': {
        const nameObj = operands.find((o) => o instanceof PdfName);
        if (nameObj instanceof PdfName) state.fontName = nameObj.name;
        state.fontSize = lastNum();
        break;
      }
      case 'Td': {
        lineMatrix = mulMatrix([1, 0, 0, 1, lastNum(-2), lastNum(-1)], lineMatrix);
        textMatrix = [...lineMatrix] as Matrix;
        break;
      }
      case 'TD': {
        lineMatrix = mulMatrix([1, 0, 0, 1, lastNum(-2), lastNum(-1)], lineMatrix);
        textMatrix = [...lineMatrix] as Matrix;
        break;
      }
      case 'Tm': {
        const m = list.slice(-6);
        if (m.length === 6) {
          textMatrix = m as Matrix;
          lineMatrix = m as Matrix;
        }
        break;
      }
      case 'T*':
        lineMatrix = mulMatrix([1, 0, 0, 1, 0, -state.fontSize], lineMatrix);
        textMatrix = [...lineMatrix] as Matrix;
        break;
      case 'Tj': {
        const str = operands.find((o) => typeof o === 'string');
        if (typeof str === 'string') showText(str);
        break;
      }
      case "'": {
        lineMatrix = mulMatrix([1, 0, 0, 1, 0, -state.fontSize], lineMatrix);
        textMatrix = [...lineMatrix] as Matrix;
        const str = operands.find((o) => typeof o === 'string');
        if (typeof str === 'string') showText(str);
        break;
      }
      case '"': {
        lineMatrix = mulMatrix([1, 0, 0, 1, 0, -state.fontSize], lineMatrix);
        textMatrix = [...lineMatrix] as Matrix;
        const str = operands.find((o) => typeof o === 'string');
        if (typeof str === 'string') showText(str);
        break;
      }
      case 'TJ': {
        const arr = operands.find((o) => Array.isArray(o));
        if (Array.isArray(arr)) {
          for (const item of arr) {
            if (typeof item === 'string') showText(item);
            else if (typeof item === 'number') textMatrix = mulMatrix([1, 0, 0, 1, (-item / 1000) * state.fontSize, 0], textMatrix);
          }
        }
        break;
      }
      case 'Do': {
        const nameObj = operands.find((o) => o instanceof PdfName);
        if (nameObj instanceof PdfName && resources !== null) {
          const xobjects = ctx.resolve(resources.get('XObject'));
          if (xobjects instanceof PdfDict) {
            const target = ctx.resolve(xobjects.get(nameObj.name));
            if (target instanceof PdfStream) {
              const subtype = ctx.resolve(target.dict.get('Subtype'));
              const subtypeName = subtype instanceof PdfName ? subtype.name : '';
              if (subtypeName === 'Image') {
                imageFromXObject(ctx, nameObj.name, target, state);
              } else if (subtypeName === 'Form') {
                try {
                  const decoded = decodeStream(target, ctx.resolve).data;
                  const matrixObj = ctx.resolve(target.dict.get('Matrix'));
                  let formState = cloneState(state);
                  if (Array.isArray(matrixObj) && matrixObj.length === 6 && matrixObj.every((v) => typeof v === 'number')) {
                    formState = { ...formState, ctm: mulMatrix(matrixObj as Matrix, formState.ctm) };
                  }
                  const formResources = ctx.resolve(target.dict.get('Resources'));
                  interpretContent(latin1(decoded), ctx, formResources instanceof PdfDict ? formResources : resources, formState, depth + 1);
                } catch (error) {
                  ctx.skipped.push(`form ${nameObj.name}: ${String(error)}`);
                }
              }
            }
          }
        }
        break;
      }
      default:
        break;
    }
    operands.length = 0;
  }
}

function pageBox(page: PdfDict, resolve: (obj: PdfObj | undefined) => PdfObj | undefined): [number, number, number, number] {
  for (const key of ['CropBox', 'MediaBox']) {
    const box = resolve(page.get(key));
    if (Array.isArray(box) && box.length === 4 && box.every((v) => typeof v === 'number')) {
      const [x0, y0, x1, y1] = box as [number, number, number, number];
      return [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];
    }
  }
  return [0, 0, 612, 792];
}

export function isPdf(bytes: Uint8Array): boolean {
  return bytes.length >= 5 && latin1(bytes.subarray(0, 5)) === '%PDF-';
}

/**
 * Import a PDF (or PDF-compatible Illustrator `.ai`) page as editable shapes, text runs and
 * images. Paths, fills, strokes, colours, transforms, text operators, image and form XObjects
 * and the common stream filters are supported; encrypted files are refused.
 */
export function importPdf(bytes: Uint8Array, options: { page?: number; maxShapes?: number } = {}): VectorImport {
  const doc = loadPdf(bytes);
  if (doc.pages.length === 0) throw new Error('PDF: no pages');
  const pageIndex = Math.max(0, Math.min(doc.pages.length - 1, options.page ?? 0));
  const page = doc.pages[pageIndex]!;
  if (doc.resolve(page.get('Encrypt')) !== undefined) throw new Error('PDF: encrypted files are not supported');
  const [x0, y0, x1, y1] = pageBox(page, doc.resolve);
  const pageWidth = Math.max(1, x1 - x0);
  const pageHeight = Math.max(1, y1 - y0);
  const ctx: InterpreterContext = {
    pageWidth,
    pageHeight,
    pageX: x0,
    pageY: y0,
    shapes: [],
    texts: [],
    images: [],
    skipped: [],
    resolve: doc.resolve,
    maxShapes: Math.max(1, Math.min(SHAPE_MAX_ITEMS, options.maxShapes ?? SHAPE_MAX_ITEMS)),
  };
  const contentsObj = doc.resolve(page.get('Contents'));
  const streams: PdfStream[] = [];
  if (contentsObj instanceof PdfStream) streams.push(contentsObj);
  else if (Array.isArray(contentsObj)) {
    for (const item of contentsObj) {
      const resolved = doc.resolve(item);
      if (resolved instanceof PdfStream) streams.push(resolved);
    }
  }
  let content = '';
  for (const stream of streams) {
    try {
      content += `${latin1(decodeStream(stream, doc.resolve).data)}\n`;
    } catch (error) {
      ctx.skipped.push(`content stream: ${String(error)}`);
    }
  }
  const resourcesObj = doc.resolve(page.get('Resources'));
  const resources = resourcesObj instanceof PdfDict ? resourcesObj : null;
  const initial: GraphicsState = { ctm: [...IDENTITY] as Matrix, fill: '#000000', stroke: '#000000', lineWidth: 1, fontName: '', fontSize: 12 };
  interpretContent(content, ctx, resources, initial, 0);
  return {
    width: pageWidth,
    height: pageHeight,
    shapes: ctx.shapes,
    texts: ctx.texts,
    images: ctx.images,
    skipped: ctx.skipped,
    pages: doc.pages.length,
  };
}

/* ------------------------------------------------------------------ EPS / PostScript */

type PsValue = number | string | boolean | PsValue[] | { proc: PsValue[] } | { name: string };

function tokenizePostScript(text: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === ' ' || ch === '\n' || ch === '\r' || ch === '\t' || ch === '\f' || ch === '\0') {
      i += 1;
      continue;
    }
    if (ch === '%') {
      while (i < text.length && text[i] !== '\n' && text[i] !== '\r') i += 1;
      continue;
    }
    if (ch === '(') {
      let depth = 1;
      let out = '(';
      i += 1;
      while (i < text.length && depth > 0) {
        const c = text[i++]!;
        if (c === '\\') {
          const next = text[i++] ?? '';
          out += next === 'n' ? '\n' : next === 'r' ? '\r' : next === 't' ? '\t' : next;
        } else if (c === '(') {
          depth += 1;
          out += c;
        } else if (c === ')') {
          depth -= 1;
          if (depth > 0) out += c;
        } else out += c;
      }
      tokens.push(out);
      continue;
    }
    if (ch === '<' && text[i + 1] === '<') {
      i += 2;
      continue;
    }
    if (ch === '>' && text[i + 1] === '>') {
      i += 2;
      continue;
    }
    if (ch === '{' || ch === '}' || ch === '[' || ch === ']') {
      tokens.push(ch);
      i += 1;
      continue;
    }
    if (ch === '<') {
      const end = text.indexOf('>', i);
      const raw = text.slice(i + 1, end < 0 ? text.length : end).replace(/\s+/g, '');
      let out = '';
      for (let k = 0; k < raw.length; k += 2) out += String.fromCharCode(parseInt(raw.slice(k, k + 2).padEnd(2, '0'), 16));
      tokens.push(`(${out})`);
      i = end < 0 ? text.length : end + 1;
      continue;
    }
    const start = i;
    while (i < text.length && !/[\s(){}<>\[\]%]/.test(text[i]!)) i += 1;
    if (i === start) {
      i += 1;
      continue;
    }
    tokens.push(text.slice(start, i));
  }
  return tokens;
}

function psToValue(token: string): PsValue | null {
  if (token.startsWith('/')) return { name: token.slice(1) };
  if (token.startsWith('(')) return token.slice(1);
  if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(token)) return Number(token);
  if (token === 'true') return true;
  if (token === 'false') return false;
  return null;
}

/**
 * Import an Encapsulated PostScript file (or a PostScript-only Illustrator file) as editable
 * shapes and text. A small PostScript interpreter covers the path, painting, colour, transform,
 * stack, dictionary, control-flow and text operators vector artwork uses.
 */
export function importEps(input: string | Uint8Array, options: { maxShapes?: number } = {}): VectorImport {
  const text = typeof input === 'string' ? input : latin1(input);
  const bboxMatch = /%%(?:HiRes)?BoundingBox:\s*([-0-9.]+)\s+([-0-9.]+)\s+([-0-9.]+)\s+([-0-9.]+)/.exec(text);
  const [bx0, by0, bx1, by1] = bboxMatch === null ? [0, 0, 612, 792] : [Number(bboxMatch[1]), Number(bboxMatch[2]), Number(bboxMatch[3]), Number(bboxMatch[4])];
  const pageWidth = Math.max(1, bx1 - bx0);
  const pageHeight = Math.max(1, by1 - by0);
  const ctx: InterpreterContext = {
    pageWidth,
    pageHeight,
    pageX: bx0,
    pageY: by0,
    shapes: [],
    texts: [],
    images: [],
    skipped: [],
    resolve: () => undefined,
    maxShapes: Math.max(1, Math.min(SHAPE_MAX_ITEMS, options.maxShapes ?? SHAPE_MAX_ITEMS)),
  };
  const tokens = tokenizePostScript(text);
  const stack: PsValue[] = [];
  const dict = new Map<string, PsValue>();
  const dictStack: Array<Map<string, PsValue>> = [dict];
  const gstates: Array<{ state: GraphicsState; subpaths: SubPath[]; current: SubPath | null }> = [];
  let state: GraphicsState = { ctm: [...IDENTITY] as Matrix, fill: '#000000', stroke: '#000000', lineWidth: 1, fontName: '', fontSize: 12 };
  let subpaths: SubPath[] = [];
  let current: SubPath | null = null;
  let curX = 0;
  let curY = 0;
  let steps = 0;
  const maxSteps = 2_000_000;
  const pop = (): PsValue | undefined => stack.pop();
  const num = (): number => {
    const value = pop();
    return typeof value === 'number' ? value : 0;
  };
  const lookup = (name: string): PsValue | undefined => {
    for (let i = dictStack.length - 1; i >= 0; i -= 1) {
      const found = dictStack[i]!.get(name);
      if (found !== undefined) return found;
    }
    return undefined;
  };
  const addNode = (x: number, y: number): void => {
    if (current === null) {
      current = { nodes: [], closed: false };
      subpaths.push(current);
    }
    current.nodes.push({ x, y });
  };
  const ensure = (): SubPath => {
    if (current === null) {
      current = { nodes: [], closed: false };
      subpaths.push(current);
    }
    return current;
  };
  const execTokens = (list: string[], depth: number): void => {
    if (depth > 24) return;
    let i = 0;
    while (i < list.length) {
      steps += 1;
      if (steps > maxSteps) return;
      const token = list[i++]!;
      if (token === '{') {
        const proc: string[] = [];
        let level = 1;
        while (i < list.length && level > 0) {
          const inner = list[i++]!;
          if (inner === '{') level += 1;
          if (inner === '}') {
            level -= 1;
            if (level === 0) break;
          }
          proc.push(inner);
        }
        stack.push({ proc: proc as PsValue[] });
        continue;
      }
      if (token === '[') {
        const arr: PsValue[] = [];
        while (i < list.length && list[i] !== ']') {
          const inner = list[i++]!;
          const value = psToValue(inner);
          if (value !== null) arr.push(value);
        }
        if (i < list.length) i += 1;
        stack.push(arr);
        continue;
      }
      const literal = psToValue(token);
      if (literal !== null) {
        stack.push(literal);
        continue;
      }
      const runProc = (value: PsValue | undefined): void => {
        if (value !== undefined && typeof value === 'object' && value !== null && 'proc' in value) {
          execTokens((value as { proc: PsValue[] }).proc.map((v) => (typeof v === 'string' ? v : String(v))), depth + 1);
        }
      };
      switch (token) {
        case 'moveto': {
          const y = num();
          const x = num();
          curX = x;
          curY = y;
          const [tx, ty] = applyMatrix(state.ctm, x, y);
          current = { nodes: [{ x: tx, y: ty }], closed: false };
          subpaths.push(current);
          break;
        }
        case 'rmoveto': {
          const dy = num();
          const dx = num();
          curX += dx;
          curY += dy;
          const [tx, ty] = applyMatrix(state.ctm, curX, curY);
          current = { nodes: [{ x: tx, y: ty }], closed: false };
          subpaths.push(current);
          break;
        }
        case 'lineto': {
          const y = num();
          const x = num();
          curX = x;
          curY = y;
          const [tx, ty] = applyMatrix(state.ctm, x, y);
          addNode(tx, ty);
          break;
        }
        case 'rlineto': {
          const dy = num();
          const dx = num();
          curX += dx;
          curY += dy;
          const [tx, ty] = applyMatrix(state.ctm, curX, curY);
          addNode(tx, ty);
          break;
        }
        case 'curveto': {
          const y3 = num();
          const x3 = num();
          const y2 = num();
          const x2 = num();
          const y1 = num();
          const x1 = num();
          curX = x3;
          curY = y3;
          const [tx1, ty1] = applyMatrix(state.ctm, x1, y1);
          const [tx2, ty2] = applyMatrix(state.ctm, x2, y2);
          const [tx3, ty3] = applyMatrix(state.ctm, x3, y3);
          const path = ensure();
          const prev = path.nodes.at(-1);
          if (prev !== undefined) prev.out = { x: tx1 - prev.x, y: ty1 - prev.y };
          path.nodes.push({ x: tx3, y: ty3, in: { x: tx2 - tx3, y: ty2 - ty3 } });
          break;
        }
        case 'closepath':
          if (current !== null) current.closed = true;
          break;
        case 'newpath':
          subpaths = [];
          current = null;
          break;
        case 'stroke':
        case 's':
          emitPath(ctx, subpaths, state, false, true);
          subpaths = [];
          current = null;
          break;
        case 'fill':
        case 'eofill':
        case 'f':
          emitPath(ctx, subpaths, state, true, false);
          subpaths = [];
          current = null;
          break;
        case 'b':
        case 'B':
          emitPath(ctx, subpaths, state, true, true);
          subpaths = [];
          current = null;
          break;
        case 'n':
          subpaths = [];
          current = null;
          break;
        case 'setrgbcolor': {
          const b = num();
          const g = num();
          const r = num();
          state.fill = hex(r, g, b);
          state.stroke = state.fill;
          break;
        }
        case 'setgray': {
          const g = num();
          state.fill = hex(g, g, g);
          state.stroke = state.fill;
          break;
        }
        case 'setcmykcolor': {
          const k = num();
          const y = num();
          const m = num();
          const c = num();
          state.fill = hex((1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k));
          state.stroke = state.fill;
          break;
        }
        case 'setlinewidth':
          state.lineWidth = num();
          break;
        case 'scale': {
          const sy = num();
          const sx = num();
          state.ctm = mulMatrix([sx, 0, 0, sy, 0, 0], state.ctm);
          break;
        }
        case 'translate': {
          const ty = num();
          const tx = num();
          state.ctm = mulMatrix([1, 0, 0, 1, tx, ty], state.ctm);
          break;
        }
        case 'rotate': {
          const deg = num();
          const rad = (deg * Math.PI) / 180;
          const c = Math.cos(rad);
          const s = Math.sin(rad);
          state.ctm = mulMatrix([c, s, -s, c, 0, 0], state.ctm);
          break;
        }
        case 'concat': {
          const m = stack.splice(-6).map((v) => (typeof v === 'number' ? v : 0));
          if (m.length === 6) state.ctm = mulMatrix(m as Matrix, state.ctm);
          break;
        }
        case 'gsave':
          gstates.push({ state: cloneState(state), subpaths, current });
          break;
        case 'grestore': {
          const saved = gstates.pop();
          if (saved !== undefined) {
            state = saved.state;
            subpaths = saved.subpaths;
            current = saved.current;
          }
          break;
        }
        case 'show': {
          const value = pop();
          if (typeof value === 'string') {
            const [px, py] = applyMatrix(state.ctm, curX, curY);
            const p = toCanvas(ctx, px, py);
            const scale = Math.hypot(state.ctm[0], state.ctm[1]);
            ctx.texts.push({ value, x: p.x, y: p.y, fontSize: round(state.fontSize * scale) || 12, color: state.fill });
          }
          break;
        }
        case 'def': {
          const value = pop();
          const key = pop();
          if (value !== undefined && key !== undefined && typeof key === 'object' && key !== null && 'name' in key) {
            dictStack[dictStack.length - 1]!.set((key as { name: string }).name, value);
          }
          break;
        }
        case 'bind':
          break;
        case 'dup': {
          const value = stack.at(-1);
          if (value !== undefined) stack.push(value);
          break;
        }
        case 'exch': {
          const a = pop();
          const b = pop();
          if (a !== undefined && b !== undefined) stack.push(a, b);
          break;
        }
        case 'pop':
          pop();
          break;
        case 'copy': {
          const count = num();
          const items = stack.slice(-count);
          stack.push(...items);
          break;
        }
        case 'index': {
          const n = num();
          const value = stack.at(-1 - n);
          if (value !== undefined) stack.push(value);
          break;
        }
        case 'roll': {
          const j = num();
          const n = num();
          if (n > 0) {
            const items = stack.splice(-n);
            const shift = ((j % n) + n) % n;
            stack.push(...items.slice(n - shift), ...items.slice(0, n - shift));
          }
          break;
        }
        case 'add': {
          const b = num();
          const a = num();
          stack.push(a + b);
          break;
        }
        case 'sub': {
          const b = num();
          const a = num();
          stack.push(a - b);
          break;
        }
        case 'mul': {
          const b = num();
          const a = num();
          stack.push(a * b);
          break;
        }
        case 'div': {
          const b = num();
          const a = num();
          stack.push(b === 0 ? 0 : a / b);
          break;
        }
        case 'idiv': {
          const b = num();
          const a = num();
          stack.push(b === 0 ? 0 : Math.trunc(a / b));
          break;
        }
        case 'mod': {
          const b = num();
          const a = num();
          stack.push(b === 0 ? 0 : a % b);
          break;
        }
        case 'neg': {
          stack.push(-num());
          break;
        }
        case 'abs': {
          stack.push(Math.abs(num()));
          break;
        }
        case 'sqrt': {
          stack.push(Math.sqrt(num()));
          break;
        }
        case 'sin': {
          stack.push(Math.sin((num() * Math.PI) / 180));
          break;
        }
        case 'cos': {
          stack.push(Math.cos((num() * Math.PI) / 180));
          break;
        }
        case 'atan': {
          const x = num();
          const y = num();
          stack.push((Math.atan2(y, x) * 180) / Math.PI);
          break;
        }
        case 'exp': {
          const b = num();
          const a = num();
          stack.push(a ** b);
          break;
        }
        case 'log': {
          stack.push(Math.log10(num()));
          break;
        }
        case 'floor': {
          stack.push(Math.floor(num()));
          break;
        }
        case 'ceiling': {
          stack.push(Math.ceil(num()));
          break;
        }
        case 'round': {
          stack.push(Math.round(num()));
          break;
        }
        case 'truncate': {
          stack.push(Math.trunc(num()));
          break;
        }
        case 'eq': {
          const b = pop();
          const a = pop();
          stack.push(a === b);
          break;
        }
        case 'ne': {
          const b = pop();
          const a = pop();
          stack.push(a !== b);
          break;
        }
        case 'gt': {
          const b = num();
          const a = num();
          stack.push(a > b);
          break;
        }
        case 'lt': {
          const b = num();
          const a = num();
          stack.push(a < b);
          break;
        }
        case 'ge': {
          const b = num();
          const a = num();
          stack.push(a >= b);
          break;
        }
        case 'le': {
          const b = num();
          const a = num();
          stack.push(a <= b);
          break;
        }
        case 'and': {
          const b = pop();
          const a = pop();
          stack.push(typeof a === 'boolean' && typeof b === 'boolean' ? a && b : Number(a) & Number(b));
          break;
        }
        case 'or': {
          const b = pop();
          const a = pop();
          stack.push(typeof a === 'boolean' && typeof b === 'boolean' ? a || b : Number(a) | Number(b));
          break;
        }
        case 'not': {
          const a = pop();
          stack.push(typeof a === 'boolean' ? !a : ~Number(a));
          break;
        }
        case 'if': {
          const proc = pop();
          const cond = pop();
          if (cond === true) runProc(proc);
          break;
        }
        case 'ifelse': {
          const procFalse = pop();
          const procTrue = pop();
          const cond = pop();
          runProc(cond === true ? procTrue : procFalse);
          break;
        }
        case 'for': {
          const proc = pop();
          const limit = num();
          const increment = num();
          const start = num();
          if (increment !== 0) {
            for (let v = start; increment > 0 ? v <= limit : v >= limit; v += increment) {
              stack.push(v);
              runProc(proc);
              if (steps > maxSteps) break;
            }
          }
          break;
        }
        case 'repeat': {
          const proc = pop();
          const count = Math.min(10000, Math.max(0, Math.round(num())));
          for (let k = 0; k < count; k += 1) {
            runProc(proc);
            if (steps > maxSteps) break;
          }
          break;
        }
        case 'dict': {
          num();
          stack.push({ proc: [] });
          break;
        }
        case 'begin':
          dictStack.push(new Map());
          break;
        case 'end':
          if (dictStack.length > 1) dictStack.pop();
          break;
        case 'currentdict':
          stack.push({ proc: [] });
          break;
        case 'array': {
          const count = Math.max(0, Math.min(1024, Math.round(num())));
          stack.push(new Array<PsValue>(count).fill(0));
          break;
        }
        case 'put': {
          const value = pop();
          const index = num();
          const arr = pop();
          if (Array.isArray(arr) && value !== undefined) arr[index] = value;
          break;
        }
        case 'get': {
          const index = num();
          const arr = pop();
          stack.push(Array.isArray(arr) ? arr[index] ?? 0 : 0);
          break;
        }
        case 'load': {
          const key = pop();
          if (key !== undefined && typeof key === 'object' && key !== null && 'name' in key) {
            const value = lookup((key as { name: string }).name);
            if (value !== undefined) stack.push(value);
          }
          break;
        }
        case 'store': {
          const value = pop();
          const key = pop();
          if (value !== undefined && key !== undefined && typeof key === 'object' && key !== null && 'name' in key) {
            dictStack[dictStack.length - 1]!.set((key as { name: string }).name, value);
          }
          break;
        }
        case 'exec': {
          const value = pop();
          if (value !== undefined && typeof value === 'object' && value !== null && 'proc' in value) {
            execTokens((value as { proc: PsValue[] }).proc.map((v) => (typeof v === 'string' ? v : String(v))), depth + 1);
          }
          break;
        }
        case 'findfont':
        case 'scalefont':
        case 'makefont':
        case 'setfont': {
          if (token === 'scalefont') {
            const size = num();
            pop();
            state.fontSize = size;
            stack.push({ proc: [] });
          } else if (token === 'findfont') {
            pop();
            stack.push({ proc: [] });
          } else if (token === 'setfont') {
            pop();
          }
          break;
        }
        case 'save':
          stack.push(0);
          break;
        case 'restore':
          pop();
          break;
        case 'setdash':
        case 'setlinecap':
        case 'setlinejoin':
        case 'setmiterlimit':
        case 'setcachedevice':
        case 'setcachedevice2':
        case 'setcharwidth':
        case 'showpage':
        case 'clip':
        case 'eoclip':
        case 'charpath':
        case 'widthshow':
        case 'ashow':
        case 'awidthshow':
        case 'kshow':
        case 'image':
        case 'colorimage':
        case 'imagemask':
        case 'setcolorspace':
        case 'setcolor':
        case 'currentpoint':
        case 'currentrgbcolor':
        case 'currentgray':
        case 'currentlinewidth':
        case 'currentfont':
        case 'currentmatrix':
        case 'setmatrix':
        case 'matrix':
        case 'identmatrix':
        case 'transform':
        case 'itransform':
        case 'dtransform':
        case 'pathbbox':
        case 'clippath':
        case 'gsave2':
        case 'grestore2':
        case 'systemdict':
        case 'userdict':
        case 'known':
        case 'where':
        case 'length':
        case 'string':
        case 'cvx':
        case 'cvlit':
        case 'cvi':
        case 'cvr':
        case 'cvs':
        case 'print':
        case '=':
        case '==':
        case 'flush':
        case 'pstack':
        case 'count':
        case 'mark':
        case 'cleartomark':
        case 'counttomark':
          if (token === 'setdash') {
            pop();
            pop();
          } else if (token === 'setlinecap' || token === 'setlinejoin' || token === 'setmiterlimit') {
            pop();
          } else if (token === 'currentpoint') {
            stack.push(0, 0);
          } else if (token === 'currentrgbcolor' || token === 'currentgray' || token === 'currentlinewidth') {
            stack.push(0);
          } else if (token === 'currentfont') {
            stack.push({ proc: [] });
          } else if (token === 'matrix') {
            stack.push([1, 0, 0, 1, 0, 0]);
          } else if (token === 'length') {
            const value = pop();
            stack.push(Array.isArray(value) ? value.length : typeof value === 'string' ? value.length : 0);
          } else if (token === 'string') {
            const count = Math.max(0, Math.min(1024, Math.round(num())));
            stack.push(' '.repeat(count));
          } else if (token === 'cvi' || token === 'cvr') {
            const value = pop();
            stack.push(Number(value) || 0);
          } else if (token === 'cvs') {
            const value = pop();
            pop();
            stack.push(String(value));
          } else if (token === 'count') {
            stack.push(stack.length);
          } else if (token === 'mark') {
            stack.push({ proc: [] });
          } else if (token === 'cleartomark' || token === 'counttomark') {
            stack.push(0);
          } else if (token === 'image' || token === 'colorimage' || token === 'imagemask') {
            stack.length = Math.max(0, stack.length - 6);
          } else if (token === 'setcolorspace' || token === 'setcolor') {
            pop();
          } else if (token === 'transform' || token === 'itransform' || token === 'dtransform') {
            const y = num();
            const x = num();
            const [tx, ty] = applyMatrix(state.ctm, x, y);
            stack.push(tx, ty);
          } else if (token === 'currentmatrix' || token === 'setmatrix' || token === 'identmatrix') {
            pop();
          } else if (token === 'known' || token === 'where') {
            pop();
            stack.push(false);
          } else if (token === 'cvx' || token === 'cvlit') {
            // keep value
          } else if (token === 'pathbbox') {
            stack.push(0, 0, 0, 0);
          } else if (token === 'clippath') {
            // no-op
          } else if (token === 'userdict' || token === 'systemdict') {
            stack.push({ proc: [] });
          } else if (token === 'print' || token === '=' || token === '==' || token === 'flush' || token === 'pstack') {
            pop();
          }
          break;
        default: {
          const value = lookup(token);
          if (value !== undefined) {
            if (typeof value === 'object' && value !== null && 'proc' in value) runProc(value);
            else stack.push(value);
          }
          break;
        }
      }
    }
  };
  execTokens(tokens, 0);
  return { width: pageWidth, height: pageHeight, shapes: ctx.shapes, texts: ctx.texts, images: ctx.images, skipped: ctx.skipped, pages: 1 };
}

/** Import a PDF, PDF-compatible AI file or EPS/PostScript file by sniffing its header. */
export function importVector(bytes: Uint8Array, options: { page?: number; maxShapes?: number } = {}): VectorImport {
  if (isPdf(bytes)) return importPdf(bytes, options);
  const text = latin1(bytes.subarray(0, Math.min(bytes.length, 4096)));
  if (text.includes('%!PS') || text.includes('%%BoundingBox') || text.includes('%%Creator')) return importEps(bytes, options);
  throw new Error('not a PDF, Illustrator or EPS file');
}
