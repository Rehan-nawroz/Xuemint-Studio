/**
 * Geometric motion solves and feature tracking (BM8, task 55 rank 8), ported from EffectCraft's
 * `crates/track/src/{solve.rs,fit.rs,klt.rs}` (MIT OR Apache-2.0): Gaussian-elimination linear
 * solves, 2-point similarity / 3-point affine / 4-point homography fits, robust RANSAC fits over
 * translation/scale/similarity/affine/homography models, a coarse-to-fine Lucas-Kanade pyramid
 * tracker with forward-backward consistency, and a pyramid normalised cross-correlation tracker.
 */

export type Point2 = [number, number];
export type HomographyMatrix = [[number, number, number], [number, number, number], [number, number, number]];
export type MotionModel = 'translation' | 'translation-scale' | 'similarity' | 'affine' | 'homography';

/** Solve `a x = b` (n x n, row-major) by Gaussian elimination with partial pivoting. */
export function solveLinear(a: number[][], b: number[]): number[] | null {
  const n = b.length;
  const m = a.map((row) => [...row]);
  const rhs = [...b];
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < n; row += 1) {
      if (Math.abs(m[row]![col]!) > Math.abs(m[pivot]![col]!)) pivot = row;
    }
    if (Math.abs(m[pivot]![col]!) < 1e-12) return null;
    if (pivot !== col) {
      [m[col], m[pivot]] = [m[pivot]!, m[col]!];
      [rhs[col], rhs[pivot]] = [rhs[pivot]!, rhs[col]!];
    }
    for (let row = col + 1; row < n; row += 1) {
      const factor = m[row]![col]! / m[col]![col]!;
      if (factor === 0) continue;
      for (let c = col; c < n; c += 1) m[row]![c] = m[row]![c]! - factor * m[col]![c]!;
      rhs[row] = rhs[row]! - factor * rhs[col]!;
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let row = n - 1; row >= 0; row -= 1) {
    let sum = rhs[row]!;
    for (let c = row + 1; c < n; c += 1) sum -= m[row]![c]! * x[c]!;
    x[row] = sum / m[row]![row]!;
  }
  return x.every((value) => Number.isFinite(value)) ? x : null;
}

export function homographyIdentity(): HomographyMatrix {
  return [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
}

export function homographyApply(h: HomographyMatrix, p: Point2): Point2 {
  const w0 = h[2][0] * p[0] + h[2][1] * p[1] + h[2][2];
  const w = Math.abs(w0) < 1e-12 ? 1e-12 : w0;
  return [(h[0][0] * p[0] + h[0][1] * p[1] + h[0][2]) / w, (h[1][0] * p[0] + h[1][1] * p[1] + h[1][2]) / w];
}

export function homographyNormalize(h: HomographyMatrix): HomographyMatrix {
  const s = h[2][2];
  if (Math.abs(s) < 1e-12 || Math.abs(s - 1) < 1e-15) return h;
  return h.map((row) => row.map((value) => value / s) as [number, number, number]) as HomographyMatrix;
}

export function homographyMultiply(a: HomographyMatrix, b: HomographyMatrix): HomographyMatrix {
  const out: HomographyMatrix = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let i = 0; i < 3; i += 1) {
    for (let j = 0; j < 3; j += 1) {
      out[i]![j] = a[i]![0]! * b[0]![j]! + a[i]![1]! * b[1]![j]! + a[i]![2]! * b[2]![j]!;
    }
  }
  return out;
}

export function homographyInverse(h: HomographyMatrix): HomographyMatrix | null {
  const c00 = h[1][1] * h[2][2] - h[1][2] * h[2][1];
  const c01 = h[1][2] * h[2][0] - h[1][0] * h[2][2];
  const c02 = h[1][0] * h[2][1] - h[1][1] * h[2][0];
  const det = h[0][0] * c00 + h[0][1] * c01 + h[0][2] * c02;
  if (Math.abs(det) < 1e-18 || !Number.isFinite(det)) return null;
  const inv: HomographyMatrix = [
    [c00, h[0][2] * h[2][1] - h[0][1] * h[2][2], h[0][1] * h[1][2] - h[0][2] * h[1][1]],
    [c01, h[0][0] * h[2][2] - h[0][2] * h[2][0], h[0][2] * h[1][0] - h[0][0] * h[1][2]],
    [c02, h[0][1] * h[2][0] - h[0][0] * h[2][1], h[0][0] * h[1][1] - h[0][1] * h[1][0]],
  ];
  return homographyNormalize(inv.map((row) => row.map((value) => value / det) as [number, number, number]) as HomographyMatrix);
}

