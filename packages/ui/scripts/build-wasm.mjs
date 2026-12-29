/* Builds the browser compositing kernel (BM13) as a small WebAssembly module.
 * No toolchain needed: the module is assembled byte by byte and written to
 * src/web/xuemint_kernel.wasm. Run with `node packages/ui/scripts/build-wasm.mjs`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

function uleb(value) {
  const out = [];
  let v = value >>> 0;
  do {
    let byte = v & 0x7f;
    v >>>= 7;
    if (v !== 0) byte |= 0x80;
    out.push(byte);
  } while (v !== 0);
  return out;
}

function sleb(value) {
  const out = [];
  let v = value;
  let more = true;
  while (more) {
    let byte = v & 0x7f;
    v >>= 7;
    if ((v === 0 && (byte & 0x40) === 0) || (v === -1 && (byte & 0x40) !== 0)) more = false;
    else byte |= 0x80;
    out.push(byte);
  }
  return out;
}

function f32(value) {
  const buf = new ArrayBuffer(4);
  new DataView(buf).setFloat32(0, value, true);
  return [...new Uint8Array(buf)];
}

function section(id, bytes) {
  return [id, ...uleb(bytes.length), ...bytes];
}

function vec(items) {
  return [...uleb(items.length), ...items.flat()];
}

function name(text) {
  const bytes = [...new TextEncoder().encode(text)];
  return [...uleb(bytes.length), ...bytes];
}

const I32 = 0x7f;
const F32 = 0x7d;

const OP = {
  block: 0x02,
  loop: 0x03,
  end: 0x0b,
  br: 0x0c,
  brIf: 0x0d,
  return: 0x0f,
  localGet: 0x20,
  localSet: 0x21,
  localTee: 0x22,
  globalGet: 0x23,
  globalSet: 0x24,
  f32Load: 0x2a,
  f32Store: 0x38,
  i32Const: 0x41,
  f32Const: 0x43,
  i32Add: 0x6a,
  i32Sub: 0x6b,
  i32Mul: 0x6c,
  i32GeS: 0x4e,
  f32Add: 0x92,
  f32Sub: 0x93,
  f32Mul: 0x94,
};

const i32 = (value) => [OP.i32Const, ...sleb(value)];
const f32c = (value) => [OP.f32Const, ...f32(value)];
const get = (index) => [OP.localGet, ...uleb(index)];
const set = (index) => [OP.localSet, ...uleb(index)];
const load = [OP.f32Load, 0x02, 0x00];
const store = [OP.f32Store, 0x02, 0x00];
const blockVoid = [OP.block, 0x40];
const loopVoid = [OP.loop, 0x40];
const end = [OP.end];
const br = (depth) => [OP.br, ...uleb(depth)];
const brIf = (depth) => [OP.brIf, ...uleb(depth)];

/* alloc(size) -> ptr: bump allocator over a mutable global heap starting at 1024. */
function allocBody() {
  return [
    ...get(0),
    OP.globalGet, ...uleb(0),
    OP.localTee, ...uleb(1),
    OP.i32Add,
    OP.globalSet, ...uleb(0),
    ...get(1),
    ...end,
  ];
}

/* composite(dst, src, pixels, opacity): dst = src * opacity + dst * (1 - opacity) per channel. */
function compositeBody() {
  return [
    /* inv = 1 - opacity */
    ...f32c(1),
    ...get(3),
    OP.f32Sub,
    ...set(8),
    /* i = 0 */
    ...i32(0),
    ...set(4),
    ...blockVoid,
    ...loopVoid,
    ...get(4),
    ...get(2),
    OP.i32GeS,
    ...brIf(1),
    /* off = i * 16 (bytes per RGBA float pixel) */
    ...get(4),
    ...i32(16),
    OP.i32Mul,
    ...set(5),
    /* c = 0 */
    ...i32(0),
    ...set(6),
    ...blockVoid,
    ...loopVoid,
    ...get(6),
    ...i32(16),
    OP.i32GeS,
    ...brIf(1),
    /* addr = off + c */
    ...get(5),
    ...get(6),
    OP.i32Add,
    ...set(7),
    /* dst[addr] = dst[addr] * inv + src[addr] * opacity */
    ...get(0),
    ...get(7),
    OP.i32Add,
    ...get(0),
    ...get(7),
    OP.i32Add,
    ...load,
    ...get(8),
    OP.f32Mul,
    ...get(1),
    ...get(7),
    OP.i32Add,
    ...load,
    ...get(3),
    OP.f32Mul,
    OP.f32Add,
    ...store,
    /* c += 4 */
    ...get(6),
    ...i32(4),
    OP.i32Add,
    ...set(6),
    ...br(0),
    ...end,
    ...end,
    /* i += 1 */
    ...get(4),
    ...i32(1),
    OP.i32Add,
    ...set(4),
    ...br(0),
    ...end,
    ...end,
    ...i32(0),
    ...end,
  ];
}

