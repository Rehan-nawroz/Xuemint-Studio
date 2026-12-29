/**
 * Minimal ONNX model reader and CPU inference engine (BM8): parses the protobuf ModelProto and
 * runs the common convolutional-network operators (Conv, BatchNormalization, pooling, Resize,
 * element-wise maths, Concat, Pad, Slice, Transpose, Reshape, Gemm/MatMul, Softmax, reductions,
 * Gather, Cast, Where, ...) in pure TypeScript, so learned matte and face-landmark models run
 * without a native runtime.
 */
export type OnnxTensor = { dims: number[]; data: Float32Array };

export type OnnxAttribute = {
  name: string;
  f?: number;
  i?: number;
  s?: string;
  t?: OnnxTensor;
  floats?: number[];
  ints?: number[];
  strings?: string[];
};

export type OnnxNode = { opType: string; name: string; inputs: string[]; outputs: string[]; attrs: Record<string, OnnxAttribute> };

export type OnnxModel = {
  nodes: OnnxNode[];
  initializers: Map<string, OnnxTensor>;
  inputs: Array<{ name: string; dims: Array<number | null> }>;
  outputs: string[];
};

class PbReader {
  readonly bytes: Uint8Array;
  readonly view: DataView;
  pos: number;
  readonly end: number;

  constructor(bytes: Uint8Array, start = 0, end = bytes.length) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.pos = start;
    this.end = end;
  }

  done(): boolean {
    return this.pos >= this.end;
  }

  varint(): number {
    const start = this.pos;
    let result = 0;
    let shift = 0;
    while (this.pos < this.end) {
      const byte = this.bytes[this.pos++]!;
      result += (byte & 0x7f) * 2 ** shift;
      if ((byte & 0x80) === 0) break;
      shift += 7;
    }
    const count = this.pos - start;
    if (count > 5) {
      let big = 0n;
      for (let i = this.pos - 1; i >= start; i -= 1) big = (big << 7n) | BigInt(this.bytes[i]! & 0x7f);
      if (big >= 1n << 63n) return Number(big - (1n << 64n));
      return Number(big);
    }
    return result;
  }

  tag(): { field: number; wire: number } {
    const key = this.varint();
    return { field: Math.floor(key / 8), wire: key % 8 };
  }

  skip(wire: number): void {
    if (wire === 0) this.varint();
    else if (wire === 1) this.pos += 8;
    else if (wire === 2) {
      const len = this.varint();
      this.pos += len;
    } else if (wire === 5) this.pos += 4;
    else throw new Error(`ONNX: unsupported protobuf wire type ${wire}`);
  }

  bytesField(): Uint8Array {
    const len = this.varint();
    const out = this.bytes.subarray(this.pos, this.pos + len);
    this.pos += len;
    return out;
  }

  stringField(): string {
    const raw = this.bytesField();
    let out = '';
    for (let i = 0; i < raw.length; i += 1) out += String.fromCharCode(raw[i]!);
    return out;
  }

  float(): number {
    const value = this.view.getFloat32(this.pos, true);
    this.pos += 4;
    return value;
  }

  double(): number {
    const value = this.view.getFloat64(this.pos, true);
    this.pos += 8;
    return value;
  }

  packedFloats(): number[] {
    const raw = this.bytesField();
    const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    const out: number[] = [];
    for (let i = 0; i + 4 <= raw.length; i += 4) out.push(view.getFloat32(i, true));
    return out;
  }

  packedDoubles(): number[] {
    const raw = this.bytesField();
    const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    const out: number[] = [];
    for (let i = 0; i + 8 <= raw.length; i += 8) out.push(view.getFloat64(i, true));
    return out;
  }

  packedVarints(): number[] {
    const raw = this.bytesField();
    const sub = new PbReader(raw);
    const out: number[] = [];
    while (!sub.done()) out.push(sub.varint());
    return out;
  }
}

function halfToFloat(h: number): number {
  const sign = (h & 0x8000) !== 0 ? -1 : 1;
  const exp = (h >> 10) & 0x1f;
  const frac = h & 0x3ff;
  if (exp === 0) return sign * frac * 2 ** -24;
  if (exp === 31) return frac === 0 ? sign * Infinity : NaN;
  return sign * (1 + frac / 1024) * 2 ** (exp - 15);
}

function rawToFloats(raw: Uint8Array, dataType: number): Float32Array {
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  switch (dataType) {
    case 1: {
      const out = new Float32Array(raw.length / 4);
      for (let i = 0; i < out.length; i += 1) out[i] = view.getFloat32(i * 4, true);
      return out;
    }
    case 11: {
      const out = new Float32Array(raw.length / 8);
      for (let i = 0; i < out.length; i += 1) out[i] = view.getFloat64(i * 8, true);
      return out;
    }
    case 10: {
      const out = new Float32Array(raw.length / 2);
      for (let i = 0; i < out.length; i += 1) out[i] = halfToFloat(view.getUint16(i * 2, true));
      return out;
    }
    case 7: {
      const out = new Float32Array(raw.length / 8);
      for (let i = 0; i < out.length; i += 1) out[i] = Number(view.getBigInt64(i * 8, true));
      return out;
    }
    case 13: {
      const out = new Float32Array(raw.length / 8);
      for (let i = 0; i < out.length; i += 1) out[i] = Number(view.getBigUint64(i * 8, true));
      return out;
    }
    case 6: {
      const out = new Float32Array(raw.length / 4);
      for (let i = 0; i < out.length; i += 1) out[i] = view.getInt32(i * 4, true);
      return out;
    }
    case 12: {
      const out = new Float32Array(raw.length / 4);
      for (let i = 0; i < out.length; i += 1) out[i] = view.getUint32(i * 4, true);
      return out;
    }
    case 5: {
      const out = new Float32Array(raw.length / 2);
      for (let i = 0; i < out.length; i += 1) out[i] = view.getInt16(i * 2, true);
      return out;
    }
    case 4: {
      const out = new Float32Array(raw.length / 2);
      for (let i = 0; i < out.length; i += 1) out[i] = view.getUint16(i * 2, true);
      return out;
    }
    case 3: {
      const out = new Float32Array(raw.length);
      for (let i = 0; i < raw.length; i += 1) out[i] = view.getInt8(i);
      return out;
    }
    case 2:
    case 9: {
      const out = new Float32Array(raw.length);
      for (let i = 0; i < raw.length; i += 1) out[i] = raw[i]!;
      return out;
    }
    default:
      throw new Error(`ONNX: unsupported raw tensor data type ${dataType}`);
  }
}

function parseTensor(bytes: Uint8Array): { name: string; tensor: OnnxTensor } {
  const reader = new PbReader(bytes);
  const dims: number[] = [];
  let dataType = 1;
  let name = '';
  let raw: Uint8Array | null = null;
  let floats: number[] | null = null;
  let ints: number[] | null = null;
  let doubles: number[] | null = null;
  while (!reader.done()) {
    const { field, wire } = reader.tag();
    if (field === 1) {
      if (wire === 2) dims.push(...reader.packedVarints());
      else dims.push(reader.varint());
    } else if (field === 2) dataType = reader.varint();
    else if (field === 4) {
      if (wire === 2) floats = ((floats ?? []) as number[]).concat(reader.packedFloats());
      else floats = ((floats ?? []) as number[]).concat([reader.float()]);
    } else if (field === 5) {
      if (wire === 2) ints = ((ints ?? []) as number[]).concat(reader.packedVarints());
      else ints = ((ints ?? []) as number[]).concat([reader.varint()]);
    } else if (field === 7) {
      if (wire === 2) ints = ((ints ?? []) as number[]).concat(reader.packedVarints());
      else ints = ((ints ?? []) as number[]).concat([reader.varint()]);
    } else if (field === 8) name = reader.stringField();
    else if (field === 9) raw = reader.bytesField();
    else if (field === 10) {
      if (wire === 2) doubles = ((doubles ?? []) as number[]).concat(reader.packedDoubles());
      else doubles = ((doubles ?? []) as number[]).concat([reader.double()]);
    } else if (field === 11) {
      if (wire === 2) ints = ((ints ?? []) as number[]).concat(reader.packedVarints());
      else ints = ((ints ?? []) as number[]).concat([reader.varint()]);
    } else reader.skip(wire);
  }
  let data: Float32Array;
  if (raw !== null) data = rawToFloats(raw, dataType);
  else if (floats !== null) data = Float32Array.from(floats);
  else if (doubles !== null) data = Float32Array.from(doubles);
  else if (ints !== null) data = Float32Array.from(ints);
  else data = new Float32Array(0);
  return { name, tensor: { dims, data } };
}

