import { readFvarAxes, type FontVariation } from './font.js';

/**
 * Variable-font instancing (A32): libass/FreeType render a variable font at its default instance
 * and cannot select axes, so the renderer writes a static TrueType instance for every requested
 * (font, axis values) pair. This is a pure-JS TrueType instancer: `fvar` + `avar` normalisation,
 * `gvar` tuple scalars with packed deltas and IUP interpolation, `glyf` outline and component
 * deltas, phantom-point `hmtx` advances, rebuilt `glyf`/`loca`/`head`/`hmtx`/`name` and dropped
 * variation tables. CFF2 variable fonts have no `glyf`/`gvar` and return null (they stay at their
 * default instance, disclosed).
 */

const SFNT_TRUETYPE = 0x00010000;

type TableRecord = { tag: string; offset: number; length: number };

function u16(b: Uint8Array, o: number): number {
  return (b[o]! << 8) | b[o + 1]!;
}

function i16(b: Uint8Array, o: number): number {
  const v = u16(b, o);
  return v & 0x8000 ? v - 0x10000 : v;
}

function u32(b: Uint8Array, o: number): number {
  return ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0;
}

function f2dot14(b: Uint8Array, o: number): number {
  return i16(b, o) / 16384;
}

class ByteWriter {
  private bytes: number[] = [];

  u8(value: number): void {
    this.bytes.push(value & 0xff);
  }

  u16(value: number): void {
    this.bytes.push((value >> 8) & 0xff, value & 0xff);
  }

  i16(value: number): void {
    this.u16(value & 0xffff);
  }