export function translationMatrix(t: Point2): HomographyMatrix {
  return [
    [1, 0, t[0]],
    [0, 1, t[1]],
    [0, 0, 1],
  ];
}

function normalisePoints(points: Point2[]): { normalized: Point2[]; scale: number; cx: number; cy: number } {
  let cx = 0;
  let cy = 0;
  for (const p of points) {
    cx += p[0];
    cy += p[1];
  }
  cx /= points.length;
  cy /= points.length;
  let d = 0;
  for (const p of points) d += Math.hypot(p[0] - cx, p[1] - cy);
  d /= points.length;
  const scale = d > 1e-12 ? Math.SQRT2 / d : 1;
  return { normalized: points.map((p) => [scale * (p[0] - cx), scale * (p[1] - cy)] as Point2), scale, cx, cy };
}

/** The homography taking four source points to four destination points (normalised DLT). */
export function homographyFromPoints(src: readonly Point2[], dst: readonly Point2[]): HomographyMatrix | null {
  if (src.length < 4 || dst.length < 4) return null;
  const s = normalisePoints(src.slice(0, 4));
  const d = normalisePoints(dst.slice(0, 4));
  const a: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i += 1) {
    const [x, y] = s.normalized[i]!;
    const [u, v] = d.normalized[i]!;
    a.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    a.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  const h = solveLinear(a, b);
  if (h === null) return null;
  const hn: HomographyMatrix = [
    [h[0]!, h[1]!, h[2]!],
    [h[3]!, h[4]!, h[5]!],
    [h[6]!, h[7]!, 1],
  ];
  const ts: HomographyMatrix = [
    [s.scale, 0, -s.scale * s.cx],
    [0, s.scale, -s.scale * s.cy],
    [0, 0, 1],
  ];
  const tdInv: HomographyMatrix = [
    [1 / d.scale, 0, d.cx],
    [0, 1 / d.scale, d.cy],
    [0, 0, 1],
  ];
  const m = homographyMultiply(tdInv, homographyMultiply(hn, ts));
  if (Math.abs(m[2][2]) < 1e-12) return null;
  return homographyNormalize(m);
}

export function affineFromPoints(src: readonly Point2[], dst: readonly Point2[]): HomographyMatrix | null {
  if (src.length < 3 || dst.length < 3) return null;
  const a = src.slice(0, 3).map((p) => [p[0], p[1], 1]);
  const x = solveLinear(a, dst.slice(0, 3).map((p) => p[0]));
  const y = solveLinear(a, dst.slice(0, 3).map((p) => p[1]));
  if (x === null || y === null) return null;
  return [
    [x[0]!, x[1]!, x[2]!],
    [y[0]!, y[1]!, y[2]!],
    [0, 0, 1],
  ];
}

export function similarityFromPoints(src: readonly Point2[], dst: readonly Point2[]): HomographyMatrix | null {
  if (src.length < 2 || dst.length < 2) return null;
  const ds: Point2 = [src[1]![0] - src[0]![0], src[1]![1] - src[0]![1]];
  const dd: Point2 = [dst[1]![0] - dst[0]![0], dst[1]![1] - dst[0]![1]];
  const n = ds[0] * ds[0] + ds[1] * ds[1];
  if (n < 1e-12) return null;
  const a = (dd[0] * ds[0] + dd[1] * ds[1]) / n;
  const b = (dd[1] * ds[0] - dd[0] * ds[1]) / n;
  const tx = dst[0]![0] - (a * src[0]![0] - b * src[0]![1]);
  const ty = dst[0]![1] - (b * src[0]![0] + a * src[0]![1]);
  return [
    [a, -b, tx],
    [b, a, ty],
    [0, 0, 1],
  ];
}

function minPoints(model: MotionModel): number {
  if (model === 'translation') return 1;
  if (model === 'translation-scale' || model === 'similarity') return 2;
  if (model === 'affine') return 3;
  return 4;
}