function parseAttribute(bytes: Uint8Array): OnnxAttribute {
  const reader = new PbReader(bytes);
  const attr: OnnxAttribute = { name: '' };
  while (!reader.done()) {
    const { field, wire } = reader.tag();
    if (field === 1) attr.name = reader.stringField();
    else if (field === 2) attr.f = reader.float();
    else if (field === 3) attr.i = reader.varint();
    else if (field === 4) attr.s = reader.stringField();
    else if (field === 5) attr.t = parseTensor(reader.bytesField()).tensor;
    else if (field === 7) {
      if (wire === 2) attr.floats = [...(attr.floats ?? []), ...reader.packedFloats()];
      else attr.floats = [...(attr.floats ?? []), reader.float()];
    } else if (field === 8) {
      if (wire === 2) attr.ints = [...(attr.ints ?? []), ...reader.packedVarints()];
      else attr.ints = [...(attr.ints ?? []), reader.varint()];
    } else if (field === 9) attr.strings = [...(attr.strings ?? []), reader.stringField()];
    else reader.skip(wire);
  }
  return attr;
}

function parseNode(bytes: Uint8Array): OnnxNode {
  const reader = new PbReader(bytes);
  const node: OnnxNode = { opType: '', name: '', inputs: [], outputs: [], attrs: {} };
  while (!reader.done()) {
    const { field, wire } = reader.tag();
    if (field === 1) node.inputs.push(reader.stringField());
    else if (field === 2) node.outputs.push(reader.stringField());
    else if (field === 3) node.name = reader.stringField();
    else if (field === 4) node.opType = reader.stringField();
    else if (field === 5) {
      const attr = parseAttribute(reader.bytesField());
      node.attrs[attr.name] = attr;
    } else reader.skip(wire);
  }
  return node;
}

function parseValueInfo(bytes: Uint8Array): { name: string; dims: Array<number | null> } {
  const reader = new PbReader(bytes);
  let name = '';
  const dims: Array<number | null> = [];
  while (!reader.done()) {
    const { field, wire } = reader.tag();
    if (field === 1) name = reader.stringField();
    else if (field === 2) {
      const typeReader = new PbReader(reader.bytesField());
      while (!typeReader.done()) {
        const inner = typeReader.tag();
        if (inner.field === 1) {
          const tensorReader = new PbReader(typeReader.bytesField());
          while (!tensorReader.done()) {
            const t = tensorReader.tag();
            if (t.field === 2) {
              const shapeReader = new PbReader(tensorReader.bytesField());
              while (!shapeReader.done()) {
                const s = shapeReader.tag();
                if (s.field === 1) {
                  const dimReader = new PbReader(shapeReader.bytesField());
                  let value: number | null = null;
                  while (!dimReader.done()) {
                    const d = dimReader.tag();
                    if (d.field === 1) value = dimReader.varint();
                    else dimReader.skip(d.wire);
                  }
                  dims.push(value);
                } else shapeReader.skip(s.wire);
              }
            } else tensorReader.skip(t.wire);
          }
        } else typeReader.skip(inner.wire);
      }
    } else reader.skip(wire);
  }
  return { name, dims };
}

function parseGraph(bytes: Uint8Array): { nodes: OnnxNode[]; initializers: Map<string, OnnxTensor>; inputs: Array<{ name: string; dims: Array<number | null> }>; outputs: string[] } {
  const reader = new PbReader(bytes);
  const nodes: OnnxNode[] = [];
  const initializers = new Map<string, OnnxTensor>();
  const inputs: Array<{ name: string; dims: Array<number | null> }> = [];
  const outputs: string[] = [];
  while (!reader.done()) {
    const { field, wire } = reader.tag();
    if (field === 1) nodes.push(parseNode(reader.bytesField()));
    else if (field === 5) {
      const parsed = parseTensor(reader.bytesField());
      initializers.set(parsed.name, parsed.tensor);
    } else if (field === 11) inputs.push(parseValueInfo(reader.bytesField()));
    else if (field === 12) outputs.push(parseValueInfo(reader.bytesField()).name);
    else reader.skip(wire);
  }
  return { nodes, initializers, inputs, outputs };
}

/** Parse an ONNX model file (protobuf) into its graph, initializers and input/output names. */
export function parseOnnx(bytes: Uint8Array): OnnxModel {
  const reader = new PbReader(bytes);
  let graph: ReturnType<typeof parseGraph> | null = null;
  while (!reader.done()) {
    const { field, wire } = reader.tag();
    if (field === 7) graph = parseGraph(reader.bytesField());
    else reader.skip(wire);
  }
  if (graph === null) throw new Error('ONNX: the file has no graph');
  return {
    nodes: graph.nodes,
    initializers: graph.initializers,
    inputs: graph.inputs.filter((input) => !graph.initializers.has(input.name)),
    outputs: graph.outputs,
  };
}

/* ------------------------------------------------------------------------------------------------
 * Tensor helpers and operators
 * ---------------------------------------------------------------------------------------------- */

export function numel(dims: readonly number[]): number {
  let total = 1;
  for (const dim of dims) total *= dim;
  return total;
}

export function tensor(dims: number[], data: Float32Array | number[]): OnnxTensor {
  return { dims, data: data instanceof Float32Array ? data : Float32Array.from(data) };
}

function stridesOf(dims: readonly number[]): number[] {
  const strides = new Array<number>(dims.length).fill(1);
  for (let i = dims.length - 2; i >= 0; i -= 1) strides[i] = strides[i + 1]! * dims[i + 1]!;
  return strides;
}

function broadcastShape(a: readonly number[], b: readonly number[]): number[] {
  const rank = Math.max(a.length, b.length);
  const out = new Array<number>(rank).fill(1);
  for (let i = 0; i < rank; i += 1) {
    const da = a[a.length - rank + i] ?? 1;
    const db = b[b.length - rank + i] ?? 1;
    if (da !== db && da !== 1 && db !== 1) throw new Error(`ONNX: cannot broadcast ${a.join('x')} with ${b.join('x')}`);
    out[i] = Math.max(da, db);
  }
  return out;
}

function binary(a: OnnxTensor, b: OnnxTensor, fn: (x: number, y: number) => number): OnnxTensor {
  const dims = broadcastShape(a.dims, b.dims);
  const total = numel(dims);
  const out = new Float32Array(total);
  const rank = dims.length;
  const aStride = new Array<number>(rank).fill(0);
  const bStride = new Array<number>(rank).fill(0);
  const aPad = rank - a.dims.length;
  const bPad = rank - b.dims.length;
  const aStrides = stridesOf(a.dims);
  const bStrides = stridesOf(b.dims);
  for (let i = 0; i < rank; i += 1) {
    const ai = i - aPad;
    const bi = i - bPad;
    aStride[i] = ai >= 0 && a.dims[ai] !== 1 ? aStrides[ai]! : 0;
    bStride[i] = bi >= 0 && b.dims[bi] !== 1 ? bStrides[bi]! : 0;
  }
  const index = new Array<number>(rank).fill(0);
  for (let n = 0; n < total; n += 1) {
    let ai = 0;
    let bi = 0;
    for (let i = 0; i < rank; i += 1) {
      ai += index[i]! * aStride[i]!;
      bi += index[i]! * bStride[i]!;
    }
    out[n] = fn(a.data[ai] ?? 0, b.data[bi] ?? 0);
    for (let i = rank - 1; i >= 0; i -= 1) {
      index[i]! += 1;
      if (index[i]! < dims[i]!) break;
      index[i] = 0;
    }
  }
  return { dims, data: out };
}

function where(cond: OnnxTensor, t: OnnxTensor, f: OnnxTensor): OnnxTensor {
  const dims = broadcastShape(broadcastShape(cond.dims, t.dims), f.dims);
  const rank = dims.length;
  const stridesFor = (tensorDims: readonly number[]): number[] => {
    const pad = rank - tensorDims.length;
    const strides = stridesOf(tensorDims);
    return Array.from({ length: rank }, (_, i) => {
      const j = i - pad;
      return j >= 0 && tensorDims[j] !== 1 ? strides[j]! : 0;
    });
  };
  const cStrides = stridesFor(cond.dims);
  const tStrides = stridesFor(t.dims);
  const fStrides = stridesFor(f.dims);
  const out = new Float32Array(numel(dims));
  const index = new Array<number>(rank).fill(0);
  for (let n = 0; n < out.length; n += 1) {
    let ci = 0;
    let ti = 0;
    let fi = 0;
    for (let i = 0; i < rank; i += 1) {
      ci += index[i]! * cStrides[i]!;
      ti += index[i]! * tStrides[i]!;
      fi += index[i]! * fStrides[i]!;
    }
    out[n] = (cond.data[ci] ?? 0) !== 0 ? (t.data[ti] ?? 0) : (f.data[fi] ?? 0);
    for (let i = rank - 1; i >= 0; i -= 1) {
      index[i]! += 1;
      if (index[i]! < dims[i]!) break;
      index[i] = 0;
    }
  }
  return { dims, data: out };
}

