import { createContext, runInContext } from 'node:vm';
import { XuemintError, type Project } from '@xuemint/schema';

/** A value an expression may return: a number or a vector of numbers. */
export type ExpressionValue = number | number[];

/** One layer as the expression object model sees it (AE-style `thisComp.layer(...)`). */
export type ExpressionLayerSnapshot = {
  name: string;
  index: number;
  start: number;
  duration: number;
  inPoint: number;
  outPoint: number;
  properties: Record<string, number>;
};

/** The composition snapshot exposed as `thisComp`. */
export type ExpressionCompSnapshot = {
  name: string;
  width: number;
  height: number;
  fps: number;
  duration: number;
  layers: ExpressionLayerSnapshot[];
};

export type ExpressionContext = {
  time: number;
  value?: ExpressionValue;
  frameRate?: number;
  comp?: ExpressionCompSnapshot;
  layer?: ExpressionLayerSnapshot;
  property?: string;
  keyframes?: Array<{ time: number; value: number }>;
  seed?: number;
};

export type ExpressionOptions = {
  timeoutMs?: number;
};

const DEFAULT_TIMEOUT_MS = 50;

/**
 * The bootstrap runs inside the sandbox and defines the After Effects expression object model
 * (`time`, `value`, `wiggle`, `loopOut`, `thisComp.layer`, vector maths, interpolation helpers)
 * from a plain JSON snapshot. No host object or function is ever handed to the sandbox, so the
 * expression cannot reach `process`, `require` or the host realm.
 */