/** Least-squares fit of a motion model taking `src` to `dst`. */
export function leastSquares(model: MotionModel, src: readonly Point2[], dst: readonly Point2[]): HomographyMatrix | null {
  const n = Math.min(src.length, dst.length);
  if (n < minPoints(model)) return null;
  const s = src.slice(0, n);
  const d = dst.slice(0, n);
  let cs: Point2 = [0, 0];
  let cd: Point2 = [0, 0];
  for (let i = 0; i < n; i += 1) {
    cs = [cs[0] + s[i]![0] / n, cs[1] + s[i]![1] / n];
    cd = [cd[0] + d[i]![0] / n, cd[1] + d[i]![1] / n];
  }
  let h: HomographyMatrix | null;
  if (model === 'translation') {
    h = translationMatrix([cd[0] - cs[0], cd[1] - cs[1]]);
  } else if (model === 'translation-scale' || model === 'similarity') {
    let ss = 0;
    let dot = 0;
    let cross = 0;
    for (let i = 0; i < n; i += 1) {
      const a: Point2 = [s[i]![0] - cs[0], s[i]![1] - cs[1]];
      const b: Point2 = [d[i]![0] - cd[0], d[i]![1] - cd[1]];
      ss += a[0] * a[0] + a[1] * a[1];
      dot += a[0] * b[0] + a[1] * b[1];
      cross += a[0] * b[1] - a[1] * b[0];
    }
    if (ss < 1e-12) return null;
    const a = dot / ss;
    const b = model === 'similarity' ? cross / ss : 0;
    if (Math.hypot(a, b) < 1e-9) return null;
    const t: Point2 = [cd[0] - (a * cs[0] - b * cs[1]), cd[1] - (b * cs[0] + a * cs[1])];
    h = [
      [a, -b, t[0]],
      [b, a, t[1]],
      [0, 0, 1],
    ];
  } else if (model === 'affine') {
    const m = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ];
    const rx = [0, 0, 0];
    const ry = [0, 0, 0];
    for (let i = 0; i < n; i += 1) {
      const v = [s[i]![0] - cs[0], s[i]![1] - cs[1], 1];
      for (let r = 0; r < 3; r += 1) {
        for (let c = 0; c < 3; c += 1) m[r]![c] = m[r]![c]! + v[r]! * v[c]!;
        rx[r] = rx[r]! + v[r]! * (d[i]![0] - cd[0]);
        ry[r] = ry[r]! + v[r]! * (d[i]![1] - cd[1]);
      }
    }
    const x = solveLinear(m, rx);
    const y = solveLinear(m, ry);
    if (x === null || y === null) return null;
    const t: Point2 = [cd[0] + x[2]! - x[0]! * cs[0] - x[1]! * cs[1], cd[1] + y[2]! - y[0]! * cs[0] - y[1]! * cs[1]];
    h = [
      [x[0]!, x[1]!, t[0]],
      [y[0]!, y[1]!, t[1]],
      [0, 0, 1],
    ];
  } else {
    const norm = (points: Point2[], c: Point2): number => {
      const dist = points.reduce((sum, q) => sum + Math.hypot(q[0] - c[0], q[1] - c[1]), 0) / points.length;
      return dist > 1e-12 ? Math.SQRT2 / dist : 1;
    };
    const ks = norm(s, cs);
    const kd = norm(d, cd);
    const a = Array.from({ length: 8 }, () => new Array<number>(8).fill(0));
    const b = new Array<number>(8).fill(0);
    for (let i = 0; i < n; i += 1) {
      const x = (s[i]![0] - cs[0]) * ks;
      const y = (s[i]![1] - cs[1]) * ks;
      const u = (d[i]![0] - cd[0]) * kd;
      const v = (d[i]![1] - cd[1]) * kd;
      const rows: Array<[number[], number]> = [
        [[x, y, 1, 0, 0, 0, -u * x, -u * y], u],
        [[0, 0, 0, x, y, 1, -v * x, -v * y], v],
      ];
      for (const [r, target] of rows) {
        for (let ri = 0; ri < 8; ri += 1) {
          b[ri] = b[ri]! + r[ri]! * target;
          for (let ci = 0; ci < 8; ci += 1) a[ri]![ci] = a[ri]![ci]! + r[ri]! * r[ci]!;
        }
      }
    }
    const hh = solveLinear(a, b);
    if (hh === null) return null;
    const hn: HomographyMatrix = [
      [hh[0]!, hh[1]!, hh[2]!],
      [hh[3]!, hh[4]!, hh[5]!],
      [hh[6]!, hh[7]!, 1],
    ];
    const ts: HomographyMatrix = [
      [ks, 0, -ks * cs[0]],
      [0, ks, -ks * cs[1]],
      [0, 0, 1],
    ];
    const tdInv: HomographyMatrix = [
      [1 / kd, 0, cd[0]],
      [0, 1 / kd, cd[1]],
      [0, 0, 1],
    ];
    h = homographyNormalize(homographyMultiply(tdInv, homographyMultiply(hn, ts)));
  }
  if (h === null) return null;
  return h.flat().every((value) => Number.isFinite(value)) ? h : null;
}