function unary(a: OnnxTensor, fn: (x: number) => number): OnnxTensor {
  const out = new Float32Array(a.data.length);
  for (let i = 0; i < a.data.length; i += 1) out[i] = fn(a.data[i]!);
  return { dims: [...a.dims], data: out };
}

function scalarOf(t: OnnxTensor): number {
  return t.data[0] ?? 0;
}

function intsOf(t: OnnxTensor): number[] {
  return Array.from(t.data, (value) => Math.round(value));
}

function normalizeAxis(axis: number, rank: number): number {
  return axis < 0 ? axis + rank : axis;
}

function transpose(a: OnnxTensor, perm: number[]): OnnxTensor {
  const rank = a.dims.length;
  const outDims = perm.map((p) => a.dims[p]!);
  const out = new Float32Array(a.data.length);
  const inStrides = stridesOf(a.dims);
  const outStrides = stridesOf(outDims);
  const index = new Array<number>(rank).fill(0);
  for (let n = 0; n < out.length; n += 1) {
    let src = 0;
    for (let i = 0; i < rank; i += 1) src += index[i]! * inStrides[perm[i]!]!;
    out[n] = a.data[src]!;
    for (let i = rank - 1; i >= 0; i -= 1) {
      index[i]! += 1;
      if (index[i]! < outDims[i]!) break;
      index[i] = 0;
    }
  }
  void outStrides;
  return { dims: outDims, data: out };
}

function reshape(a: OnnxTensor, shape: number[]): OnnxTensor {
  const dims = [...shape];
  let unknown = -1;
  let known = 1;
  for (let i = 0; i < dims.length; i += 1) {
    if (dims[i] === 0) dims[i] = a.dims[i] ?? 1;
    if (dims[i] === -1) unknown = i;
    else known *= dims[i]!;
  }
  if (unknown >= 0) dims[unknown] = known === 0 ? 0 : Math.round(a.data.length / known);
  return { dims, data: Float32Array.from(a.data) };
}

function concat(tensors: OnnxTensor[], axis: number): OnnxTensor {
  const rank = tensors[0]!.dims.length;
  const ax = normalizeAxis(axis, rank);
  const dims = [...tensors[0]!.dims];
  dims[ax] = tensors.reduce((sum, t) => sum + t.dims[ax]!, 0);
  const out = new Float32Array(numel(dims));
  const outer = numel(dims.slice(0, ax));
  const inner = numel(dims.slice(ax + 1));
  let offset = 0;
  for (let o = 0; o < outer; o += 1) {
    for (const t of tensors) {
      const chunk = t.dims[ax]! * inner;
      out.set(t.data.subarray(o * chunk, (o + 1) * chunk), offset);
      offset += chunk;
    }
  }
  return { dims, data: out };
}

function sliceTensor(a: OnnxTensor, starts: number[], ends: number[], axes: number[], steps: number[]): OnnxTensor {
  const rank = a.dims.length;
  const begin = new Array<number>(rank).fill(0);
  const step = new Array<number>(rank).fill(1);
  const count = [...a.dims];
  for (let i = 0; i < axes.length; i += 1) {
    const ax = normalizeAxis(axes[i]!, rank);
    const dim = a.dims[ax]!;
    const s = steps[i] ?? 1;
    if (s === 0) throw new Error('Slice step cannot be 0');
    let st = starts[i]!;
    let en = ends[i]!;
    if (s > 0) {
      if (st < 0) st += dim;
      if (en < 0) en += dim;
      st = Math.max(0, Math.min(dim, st));
      en = Math.max(0, Math.min(dim, en));
      step[ax] = s;
      begin[ax] = st;
      count[ax] = Math.max(0, Math.ceil((en - st) / s));
    } else {
      if (st < 0) st += dim;
      if (en < 0) en += dim;
      st = Math.max(-1, Math.min(dim - 1, st));
      en = Math.max(-1, Math.min(dim - 1, en));
      step[ax] = s;
      begin[ax] = st;
      count[ax] = Math.max(0, Math.ceil((st - en) / -s));
    }
  }
  const out = new Float32Array(numel(count));
  const inStrides = stridesOf(a.dims);
  const index = new Array<number>(rank).fill(0);
  for (let n = 0; n < out.length; n += 1) {
    let src = 0;
    for (let i = 0; i < rank; i += 1) src += (begin[i]! + index[i]! * step[i]!) * inStrides[i]!;
    out[n] = a.data[src]!;
    for (let i = rank - 1; i >= 0; i -= 1) {
      index[i]! += 1;
      if (index[i]! < count[i]!) break;
      index[i] = 0;
    }
  }
  return { dims: count, data: out };
}

function padTensor(a: OnnxTensor, pads: number[], mode: string, constant: number): OnnxTensor {
  const rank = a.dims.length;
  const outDims = a.dims.map((dim, i) => dim + pads[i]! + pads[rank + i]!);
  const out = new Float32Array(numel(outDims));
  const inStrides = stridesOf(a.dims);
  const index = new Array<number>(rank).fill(0);
  for (let n = 0; n < out.length; n += 1) {
    let src = 0;
    let inside = true;
    for (let i = 0; i < rank; i += 1) {
      let coord = index[i]! - pads[i]!;
      if (coord < 0 || coord >= a.dims[i]!) {
        if (mode === 'constant') {
          inside = false;
          break;
        }
        if (mode === 'edge') coord = Math.max(0, Math.min(a.dims[i]! - 1, coord));
        else if (mode === 'reflect') {
          const period = 2 * (a.dims[i]! - 1);
          if (period > 0) {
            coord = ((coord % period) + period) % period;
            if (coord >= a.dims[i]!) coord = period - coord;
          } else coord = 0;
        }
      }
      src += coord * inStrides[i]!;
    }
    out[n] = inside ? a.data[src]! : constant;
    for (let i = rank - 1; i >= 0; i -= 1) {
      index[i]! += 1;
      if (index[i]! < outDims[i]!) break;
      index[i] = 0;
    }
  }
  return { dims: outDims, data: out };
}

function resizeNchw(a: OnnxTensor, outH: number, outW: number, mode: string, coordMode: string): OnnxTensor {
  const [n, c, h, w] = a.dims as [number, number, number, number];
  const out = new Float32Array(n * c * outH * outW);
  const linear = mode === 'linear' || mode === 'bilinear';
  const scaleH = h / outH;
  const scaleW = w / outW;
  const mapCoord = (outIndex: number, inSize: number, scale: number): number => {
    if (coordMode === 'align_corners') return outIndex * ((inSize - 1) / Math.max(1, outH - 1)) * (outH / outH);
    if (coordMode === 'asymmetric') return outIndex * scale;
    if (coordMode === 'pytorch_half_pixel') return outH > 1 ? (outIndex + 0.5) * scale - 0.5 : 0;
    return (outIndex + 0.5) * scale - 0.5;
  };
  for (let ni = 0; ni < n; ni += 1) {
    for (let ci = 0; ci < c; ci += 1) {
      const inBase = (ni * c + ci) * h * w;
      const outBase = (ni * c + ci) * outH * outW;
      for (let oy = 0; oy < outH; oy += 1) {
        for (let ox = 0; ox < outW; ox += 1) {
          if (!linear) {
            let sy = Math.floor(mapCoord(oy, h, scaleH));
            let sx = Math.floor(mapCoord(ox, w, scaleW));
            sy = Math.max(0, Math.min(h - 1, sy));
            sx = Math.max(0, Math.min(w - 1, sx));
            out[outBase + oy * outW + ox] = a.data[inBase + sy * w + sx]!;
          } else {
            let fy = coordMode === 'align_corners' ? (oy * (h - 1)) / Math.max(1, outH - 1) : mapCoord(oy, h, scaleH);
            let fx = coordMode === 'align_corners' ? (ox * (w - 1)) / Math.max(1, outW - 1) : mapCoord(ox, w, scaleW);
            fy = Math.max(0, Math.min(h - 1, fy));
            fx = Math.max(0, Math.min(w - 1, fx));
            const y0 = Math.floor(fy);
            const x0 = Math.floor(fx);
            const y1 = Math.min(h - 1, y0 + 1);
            const x1 = Math.min(w - 1, x0 + 1);
            const wy = fy - y0;
            const wx = fx - x0;
            const v00 = a.data[inBase + y0 * w + x0]!;
            const v01 = a.data[inBase + y0 * w + x1]!;
            const v10 = a.data[inBase + y1 * w + x0]!;
            const v11 = a.data[inBase + y1 * w + x1]!;
            out[outBase + oy * outW + ox] = v00 * (1 - wy) * (1 - wx) + v01 * (1 - wy) * wx + v10 * wy * (1 - wx) + v11 * wy * wx;
          }
        }
      }
    }
  }
  return { dims: [n, c, outH, outW], data: out };
}