const BOOTSTRAP = `
const DATA = JSON.parse(__SNAPSHOT__);
const seed = DATA.seed || 1;
function hash01(s, n) {
  const v = Math.sin(n * 12.9898 + s * 78.233) * 43758.5453;
  return v - Math.floor(v);
}
function wiggle(freq, amp, octaves, ampMult, t) {
  freq = freq === undefined ? 2 : freq;
  amp = amp === undefined ? 0.05 : amp;
  octaves = octaves === undefined ? 1 : octaves;
  ampMult = ampMult === undefined ? 0.5 : ampMult;
  t = t === undefined ? DATA.time : t;
  let sum = 0, norm = 0, a = 1, f = freq;
  for (let o = 0; o < octaves; o++) {
    const x = t * f;
    const n = Math.floor(x);
    const fr = x - n;
    const h0 = hash01(seed + o * 101, n);
    const h1 = hash01(seed + o * 101, n + 1);
    sum += a * (2 * (h0 + (h1 - h0) * fr) - 1);
    norm += a;
    a *= ampMult;
    f *= 2;
  }
  return amp * (sum / norm);
}
function sampleKeys(keys, t) {
  if (t <= keys[0].time) return keys[0].value;
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i], b = keys[i + 1];
    if (t <= b.time) {
      const p = (t - a.time) / Math.max(1e-9, b.time - a.time);
      return a.value + (b.value - a.value) * p;
    }
  }
  return keys[keys.length - 1].value;
}
function loopOut(type, numKeyframes) {
  const keys = DATA.keyframes || [];
  if (keys.length < 2) return DATA.value;
  const first = keys[0], last = keys[keys.length - 1];
  const span = last.time - first.time;
  if (span <= 0 || DATA.time <= last.time) return DATA.value;
  const mode = type || 'cycle';
  const elapsed = DATA.time - last.time;
  if (mode === 'pingpong') {
    const p = (elapsed % (2 * span)) / span;
    const t = p <= 1 ? first.time + p * span : last.time - (p - 1) * span;
    return sampleKeys(keys, t);
  }
  if (mode === 'offset') {
    const cycles = Math.floor(elapsed / span) + 1;
    return sampleKeys(keys, first.time + (elapsed % span)) + (last.value - first.value) * cycles;
  }
  return sampleKeys(keys, first.time + (elapsed % span));
}
function loopIn(type, numKeyframes) {
  const keys = DATA.keyframes || [];
  if (keys.length < 2) return DATA.value;
  const first = keys[0], last = keys[keys.length - 1];
  const span = last.time - first.time;
  if (span <= 0 || DATA.time >= first.time) return DATA.value;
  const mode = type || 'cycle';
  const elapsed = first.time - DATA.time;
  if (mode === 'pingpong') {
    const p = (elapsed % (2 * span)) / span;
    const t = p <= 1 ? last.time - p * span : first.time + (p - 1) * span;
    return sampleKeys(keys, t);
  }
  if (mode === 'offset') {
    const cycles = Math.floor(elapsed / span) + 1;
    return sampleKeys(keys, last.time - (elapsed % span)) - (last.value - first.value) * cycles;
  }
  return sampleKeys(keys, last.time - (elapsed % span));
}
function linear(t, tMin, tMax, vMin, vMax) {
  if (t <= tMin) return vMin;
  if (t >= tMax) return vMax;
  return vMin + (vMax - vMin) * ((t - tMin) / (tMax - tMin));
}
function ease(t, tMin, tMax, vMin, vMax) {
  if (t <= tMin) return vMin;
  if (t >= tMax) return vMax;
  const p = (t - tMin) / (tMax - tMin);
  return vMin + (vMax - vMin) * (p * p * (3 - 2 * p));
}
function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
let randomSeed = 1;
function seedRandom(s, timeless) { randomSeed = s; }
function random(a, b) {
  if (a === undefined) return hash01(randomSeed, Math.floor(DATA.time * 1000));
  if (b === undefined) return hash01(randomSeed, Math.floor(DATA.time * 1000)) * a;
  return a + (b - a) * hash01(randomSeed, Math.floor(DATA.time * 1000));
}
function noise(v) {
  if (Array.isArray(v)) return (noise(v[0]) + noise(v[1])) / 2;
  const n = Math.floor(v);
  const f = v - n;
  const u = f * f * (3 - 2 * f);
  return (hash01(seed, n) * (1 - u) + hash01(seed, n + 1) * u) * 2 - 1;
}
function length(v) { return Math.sqrt(v[0] * v[0] + v[1] * v[1]); }
function normalize(v) { const l = length(v) || 1; return [v[0] / l, v[1] / l]; }
function add(a, b) { return Array.isArray(a) ? a.map((x, i) => x + (Array.isArray(b) ? b[i] : b)) : a + b; }
function sub(a, b) { return Array.isArray(a) ? a.map((x, i) => x - (Array.isArray(b) ? b[i] : b)) : a - b; }
function mul(a, b) { return Array.isArray(a) ? a.map((x, i) => x * (Array.isArray(b) ? b[i] : b)) : a * b; }
function div(a, b) { return Array.isArray(a) ? a.map((x, i) => x / (Array.isArray(b) ? b[i] : b)) : a / b; }
function degreesToRadians(d) { return d * Math.PI / 180; }
function radiansToDegrees(r) { return r * 180 / Math.PI; }
function timeToFrames(t, fps) { return Math.round((t === undefined ? DATA.time : t) * (fps || DATA.frameRate || 30)); }
function framesToTime(f, fps) { return f / (fps || DATA.frameRate || 30); }
function layerObject(l) {
  const props = l.properties || {};
  const obj = {
    name: l.name,
    index: l.index,
    start: l.start,
    duration: l.duration,
    inPoint: l.inPoint,
    outPoint: l.outPoint,
    transform: {},
    property: function (name) { return props[name]; }
  };
  for (const k of Object.keys(props)) { obj[k] = props[k]; obj.transform[k] = props[k]; }
  return obj;
}
const compLayers = DATA.comp ? DATA.comp.layers.map(layerObject) : [];
globalThis.thisComp = DATA.comp ? {
  name: DATA.comp.name,
  width: DATA.comp.width,
  height: DATA.comp.height,
  fps: DATA.comp.fps,
  duration: DATA.comp.duration,
  numLayers: compLayers.length,
  layers: compLayers,
  layer: function (nameOrIndex) {
    if (typeof nameOrIndex === 'number') return compLayers[nameOrIndex - 1];
    for (const l of compLayers) if (l.name === nameOrIndex) return l;
    return undefined;
  }
} : undefined;
globalThis.thisLayer = DATA.layer ? layerObject(DATA.layer) : undefined;
globalThis.thisProperty = { value: DATA.value, name: DATA.property || 'value', numKeys: (DATA.keyframes || []).length };
globalThis.comp = function (name) { return globalThis.thisComp; };
globalThis.time = DATA.time;
globalThis.value = DATA.value;
globalThis.frameRate = DATA.frameRate || 30;
globalThis.wiggle = wiggle;
globalThis.loopOut = loopOut;
globalThis.loopIn = loopIn;
globalThis.linear = linear;
globalThis.ease = ease;
globalThis.clamp = clamp;
globalThis.seedRandom = seedRandom;
globalThis.random = random;
globalThis.noise = noise;
globalThis.length = length;
globalThis.normalize = normalize;
globalThis.add = add;
globalThis.sub = sub;
globalThis.mul = mul;
globalThis.div = div;
globalThis.degreesToRadians = degreesToRadians;
globalThis.radiansToDegrees = radiansToDegrees;
globalThis.timeToFrames = timeToFrames;
globalThis.framesToTime = framesToTime;
`;