export type RansacFit = { homography: HomographyMatrix; inliers: boolean[]; rms: number };

function residualSquared(h: HomographyMatrix, p: Point2, q: Point2): number {
  const m = homographyApply(h, p);
  return (m[0] - q[0]) ** 2 + (m[1] - q[1]) ** 2;
}

/** RANSAC fit of a motion model with an inlier distance threshold (pixels) and iteration cap. */
export function ransac(
  model: MotionModel,
  src: readonly Point2[],
  dst: readonly Point2[],
  options: { threshold?: number; iterations?: number; seed?: number } = {},
): RansacFit | null {
  const n = Math.min(src.length, dst.length);
  const k = minPoints(model);
  if (n < k) return null;
  const s = src.slice(0, n);
  const d = dst.slice(0, n);
  const threshold = options.threshold ?? 2;
  const t2 = threshold * threshold;
  const count = (h: HomographyMatrix): [number, number] => {
    let c = 0;
    let e = 0;
    for (let i = 0; i < n; i += 1) {
      const r = residualSquared(h, s[i]!, d[i]!);
      if (r < t2) {
        c += 1;
        e += r;
      }
    }
    return [c, e];
  };
  let best: { c: number; e: number; h: HomographyMatrix } | null = null;
  if (n === k) {
    const h = leastSquares(model, s, d);
    if (h === null) return null;
    const [c, e] = count(h);
    best = { c, e, h };
  } else {
    let state = (BigInt(options.seed ?? 1) * 0x9e3779b97f4a7c15n) & 0xffffffffffffffffn;
    if (state === 0n) state = 1n;
    const next = (): bigint => {
      state ^= (state << 13n) & 0xffffffffffffffffn;
      state ^= state >> 7n;
      state ^= (state << 17n) & 0xffffffffffffffffn;
      return state & 0xffffffffffffffffn;
    };
    const below = (limit: number): number => Number(next() % BigInt(Math.max(1, limit)));
    let maxIter = Math.max(1, options.iterations ?? 256);
    let iter = 0;
    while (iter < maxIter) {
      iter += 1;
      const idx: number[] = [];
      let guard = 0;
      while (idx.length < k && guard < 100) {
        guard += 1;
        const c = below(n);
        if (!idx.includes(c)) idx.push(c);
      }
      if (idx.length < k) continue;
      const h = leastSquares(
        model,
        idx.map((i) => s[i]!),
        idx.map((i) => d[i]!),
      );
      if (h === null) continue;
      const [c, e] = count(h);
      if (best === null || c > best.c || (c === best.c && e < best.e)) {
        best = { c, e, h };
        const w = c / n;
        const pGood = w ** k;
        if (pGood > 1e-9 && pGood < 1) {
          const need = Math.ceil(Math.log(0.01) / Math.log(1 - pGood));
          if (Number.isFinite(need)) maxIter = Math.min(maxIter, Math.max(need, iter + 1));
        } else if (pGood >= 1) {
          break;
        }
      }
    }
  }
  if (best === null) return null;
  let h = best.h;
  let inliers = s.map((p, i) => residualSquared(h, p, d[i]!) < t2);
  for (let pass = 0; pass < 2; pass += 1) {
    const srcIn = s.filter((_, i) => inliers[i]);
    const dstIn = d.filter((_, i) => inliers[i]);
    if (srcIn.length < k) break;
    const refit = leastSquares(model, srcIn, dstIn);
    if (refit !== null) h = refit;
    inliers = s.map((p, i) => residualSquared(h, p, d[i]!) < t2);
  }
  const inCount = inliers.filter(Boolean).length;
  const err = s.reduce((sum, p, i) => (inliers[i] ? sum + residualSquared(h, p, d[i]!) : sum), 0);
  return { homography: h, inliers, rms: inCount > 0 ? Math.sqrt(err / inCount) : Infinity };
}