function conv(x: OnnxTensor, w: OnnxTensor, b: OnnxTensor | null, attrs: Record<string, OnnxAttribute>): OnnxTensor {
  const [n, cin, h, wIn] = x.dims as [number, number, number, number];
  const [cout, cinPerGroup, kH, kW] = w.dims as [number, number, number, number];
  const strides = attrs.strides?.ints ?? [1, 1];
  const dilations = attrs.dilations?.ints ?? [1, 1];
  const group = attrs.group?.i ?? 1;
  const autoPad = attrs.auto_pad?.s ?? 'NOTSET';
  let padTop = 0;
  let padLeft = 0;
  let padBottom = 0;
  let padRight = 0;
  if (autoPad === 'SAME_UPPER' || autoPad === 'SAME_LOWER') {
    const outH = Math.ceil(h / strides[0]!);
    const outW = Math.ceil(wIn / strides[1]!);
    const totalH = Math.max(0, (outH - 1) * strides[0]! + dilations[0]! * (kH - 1) + 1 - h);
    const totalW = Math.max(0, (outW - 1) * strides[1]! + dilations[1]! * (kW - 1) + 1 - wIn);
    if (autoPad === 'SAME_UPPER') {
      padTop = Math.floor(totalH / 2);
      padBottom = totalH - padTop;
      padLeft = Math.floor(totalW / 2);
      padRight = totalW - padLeft;
    } else {
      padBottom = Math.floor(totalH / 2);
      padTop = totalH - padBottom;
      padRight = Math.floor(totalW / 2);
      padLeft = totalW - padRight;
    }
  } else if (attrs.pads?.ints !== undefined) {
    [padTop, padLeft, padBottom, padRight] = attrs.pads.ints as [number, number, number, number];
  }
  const outH = Math.floor((h + padTop + padBottom - dilations[0]! * (kH - 1) - 1) / strides[0]!) + 1;
  const outW = Math.floor((wIn + padLeft + padRight - dilations[1]! * (kW - 1) - 1) / strides[1]!) + 1;
  const out = new Float32Array(n * cout * outH * outW);
  const groups = group;
  const coutPerGroup = cout / groups;
  const strideH = strides[0]!;
  const strideW = strides[1]!;
  const dilH = dilations[0]!;
  const dilW = dilations[1]!;
  const paddedH = h + padTop + padBottom;
  const paddedW = wIn + padLeft + padRight;
  const padded = new Float32Array(n * cin * paddedH * paddedW);
  for (let ni = 0; ni < n; ni += 1) {
    for (let ci = 0; ci < cin; ci += 1) {
      const srcBase = (ni * cin + ci) * h * wIn;
      const dstBase = (ni * cin + ci) * paddedH * paddedW;
      for (let y = 0; y < h; y += 1) {
        padded.set(x.data.subarray(srcBase + y * wIn, srcBase + (y + 1) * wIn), dstBase + (y + padTop) * paddedW + padLeft);
      }
    }
  }
  for (let ni = 0; ni < n; ni += 1) {
    for (let g = 0; g < groups; g += 1) {
      for (let co = 0; co < coutPerGroup; co += 1) {
        const oc = g * coutPerGroup + co;
        const bias = b === null ? 0 : b.data[oc]!;
        const outBase = (ni * cout + oc) * outH * outW;
        out.fill(bias, outBase, outBase + outH * outW);
        for (let ci = 0; ci < cinPerGroup; ci += 1) {
          const ic = g * cinPerGroup + ci;
          const inBase = (ni * cin + ic) * paddedH * paddedW;
          const wBase = (oc * cinPerGroup + ci) * kH * kW;
          for (let ky = 0; ky < kH; ky += 1) {
            for (let kx = 0; kx < kW; kx += 1) {
              const weight = w.data[wBase + ky * kW + kx]!;
              if (weight === 0) continue;
              const inRow = inBase + ky * dilH * paddedW + kx * dilW;
              for (let oy = 0; oy < outH; oy += 1) {
                const inOff = inRow + oy * strideH * paddedW;
                const outOff = outBase + oy * outW;
                for (let ox = 0; ox < outW; ox += 1) out[outOff + ox] = out[outOff + ox]! + weight * padded[inOff + ox * strideW]!;
              }
            }
          }
        }
      }
    }
  }
  return { dims: [n, cout, outH, outW], data: out };
}

function convTranspose(x: OnnxTensor, w: OnnxTensor, b: OnnxTensor | null, attrs: Record<string, OnnxAttribute>): OnnxTensor {
  const [n, cin, h, wIn] = x.dims as [number, number, number, number];
  const [wCin, coutPerGroup, kH, kW] = w.dims as [number, number, number, number];
  if (wCin !== cin) throw new Error(`ConvTranspose expects ${cin} input channels, weights have ${wCin}`);
  const strides = attrs.strides?.ints ?? [1, 1];
  const dilations = attrs.dilations?.ints ?? [1, 1];
  const group = attrs.group?.i ?? 1;
  const outputPadding = attrs.output_padding?.ints ?? [0, 0];
  const cout = coutPerGroup * group;
  const autoPad = attrs.auto_pad?.s ?? 'NOTSET';
  let padTop = 0;
  let padLeft = 0;
  let padBottom = 0;
  let padRight = 0;
  let outH = 0;
  let outW = 0;
  if (autoPad === 'SAME_UPPER' || autoPad === 'SAME_LOWER') {
    outH = h * strides[0]!;
    outW = wIn * strides[1]!;
    const totalH = Math.max(0, (h - 1) * strides[0]! + dilations[0]! * (kH - 1) + 1 + outputPadding[0]! - outH);
    const totalW = Math.max(0, (wIn - 1) * strides[1]! + dilations[1]! * (kW - 1) + 1 + outputPadding[1]! - outW);
    if (autoPad === 'SAME_UPPER') {
      padTop = Math.floor(totalH / 2);
      padBottom = totalH - padTop;
      padLeft = Math.floor(totalW / 2);
      padRight = totalW - padLeft;
    } else {
      padBottom = Math.floor(totalH / 2);
      padTop = totalH - padBottom;
      padRight = Math.floor(totalW / 2);
      padLeft = totalW - padRight;
    }
  } else if (attrs.pads?.ints !== undefined) {
    [padTop, padLeft, padBottom, padRight] = attrs.pads.ints as [number, number, number, number];
  }
  const outputShape = attrs.output_shape?.ints;
  if (outputShape !== undefined && outputShape.length >= 2) {
    outH = outputShape[outputShape.length - 2]!;
    outW = outputShape[outputShape.length - 1]!;
  } else {
    outH = strides[0]! * (h - 1) + outputPadding[0]! + dilations[0]! * (kH - 1) + 1 - padTop - padBottom;
    outW = strides[1]! * (wIn - 1) + outputPadding[1]! + dilations[1]! * (kW - 1) + 1 - padLeft - padRight;
  }
  const out = new Float32Array(n * cout * outH * outW);
  if (b !== null) {
    for (let ni = 0; ni < n; ni += 1) {
      for (let oc = 0; oc < cout; oc += 1) out.fill(b.data[oc] ?? 0, (ni * cout + oc) * outH * outW, (ni * cout + oc + 1) * outH * outW);
    }
  }
  const cinPerGroup = cin / group;
  const strideH = strides[0]!;
  const strideW = strides[1]!;
  const dilH = dilations[0]!;
  const dilW = dilations[1]!;
  for (let ni = 0; ni < n; ni += 1) {
    for (let ic = 0; ic < cin; ic += 1) {
      const g = Math.floor(ic / cinPerGroup);
      const inBase = (ni * cin + ic) * h * wIn;
      for (let ocLocal = 0; ocLocal < coutPerGroup; ocLocal += 1) {
        const oc = g * coutPerGroup + ocLocal;
        const outBase = (ni * cout + oc) * outH * outW;
        const wBase = (ic * coutPerGroup + ocLocal) * kH * kW;
        for (let ky = 0; ky < kH; ky += 1) {
          for (let kx = 0; kx < kW; kx += 1) {
            const weight = w.data[wBase + ky * kW + kx]!;
            if (weight === 0) continue;
            for (let y = 0; y < h; y += 1) {
              const oy = y * strideH - padTop + ky * dilH;
              if (oy < 0 || oy >= outH) continue;
              const inRow = inBase + y * wIn;
              const outRow = outBase + oy * outW;
              for (let px = 0; px < wIn; px += 1) {
                const ox = px * strideW - padLeft + kx * dilW;
                if (ox < 0 || ox >= outW) continue;
                out[outRow + ox] = out[outRow + ox]! + weight * x.data[inRow + px]!;
              }
            }
          }
        }
      }
    }
  }
  return { dims: [n, cout, outH, outW], data: out };
}