  u32(value: number): void {
    this.bytes.push((value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff);
  }

  raw(data: Uint8Array): void {
    for (const byte of data) this.bytes.push(byte);
  }

  pad4(): void {
    while (this.bytes.length % 4 !== 0) this.bytes.push(0);
  }

  get length(): number {
    return this.bytes.length;
  }

  toUint8Array(): Uint8Array {
    return Uint8Array.from(this.bytes);
  }
}

function copyBytes(buffer: Uint8Array, offset: number, length: number): Uint8Array {
  return new Uint8Array(buffer.subarray(offset, offset + length));
}

function readDirectory(buffer: Uint8Array): Map<string, TableRecord> {
  const tables = new Map<string, TableRecord>();
  if (buffer.length < 12) return tables;
  const count = u16(buffer, 4);
  for (let i = 0; i < count; i += 1) {
    const at = 12 + i * 16;
    if (at + 16 > buffer.length) break;
    const tag = String.fromCharCode(buffer[at]!, buffer[at + 1]!, buffer[at + 2]!, buffer[at + 3]!);
    tables.set(tag, { tag, offset: u32(buffer, at + 8), length: u32(buffer, at + 12) });
  }
  return tables;
}

function normalizeAxis(value: number, min: number, def: number, max: number): number {
  if (value === def) return 0;
  if (value < def) return def === min ? 0 : Math.max(-1, (value - def) / (def - min));
  return max === def ? 0 : Math.min(1, (value - def) / (max - def));
}

function avarMap(buffer: Uint8Array, table: TableRecord | undefined, axisCount: number, coords: number[]): number[] {
  if (table === undefined || table.offset + 8 > buffer.length) return coords;
  const base = table.offset;
  if (u16(buffer, base) !== 1) return coords;
  const count = u16(buffer, base + 6);
  if (count !== axisCount) return coords;
  let pos = base + 8;
  const out: number[] = [];
  for (let axis = 0; axis < axisCount; axis += 1) {
    const mapCount = u16(buffer, pos);
    pos += 2;
    const pairs: { from: number; to: number }[] = [];
    for (let i = 0; i < mapCount; i += 1) {
      pairs.push({ from: f2dot14(buffer, pos), to: f2dot14(buffer, pos + 2) });
      pos += 4;
    }
    const coord = coords[axis]!;
    let mapped = coord;
    if (pairs.length >= 2) {
      if (coord <= pairs[0]!.from) mapped = pairs[0]!.to;
      else if (coord >= pairs[pairs.length - 1]!.from) mapped = pairs[pairs.length - 1]!.to;
      else {
        for (let i = 0; i < pairs.length - 1; i += 1) {
          const a = pairs[i]!;
          const b = pairs[i + 1]!;
          if (coord >= a.from && coord <= b.from) {
            const span = b.from - a.from;
            mapped = span <= 1e-9 ? a.to : a.to + ((coord - a.from) / span) * (b.to - a.to);
            break;
          }
        }
      }
    }
    out.push(mapped);
  }
  return out;
}

type GlyphPoint = { x: number; y: number; on: boolean };

type CompositeComponent = { flags: number; glyphIndex: number; arg1: number; arg2: number; transform: number[] };

type Glyph =
  | { kind: 'empty'; bbox: [number, number, number, number] }
  | { kind: 'simple'; bbox: [number, number, number, number]; contours: number[]; points: GlyphPoint[]; instructions: Uint8Array }
  | { kind: 'composite'; bbox: [number, number, number, number]; components: CompositeComponent[]; instructions: Uint8Array };

function parseGlyph(buffer: Uint8Array, offset: number, length: number): Glyph {
  if (length <= 0) return { kind: 'empty', bbox: [0, 0, 0, 0] };
  const numberOfContours = i16(buffer, offset);
  const bbox: [number, number, number, number] = [i16(buffer, offset + 2), i16(buffer, offset + 4), i16(buffer, offset + 6), i16(buffer, offset + 8)];
  let pos = offset + 10;
  if (numberOfContours >= 0) {
    const contours: number[] = [];
    for (let i = 0; i < numberOfContours; i += 1) {
      contours.push(u16(buffer, pos));
      pos += 2;
    }
    const instructionLength = u16(buffer, pos);
    pos += 2;
    const instructions = copyBytes(buffer, pos, instructionLength);
    pos += instructionLength;
    const pointCount = numberOfContours === 0 ? 0 : contours[contours.length - 1]! + 1;
    const flags: number[] = [];
    while (flags.length < pointCount) {
      const flag = buffer[pos++]!;
      flags.push(flag);
      if (flag & 0x08) {
        const repeat = buffer[pos++]!;
        for (let r = 0; r < repeat; r += 1) flags.push(flag);
      }
    }
    const xs: number[] = [];
    let x = 0;
    for (let i = 0; i < pointCount; i += 1) {
      const flag = flags[i]!;
      if (flag & 0x02) {
        const d = buffer[pos++]!;
        x += flag & 0x10 ? d : -d;
      } else if (!(flag & 0x10)) {
        x += i16(buffer, pos);
        pos += 2;
      }
      xs.push(x);
    }
    const ys: number[] = [];
    let y = 0;
    for (let i = 0; i < pointCount; i += 1) {
      const flag = flags[i]!;
      if (flag & 0x04) {
        const d = buffer[pos++]!;
        y += flag & 0x20 ? d : -d;
      } else if (!(flag & 0x20)) {
        y += i16(buffer, pos);
        pos += 2;
      }
      ys.push(y);
    }
    const points = xs.map((px, i) => ({ x: px, y: ys[i]!, on: (flags[i]! & 0x01) !== 0 }));
    return { kind: 'simple', bbox, contours, points, instructions };
  }
  const components: CompositeComponent[] = [];
  let more = true;
  let instructions: Uint8Array = new Uint8Array(0);
  while (more) {
    const flags = u16(buffer, pos);
    pos += 2;
    const glyphIndex = u16(buffer, pos);
    pos += 2;
    let arg1: number;
    let arg2: number;
    if (flags & 0x0001) {
      arg1 = i16(buffer, pos);
      arg2 = i16(buffer, pos + 2);
      pos += 4;
    } else {
      arg1 = (buffer[pos]! << 24) >> 24;
      arg2 = (buffer[pos + 1]! << 24) >> 24;
      pos += 2;
    }
    const transform: number[] = [];
    if (flags & 0x0008) {
      transform.push(i16(buffer, pos));
      pos += 2;
    } else if (flags & 0x0040) {
      transform.push(i16(buffer, pos), i16(buffer, pos + 2));
      pos += 4;
    } else if (flags & 0x0080) {
      transform.push(i16(buffer, pos), i16(buffer, pos + 2), i16(buffer, pos + 4), i16(buffer, pos + 6));
      pos += 8;
    }
    components.push({ flags, glyphIndex, arg1, arg2, transform });
    more = (flags & 0x0020) !== 0;
    if (flags & 0x0100) {
      const instructionLength = u16(buffer, pos);
      pos += 2;
      instructions = copyBytes(buffer, pos, instructionLength);
      pos += instructionLength;
    }
  }
  return { kind: 'composite', bbox, components, instructions };
}

type TupleVariation = {
  peak: number[];
  start: number[] | null;
  end: number[] | null;
  points: number[] | null;
  dx: number[];
  dy: number[];
};

function readPackedDeltas(buffer: Uint8Array, state: { pos: number }, count: number, limit: number): number[] {
  const out: number[] = [];
  while (out.length < count && state.pos < limit) {
    const control = buffer[state.pos++]!;
    const run = (control & 0x3f) + 1;
    if (control & 0x80) {
      for (let i = 0; i < run && out.length < count; i += 1) out.push(0);
    } else if (control & 0x40) {
      for (let i = 0; i < run && out.length < count && state.pos + 2 <= limit; i += 1) {
        out.push(i16(buffer, state.pos));
        state.pos += 2;
      }
    } else {
      for (let i = 0; i < run && out.length < count && state.pos < limit; i += 1) {
        out.push((buffer[state.pos++]! << 24) >> 24);
      }
    }
  }
  return out;
}

function readPackedPoints(buffer: Uint8Array, state: { pos: number }, limit: number): number[] | null {
  if (state.pos >= limit) return null;
  let count = buffer[state.pos++]!;
  if (count === 0) return null;
  if (count & 0x80) {
    if (state.pos >= limit) return null;
    count = ((count & 0x7f) << 8) | buffer[state.pos++]!;
  }
  const points: number[] = [];
  let current = 0;
  while (points.length < count && state.pos < limit) {
    const control = buffer[state.pos++]!;
    const run = (control & 0x7f) + 1;
    const words = (control & 0x80) !== 0;
    for (let i = 0; i < run && points.length < count; i += 1) {
      if (state.pos + (words ? 2 : 1) > limit) break;
      const delta = words ? u16(buffer, state.pos) : buffer[state.pos]!;
      state.pos += words ? 2 : 1;
      current += delta;
      points.push(current);
    }
  }
  return points;
}

function glyphTupleVariations(
  buffer: Uint8Array,
  gvar: TableRecord,
  glyphIndex: number,
  axisCount: number,
  totalPoints: number,
): TupleVariation[] {
  const base = gvar.offset;
  const sharedTupleCount = u16(buffer, base + 6);
  const sharedTuplesOffset = u32(buffer, base + 8);
  const flags = u16(buffer, base + 14);
  const dataArrayOffset = u32(buffer, base + 16);
  const longOffsets = (flags & 1) !== 0;
  const offsetAt = (index: number): number => {
    const at = base + 20 + index * (longOffsets ? 4 : 2);
    return longOffsets ? u32(buffer, at) : u16(buffer, at) * 2;
  };
  const start = offsetAt(glyphIndex);
  const end = offsetAt(glyphIndex + 1);
  if (end <= start) return [];
  const glyphBase = base + dataArrayOffset + start;
  const tupleVariationCount = u16(buffer, glyphBase);
  const count = tupleVariationCount & 0x0fff;
  const sharedPoints = (tupleVariationCount & 0x8000) !== 0;
  const dataOffset = u16(buffer, glyphBase + 2);
  let pos = glyphBase + 4;
  const headers: {
    variationDataSize: number;
    tupleIndex: number;
    peak: number[];
    start: number[] | null;
    end: number[] | null;
  }[] = [];
  for (let i = 0; i < count; i += 1) {
    const variationDataSize = u16(buffer, pos);
    const tupleIndex = u16(buffer, pos + 2);
    pos += 4;
    let peak: number[];
    if (tupleIndex & 0x8000) {
      peak = [];
      for (let a = 0; a < axisCount; a += 1) {
        peak.push(f2dot14(buffer, pos));
        pos += 2;
      }
    } else {
      const sharedIndex = Math.min(tupleIndex & 0x0fff, Math.max(0, sharedTupleCount - 1));
      peak = [];
      const at = base + sharedTuplesOffset + sharedIndex * axisCount * 2;
      for (let a = 0; a < axisCount; a += 1) peak.push(f2dot14(buffer, at + a * 2));
    }
    let regionStart: number[] | null = null;
    let regionEnd: number[] | null = null;
    if (tupleIndex & 0x4000) {
      regionStart = [];
      regionEnd = [];
      for (let a = 0; a < axisCount; a += 1) {
        regionStart.push(f2dot14(buffer, pos));
        pos += 2;
      }
      for (let a = 0; a < axisCount; a += 1) {
        regionEnd.push(f2dot14(buffer, pos));
        pos += 2;
      }
    }
    headers.push({ variationDataSize, tupleIndex, peak, start: regionStart, end: regionEnd });
  }
  let dataPos = glyphBase + dataOffset;
  let sharedPointNumbers: number[] | null = null;
  if (sharedPoints) {
    const state = { pos: dataPos };
    sharedPointNumbers = readPackedPoints(buffer, state, glyphBase + end - start);
    dataPos = state.pos;
  }
  const result: TupleVariation[] = [];
  for (const header of headers) {
    const tupleEnd = Math.min(glyphBase + end - start, dataPos + header.variationDataSize);
    const state = { pos: dataPos };
    let points = sharedPointNumbers;
    if (header.tupleIndex & 0x2000) points = readPackedPoints(buffer, state, tupleEnd);
    const pointCount = points === null ? totalPoints : points.length;
    const dx = readPackedDeltas(buffer, state, pointCount, tupleEnd);
    const dy = readPackedDeltas(buffer, state, pointCount, tupleEnd);
    dataPos = tupleEnd;
    result.push({ peak: header.peak, start: header.start, end: header.end, points, dx, dy });
  }
  return result;
}

function tupleScalar(peak: number[], start: number[] | null, end: number[] | null, coords: number[]): number {
  let scalar = 1;
  for (let axis = 0; axis < peak.length; axis += 1) {
    const p = peak[axis]!;
    const c = coords[axis] ?? 0;
    if (p === 0) continue;
    if (start !== null && end !== null) {
      const s = start[axis]!;
      const e = end[axis]!;
      if (c < s || c > e) return 0;
      if (c === p) continue;
      if (c < p) scalar *= (c - s) / (p - s);
      else scalar *= (e - c) / (e - p);
    } else {
      if (c === 0) return 0;
      if (c < 0 !== p < 0) return 0;
      if (Math.abs(c) < Math.abs(p)) scalar *= c / p;
    }
  }
  return scalar;
}

function iupValue(coord: number, pCoord: number, nCoord: number, pDelta: number, nDelta: number): number {
  if (coord === pCoord) return pDelta;
  if (coord === nCoord) return nDelta;
  if (pCoord === nCoord) return pDelta;
  const low = Math.min(pCoord, nCoord);
  const high = Math.max(pCoord, nCoord);
  if (coord < low) return pCoord < nCoord ? pDelta : nDelta;
  if (coord > high) return pCoord < nCoord ? nDelta : pDelta;
  return pDelta + ((nDelta - pDelta) * (coord - pCoord)) / (nCoord - pCoord);
}

function interpolateDeltas(
  points: GlyphPoint[],
  contours: number[],
  referenced: Set<number>,
  dx: number[],
  dy: number[],
): void {
  let start = 0;
  for (const end of contours) {
    const contour: number[] = [];
    for (let i = start; i <= end && i < points.length; i += 1) contour.push(i);
    start = end + 1;
    const length = contour.length;
    if (length === 0) continue;
    const touched = contour.filter((index) => referenced.has(index));
    if (touched.length === 0) continue;
    for (let k = 0; k < length; k += 1) {
      const index = contour[k]!;
      if (referenced.has(index)) continue;
      let prev = -1;
      let next = -1;
      for (let step = 1; step < length; step += 1) {
        const candidate = contour[(k - step + length) % length]!;
        if (referenced.has(candidate)) {
          prev = candidate;
          break;
        }
      }
      for (let step = 1; step < length; step += 1) {
        const candidate = contour[(k + step) % length]!;
        if (referenced.has(candidate)) {
          next = candidate;
          break;
        }
      }
      if (prev < 0 || next < 0) continue;
      dx[index] = iupValue(points[index]!.x, points[prev]!.x, points[next]!.x, dx[prev]!, dx[next]!);
      dy[index] = iupValue(points[index]!.y, points[prev]!.y, points[next]!.y, dy[prev]!, dy[next]!);
    }
  }
}

function instanceGlyph(
  glyph: Glyph,
  tuples: TupleVariation[],
  coords: number[],
  advance: number,
  lsb: number,
): { glyph: Glyph; advance: number; lsb: number } {
  const pointCount = glyph.kind === 'simple' ? glyph.points.length : glyph.kind === 'composite' ? glyph.components.length : 0;
  const total = pointCount + 4;
  const dx = new Array<number>(total).fill(0);
  const dy = new Array<number>(total).fill(0);
  const referenced = new Set<number>();
  for (const tuple of tuples) {
    const scalar = tupleScalar(tuple.peak, tuple.start, tuple.end, coords);
    if (scalar === 0) continue;
    if (tuple.points === null) {
      for (let i = 0; i < total; i += 1) {
        dx[i]! += scalar * (tuple.dx[i] ?? 0);
        dy[i]! += scalar * (tuple.dy[i] ?? 0);
        referenced.add(i);
      }
    } else {
      for (let k = 0; k < tuple.points.length; k += 1) {
        const p = tuple.points[k]!;
        if (p >= total) continue;
        dx[p]! += scalar * (tuple.dx[k] ?? 0);
        dy[p]! += scalar * (tuple.dy[k] ?? 0);
        referenced.add(p);
      }
    }
  }
  const phantomLsb = Math.round(dx[pointCount] ?? 0);
  const phantomAdvance = Math.round(dx[pointCount + 1] ?? 0);
  const newLsb = lsb + phantomLsb;
  const newAdvance = advance + phantomAdvance - phantomLsb;
  if (glyph.kind === 'simple') {
    interpolateDeltas(glyph.points, glyph.contours, referenced, dx, dy);
    const points = glyph.points.map((point, i) => ({
      ...point,
      x: point.x + Math.round(dx[i] ?? 0),
      y: point.y + Math.round(dy[i] ?? 0),
    }));
    return { glyph: { ...glyph, points }, advance: newAdvance, lsb: newLsb };
  }
  if (glyph.kind === 'composite') {
    const components = glyph.components.map((component, i) => {
      if ((component.flags & 0x0002) === 0) return component;
      return { ...component, arg1: component.arg1 + Math.round(dx[i] ?? 0), arg2: component.arg2 + Math.round(dy[i] ?? 0) };
    });
    return { glyph: { ...glyph, components }, advance: newAdvance, lsb: newLsb };
  }
  return { glyph, advance: newAdvance, lsb: newLsb };
}

function glyphBounds(glyph: Glyph): [number, number, number, number] | null {
  if (glyph.kind === 'simple') {
    if (glyph.points.length === 0) return null;
    let xMin = Infinity;
    let yMin = Infinity;
    let xMax = -Infinity;
    let yMax = -Infinity;
    for (const point of glyph.points) {
      xMin = Math.min(xMin, point.x);
      yMin = Math.min(yMin, point.y);
      xMax = Math.max(xMax, point.x);
      yMax = Math.max(yMax, point.y);
    }
    return [xMin, yMin, xMax, yMax];
  }
  if (glyph.kind === 'composite') return glyph.bbox;
  return null;
}

function writeGlyph(glyph: Glyph): Uint8Array {
  if (glyph.kind === 'empty') return new Uint8Array(0);
  const bounds = glyphBounds(glyph) ?? glyph.bbox;
  const out = new ByteWriter();
  if (glyph.kind === 'simple') {
    out.i16(glyph.contours.length);
    out.i16(bounds[0]);
    out.i16(bounds[1]);
    out.i16(bounds[2]);
    out.i16(bounds[3]);
    for (const end of glyph.contours) out.u16(end);
    out.u16(glyph.instructions.length);
    out.raw(glyph.instructions);
    for (const point of glyph.points) out.u8(point.on ? 0x01 : 0x00);
    let prevX = 0;
    for (const point of glyph.points) {
      out.i16(point.x - prevX);
      prevX = point.x;
    }
    let prevY = 0;
    for (const point of glyph.points) {
      out.i16(point.y - prevY);
      prevY = point.y;
    }
    return out.toUint8Array();
  }
  out.i16(-1);
  out.i16(bounds[0]);
  out.i16(bounds[1]);
  out.i16(bounds[2]);
  out.i16(bounds[3]);
  const last = glyph.components.length - 1;
  glyph.components.forEach((component, index) => {
    let flags = component.flags & ~0x0100;
    if (index === last && glyph.instructions.length > 0) flags |= 0x0100;
    if (index < last) flags &= ~0x0020;
    else flags |= 0x0020;
    out.u16(flags);
    out.u16(component.glyphIndex);
    if (flags & 0x0001) {
      out.i16(component.arg1);
      out.i16(component.arg2);
    } else {
      out.u8(component.arg1 & 0xff);
      out.u8(component.arg2 & 0xff);
    }
    for (const value of component.transform) out.i16(value);
  });
  if (glyph.instructions.length > 0) {
    out.u16(glyph.instructions.length);
    out.raw(glyph.instructions);
  }
  return out.toUint8Array();
}

function buildNameTable(family: string, subfamily: string): Uint8Array {
  const postscript = `${family.replace(/[^A-Za-z0-9]/g, '')}-${subfamily.replace(/[^A-Za-z0-9]/g, '')}`.slice(0, 60);
  const records: { id: number; text: string }[] = [
    { id: 1, text: family },
    { id: 2, text: subfamily },
    { id: 3, text: `${family} ${subfamily}` },
    { id: 4, text: `${family} ${subfamily}` },
    { id: 6, text: postscript },
    { id: 16, text: family },
    { id: 17, text: subfamily },
  ];
  const encoded = records.map((record) => {
    const bytes = new Uint8Array(record.text.length * 2);
    for (let i = 0; i < record.text.length; i += 1) {
      const code = record.text.charCodeAt(i);
      bytes[i * 2] = code >> 8;
      bytes[i * 2 + 1] = code & 0xff;
    }
    return { id: record.id, bytes };
  });
  const stringOffset = 6 + encoded.length * 12;
  const out = new ByteWriter();
  out.u16(0);
  out.u16(encoded.length);
  out.u16(stringOffset);
  let offset = 0;
  for (const record of encoded) {
    out.u16(3);
    out.u16(1);
    out.u16(0x0409);
    out.u16(record.id);
    out.u16(record.bytes.length);
    out.u16(offset);
    offset += record.bytes.length;
  }
  for (const record of encoded) out.raw(record.bytes);
  return out.toUint8Array();
}

function tableChecksum(bytes: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < bytes.length; i += 4) {
    const word = ((bytes[i] ?? 0) << 24) | ((bytes[i + 1] ?? 0) << 16) | ((bytes[i + 2] ?? 0) << 8) | (bytes[i + 3] ?? 0);
    sum = (sum + (word >>> 0)) >>> 0;
  }
  return sum;
}