/** Angle (degrees, y down = clockwise positive) and length of `b - a`. */
export function angleAndLength(a: Point2, b: Point2): { angle: number; length: number } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  return { angle: (Math.atan2(dy, dx) * 180) / Math.PI, length: Math.hypot(dx, dy) };
}

/** Move `angle` by multiples of 360 degrees to be closest to `prev`. */
export function unwrapDegrees(prev: number, angle: number): number {
  return angle + Math.round((prev - angle) / 360) * 360;
}

export type GrayPyramid = {
  widths: number[];
  heights: number[];
  levels: Float32Array[];
  grads: Array<{ gx: Float32Array; gy: Float32Array }>;
};

/** Build a half-resolution grayscale pyramid with central-difference gradients per level. */
export function buildGrayPyramid(frame: { width: number; height: number; data: Uint8Array }, levels = 3): GrayPyramid {
  const widths = [frame.width];
  const heights = [frame.height];
  const base = new Float32Array(frame.width * frame.height);
  for (let i = 0; i < base.length; i += 1) base[i] = frame.data[i] ?? 0;
  const grid: Float32Array[] = [base];
  for (let l = 0; l < levels; l += 1) {
    const prev = grid[grid.length - 1]!;
    const w = widths[widths.length - 1]!;
    const h = heights[heights.length - 1]!;
    if (w < 16 || h < 16) break;
    const nw = Math.floor(w / 2);
    const nh = Math.floor(h / 2);
    const next = new Float32Array(nw * nh);
    for (let y = 0; y < nh; y += 1) {
      for (let x = 0; x < nw; x += 1) {
        const i = (2 * y * w + 2 * x);
        next[y * nw + x] = (prev[i]! + prev[i + 1]! + prev[i + w]! + prev[i + w + 1]!) / 4;
      }
    }
    grid.push(next);
    widths.push(nw);
    heights.push(nh);
  }
  const grads = grid.map((data, level) => {
    const w = widths[level]!;
    const h = heights[level]!;
    const gx = new Float32Array(w * h);
    const gy = new Float32Array(w * h);
    for (let y = 0; y < h; y += 1) {
      const y0 = Math.max(0, y - 1);
      const y1 = Math.min(h - 1, y + 1);
      for (let x = 0; x < w; x += 1) {
        const x0 = Math.max(0, x - 1);
        const x1 = Math.min(w - 1, x + 1);
        gx[y * w + x] = (data[y * w + x1]! - data[y * w + x0]!) / Math.max(1, x1 - x0);
        gy[y * w + x] = (data[y1 * w + x]! - data[y0 * w + x]!) / Math.max(1, y1 - y0);
      }
    }
    return { gx, gy };
  });
  return { widths, heights, levels: grid, grads };
}

function bilinearClamped(data: Float32Array, w: number, h: number, x: number, y: number): number {
  const fx = x - 0.5;
  const fy = y - 0.5;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const clampX = (v: number): number => Math.max(0, Math.min(w - 1, v));
  const clampY = (v: number): number => Math.max(0, Math.min(h - 1, v));
  const a = data[clampY(y0) * w + clampX(x0)]!;
  const b = data[clampY(y0) * w + clampX(x0 + 1)]!;
  const c = data[clampY(y0 + 1) * w + clampX(x0)]!;
  const d = data[clampY(y0 + 1) * w + clampX(x0 + 1)]!;
  const top = a + (b - a) * tx;
  const bottom = c + (d - c) * tx;
  return top + (bottom - top) * ty;
}

export type LucasKanadeOptions = {
  radius?: number;
  iterations?: number;
  epsilon?: number;
  minEigen?: number;
  /** Forward-backward error limit in level-0 pixels; 0 disables the check. */
  forwardBackwardMax?: number;
};