function pool(x: OnnxTensor, attrs: Record<string, OnnxAttribute>, kind: 'max' | 'avg'): OnnxTensor {
  const [n, c, h, wIn] = x.dims as [number, number, number, number];
  const kernel = attrs.kernel_shape?.ints ?? [1, 1];
  const strides = attrs.strides?.ints ?? [1, 1];
  const dilations = attrs.dilations?.ints ?? [1, 1];
  const pads = attrs.pads?.ints ?? [0, 0, 0, 0];
  const [padTop, padLeft, padBottom, padRight] = pads as [number, number, number, number];
  const ceilMode = (attrs.ceil_mode?.i ?? 0) === 1;
  const countIncludePad = (attrs.count_include_pad?.i ?? 0) === 1;
  const outH = Math.floor((h + padTop + padBottom - dilations[0]! * (kernel[0]! - 1) - 1) / strides[0]!) + 1 + (ceilMode ? 1 : 0);
  const outW = Math.floor((wIn + padLeft + padRight - dilations[1]! * (kernel[1]! - 1) - 1) / strides[1]!) + 1 + (ceilMode ? 1 : 0);
  const out = new Float32Array(n * c * outH * outW);
  for (let ni = 0; ni < n; ni += 1) {
    for (let ci = 0; ci < c; ci += 1) {
      for (let oy = 0; oy < outH; oy += 1) {
        for (let ox = 0; ox < outW; ox += 1) {
          let best = -Infinity;
          let sum = 0;
          let count = 0;
          for (let ky = 0; ky < kernel[0]!; ky += 1) {
            const iy = oy * strides[0]! + ky * dilations[0]! - padTop;
            for (let kx = 0; kx < kernel[1]!; kx += 1) {
              const ix = ox * strides[1]! + kx * dilations[1]! - padLeft;
              const inside = iy >= 0 && iy < h && ix >= 0 && ix < wIn;
              if (inside) {
                const value = x.data[((ni * c + ci) * h + iy) * wIn + ix]!;
                if (value > best) best = value;
                sum += value;
                count += 1;
              } else if (countIncludePad) {
                count += 1;
              }
            }
          }
          const value = kind === 'max' ? (count === 0 ? 0 : best) : count === 0 ? 0 : sum / count;
          out[((ni * c + ci) * outH + oy) * outW + ox] = value;
        }
      }
    }
  }
  return { dims: [n, c, outH, outW], data: out };
}

function batchNorm(x: OnnxTensor, scale: OnnxTensor, bias: OnnxTensor, mean: OnnxTensor, variance: OnnxTensor, epsilon: number): OnnxTensor {
  const channels = x.dims[1] ?? 1;
  const out = new Float32Array(x.data.length);
  const inner = numel(x.dims.slice(2));
  for (let i = 0; i < x.data.length; i += 1) {
    const c = Math.floor(i / inner) % channels;
    const s = scale.data[c] ?? 1;
    const b = bias.data[c] ?? 0;
    const m = mean.data[c] ?? 0;
    const v = variance.data[c] ?? 1;
    out[i] = ((x.data[i]! - m) / Math.sqrt(v + epsilon)) * s + b;
  }
  return { dims: [...x.dims], data: out };
}

function instanceNorm(x: OnnxTensor, scale: OnnxTensor, bias: OnnxTensor, epsilon: number): OnnxTensor {
  const [n, c] = x.dims as [number, number];
  const inner = numel(x.dims.slice(2));
  const out = new Float32Array(x.data.length);
  for (let ni = 0; ni < n; ni += 1) {
    for (let ci = 0; ci < c; ci += 1) {
      const base = (ni * c + ci) * inner;
      let sum = 0;
      for (let i = 0; i < inner; i += 1) sum += x.data[base + i]!;
      const mean = sum / inner;
      let variance = 0;
      for (let i = 0; i < inner; i += 1) variance += (x.data[base + i]! - mean) ** 2;
      variance /= inner;
      const s = scale.data[ci] ?? 1;
      const b = bias.data[ci] ?? 0;
      for (let i = 0; i < inner; i += 1) out[base + i] = ((x.data[base + i]! - mean) / Math.sqrt(variance + epsilon)) * s + b;
    }
  }
  return { dims: [...x.dims], data: out };
}

function layerNorm(x: OnnxTensor, scale: OnnxTensor, bias: OnnxTensor | null, axis: number, epsilon: number): OnnxTensor {
  const rank = x.dims.length;
  const ax = normalizeAxis(axis, rank);
  const outer = numel(x.dims.slice(0, ax));
  const inner = numel(x.dims.slice(ax));
  const out = new Float32Array(x.data.length);
  for (let o = 0; o < outer; o += 1) {
    const base = o * inner;
    let mean = 0;
    for (let i = 0; i < inner; i += 1) mean += x.data[base + i]!;
    mean /= inner;
    let variance = 0;
    for (let i = 0; i < inner; i += 1) variance += (x.data[base + i]! - mean) ** 2;
    variance /= inner;
    for (let i = 0; i < inner; i += 1) {
      const s = scale.data[i] ?? 1;
      const b = bias === null ? 0 : (bias.data[i] ?? 0);
      out[base + i] = ((x.data[base + i]! - mean) / Math.sqrt(variance + epsilon)) * s + b;
    }
  }
  return { dims: [...x.dims], data: out };
}

function gemm(a: OnnxTensor, b: OnnxTensor, c: OnnxTensor | null, attrs: Record<string, OnnxAttribute>): OnnxTensor {
  const alpha = attrs.alpha?.f ?? 1;
  const beta = attrs.beta?.f ?? 1;
  const transA = (attrs.transA?.i ?? 0) === 1;
  const transB = (attrs.transB?.i ?? 0) === 1;
  const a2 = transA ? transpose(a, [1, 0]) : a;
  const b2 = transB ? transpose(b, [1, 0]) : b;
  const m = a2.dims[0]!;
  const k = a2.dims[1]!;
  const n = b2.dims[1]!;
  const out = new Float32Array(m * n);
  for (let i = 0; i < m; i += 1) {
    for (let j = 0; j < n; j += 1) {
      let sum = 0;
      for (let p = 0; p < k; p += 1) sum += a2.data[i * k + p]! * b2.data[p * n + j]!;
      out[i * n + j] = alpha * sum;
    }
  }
  const result: OnnxTensor = { dims: [m, n], data: out };
  if (c === null) return result;
  return binary(result, c, (x, y) => x + beta * y);
}

function matmul(a: OnnxTensor, b: OnnxTensor): OnnxTensor {
  if (a.dims.length === 2 && b.dims.length === 2) return gemm(a, b, null, {});
  const aDims = a.dims.length === 1 ? [1, a.dims[0]!] : a.dims;
  const bDims = b.dims.length === 1 ? [b.dims[0]!, 1] : b.dims;
  const m = aDims[aDims.length - 2]!;
  const k = aDims[aDims.length - 1]!;
  const n = bDims[bDims.length - 1]!;
  const batchA = aDims.slice(0, -2);
  const batchB = bDims.slice(0, -2);
  const batch = broadcastShape(batchA, batchB);
  const batchCount = numel(batch);
  const out = new Float32Array(batchCount * m * n);
  const aBatchStride = numel(aDims.slice(-2));
  const bBatchStride = numel(bDims.slice(-2));
  const aBatchStrides = stridesOf(batchA);
  const bBatchStrides = stridesOf(batchB);
  for (let bi = 0; bi < batchCount; bi += 1) {
    let rem = bi;
    let aOffset = 0;
    let bOffset = 0;
    for (let d = batch.length - 1; d >= 0; d -= 1) {
      const coord = rem % batch[d]!;
      rem = Math.floor(rem / batch[d]!);
      const aj = d - (batch.length - batchA.length);
      if (aj >= 0 && batchA[aj] !== 1) aOffset += coord * aBatchStrides[aj]! * aBatchStride;
      const bj = d - (batch.length - batchB.length);
      if (bj >= 0 && batchB[bj] !== 1) bOffset += coord * bBatchStrides[bj]! * bBatchStride;
    }
    for (let i = 0; i < m; i += 1) {
      for (let j = 0; j < n; j += 1) {
        let sum = 0;
        for (let p = 0; p < k; p += 1) sum += a.data[aOffset + i * k + p]! * b.data[bOffset + p * n + j]!;
        out[bi * m * n + i * n + j] = sum;
      }
    }
  }
  const outDims = [...batch, m, n];
  if (a.dims.length === 1) outDims.splice(outDims.length - 2, 1);
  if (b.dims.length === 1) outDims.pop();
  return { dims: outDims, data: out };
}

