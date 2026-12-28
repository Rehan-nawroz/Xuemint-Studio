import type { SubjectFrame } from './subject.js';

export type GraphCutOptions = {
  /** Colour bandwidth in RGB distance units for the unary terms (default 40). */
  sigma?: number;
  /** Pairwise smoothness weight (default 1). */
  lambda?: number;
  /** Strength of the initial mask as a prior (default 0.6). */
  prior?: number;
};

/** Dinic max-flow on an integer-indexed graph with floating-point capacities. */
class Dinic {
  private readonly head: Int32Array;
  private readonly to: number[] = [];
  private readonly next: number[] = [];
  private readonly cap: number[] = [];
  private readonly level: Int32Array;
  private readonly iter: Int32Array;
  private readonly queue: Int32Array;

  constructor(private readonly n: number) {
    this.head = new Int32Array(n).fill(-1);
    this.level = new Int32Array(n);
    this.iter = new Int32Array(n);
    this.queue = new Int32Array(n);
  }

  addEdge(from: number, to: number, capacity: number): void {
    this.to.push(to);
    this.cap.push(capacity);
    this.next.push(this.head[from]!);
    this.head[from] = this.to.length - 1;
    this.to.push(from);
    this.cap.push(0);
    this.next.push(this.head[to]!);
    this.head[to] = this.to.length - 1;
  }

  private bfs(s: number, t: number): boolean {
    this.level.fill(-1);
    let qh = 0;
    let qt = 0;
    this.queue[qt++] = s;
    this.level[s] = 0;
    while (qh < qt) {
      const v = this.queue[qh++]!;
      for (let e = this.head[v]!; e !== -1; e = this.next[e]!) {
        if (this.cap[e]! > 1e-9 && this.level[this.to[e]!]! < 0) {
          this.level[this.to[e]!] = this.level[v]! + 1;
          this.queue[qt++] = this.to[e]!;
        }
      }
    }
    return this.level[t]! >= 0;
  }

  private dfs(v: number, t: number, pushed: number): number {
    if (v === t) return pushed;
    for (; this.iter[v]! !== -1; this.iter[v] = this.next[this.iter[v]!]!) {
      const e = this.iter[v]!;
      const u = this.to[e]!;
      if (this.cap[e]! > 1e-9 && this.level[u] === this.level[v]! + 1) {
        const flow = this.dfs(u, t, Math.min(pushed, this.cap[e]!));
        if (flow > 1e-9) {
          this.cap[e]! -= flow;
          this.cap[e ^ 1]! += flow;
          return flow;
        }
      }
    }
    return 0;
  }

  maxflow(s: number, t: number): number {
    let flow = 0;
    while (this.bfs(s, t)) {
      for (let i = 0; i < this.n; i += 1) this.iter[i] = this.head[i]!;
      for (;;) {
        const pushed = this.dfs(s, t, Number.POSITIVE_INFINITY);
        if (pushed <= 1e-9) break;
        flow += pushed;
      }
    }
    return flow;
  }

  /** Nodes reachable from `s` in the residual graph (the source side of the min cut). */
  reachable(s: number): Uint8Array {
    const seen = new Uint8Array(this.n);
    const stack = [s];
    seen[s] = 1;
    while (stack.length > 0) {
      const v = stack.pop()!;
      for (let e = this.head[v]!; e !== -1; e = this.next[e]!) {
        if (this.cap[e]! > 1e-9 && seen[this.to[e]!] === 0) {
          seen[this.to[e]!] = 1;
          stack.push(this.to[e]!);
        }
      }
    }
    return seen;
  }
}

/**
 * Refine a subject mask with an s-t min-cut (graph cut): unary terms compare each pixel's colour
 * with the foreground and background colour models built from the initial mask (plus a prior
 * toward the initial label), and pairwise terms penalise label changes between colour-similar
 * neighbours. Returns a new mask; the input is not modified.
 */
export function refineMaskGraphCut(frame: SubjectFrame, mask: Uint8Array, options: GraphCutOptions = {}): Uint8Array {
  const { width: W, height: H, data } = frame;
  const N = W * H;
  const sigma = options.sigma ?? 40;
  const lambda = options.lambda ?? 1;
  const prior = options.prior ?? 0.6;
  let fr = 0;
  let fg = 0;
  let fb = 0;
  let fn = 0;
  let br = 0;
  let bg = 0;
  let bb = 0;
  let bn = 0;
  for (let i = 0; i < N; i += 1) {
    const r = data[i * 4]!;
    const g = data[i * 4 + 1]!;
    const b = data[i * 4 + 2]!;
    if (mask[i] === 1) {
      fr += r;
      fg += g;
      fb += b;
      fn += 1;
    } else {
      br += r;
      bg += g;
      bb += b;
      bn += 1;
    }
  }
  if (fn === 0 || bn === 0) return new Uint8Array(mask);
  const fMean = [fr / fn, fg / fn, fb / fn] as const;
  const bMean = [br / bn, bg / bn, bb / bn] as const;
  const twoSigma2 = 2 * sigma * sigma;
  const pairSigma2 = 2 * 30 * 30;
  const S = N;
  const T = N + 1;
  const graph = new Dinic(N + 2);
  for (let i = 0; i < N; i += 1) {
    const r = data[i * 4]!;
    const g = data[i * 4 + 1]!;
    const b = data[i * 4 + 2]!;
    const df = ((r - fMean[0]) ** 2 + (g - fMean[1]) ** 2 + (b - fMean[2]) ** 2) / twoSigma2;
    const db = ((r - bMean[0]) ** 2 + (g - bMean[1]) ** 2 + (b - bMean[2]) ** 2) / twoSigma2;
    const fgCost = df + (mask[i] === 1 ? 0 : prior);
    const bgCost = db + (mask[i] === 1 ? prior : 0);
    graph.addEdge(S, i, bgCost);
    graph.addEdge(i, T, fgCost);
  }
  const addPair = (i: number, j: number): void => {
    const dr = data[i * 4]! - data[j * 4]!;
    const dg = data[i * 4 + 1]! - data[j * 4 + 1]!;
    const db = data[i * 4 + 2]! - data[j * 4 + 2]!;
    const w = lambda * Math.exp(-(dr * dr + dg * dg + db * db) / pairSigma2) + 0.01;
    graph.addEdge(i, j, w);
    graph.addEdge(j, i, w);
  };
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const i = y * W + x;
      if (x + 1 < W) addPair(i, i + 1);
      if (y + 1 < H) addPair(i, i + W);
    }
  }
  graph.maxflow(S, T);
  const reach = graph.reachable(S);
  const out = new Uint8Array(N);
  for (let i = 0; i < N; i += 1) out[i] = reach[i] === 1 ? 1 : 0;
  return out;
}