function assembleSfnt(tables: Map<string, Uint8Array>): Uint8Array {
  const tags = [...tables.keys()].sort();
  const count = tags.length;
  const entrySelector = Math.floor(Math.log2(count));
  const searchRange = 16 * 2 ** entrySelector;
  const header = new ByteWriter();
  header.u32(SFNT_TRUETYPE);
  header.u16(count);
  header.u16(searchRange);
  header.u16(entrySelector);
  header.u16(count * 16 - searchRange);
  const records = new ByteWriter();
  const data = new ByteWriter();
  const dataStart = 12 + count * 16;
  for (const tag of tags) {
    const bytes = tables.get(tag)!;
    const offset = dataStart + data.length;
    records.u8(tag.charCodeAt(0));
    records.u8(tag.charCodeAt(1));
    records.u8(tag.charCodeAt(2));
    records.u8(tag.charCodeAt(3));
    records.u32(tableChecksum(bytes));
    records.u32(offset);
    records.u32(bytes.length);
    data.raw(bytes);
    data.pad4();
  }
  const out = new ByteWriter();
  out.raw(header.toUint8Array());
  out.raw(records.toUint8Array());
  out.raw(data.toUint8Array());
  const bytes = out.toUint8Array();
  /* head.checkSumAdjustment: the whole file sums to 0xB1B0AFBA once the field is set. */
  const headOffset = (() => {
    for (let i = 0; i < count; i += 1) {
      const at = 12 + i * 16;
      const tag = String.fromCharCode(bytes[at]!, bytes[at + 1]!, bytes[at + 2]!, bytes[at + 3]!);
      if (tag === 'head') return u32(bytes, at + 8);
    }
    return -1;
  })();
  if (headOffset >= 0) {
    const adjustment = (0xb1b0afba - tableChecksum(bytes)) >>> 0;
    bytes[headOffset + 8] = (adjustment >>> 24) & 0xff;
    bytes[headOffset + 9] = (adjustment >>> 16) & 0xff;
    bytes[headOffset + 10] = (adjustment >>> 8) & 0xff;
    bytes[headOffset + 11] = adjustment & 0xff;
  }
  return bytes;
}