function softmax(a: OnnxTensor, axis: number): OnnxTensor {
  const ax = normalizeAxis(axis, a.dims.length);
  const outer = numel(a.dims.slice(0, ax));
  const inner = a.dims[ax]!;
  const stride = numel(a.dims.slice(ax + 1));
  const out = new Float32Array(a.data.length);
  for (let o = 0; o < outer; o += 1) {
    for (let s = 0; s < stride; s += 1) {
      let max = -Infinity;
      for (let i = 0; i < inner; i += 1) max = Math.max(max, a.data[(o * inner + i) * stride + s]!);
      let sum = 0;
      for (let i = 0; i < inner; i += 1) sum += Math.exp(a.data[(o * inner + i) * stride + s]! - max);
      for (let i = 0; i < inner; i += 1) out[(o * inner + i) * stride + s] = Math.exp(a.data[(o * inner + i) * stride + s]! - max) / sum;
    }
  }
  return { dims: [...a.dims], data: out };
}

function reduce(a: OnnxTensor, axes: number[], keepDims: boolean, kind: 'mean' | 'sum' | 'max' | 'min'): OnnxTensor {
  const rank = a.dims.length;
  const norm = axes.map((ax) => normalizeAxis(ax, rank));
  const outDims: number[] = [];
  for (let i = 0; i < rank; i += 1) {
    if (norm.includes(i)) {
      if (keepDims) outDims.push(1);
    } else outDims.push(a.dims[i]!);
  }
  const out = new Float32Array(numel(outDims));
  const count = new Float32Array(out.length);
  if (kind === 'max') out.fill(-Infinity);
  if (kind === 'min') out.fill(Infinity);
  const inStrides = stridesOf(a.dims);
  const outStrides = stridesOf(outDims);
  const index = new Array<number>(rank).fill(0);
  for (let n = 0; n < a.data.length; n += 1) {
    let oi = 0;
    let od = 0;
    for (let i = 0; i < rank; i += 1) {
      if (norm.includes(i)) {
        if (keepDims) od += 1;
      } else {
        oi += index[i]! * outStrides[od]!;
        od += 1;
      }
    }
    const value = a.data[n]!;
    if (kind === 'max') out[oi] = Math.max(out[oi]!, value);
    else if (kind === 'min') out[oi] = Math.min(out[oi]!, value);
    else out[oi] = (out[oi] ?? 0) + value;
    count[oi] = (count[oi] ?? 0) + 1;
    for (let i = rank - 1; i >= 0; i -= 1) {
      index[i]! += 1;
      if (index[i]! < a.dims[i]!) break;
      index[i] = 0;
    }
  }
  if (kind === 'mean') for (let i = 0; i < out.length; i += 1) out[i] = out[i]! / (count[i] || 1);
  void inStrides;
  return { dims: outDims, data: out };
}

function gather(data: OnnxTensor, indices: OnnxTensor, axis: number): OnnxTensor {
  const ax = normalizeAxis(axis, data.dims.length);
  const outer = numel(data.dims.slice(0, ax));
  const dim = data.dims[ax]!;
  const inner = numel(data.dims.slice(ax + 1));
  const idxCount = indices.data.length;
  const outDims = [...data.dims.slice(0, ax), ...indices.dims, ...data.dims.slice(ax + 1)];
  const out = new Float32Array(outer * idxCount * inner);
  for (let o = 0; o < outer; o += 1) {
    for (let i = 0; i < idxCount; i += 1) {
      let idx = Math.round(indices.data[i]!);
      if (idx < 0) idx += dim;
      idx = Math.max(0, Math.min(dim - 1, idx));
      for (let k = 0; k < inner; k += 1) {
        out[(o * idxCount + i) * inner + k] = data.data[(o * dim + idx) * inner + k]!;
      }
    }
  }
  return { dims: outDims, data: out };
}

function erf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax);
  return sign * y;
}

function attrsInts(attrs: Record<string, OnnxAttribute>, name: string, fallback: number[]): number[] {
  return attrs[name]?.ints ?? fallback;
}

function attrInt(attrs: Record<string, OnnxAttribute>, name: string, fallback: number): number {
  return attrs[name]?.i ?? fallback;
}

function attrFloat(attrs: Record<string, OnnxAttribute>, name: string, fallback: number): number {
  return attrs[name]?.f ?? fallback;
}

function attrString(attrs: Record<string, OnnxAttribute>, name: string, fallback: string): string {
  return attrs[name]?.s ?? fallback;
}

function depthToSpace(x: OnnxTensor, blocksize: number, mode: string): OnnxTensor {
  const [n, c, h, w] = x.dims as [number, number, number, number];
  const outC = c / (blocksize * blocksize);
  const outH = h * blocksize;
  const outW = w * blocksize;
  const out = new Float32Array(n * outC * outH * outW);
  for (let ni = 0; ni < n; ni += 1) {
    for (let ci = 0; ci < c; ci += 1) {
      for (let y = 0; y < h; y += 1) {
        for (let xx = 0; xx < w; xx += 1) {
          const value = x.data[((ni * c + ci) * h + y) * w + xx]!;
          let oc: number;
          let oy: number;
          let ox: number;
          if (mode === 'depth_to_space' || mode === 'DCR') {
            const block = ci % (blocksize * blocksize);
            oc = Math.floor(ci / (blocksize * blocksize));
            oy = y * blocksize + Math.floor(block / blocksize);
            ox = xx * blocksize + (block % blocksize);
          } else {
            oc = ci % outC;
            const block = Math.floor(ci / outC);
            oy = y * blocksize + Math.floor(block / blocksize);
            ox = xx * blocksize + (block % blocksize);
          }
          out[((ni * outC + oc) * outH + oy) * outW + ox] = value;
        }
      }
    }
  }
  return { dims: [n, outC, outH, outW], data: out };
}

