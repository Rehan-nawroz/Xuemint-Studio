/**
 * The WebAssembly compositing kernel (BM13). `scripts/build-wasm.mjs` assembles
 * `xuemint_kernel.wasm` (no toolchain needed); the browser build loads it and composites
 * premultiplied RGBA float pixels without touching JavaScript loops.
 */

export type Kernel = {
  /** dst = src * opacity + dst * (1 - opacity), per channel. */
  composite(dst: Float32Array, src: Float32Array, opacity: number): void;
  /** Multiply RGB by factor; alpha is untouched. */
  brightness(pixels: Float32Array, factor: number): void;
  /** Fill every pixel with premultiplied (r*a, g*a, b*a, a). */
  fill(pixels: Float32Array, r: number, g: number, b: number, a: number): void;
};

type KernelExports = {
  memory: WebAssembly.Memory;
  alloc(size: number): number;
  composite(dst: number, src: number, pixels: number, opacity: number): number;
  brightness(ptr: number, pixels: number, factor: number): number;
  fill(ptr: number, pixels: number, r: number, g: number, b: number, a: number): number;
};

export async function loadKernel(source?: Uint8Array | ArrayBuffer): Promise<Kernel> {
  let bytes: BufferSource;
  if (source !== undefined) {
    bytes = source as BufferSource;
  } else {
    const url = new URL('./xuemint_kernel.wasm', import.meta.url);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`The wasm kernel failed to load (HTTP ${response.status}).`);
    bytes = await response.arrayBuffer();
  }
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const wasm = instance.exports as unknown as KernelExports;
  let dstPtr = 0;
  let dstFloats = 0;
  let srcPtr = 0;
  let srcFloats = 0;
  const reserve = (floats: number, which: 'dst' | 'src'): number => {
    const currentPtr = which === 'dst' ? dstPtr : srcPtr;
    const currentFloats = which === 'dst' ? dstFloats : srcFloats;
    if (currentPtr !== 0 && currentFloats >= floats) return currentPtr;
    const bytesNeeded = floats * 4;
    const have = wasm.memory.buffer.byteLength;
    if (have < bytesNeeded + 2048) wasm.memory.grow(Math.ceil((bytesNeeded + 2048 - have) / 65536));
    const ptr = wasm.alloc(bytesNeeded);
    if (which === 'dst') {
      dstPtr = ptr;
      dstFloats = floats;
    } else {
      srcPtr = ptr;
      srcFloats = floats;
    }
    return ptr;
  };
  const view = (ptr: number, floats: number): Float32Array => new Float32Array(wasm.memory.buffer, ptr, floats);
  return {
    composite(dst, src, opacity) {
      const n = Math.min(dst.length, src.length);
      const pixels = Math.floor(n / 4);
      if (pixels === 0) return;
      const d = reserve(n, 'dst');
      const s = reserve(n, 'src');
      view(d, n).set(dst.subarray(0, n));
      view(s, n).set(src.subarray(0, n));
      wasm.composite(d, s, pixels, opacity);
      dst.set(view(d, n));
    },
    brightness(pixels, factor) {
      const n = pixels.length;
      if (n === 0) return;
      const ptr = reserve(n, 'dst');
      view(ptr, n).set(pixels);
      wasm.brightness(ptr, Math.floor(n / 4), factor);
      pixels.set(view(ptr, n));
    },
    fill(pixels, r, g, b, a) {
      const n = pixels.length;
      if (n === 0) return;
      const ptr = reserve(n, 'dst');
      wasm.fill(ptr, Math.floor(n / 4), r, g, b, a);
      pixels.set(view(ptr, n));
    },
  };
}

/** Composite a stack of premultiplied RGBA float layers bottom to top through the wasm kernel. */
export function compositeLayers(width: number, height: number, layers: ReadonlyArray<{ pixels: Float32Array; opacity: number }>, kernel: Kernel): Float32Array {
  const out = new Float32Array(width * height * 4);
  for (const layer of layers) {
    if (layer.opacity <= 0) continue;
    kernel.composite(out, layer.pixels, Math.min(1, layer.opacity));
  }
  return out;
}