const DROPPED_TABLES = new Set(['fvar', 'gvar', 'avar', 'HVAR', 'MVAR', 'STAT', 'cvar', 'VVAR', 'cvt ', 'fpgm', 'prep', 'hdmx', 'VDMX', 'LTSH']);

/**
 * Write a static TrueType instance of a variable font at the requested axis values, under a new
 * family name. Returns null when the font is not a TrueType variable font (no `fvar` or no
 * `gvar`, e.g. CFF2) or is missing the outline tables.
 */
export function instanceVariableFont(
  buffer: Uint8Array,
  variations: readonly FontVariation[],
  family: string,
): Uint8Array | null {
  const tables = readDirectory(buffer);
  const fvar = tables.get('fvar');
  if (fvar === undefined) return null;
  const axes = readFvarAxes(buffer);
  if (axes.length === 0) return null;
  const gvar = tables.get('gvar');
  const glyf = tables.get('glyf');
  const loca = tables.get('loca');
  const head = tables.get('head');
  const hhea = tables.get('hhea');
  const hmtx = tables.get('hmtx');
  const maxp = tables.get('maxp');
  if (gvar === undefined || glyf === undefined || loca === undefined || head === undefined || hhea === undefined || hmtx === undefined || maxp === undefined) {
    return null;
  }
  const coords = axes.map((axis) => {
    const wanted = variations.find((entry) => entry.axis.toLowerCase() === axis.tag.toLowerCase());
    const value = wanted === undefined ? axis.defaultValue : Math.min(axis.maxValue, Math.max(axis.min, wanted.value));
    return normalizeAxis(value, axis.min, axis.defaultValue, axis.maxValue);
  });
  const mapped = avarMap(buffer, tables.get('avar'), axes.length, coords);
  const numGlyphs = u16(buffer, maxp.offset + 4);
  const indexToLocFormat = i16(buffer, head.offset + 50);
  const locaOffset = (index: number): number =>
    indexToLocFormat === 0 ? u16(buffer, loca.offset + index * 2) * 2 : u32(buffer, loca.offset + index * 4);
  const numberOfHMetrics = u16(buffer, hhea.offset + 34);
  const advanceOf = (index: number): number => u16(buffer, hmtx.offset + Math.min(index, Math.max(0, numberOfHMetrics - 1)) * 4);
  const lsbOf = (index: number): number => {
    if (numberOfHMetrics === 0) return 0;
    if (index < numberOfHMetrics) return i16(buffer, hmtx.offset + index * 4 + 2);
    return i16(buffer, hmtx.offset + numberOfHMetrics * 4 + (index - numberOfHMetrics) * 2);
  };
  const glyphBytes: Uint8Array[] = [];
  const advances: number[] = [];
  const lsbs: number[] = [];
  let globalXMin = Infinity;
  let globalYMin = Infinity;
  let globalXMax = -Infinity;
  let globalYMax = -Infinity;
  for (let g = 0; g < numGlyphs; g += 1) {
    const start = locaOffset(g);
    const end = locaOffset(g + 1);
    const glyph = parseGlyph(buffer, glyf.offset + start, end - start);
    const pointCount = glyph.kind === 'simple' ? glyph.points.length : glyph.kind === 'composite' ? glyph.components.length : 0;
    const tuples = glyphTupleVariations(buffer, gvar, g, axes.length, pointCount + 4);
    const instanced = instanceGlyph(glyph, tuples, mapped, advanceOf(g), lsbOf(g));
    const bytes = writeGlyph(instanced.glyph);
    glyphBytes.push(bytes);
    advances.push(instanced.advance);
    lsbs.push(instanced.lsb);
    const bounds = glyphBounds(instanced.glyph);
    if (bounds !== null) {
      globalXMin = Math.min(globalXMin, bounds[0]);
      globalYMin = Math.min(globalYMin, bounds[1]);
      globalXMax = Math.max(globalXMax, bounds[2]);
      globalYMax = Math.max(globalYMax, bounds[3]);
    }
  }
  const glyfOut = new ByteWriter();
  const locaOut = new ByteWriter();
  for (const bytes of glyphBytes) {
    locaOut.u32(glyfOut.length);
    glyfOut.raw(bytes);
    glyfOut.pad4();
  }
  locaOut.u32(glyfOut.length);
  const hmtxOut = new ByteWriter();
  for (let g = 0; g < numGlyphs; g += 1) {
    if (g < numberOfHMetrics) {
      hmtxOut.u16(advances[g]! & 0xffff);
      hmtxOut.i16(lsbs[g]!);
    } else {
      hmtxOut.i16(lsbs[g]!);
    }
  }
  const headOut = copyBytes(buffer, head.offset, head.length);
  const headView = new DataView(headOut.buffer, headOut.byteOffset, headOut.byteLength);
  headView.setUint32(8, 0);
  headView.setInt16(50, 1);
  if (Number.isFinite(globalXMin)) {
    headView.setInt16(36, globalXMin);
    headView.setInt16(38, globalYMin);
    headView.setInt16(40, globalXMax);
    headView.setInt16(42, globalYMax);
  }
  const hheaOut = copyBytes(buffer, hhea.offset, hhea.length);
  const hheaView = new DataView(hheaOut.buffer, hheaOut.byteOffset, hheaOut.byteLength);
  hheaView.setUint16(10, Math.max(0, ...advances));
  const out = new Map<string, Uint8Array>();
  for (const [tag, record] of tables) {
    if (DROPPED_TABLES.has(tag)) continue;
    if (tag === 'glyf' || tag === 'loca' || tag === 'hmtx' || tag === 'head' || tag === 'hhea' || tag === 'name') continue;
    out.set(tag, copyBytes(buffer, record.offset, record.length));
  }
  const os2 = tables.get('OS/2');
  if (os2 !== undefined) {
    const os2Out = copyBytes(buffer, os2.offset, os2.length);
    const wght = variations.find((entry) => entry.axis.toLowerCase() === 'wght');
    if (wght !== undefined && os2Out.length >= 6) {
      const view = new DataView(os2Out.buffer, os2Out.byteOffset, os2Out.byteLength);
      view.setUint16(4, Math.min(1000, Math.max(1, Math.round(wght.value))));
    }
    out.set('OS/2', os2Out);
  }
  out.set('glyf', glyfOut.toUint8Array());
  out.set('loca', locaOut.toUint8Array());
  out.set('hmtx', hmtxOut.toUint8Array());
  out.set('head', headOut);
  out.set('hhea', hheaOut);
  out.set('name', buildNameTable(family, 'Regular'));
  return assembleSfnt(out);
}
