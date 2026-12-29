/* Minimal ONNX protobuf writer for synthetic test models. */

function varint(value: number): number[] {
  if (value < 0) {
    let big = BigInt(value) + (1n << 64n);
    const out: number[] = [];
    while (big > 0x7fn) {
      out.push(Number(big & 0x7fn) | 0x80);
      big >>= 7n;
    }
    out.push(Number(big));
    return out;
  }
  const out: number[] = [];
  let v = value >>> 0;
  while (v > 0x7f) {
    out.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  out.push(v);
  return out;
}

function tag(field: number, wire: number): number[] {
  return varint(field * 8 + wire);
}

function bytesField(field: number, bytes: number[]): number[] {
  return [...tag(field, 2), ...varint(bytes.length), ...bytes];
}

function stringField(field: number, text: string): number[] {
  return bytesField(field, [...text].map((c) => c.charCodeAt(0)));
}

function varintField(field: number, value: number): number[] {
  return [...tag(field, 0), ...varint(value)];
}

function packedFloats(field: number, values: number[]): number[] {
  const bytes: number[] = [];
  for (const value of values) {
    const buf = new ArrayBuffer(4);
    new DataView(buf).setFloat32(0, value, true);
    bytes.push(...new Uint8Array(buf));
  }
  return bytesField(field, bytes);
}

function tensorProto(name: string, dims: number[], data: number[]): number[] {
  return [...dims.flatMap((dim) => varintField(1, dim)), ...varintField(2, 1), ...stringField(8, name), ...packedFloats(4, data)];
}

function attrTensor(name: string, tensorBytes: number[]): number[] {
  return [...stringField(1, name), ...bytesField(5, tensorBytes), ...varintField(20, 4)];
}

function attrInts(name: string, values: number[]): number[] {
  return [...stringField(1, name), ...bytesField(8, values.flatMap((value) => varint(value))), ...varintField(20, 7)];
}

function node(opType: string, inputs: string[], outputs: string[], attrs: number[][] = []): number[] {
  return [...inputs.flatMap((input) => stringField(1, input)), ...outputs.flatMap((output) => stringField(2, output)), ...stringField(4, opType), ...attrs.flatMap((attr) => bytesField(5, attr))];
}

function valueInfo(name: string, dims: number[]): number[] {
  const shape = dims.flatMap((dim) => bytesField(1, varintField(1, dim)));
  const tensorType = [...varintField(1, 1), ...bytesField(2, shape)];
  return [...stringField(1, name), ...bytesField(2, bytesField(1, tensorType))];
}

function model(nodes: number[][], initializers: number[][], inputs: Array<[string, number[]]>, outputs: Array<[string, number[]]>): Uint8Array {
  const graph = [
    ...nodes.flatMap((n) => bytesField(1, n)),
    ...stringField(2, 'test'),
    ...initializers.flatMap((init) => bytesField(5, init)),
    ...inputs.flatMap(([name, dims]) => bytesField(11, valueInfo(name, dims))),
    ...outputs.flatMap(([name, dims]) => bytesField(12, valueInfo(name, dims))),
  ];
  return Uint8Array.from([...varintField(1, 7), ...bytesField(7, graph), ...bytesField(8, [...stringField(1, ''), varintField(2, 13)])]);
}

/** A 1x1 conv on the red channel followed by a sigmoid: red pixels become 1, others 0. */
export function redMatteModel(): Uint8Array {
  return model(
    [node('Conv', ['x', 'w', 'b'], ['c'], [attrInts('kernel_shape', [1, 1])]), node('Sigmoid', ['c'], ['y'])],
    [tensorProto('w', [1, 3, 1, 1], [1, 0, 0]), tensorProto('b', [1], [0])],
    [['x', [1, 3, 4, 4]]],
    [['y', [1, 1, 4, 4]]],
  );
}

/** A model whose output is a constant 2 x 2 landmark tensor. */
export function landmarkModel(): Uint8Array {
  return model(
    [node('Constant', [], ['y'], [attrTensor('value', tensorProto('v', [1, 2, 2], [0.25, 0.5, 0.75, 0.25]))])],
    [],
    [['x', [1, 3, 4, 4]]],
    [['y', [1, 2, 2]]],
  );
}
