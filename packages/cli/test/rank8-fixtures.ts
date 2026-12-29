/* Minimal ONNX protobuf writer and synthetic models for the rank 8 tests (ONNX ops, MobileSAM, Face Landmarker). */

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

function packedInts(field: number, values: number[]): number[] {
  return bytesField(field, values.flatMap((value) => varint(value)));
}

function tensorProto(name: string, dims: number[], data: number[]): number[] {
  return [...dims.flatMap((dim) => varintField(1, dim)), ...varintField(2, 1), ...stringField(8, name), ...packedFloats(4, data)];
}

function attrTensor(name: string, tensorBytes: number[]): number[] {
  return [...stringField(1, name), ...bytesField(5, tensorBytes), ...varintField(20, 4)];
}

function attrInts(name: string, values: number[]): number[] {
  return [...stringField(1, name), ...packedInts(8, values), ...varintField(20, 7)];
}

function attrInt(name: string, value: number): number[] {
  return [...stringField(1, name), ...varintField(3, value), ...varintField(20, 2)];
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

/** ConvTranspose 2x2 stride 2 over a 1x1x2x2 input with an all-ones kernel. */
export function convTransposeModel(): Uint8Array {
  return model(
    [node('ConvTranspose', ['x', 'w'], ['y'], [attrInts('kernel_shape', [2, 2]), attrInts('strides', [2, 2])])],
    [tensorProto('w', [1, 1, 2, 2], [1, 1, 1, 1])],
    [['x', [1, 1, 2, 2]]],
    [['y', [1, 1, 4, 4]]],
  );
}

/** Batched MatMul: input a [2, 2, 2] times initializer b [2, 2]. */
export function batchedMatMulModel(): Uint8Array {
  return model(
    [node('MatMul', ['a', 'b'], ['y'])],
    [tensorProto('b', [2, 2], [2, 0, 0, 3])],
    [['a', [2, 2, 2]]],
    [['y', [2, 2, 2]]],
  );
}

/** Where(cond [2], t [2], f [2]) with broadcastable values. */
export function whereModel(): Uint8Array {
  return model(
    [node('Where', ['cond', 't', 'f'], ['y'])],
    [tensorProto('cond', [2], [0, 1]), tensorProto('t', [2], [10, 20]), tensorProto('f', [2], [1, 2])],
    [],
    [['y', [2]]],
  );
}

/** Synthetic MobileSAM encoder: ignores the image, emits zero 1x256x64x64 embeddings. */
export function samEncoderModel(): Uint8Array {
  return model(
    [node('ConstantOfShape', ['eshape'], ['image_embeddings'], [attrTensor('value', tensorProto('v', [1], [0]))])],
    [tensorProto('eshape', [4], [1, 256, 64, 64])],
    [['input_image', [576, 1024, 3]]],
    [['image_embeddings', [1, 256, 64, 64]]],
  );
}

/** Synthetic MobileSAM decoder: emits a fixed mask (positive inside `rect`), IoU 0.9 and zero low-res logits. */
export function samDecoderModel(width: number, height: number, rect?: [number, number, number, number]): Uint8Array {
  const data: number[] = [];
  const [rx0, ry0, rx1, ry1] = rect ?? [Math.round(width * 0.25), Math.round(height * 0.25), Math.round(width * 0.75), Math.round(height * 0.75)];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) data.push(x >= rx0 && x < rx1 && y >= ry0 && y < ry1 ? 2 : -2);
  }
  return model(
    [
      node('Constant', [], ['masks'], [attrTensor('value', tensorProto('masks_v', [1, 1, height, width], data))]),
      node('Constant', [], ['iou_predictions'], [attrTensor('value', tensorProto('iou_v', [1, 1], [0.9]))]),
      node('ConstantOfShape', ['lshape'], ['low_res_masks'], [attrTensor('value', tensorProto('low_v', [1], [0]))]),
    ],
    [tensorProto('lshape', [4], [1, 1, 256, 256])],
    [
      ['image_embeddings', [1, 256, 64, 64]],
      ['point_coords', [1, 1, 2]],
      ['point_labels', [1, 1]],
      ['mask_input', [1, 1, 256, 256]],
      ['has_mask_input', [1]],
      ['orig_im_size', [2]],
    ],
    [
      ['masks', [1, 1, height, width]],
      ['iou_predictions', [1, 1]],
      ['low_res_masks', [1, 1, 256, 256]],
    ],
  );
}

/** Synthetic BlazeFace detector: one confident face centred in the frame on anchor 0. */
export function faceDetectorModel(): Uint8Array {
  const reg = new Array<number>(896 * 16).fill(0);
  const scores = new Array<number>(896).fill(-10);
  scores[0] = 10;
  const ax = 0.5 / 16;
  const ay = 0.5 / 16;
  const s = 128;
  const put = (base: number, cx: number, cy: number, w: number, h: number, keypoints: Array<[number, number]>): void => {
    reg[base] = (cx - ax) * s;
    reg[base + 1] = (cy - ay) * s;
    reg[base + 2] = w * s;
    reg[base + 3] = h * s;
    keypoints.forEach(([kx, ky], k) => {
      reg[base + 4 + 2 * k] = (kx - ax) * s;
      reg[base + 5 + 2 * k] = (ky - ay) * s;
    });
  };
  put(0, 0.5, 0.5, 0.4, 0.5, [
    [0.42, 0.45],
    [0.58, 0.45],
    [0.5, 0.55],
    [0.5, 0.65],
    [0.35, 0.5],
    [0.65, 0.5],
  ]);
  return model(
    [
      node('Constant', [], ['regressors'], [attrTensor('value', tensorProto('reg_v', [1, 896, 16], reg))]),
      node('Constant', [], ['scores'], [attrTensor('value', tensorProto('score_v', [1, 896], scores))]),
    ],
    [],
    [['input', [1, 3, 128, 128]]],
    [
      ['regressors', [1, 896, 16]],
      ['scores', [1, 896]],
    ],
  );
}

/** Synthetic 478-point Face Landmarker mesh with a known outline, eyes, nose and irises in 256-crop pixels. */
export function faceMeshModel(): Uint8Array {
  const data = new Array<number>(478 * 3).fill(0);
  for (let i = 0; i < 478; i += 1) {
    const angle = (i / 36) * Math.PI * 2;
    data[i * 3] = 128 + Math.cos(angle) * 80;
    data[i * 3 + 1] = 128 + Math.sin(angle) * 80;
    data[i * 3 + 2] = 0;
  }
  const set = (index: number, x: number, y: number, z = 0): void => {
    data[index * 3] = x;
    data[index * 3 + 1] = y;
    data[index * 3 + 2] = z;
  };
  set(33, 96, 110);
  set(263, 160, 110);
  set(1, 128, 140, 5);
  set(468, 104, 110, 1);
  set(473, 152, 110, 1);
  return model(
    [
      node('Constant', [], ['landmarks'], [attrTensor('value', tensorProto('lm_v', [1, 478, 3], data))]),
      node('Constant', [], ['score'], [attrTensor('value', tensorProto('sc_v', [1, 1], [8]))]),
    ],
    [],
    [['input', [1, 3, 256, 256]]],
    [
      ['landmarks', [1, 478, 3]],
      ['score', [1, 1]],
    ],
  );
}
