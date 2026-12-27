/**
 * Content-aware fill (A39): remove a masked region by synthesising the surrounding picture.
 * A pure-JS exemplar-based (Criminisi-style) patch fill: the fill front is processed in priority
 * order (confidence term × data term, so strong structure propagates first), each front patch is
 * matched against fully known source patches inside a search radius and the unknown pixels are
 * copied from the best match; when no source patch fits (a hole that covers the whole search
 * window) the front pixel is diffused from its known neighbours. The result is blended back by
 * coverage so feathered mask edges stay soft. The Studio stage and the renderer share this
 * function, so the preview and the export fill the same way.
 */

export type InpaintOptions = {
  /** Search radius for source patches as a fraction of the shorter frame side (0.01..0.5, default 0.1). */
  radius?: number;
  /** Patch radius in pixels (1..12); default scales with the frame size. */
  patch?: number;
};

export const INPAINT_RADIUS_DEFAULT = 0.1;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function luminance(data: Uint8ClampedArray, index: number): number {
  const p = index * 4;
  return 0.299 * data[p]! + 0.587 * data[p + 1]! + 0.114 * data[p + 2]!;
}

/**
 * Fill the pixels where `coverage` is above zero from the surrounding picture. `data` is RGBA
 * (`width * height * 4` bytes) and is edited in place; `coverage` is the 0..1 mask (row-major,
 * `width * height` floats). Pixels with zero coverage are never touched.
 */