/** Run an ONNX model on CPU with the given input tensors; returns every graph output tensor. */
export function runOnnx(model: OnnxModel, feeds: Record<string, OnnxTensor>): Record<string, OnnxTensor> {
  const values = new Map<string, OnnxTensor>();
  for (const [name, value] of model.initializers) values.set(name, value);
  for (const [name, value] of Object.entries(feeds)) values.set(name, value);
  const get = (name: string): OnnxTensor => {
    const value = values.get(name);
    if (value === undefined) throw new Error(`ONNX: missing tensor "${name}"`);
    return value;
  };
  const optional = (name: string): OnnxTensor | null => (name === '' || !values.has(name) ? null : values.get(name)!);

  for (const node of model.nodes) {
    const a = node.attrs;
    const inputs = node.inputs.map((name) => optional(name));
    const x = inputs[0] ?? null;
    let out: OnnxTensor | OnnxTensor[];
    try {
    switch (node.opType) {
      case 'Conv': {
        out = conv(x!, get(node.inputs[1]!), optional(node.inputs[2] ?? ''), a);
        break;
      }
      case 'ConvTranspose': {
        out = convTranspose(x!, get(node.inputs[1]!), optional(node.inputs[2] ?? ''), a);
        break;
      }
      case 'BatchNormalization': {
        out = batchNorm(x!, get(node.inputs[1]!), get(node.inputs[2]!), get(node.inputs[3]!), get(node.inputs[4]!), attrFloat(a, 'epsilon', 1e-5));
        break;
      }
      case 'InstanceNormalization': {
        out = instanceNorm(x!, get(node.inputs[1]!), get(node.inputs[2]!), attrFloat(a, 'epsilon', 1e-5));
        break;
      }
      case 'LayerNormalization': {
        out = layerNorm(x!, get(node.inputs[1]!), optional(node.inputs[2] ?? ''), attrInt(a, 'axis', -1), attrFloat(a, 'epsilon', 1e-5));
        break;
      }
      case 'Relu':
        out = unary(x!, (v) => (v > 0 ? v : 0));
        break;
      case 'LeakyRelu': {
        const alpha = attrFloat(a, 'alpha', 0.01);
        out = unary(x!, (v) => (v >= 0 ? v : v * alpha));
        break;
      }
      case 'PRelu': {
        const slope = get(node.inputs[1]!);
        out = binary(x!, slope, (v, s) => (v >= 0 ? v : v * s));
        break;
      }
      case 'Clip': {
        const min = (inputs[1] ?? null) !== null ? scalarOf(inputs[1]!) : attrFloat(a, 'min', -Infinity);
        const max = (inputs[2] ?? null) !== null ? scalarOf(inputs[2]!) : attrFloat(a, 'max', Infinity);
        out = unary(x!, (v) => Math.min(max, Math.max(min, v)));
        break;
      }
      case 'Sigmoid':
        out = unary(x!, (v) => 1 / (1 + Math.exp(-v)));
        break;
      case 'Tanh':
        out = unary(x!, Math.tanh);
        break;
      case 'HardSigmoid': {
        const alpha = attrFloat(a, 'alpha', 0.2);
        const beta = attrFloat(a, 'beta', 0.5);
        out = unary(x!, (v) => Math.min(1, Math.max(0, alpha * v + beta)));
        break;
      }
      case 'HardSwish':
        out = unary(x!, (v) => (v * Math.min(1, Math.max(0, v / 6 + 0.5))));
        break;
      case 'Mish':
        out = unary(x!, (v) => v * Math.tanh(Math.log(1 + Math.exp(v))));
        break;
      case 'Elu': {
        const alpha = attrFloat(a, 'alpha', 1);
        out = unary(x!, (v) => (v >= 0 ? v : alpha * (Math.exp(v) - 1)));
        break;
      }
      case 'Gelu':
        out = unary(x!, (v) => 0.5 * v * (1 + erf(v / Math.SQRT2)));
        break;
      case 'Erf':
        out = unary(x!, erf);
        break;
      case 'Exp':
        out = unary(x!, Math.exp);
        break;
      case 'Log':
        out = unary(x!, Math.log);
        break;
      case 'Sqrt':
        out = unary(x!, Math.sqrt);
        break;
      case 'Abs':
        out = unary(x!, Math.abs);
        break;
      case 'Neg':
        out = unary(x!, (v) => -v);
        break;
      case 'Floor':
        out = unary(x!, Math.floor);
        break;
      case 'Ceil':
        out = unary(x!, Math.ceil);
        break;
      case 'Round':
        out = unary(x!, Math.round);
        break;
      case 'Sin':
        out = unary(x!, Math.sin);
        break;
      case 'Cos':
        out = unary(x!, Math.cos);
        break;
      case 'Reciprocal':
        out = unary(x!, (v) => 1 / v);
        break;
      case 'Softmax':
        out = softmax(x!, attrInt(a, 'axis', -1));
        break;
      case 'LogSoftmax': {
        const sm = softmax(x!, attrInt(a, 'axis', -1));
        out = unary(sm, (v) => Math.log(Math.max(1e-12, v)));
        break;
      }
      case 'Add':
        out = binary(x!, get(node.inputs[1]!), (p, q) => p + q);
        break;
      case 'Sub':
        out = binary(x!, get(node.inputs[1]!), (p, q) => p - q);
        break;
      case 'Mul':
        out = binary(x!, get(node.inputs[1]!), (p, q) => p * q);
        break;
      case 'Div':
        out = binary(x!, get(node.inputs[1]!), (p, q) => p / q);
        break;
      case 'Pow':
        out = binary(x!, get(node.inputs[1]!), (p, q) => p ** q);
        break;
      case 'Max':
        out = inputs.slice(1).reduce<OnnxTensor>((acc, next) => binary(acc, next!, Math.max), x!);
        break;
      case 'Min':
        out = inputs.slice(1).reduce<OnnxTensor>((acc, next) => binary(acc, next!, Math.min), x!);
        break;
      case 'Sum':
        out = inputs.slice(1).reduce<OnnxTensor>((acc, next) => binary(acc, next!, (p, q) => p + q), x!);
        break;
      case 'Mean':
        out = unary(
          inputs.slice(1).reduce<OnnxTensor>((acc, next) => binary(acc, next!, (p, q) => p + q), x!),
          (v) => v / inputs.length,
        );
        break;
      case 'Equal':
        out = binary(x!, get(node.inputs[1]!), (p, q) => (p === q ? 1 : 0));
        break;
      case 'Greater':
        out = binary(x!, get(node.inputs[1]!), (p, q) => (p > q ? 1 : 0));
        break;
      case 'Less':
        out = binary(x!, get(node.inputs[1]!), (p, q) => (p < q ? 1 : 0));
        break;
      case 'Not':
        out = unary(x!, (v) => (v === 0 ? 1 : 0));
        break;
      case 'And':
        out = binary(x!, get(node.inputs[1]!), (p, q) => (p !== 0 && q !== 0 ? 1 : 0));
        break;
      case 'Or':
        out = binary(x!, get(node.inputs[1]!), (p, q) => (p !== 0 || q !== 0 ? 1 : 0));
        break;
      case 'Where':
        out = where(inputs[0]!, inputs[1]!, inputs[2]!);
        break;
      case 'MaxPool':
        out = pool(x!, a, 'max');
        break;
      case 'AveragePool':
        out = pool(x!, a, 'avg');
        break;
      case 'GlobalAveragePool': {
        const dims = x!.dims;
        const reduced = reduce(x!, dims.map((_, i) => i).slice(2), true, 'mean');
        out = reduced;
        break;
      }
      case 'GlobalMaxPool': {
        const dims = x!.dims;
        out = reduce(x!, dims.map((_, i) => i).slice(2), true, 'max');
        break;
      }
      case 'Resize':
      case 'Upsample': {
        const src = x!;
        let outH = src.dims[2] ?? 1;
        let outW = src.dims[3] ?? 1;
        const mode = attrString(a, 'mode', 'nearest');
        const coordMode = attrString(a, 'coordinate_transformation_mode', 'half_pixel');
        if (node.opType === 'Resize') {
          const sizes = inputs[3] ?? null;
          const scales = inputs[2] ?? null;
          if (sizes !== null) {
            outH = Math.round(sizes.data[2] ?? outH);
            outW = Math.round(sizes.data[3] ?? outW);
          } else if (scales !== null) {
            outH = Math.round(src.dims[2]! * (scales.data[2] ?? 1));
            outW = Math.round(src.dims[3]! * (scales.data[3] ?? 1));
          } else if (a.scales?.floats !== undefined) {
            outH = Math.round(src.dims[2]! * a.scales.floats[2]!);
            outW = Math.round(src.dims[3]! * a.scales.floats[3]!);
          }
        } else {
          const scales = inputs[1] ?? null;
          if (scales !== null) {
            outH = Math.round(src.dims[2]! * (scales.data[2] ?? 1));
            outW = Math.round(src.dims[3]! * (scales.data[3] ?? 1));
          } else if (a.scales?.floats !== undefined) {
            outH = Math.round(src.dims[2]! * a.scales.floats[2]!);
            outW = Math.round(src.dims[3]! * a.scales.floats[3]!);
          }
        }
        out = resizeNchw(src, outH, outW, mode, coordMode);
        break;
      }
      case 'Concat':
        out = concat(inputs.filter((t): t is OnnxTensor => t !== null), attrInt(a, 'axis', 0));
        break;
      case 'Transpose': {
        const rank = x!.dims.length;
        const perm = a.perm?.ints ?? Array.from({ length: rank }, (_, i) => rank - 1 - i);
        out = transpose(x!, perm);
        break;
      }
      case 'Reshape':
        out = reshape(x!, intsOf(get(node.inputs[1]!)));
        break;
      case 'Flatten': {
        const axis = attrInt(a, 'axis', 1);
        const dims = x!.dims;
        const ax = normalizeAxis(axis, dims.length);
        out = { dims: [numel(dims.slice(0, ax)), numel(dims.slice(ax))], data: Float32Array.from(x!.data) };
        break;
      }
      case 'Squeeze': {
        const axes = (inputs[1] ?? null) !== null ? intsOf(inputs[1]!) : (a.axes?.ints ?? []);
        const dims = x!.dims.filter((dim, i) => !(dim === 1 && (axes.length === 0 || axes.map((ax) => normalizeAxis(ax, x!.dims.length)).includes(i))));
        out = { dims, data: Float32Array.from(x!.data) };
        break;
      }
      case 'Unsqueeze': {
        const axes = ((inputs[1] ?? null) !== null ? intsOf(inputs[1]!) : (a.axes?.ints ?? [])).map((ax) => normalizeAxis(ax, x!.dims.length + 1));
        const dims = [...x!.dims];
        for (const ax of axes.sort((p, q) => p - q)) dims.splice(ax, 0, 1);
        out = { dims, data: Float32Array.from(x!.data) };
        break;
      }
      case 'Slice': {
        const starts = (inputs[1] ?? null) !== null ? intsOf(inputs[1]!) : (a.starts?.ints ?? []);
        const ends = (inputs[2] ?? null) !== null ? intsOf(inputs[2]!) : (a.ends?.ints ?? []);
        const axes = (inputs[3] ?? null) !== null ? intsOf(inputs[3]!) : (a.axes?.ints ?? starts.map((_, i) => i));
        const steps = (inputs[4] ?? null) !== null ? intsOf(inputs[4]!) : (a.steps?.ints ?? starts.map(() => 1));
        out = sliceTensor(x!, starts, ends, axes, steps);
        break;
      }
      case 'Pad': {
        const pads = (inputs[1] ?? null) !== null ? intsOf(inputs[1]!) : (a.pads?.ints ?? []);
        const constant = (inputs[2] ?? null) !== null ? scalarOf(inputs[2]!) : attrFloat(a, 'value', 0);
        out = padTensor(x!, pads, attrString(a, 'mode', 'constant'), constant);
        break;
      }
      case 'Gather':
        out = gather(x!, get(node.inputs[1]!), attrInt(a, 'axis', 0));
        break;
      case 'Gemm':
        out = gemm(x!, get(node.inputs[1]!), optional(node.inputs[2] ?? ''), a);
        break;
      case 'MatMul':
        out = matmul(x!, get(node.inputs[1]!));
        break;
      case 'ReduceMean':
        out = reduce(x!, (inputs[1] ?? null) !== null ? intsOf(inputs[1]!) : (a.axes?.ints ?? x!.dims.map((_, i) => i)), attrInt(a, 'keepdims', 1) === 1, 'mean');
        break;
      case 'ReduceSum':
        out = reduce(x!, (inputs[1] ?? null) !== null ? intsOf(inputs[1]!) : (a.axes?.ints ?? x!.dims.map((_, i) => i)), attrInt(a, 'keepdims', 1) === 1, 'sum');
        break;
      case 'ReduceMax':
        out = reduce(x!, (inputs[1] ?? null) !== null ? intsOf(inputs[1]!) : (a.axes?.ints ?? x!.dims.map((_, i) => i)), attrInt(a, 'keepdims', 1) === 1, 'max');
        break;
      case 'ReduceMin':
        out = reduce(x!, (inputs[1] ?? null) !== null ? intsOf(inputs[1]!) : (a.axes?.ints ?? x!.dims.map((_, i) => i)), attrInt(a, 'keepdims', 1) === 1, 'min');
        break;
      case 'ArgMax': {
        const ax = normalizeAxis(attrInt(a, 'axis', 0), x!.dims.length);
        const outer = numel(x!.dims.slice(0, ax));
        const inner = x!.dims[ax]!;
        const stride = numel(x!.dims.slice(ax + 1));
        const keepDims = attrInt(a, 'keepdims', 1) === 1;
        const outDims = x!.dims.filter((_, i) => i !== ax);
        if (keepDims) outDims.splice(ax, 0, 1);
        const data = new Float32Array(outer * stride);
        for (let o = 0; o < outer; o += 1) {
          for (let s = 0; s < stride; s += 1) {
            let best = -Infinity;
            let bestIndex = 0;
            for (let i = 0; i < inner; i += 1) {
              const value = x!.data[(o * inner + i) * stride + s]!;
              if (value > best) {
                best = value;
                bestIndex = i;
              }
            }
            data[o * stride + s] = bestIndex;
          }
        }
        out = { dims: outDims, data };
        break;
      }
      case 'Cast': {
        const to = attrInt(a, 'to', 1);
        out = unary(x!, (v) => (to === 9 || to === 6 || to === 7 || to === 12 || to === 13 ? Math.trunc(v) : v));
        break;
      }
      case 'Identity':
      case 'Dropout':
        out = { dims: [...x!.dims], data: Float32Array.from(x!.data) };
        break;
      case 'Constant': {
        if (a.value?.t !== undefined) out = a.value.t;
        else if (a.value_float !== undefined) out = tensor([], [a.value_float.f ?? 0]);
        else if (a.value_int !== undefined) out = tensor([], [a.value_int.i ?? 0]);
        else if (a.value_floats !== undefined) out = tensor([a.value_floats.floats?.length ?? 0], a.value_floats.floats ?? []);
        else if (a.value_ints !== undefined) out = tensor([a.value_ints.ints?.length ?? 0], a.value_ints.ints ?? []);
        else if (a.value?.floats !== undefined) out = tensor([a.value.floats.length], a.value.floats);
        else if (a.value?.ints !== undefined) out = tensor([a.value.ints.length], a.value.ints);
        else throw new Error('ONNX: Constant node without a value');
        break;
      }
      case 'Shape': {
        const start = attrInt(a, 'start', 0);
        const end = attrInt(a, 'end', x!.dims.length);
        const dims = x!.dims.slice(start < 0 ? start + x!.dims.length : start, end < 0 ? end + x!.dims.length : end);
        out = tensor([dims.length], dims);
        break;
      }
      case 'ConstantOfShape': {
        const shape = intsOf(get(node.inputs[0]!));
        const value = a.value?.t !== undefined ? (a.value.t.data[0] ?? 0) : 0;
        out = tensor(shape, new Float32Array(numel(shape)).fill(value));
        break;
      }
      case 'Expand': {
        const shape = intsOf(get(node.inputs[1]!));
        const target = broadcastShape(x!.dims, shape);
        const ones = tensor(target, new Float32Array(numel(target)).fill(1));
        out = binary(x!, ones, (p, q) => p * q);
        break;
      }
      case 'Tile': {
        const repeats = intsOf(get(node.inputs[1]!));
        const dims = x!.dims.map((dim, i) => dim * (repeats[i] ?? 1));
        const outT = new Float32Array(numel(dims));
        const inStrides = stridesOf(x!.dims);
        const index = new Array<number>(dims.length).fill(0);
        for (let n = 0; n < outT.length; n += 1) {
          let src = 0;
          for (let i = 0; i < dims.length; i += 1) src += (index[i]! % x!.dims[i]!) * inStrides[i]!;
          outT[n] = x!.data[src]!;
          for (let i = dims.length - 1; i >= 0; i -= 1) {
            index[i]! += 1;
            if (index[i]! < dims[i]!) break;
            index[i] = 0;
          }
        }
        out = { dims, data: outT };
        break;
      }
      case 'Split': {
        const axis = attrInt(a, 'axis', 0);
        const ax = normalizeAxis(axis, x!.dims.length);
        const splits = (inputs[1] ?? null) !== null ? intsOf(inputs[1]!) : (a.split?.ints ?? []);
        const parts: OnnxTensor[] = [];
        const dim = x!.dims[ax]!;
        const sizes = splits.length > 0 ? splits : new Array<number>(node.outputs.length).fill(Math.ceil(dim / node.outputs.length));
        let offset = 0;
        for (const size of sizes) {
          const starts = new Array<number>(x!.dims.length).fill(0);
          const ends = [...x!.dims];
          const axes = x!.dims.map((_, i) => i);
          starts[ax] = offset;
          ends[ax] = offset + size;
          parts.push(sliceTensor(x!, starts, ends, axes, x!.dims.map(() => 1)));
          offset += size;
        }
        out = parts;
        break;
      }
      case 'DepthToSpace':
        out = depthToSpace(x!, attrInt(a, 'blocksize', 2), attrString(a, 'mode', 'DCR'));
        break;
      case 'Range': {
        const start = scalarOf(get(node.inputs[0]!));
        const limit = scalarOf(get(node.inputs[1]!));
        const delta = scalarOf(get(node.inputs[2]!));
        const values: number[] = [];
        for (let v = start; delta > 0 ? v < limit : v > limit; v += delta) values.push(v);
        out = tensor([values.length], values);
        break;
      }
      case 'NonZero': {
        const rank = x!.dims.length;
        const coords: number[][] = Array.from({ length: rank }, () => []);
        const index = new Array<number>(rank).fill(0);
        for (let n = 0; n < x!.data.length; n += 1) {
          if (x!.data[n] !== 0) for (let i = 0; i < rank; i += 1) coords[i]!.push(index[i]!);
          for (let i = rank - 1; i >= 0; i -= 1) {
            index[i]! += 1;
            if (index[i]! < x!.dims[i]!) break;
            index[i] = 0;
          }
        }
        out = { dims: [rank, coords[0]?.length ?? 0], data: Float32Array.from(coords.flat()) };
        break;
      }
      default:
        throw new Error(`ONNX: unsupported operator ${node.opType}`);
    }
    } catch (error) {
      throw new Error(`ONNX: ${node.opType} "${node.name}" failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (Array.isArray(out)) {
      node.outputs.forEach((name, i) => {
        if (out[i] !== undefined) values.set(name, out[i]!);
      });
    } else {
      values.set(node.outputs[0]!, out);
    }
  }
  const result: Record<string, OnnxTensor> = {};
  for (const name of model.outputs) {
    const value = values.get(name);
    if (value !== undefined) result[name] = value;
  }
  return result;
}

export { attrsInts };