function lkPoint(a: GrayPyramid, b: GrayPyramid, p: Point2, guess: Point2, options: Required<LucasKanadeOptions>): Point2 | null {
  const top = Math.min(a.levels.length, b.levels.length) - 1;
  if (top < 0) return null;
  const r = options.radius;
  const n = (2 * r + 1) * (2 * r + 1);
  let g: Point2 = [guess[0] / 2 ** top, guess[1] / 2 ** top];
  const win = new Float32Array(n);
  const wgx = new Float32Array(n);
  const wgy = new Float32Array(n);
  for (let l = top; l >= 0; l -= 1) {
    const s = 2 ** l;
    const wa = a.widths[l]!;
    const ha = a.heights[l]!;
    const wb = b.widths[l]!;
    const hb = b.heights[l]!;
    const ia = a.levels[l]!;
    const ib = b.levels[l]!;
    const { gx, gy } = a.grads[l]!;
    const c: Point2 = [p[0] / s, p[1] / s];
    if (c[0] < -1 || c[1] < -1 || c[0] > wa + 1 || c[1] > ha + 1) return null;
    let gxx = 0;
    let gxy = 0;
    let gyy = 0;
    let k = 0;
    for (let dy = -r; dy <= r; dy += 1) {
      for (let dx = -r; dx <= r; dx += 1) {
        const px = c[0] + dx;
        const py = c[1] + dy;
        const i = bilinearClamped(ia, wa, ha, px, py);
        const ix = bilinearClamped(gx, wa, ha, px, py);
        const iy = bilinearClamped(gy, wa, ha, px, py);
        win[k] = i;
        wgx[k] = ix;
        wgy[k] = iy;
        gxx += ix * ix;
        gxy += ix * iy;
        gyy += iy * iy;
        k += 1;
      }
    }
    const det = gxx * gyy - gxy * gxy;
    const tr = 0.5 * (gxx + gyy);
    const minEig = (tr - Math.sqrt(0.25 * (gxx - gyy) ** 2 + gxy * gxy)) / n;
    if (minEig < options.minEigen || Math.abs(det) < 1e-18) return null;
    const v: Point2 = [0, 0];
    for (let iter = 0; iter < options.iterations; iter += 1) {
      let bx = 0;
      let by = 0;
      let kk = 0;
      for (let dy = -r; dy <= r; dy += 1) {
        for (let dx = -r; dx <= r; dx += 1) {
          const qx = c[0] + g[0] + v[0] + dx;
          const qy = c[1] + g[1] + v[1] + dy;
          const diff = win[kk]! - bilinearClamped(ib, wb, hb, qx, qy);
          bx += diff * wgx[kk]!;
          by += diff * wgy[kk]!;
          kk += 1;
        }
      }
      const nx = (gyy * bx - gxy * by) / det;
      const ny = (gxx * by - gxy * bx) / det;
      v[0] += nx;
      v[1] += ny;
      if (!(Number.isFinite(v[0]) && Number.isFinite(v[1]))) return null;
      if (nx * nx + ny * ny < options.epsilon * options.epsilon) break;
    }
    g = l > 0 ? [2 * (g[0] + v[0]), 2 * (g[1] + v[1])] : [g[0] + v[0], g[1] + v[1]];
  }
  const q: Point2 = [p[0] + g[0], p[1] + g[1]];
  const l0w = b.widths[0]!;
  const l0h = b.heights[0]!;
  if (q[0] < 0 || q[1] < 0 || q[0] > l0w || q[1] > l0h) return null;
  return q;
}

const LK_DEFAULTS: Required<LucasKanadeOptions> = {
  radius: 5,
  iterations: 20,
  epsilon: 0.01,
  minEigen: 1e-5,
  forwardBackwardMax: 1,
};

/** Track one point from pyramid `a` to `b` with pyramidal Lucas-Kanade and a forward-backward check. */
export function lkTrackPoint(a: GrayPyramid, b: GrayPyramid, p: Point2, guess: Point2 = [0, 0], options: LucasKanadeOptions = {}): Point2 | null {
  const opts = { ...LK_DEFAULTS, ...options };
  const q = lkPoint(a, b, p, guess, opts);
  if (q === null) return null;
  if (opts.forwardBackwardMax > 0) {
    const back = lkPoint(b, a, q, [p[0] - q[0], p[1] - q[1]], opts);
    if (back === null) return null;
    if ((back[0] - p[0]) ** 2 + (back[1] - p[1]) ** 2 > opts.forwardBackwardMax ** 2) return null;
  }
  return q;
}