export function inpaintRgba(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  coverage: Float32Array,
  options: InpaintOptions = {},
): void {
  const N = width * height;
  if (N <= 0 || width < 3 || height < 3) return;
  const hole = new Uint8Array(N);
  let remaining = 0;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      if (coverage[i]! > 0.01) {
        hole[i] = 1;
        remaining += 1;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (remaining === 0) return;
  const original = new Uint8ClampedArray(data);
  const filled = new Uint8Array(N);
  const confidence = new Float32Array(N);
  for (let i = 0; i < N; i += 1) {
    filled[i] = hole[i] === 1 ? 0 : 1;
    confidence[i] = filled[i]!;
  }
  const patch = clamp(Math.round(options.patch ?? Math.min(4, Math.max(2, Math.round(Math.min(width, height) / 60)))), 1, 12);
  const radius = clamp(options.radius ?? INPAINT_RADIUS_DEFAULT, 0.01, 0.5);
  const search = Math.max(patch * 2 + 2, Math.round(radius * Math.min(width, height)));
  const step = Math.max(1, Math.round(search / 16));
  const maxIterations = remaining * 2 + 2000;
  let iterations = 0;
  const front: number[] = [];

  /* holeCount[cy * width + cx] is the number of hole pixels in the patch centred on (cx, cy);
     a source patch is usable only when it is zero. Built from a prefix sum of the hole and kept
     up to date as pixels are filled, so the candidate test is O(1). */
  const holeCount = new Int32Array(N);
  const prefix = new Int32Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y += 1) {
    let rowSum = 0;
    for (let x = 0; x < width; x += 1) {
      rowSum += hole[y * width + x]!;
      prefix[(y + 1) * (width + 1) + (x + 1)] = prefix[y * (width + 1) + (x + 1)]! + rowSum;
    }
  }
  const prefixAt = (x: number, y: number): number => prefix[y * (width + 1) + x]!;
  for (let cy = patch; cy <= height - 1 - patch; cy += 1) {
    for (let cx = patch; cx <= width - 1 - patch; cx += 1) {
      const x0 = cx - patch;
      const y0 = cy - patch;
      const x1 = cx + patch + 1;
      const y1 = cy + patch + 1;
      holeCount[cy * width + cx] = prefixAt(x1, y1) - prefixAt(x0, y1) - prefixAt(x1, y0) + prefixAt(x0, y0);
    }
  }
  const markFilled = (index: number): void => {
    if (filled[index] === 1) return;
    filled[index] = 1;
    remaining -= 1;
    const x = index % width;
    const y = (index - x) / width;
    const cy0 = Math.max(patch, y - patch);
    const cy1 = Math.min(height - 1 - patch, y + patch);
    const cx0 = Math.max(patch, x - patch);
    const cx1 = Math.min(width - 1 - patch, x + patch);
    for (let cy = cy0; cy <= cy1; cy += 1) {
      const row = cy * width;
      for (let cx = cx0; cx <= cx1; cx += 1) holeCount[row + cx]! -= 1;
    }
  };

  while (remaining > 0 && iterations < maxIterations) {
    iterations += 1;
    front.length = 0;
    const x0 = Math.max(0, minX - 1);
    const x1 = Math.min(width - 1, maxX + 1);
    const y0 = Math.max(0, minY - 1);
    const y1 = Math.min(height - 1, maxY + 1);
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        const i = y * width + x;
        if (filled[i] === 1) continue;
        const up = y > 0 && filled[i - width] === 1;
        const down = y < height - 1 && filled[i + width] === 1;
        const left = x > 0 && filled[i - 1] === 1;
        const right = x < width - 1 && filled[i + 1] === 1;
        if (up || down || left || right) front.push(i);
      }
    }
    if (front.length === 0) break;
    let best = -1;
    let bestPriority = -1;
    let bestConfidence = 0;
    for (const i of front) {
      const x = i % width;
      const y = (i - x) / width;
      let sum = 0;
      let count = 0;
      for (let dy = -patch; dy <= patch; dy += 1) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) continue;
        for (let dx = -patch; dx <= patch; dx += 1) {
          const xx = x + dx;
          if (xx < 0 || xx >= width) continue;
          sum += confidence[yy * width + xx]!;
          count += 1;
        }
      }
      const conf = count === 0 ? 0 : sum / count;
      let gx = 0;
      let gy = 0;
      if (x > 0 && x < width - 1 && filled[i - 1] === 1 && filled[i + 1] === 1) {
        gx = (luminance(data, i + 1) - luminance(data, i - 1)) / 2;
      }
      if (y > 0 && y < height - 1 && filled[i - width] === 1 && filled[i + width] === 1) {
        gy = (luminance(data, i + width) - luminance(data, i - width)) / 2;
      }
      const nx = (x < width - 1 && filled[i + 1] === 1 ? 1 : 0) - (x > 0 && filled[i - 1] === 1 ? 1 : 0);
      const ny = (y < height - 1 && filled[i + width] === 1 ? 1 : 0) - (y > 0 && filled[i - width] === 1 ? 1 : 0);
      const nlen = Math.hypot(nx, ny);
      const dataTerm = nlen === 0 ? 0.001 : Math.abs(-gy * nx + gx * ny) / (255 * nlen) + 0.001;
      const priority = conf * dataTerm;
      if (priority > bestPriority) {
        bestPriority = priority;
        best = i;
        bestConfidence = conf;
      }
    }
    if (best < 0) break;
    const tx = best % width;
    const ty = (best - tx) / width;
    const px0 = Math.max(0, tx - patch);
    const px1 = Math.min(width - 1, tx + patch);
    const py0 = Math.max(0, ty - patch);
    const py1 = Math.min(height - 1, ty + patch);
    const sxMin = Math.max(patch, tx - search);
    const sxMax = Math.min(width - 1 - patch, tx + search);
    const syMin = Math.max(patch, ty - search);
    const syMax = Math.min(height - 1 - patch, ty + search);
    let bestSx = -1;
    let bestSy = -1;
    let bestScore = Infinity;
    const consider = (sx: number, sy: number): void => {
      if (holeCount[sy * width + sx] !== 0) return;
      let score = 0;
      for (let dy = py0 - ty; dy <= py1 - ty && score < bestScore; dy += 1) {
        const tyRow = (ty + dy) * width;
        const syRow = (sy + dy) * width;
        for (let dx = px0 - tx; dx <= px1 - tx; dx += 1) {
          const ti = tyRow + tx + dx;
          if (filled[ti] !== 1) continue;
          const si = syRow + sx + dx;
          const tp = ti * 4;
          const sp = si * 4;
          const dr = data[tp]! - data[sp]!;
          const dg = data[tp + 1]! - data[sp + 1]!;
          const db = data[tp + 2]! - data[sp + 2]!;
          score += dr * dr + dg * dg + db * db;
          if (score >= bestScore) break;
        }
      }
      if (score < bestScore) {
        bestScore = score;
        bestSx = sx;
        bestSy = sy;
      }
    };
    for (let sy = syMin; sy <= syMax; sy += step) {
      for (let sx = sxMin; sx <= sxMax; sx += step) consider(sx, sy);
    }
    if (bestSx >= 0 && step > 1) {
      const rx0 = Math.max(sxMin, bestSx - step);
      const rx1 = Math.min(sxMax, bestSx + step);
      const ry0 = Math.max(syMin, bestSy - step);
      const ry1 = Math.min(syMax, bestSy + step);
      for (let sy = ry0; sy <= ry1; sy += 1) {
        for (let sx = rx0; sx <= rx1; sx += 1) consider(sx, sy);
      }
    }
    if (bestSx >= 0) {
      for (let dy = py0 - ty; dy <= py1 - ty; dy += 1) {
        const tyRow = (ty + dy) * width;
        const syRow = (bestSy + dy) * width;
        for (let dx = px0 - tx; dx <= px1 - tx; dx += 1) {
          const ti = tyRow + tx + dx;
          if (filled[ti] === 1) continue;
          const si = syRow + bestSx + dx;
          const tp = ti * 4;
          const sp = si * 4;
          data[tp] = data[sp]!;
          data[tp + 1] = data[sp + 1]!;
          data[tp + 2] = data[sp + 2]!;
          data[tp + 3] = data[sp + 3]!;
          confidence[ti] = bestConfidence;
          markFilled(ti);
        }
      }
    } else {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let count = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        const yy = ty + dy;
        if (yy < 0 || yy >= height) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          if (dx === 0 && dy === 0) continue;
          const xx = tx + dx;
          if (xx < 0 || xx >= width) continue;
          const ni = yy * width + xx;
          if (filled[ni] !== 1) continue;
          const np = ni * 4;
          r += data[np]!;
          g += data[np + 1]!;
          b += data[np + 2]!;
          a += data[np + 3]!;
          count += 1;
        }
      }
      if (count > 0) {
        const tp = best * 4;
        data[tp] = Math.round(r / count);
        data[tp + 1] = Math.round(g / count);
        data[tp + 2] = Math.round(b / count);
        data[tp + 3] = Math.round(a / count);
      }
      confidence[best] = bestConfidence * 0.5;
      markFilled(best);
    }
  }
  /* Any pixels left after the iteration cap get a diffusion pass so no hole survives. */
  for (let pass = 0; pass < 64 && remaining > 0; pass += 1) {
    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        const i = y * width + x;
        if (filled[i] === 1) continue;
        let r = 0;
        let g = 0;
        let b = 0;
        let a = 0;
        let count = 0;
        for (let dy = -1; dy <= 1; dy += 1) {
          const yy = y + dy;
          if (yy < 0 || yy >= height) continue;
          for (let dx = -1; dx <= 1; dx += 1) {
            if (dx === 0 && dy === 0) continue;
            const xx = x + dx;
            if (xx < 0 || xx >= width) continue;
            const ni = yy * width + xx;
            if (filled[ni] !== 1) continue;
            const np = ni * 4;
            r += data[np]!;
            g += data[np + 1]!;
            b += data[np + 2]!;
            a += data[np + 3]!;
            count += 1;
          }
        }
        if (count === 0) continue;
        const tp = i * 4;
        data[tp] = Math.round(r / count);
        data[tp + 1] = Math.round(g / count);
        data[tp + 2] = Math.round(b / count);
        data[tp + 3] = Math.round(a / count);
        filled[i] = 1;
        remaining -= 1;
      }
    }
  }
  for (let i = 0; i < N; i += 1) {
    const c = coverage[i]!;
    if (c <= 0) continue;
    const k = Math.min(1, c);
    const p = i * 4;
    data[p] = Math.round(original[p]! * (1 - k) + data[p]! * k);
    data[p + 1] = Math.round(original[p + 1]! * (1 - k) + data[p + 1]! * k);
    data[p + 2] = Math.round(original[p + 2]! * (1 - k) + data[p + 2]! * k);
    data[p + 3] = Math.round(original[p + 3]! * (1 - k) + data[p + 3]! * k);
  }
}