/* brightness(ptr, pixels, factor): RGB channels multiplied by factor, alpha untouched. */
function brightnessBody() {
  return [
    ...i32(0),
    ...set(3),
    ...blockVoid,
    ...loopVoid,
    ...get(3),
    ...get(1),
    OP.i32GeS,
    ...brIf(1),
    ...get(3),
    ...i32(16),
    OP.i32Mul,
    ...set(4),
    ...i32(0),
    ...set(5),
    ...blockVoid,
    ...loopVoid,
    ...get(5),
    ...i32(12),
    OP.i32GeS,
    ...brIf(1),
    ...get(4),
    ...get(5),
    OP.i32Add,
    ...set(6),
    ...get(0),
    ...get(6),
    OP.i32Add,
    ...get(0),
    ...get(6),
    OP.i32Add,
    ...load,
    ...get(2),
    OP.f32Mul,
    ...store,
    ...get(5),
    ...i32(4),
    OP.i32Add,
    ...set(5),
    ...br(0),
    ...end,
    ...end,
    ...get(3),
    ...i32(1),
    OP.i32Add,
    ...set(3),
    ...br(0),
    ...end,
    ...end,
    ...i32(0),
    ...end,
  ];
}

/* fill(ptr, pixels, r, g, b, a): every pixel becomes premultiplied (r*a, g*a, b*a, a). */
function fillBody() {
  return [
    ...get(2),
    ...get(5),
    OP.f32Mul,
    ...set(8),
    ...get(3),
    ...get(5),
    OP.f32Mul,
    ...set(9),
    ...get(4),
    ...get(5),
    OP.f32Mul,
    ...set(10),
    ...i32(0),
    ...set(6),
    ...blockVoid,
    ...loopVoid,
    ...get(6),
    ...get(1),
    OP.i32GeS,
    ...brIf(1),
    ...get(6),
    ...i32(16),
    OP.i32Mul,
    ...set(7),
    ...get(0),
    ...get(7),
    OP.i32Add,
    ...get(8),
    ...store,
    ...get(0),
    ...get(7),
    OP.i32Add,
    ...i32(4),
    OP.i32Add,
    ...get(9),
    ...store,
    ...get(0),
    ...get(7),
    OP.i32Add,
    ...i32(8),
    OP.i32Add,
    ...get(10),
    ...store,
    ...get(0),
    ...get(7),
    OP.i32Add,
    ...i32(12),
    OP.i32Add,
    ...get(5),
    ...store,
    ...get(6),
    ...i32(1),
    OP.i32Add,
    ...set(6),
    ...br(0),
    ...end,
    ...end,
    ...i32(0),
    ...end,
  ];
}

function body(locals, code) {
  const content = [...vec(locals.map(([count, type]) => [...uleb(count), type])), ...code];
  return [...uleb(content.length), ...content];
}

export function buildKernel() {
  const types = [
    [0x60, 1, I32, 1, I32],
    [0x60, 4, I32, I32, I32, F32, 1, I32],
    [0x60, 3, I32, I32, F32, 1, I32],
    [0x60, 6, I32, I32, F32, F32, F32, F32, 1, I32],
  ];
  const functionTypes = [0, 1, 2, 3];
  const exportsList = [
    [...name('memory'), 2, ...uleb(0)],
    [...name('alloc'), 0, ...uleb(0)],
    [...name('composite'), 0, ...uleb(1)],
    [...name('brightness'), 0, ...uleb(2)],
    [...name('fill'), 0, ...uleb(3)],
  ];
  const code = vec([
    body([[1, I32]], allocBody()),
    body([[4, I32], [1, F32]], compositeBody()),
    body([[4, I32]], brightnessBody()),
    body([[2, I32], [3, F32]], fillBody()),
  ]);
  return new Uint8Array([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
    ...section(1, vec(types)),
    ...section(3, vec(functionTypes.map((index) => uleb(index)))),
    ...section(5, vec([[0x00, ...uleb(1)]])),
    ...section(6, vec([[I32, 0x01, ...i32(1024), 0x0b]])),
    ...section(7, vec(exportsList)),
    ...section(10, code),
  ]);
}

const here = dirname(fileURLToPath(import.meta.url));
const target = join(here, '..', 'src', 'web', 'xuemint_kernel.wasm');
mkdirSync(dirname(target), { recursive: true });
const bytes = buildKernel();
writeFileSync(target, bytes);
console.log(`wrote ${target} (${bytes.length} bytes)`);