/** Track several level-0 points between two pyramids; lost points return null. */
export function trackPointsLk(a: GrayPyramid, b: GrayPyramid, points: readonly Point2[], options: LucasKanadeOptions = {}): Array<Point2 | null> {
  return points.map((p) => lkTrackPoint(a, b, p, [0, 0], options));
}

function nccScore(a: GrayPyramid, b: GrayPyramid, level: number, pa: Point2, pb: Point2, radius: number): number {
  const wa = a.widths[level]!;
  const ha = a.heights[level]!;
  const wb = b.widths[level]!;
  const hb = b.heights[level]!;
  const ia = a.levels[level]!;
  const ib = b.levels[level]!;
  const n = (2 * radius + 1) * (2 * radius + 1);
  let sa = 0;
  let sb = 0;
  let saa = 0;
  let sbb = 0;
  let sab = 0;
  for (let dy = -radius; dy <= radius; dy += 1) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      const va = bilinearClamped(ia, wa, ha, pa[0] + dx, pa[1] + dy);
      const vb = bilinearClamped(ib, wb, hb, pb[0] + dx, pb[1] + dy);
      sa += va;
      sb += vb;
      saa += va * va;
      sbb += vb * vb;
      sab += va * vb;
    }
  }
  const va = saa - (sa * sa) / n;
  const vb = sbb - (sb * sb) / n;
  if (va <= 1e-12 || vb <= 1e-12) return 0;
  return Math.max(-1, Math.min(1, (sab - (sa * sb) / n) / Math.sqrt(va * vb)));
}

export type NccTrackOptions = { radius?: number; searchRadius?: number; levels?: number; refine?: boolean };
export type NccTrackResult = { point: Point2; score: number };

/** Track one point with coarse-to-fine normalised cross-correlation, parabola sub-pixel fit and LK refinement. */
export function trackPointNcc(a: GrayPyramid, b: GrayPyramid, p: Point2, options: NccTrackOptions = {}): NccTrackResult | null {
  const radius = options.radius ?? 4;
  const searchRadius = options.searchRadius ?? 8;
  const levels = Math.min(options.levels ?? 3, a.levels.length - 1, b.levels.length - 1);
  const top = Math.max(0, levels);
  const start: Point2 = [p[0] / 2 ** top, p[1] / 2 ** top];
  let best: Point2 = start;
  let bestScore = -Infinity;
  const topRange = Math.ceil(searchRadius / 2 ** top);
  for (let dy = -topRange; dy <= topRange; dy += 1) {
    for (let dx = -topRange; dx <= topRange; dx += 1) {
      const cand: Point2 = [start[0] + dx, start[1] + dy];
      const score = nccScore(a, b, top, start, cand, Math.max(2, Math.round(radius / 2 ** top)));
      if (score > bestScore) {
        bestScore = score;
        best = cand;
      }
    }
  }
  for (let l = top - 1; l >= 0; l -= 1) {
    const base: Point2 = [best[0] * 2, best[1] * 2];
    let levelBest = base;
    let levelScore = -Infinity;
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const cand: Point2 = [base[0] + dx, base[1] + dy];
        const score = nccScore(a, b, l, [p[0] / 2 ** l, p[1] / 2 ** l], cand, Math.max(2, Math.round(radius / 2 ** l)));
        if (score > levelScore) {
          levelScore = score;
          levelBest = cand;
        }
      }
    }
    best = levelBest;
    bestScore = levelScore;
  }
  let refined: Point2 = best;
  if (options.refine !== false) {
    const scoreAt = (dx: number, dy: number): number => nccScore(a, b, 0, p, [best[0] + dx, best[1] + dy], radius);
    const centre = scoreAt(0, 0);
    const off = (left: number, right: number): number => {
      const denom = left - 2 * centre + right;
      return Math.abs(denom) < 1e-12 ? 0 : Math.max(-0.5, Math.min(0.5, (0.5 * (left - right)) / denom));
    };
    refined = [best[0] + off(scoreAt(-1, 0), scoreAt(1, 0)), best[1] + off(scoreAt(0, -1), scoreAt(0, 1))];
    const lk = lkTrackPoint(a, b, p, [refined[0] - p[0], refined[1] - p[1]], { radius: Math.max(2, radius), forwardBackwardMax: 2 });
    if (lk !== null) refined = lk;
    bestScore = nccScore(a, b, 0, p, refined, radius);
  }
  return { point: refined, score: bestScore };
}