function sandbox(snapshot: unknown): ReturnType<typeof createContext> {
  const context = createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false } });
  const json = JSON.stringify(JSON.stringify(snapshot));
  runInContext(BOOTSTRAP.replace('__SNAPSHOT__', json), context, { timeout: DEFAULT_TIMEOUT_MS });
  return context;
}

function cleanValue(raw: unknown): ExpressionValue {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) throw new XuemintError('EXPRESSION_ERROR', 'The expression returned a non-finite number.', {});
    return raw;
  }
  if (Array.isArray(raw) && raw.every((item) => typeof item === 'number' && Number.isFinite(item))) {
    return raw as number[];
  }
  throw new XuemintError('EXPRESSION_ERROR', 'The expression must return a number or an array of numbers.', {});
}

/**
 * Evaluate one After Effects-style JavaScript expression against a context snapshot. The code
 * runs in a fresh `node:vm` context with code generation disabled and a short timeout; only the
 * JSON snapshot crosses the boundary, so the sandbox has no access to Node or the host realm.
 */
export function evaluateExpression(
  expression: string,
  context: ExpressionContext,
  options: ExpressionOptions = {},
): ExpressionValue {
  const source = expression.trim();
  if (source.length === 0) throw new XuemintError('EXPRESSION_ERROR', 'The expression is empty.', {});
  if (source.length > 8000) throw new XuemintError('EXPRESSION_ERROR', 'The expression is longer than 8000 characters.', {});
  const timeout = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const vm = sandbox({
    time: context.time,
    value: context.value ?? 0,
    frameRate: context.frameRate ?? 30,
    comp: context.comp ?? null,
    layer: context.layer ?? null,
    property: context.property ?? 'value',
    keyframes: context.keyframes ?? [],
    seed: context.seed ?? 1,
  });
  let raw: unknown;
  try {
    raw = runInContext(`"use strict"; (${source})`, vm, { timeout });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (error instanceof SyntaxError || /Unexpected token|Unexpected identifier|missing \)/i.test(message)) {
      try {
        raw = runInContext(`"use strict"; (function () {\n${source}\n})()`, vm, { timeout });
      } catch (inner) {
        const innerMessage = inner instanceof Error ? inner.message : String(inner);
        throw new XuemintError('EXPRESSION_ERROR', `Expression failed: ${innerMessage}`, { expression: source });
      }
    } else {
      throw new XuemintError('EXPRESSION_ERROR', `Expression failed: ${message}`, { expression: source });
    }
  }
  return cleanValue(raw);
}

/** Build the expression comp snapshot from a project: every root clip becomes a layer. */
export function expressionCompFromProject(project: Project): ExpressionCompSnapshot {
  const layers: ExpressionLayerSnapshot[] = [];
  let index = 1;
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      const name = clip.id;
      layers.push({
        name,
        index,
        start: clip.start,
        duration: clip.duration,
        inPoint: clip.start,
        outPoint: clip.start + clip.duration,
        properties: {
          x: clip.x,
          y: clip.y,
          scale: clip.scale,
          rotation: clip.rotation,
          opacity: clip.opacity,
          volume: clip.volume,
        },
      });
      index += 1;
    }
  }
  const duration = project.tracks.reduce(
    (max, track) => Math.max(max, ...track.clips.map((clip) => clip.start + clip.duration), 0),
    0,
  );
  return { name: project.name, width: project.width, height: project.height, fps: project.fps, duration, layers };
}

/** Evaluate an expression with the project's comp snapshot and optional clip/property context. */
export function evaluateProjectExpression(
  project: Project,
  expression: string,
  options: {
    time?: number;
    value?: ExpressionValue;
    clipId?: string;
    property?: string;
    keyframes?: Array<{ time: number; value: number }>;
    seed?: number;
    timeoutMs?: number;
  } = {},
): ExpressionValue {
  const comp = expressionCompFromProject(project);
  const layer = options.clipId === undefined ? undefined : comp.layers.find((entry) => entry.name === options.clipId);
  return evaluateExpression(
    expression,
    {
      time: options.time ?? 0,
      value: options.value ?? (layer !== undefined && options.property !== undefined ? (layer.properties[options.property] ?? 0) : 0),
      frameRate: project.fps,
      comp,
      layer,
      property: options.property,
      keyframes: options.keyframes,
      seed: options.seed,
    },
    options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs },
  );
}
