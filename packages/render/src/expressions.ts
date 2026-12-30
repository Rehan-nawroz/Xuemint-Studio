import { createContext, runInContext } from 'node:vm';
import { XuemintError, evaluateKeyframes, type Project } from '@xuemint/schema';
import { rewriteArrayMath } from './expression-rewrite.js';

/** A value an expression may return: a number or a vector of numbers. */
export type ExpressionValue = number | number[];

/** One keyframe exposed to the expression property model (comp time in seconds). */
export type ExpressionKeyframe = { time: number; value: ExpressionValue };

/** One layer as the expression object model sees it (expression-style `thisComp.layer(...)`). */
export type ExpressionLayerSnapshot = {
  name: string;
  index: number;
  start: number;
  duration: number;
  inPoint: number;
  outPoint: number;
  properties: Record<string, number>;
  width?: number;
  height?: number;
  text?: string;
  fontSize?: number;
  effects?: Record<string, number>;
  keyframes?: Record<string, ExpressionKeyframe[]>;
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
  keyframes?: ExpressionKeyframe[];
  seed?: number;
};

export type ExpressionOptions = {
  timeoutMs?: number;
};

const DEFAULT_TIMEOUT_MS = 500;

/**
 * The bootstrap runs inside the sandbox and defines the expression object model
 * (`time`, `value`, `wiggle`, `loopOut`, `thisComp.layer`, vector maths, interpolation, time and
 * colour helpers, property methods) from a plain JSON snapshot. No host object or function is
 * ever handed to the sandbox, so the expression cannot reach `process`, `require` or the host
 * realm.
 *
 * The helper semantics follow EffectCraft `crates/expr/src/{prelude.js,noise.rs}` (MIT OR
 * Apache-2.0); see THIRD_PARTY_NOTICES.md.
 */
const BOOTSTRAP = `
(function () {
  const DATA = JSON.parse(__SNAPSHOT__);
  const MASK64 = (1n << 64n) - 1n;
  const f64 = new Float64Array(1);
  const u64 = new BigUint64Array(f64.buffer);

  function __v(x) {
    if (x === null) return x;
    const t = typeof x;
    if (t === 'object') return x.__isProp === true ? x.value : x;
    if (t === 'function' && x.__isGroup !== true && x.__isProp === true) return x.value;
    return x;
  }
  function __bin(a, b, f) {
    a = __v(a);
    b = __v(b);
    const aa = Array.isArray(a), ba = Array.isArray(b);
    let i, r;
    if (aa && ba) {
      const n = Math.max(a.length, b.length);
      r = new Array(n);
      for (i = 0; i < n; i++) r[i] = f(i < a.length ? a[i] : 0, i < b.length ? b[i] : 0);
      return r;
    }
    if (aa && (typeof b === 'number' || typeof b === 'boolean')) {
      r = new Array(a.length);
      for (i = 0; i < a.length; i++) r[i] = f(a[i], b);
      return r;
    }
    if (ba && (typeof a === 'number' || typeof a === 'boolean')) {
      r = new Array(b.length);
      for (i = 0; i < b.length; i++) r[i] = f(a, b[i]);
      return r;
    }
    return f(a, b);
  }
  function __fadd(x, y) { return x + y; }
  function __fsub(x, y) { return x - y; }
  function __fmul(x, y) { return x * y; }
  function __fdiv(x, y) { return x / y; }
  function __add(a, b) {
    if (typeof a === 'number' && typeof b === 'number') return a + b;
    if (typeof a === 'string' || typeof b === 'string') return __v(a) + __v(b);
    const x = __v(a), y = __v(b);
    if (typeof x === 'string' || typeof y === 'string') return x + y;
    return __bin(x, y, __fadd);
  }
  function __sub(a, b) {
    if (typeof a === 'number' && typeof b === 'number') return a - b;
    return __bin(a, b, __fsub);
  }
  function __mul(a, b) {
    if (typeof a === 'number' && typeof b === 'number') return a * b;
    return __bin(a, b, __fmul);
  }
  function __div(a, b) {
    if (typeof a === 'number' && typeof b === 'number') return a / b;
    return __bin(a, b, __fdiv);
  }
  function __neg(a) {
    if (typeof a === 'number') return -a;
    a = __v(a);
    if (Array.isArray(a)) return a.map(function (x) { return -x; });
    return -a;
  }

  function add(a, b) { return __bin(a, b, __fadd); }
  function sub(a, b) { return __bin(a, b, __fsub); }
  function mul(a, b) { return __bin(a, b, __fmul); }
  function div(a, b) { return __bin(a, b, __fdiv); }
  function clamp(v, a, b) {
    v = __v(v); a = __v(a); b = __v(b);
    function lo(x, y) { return Math.min(Math.max(x, Math.min(y[0], y[1])), Math.max(y[0], y[1])); }
    if (Array.isArray(v)) {
      return v.map(function (x, i) {
        return lo(x, [Array.isArray(a) ? a[i] : a, Array.isArray(b) ? b[i] : b]);
      });
    }
    return lo(v, [a, b]);
  }
  function dot(a, b) {
    a = __v(a); b = __v(b);
    let s = 0;
    for (let i = 0; i < Math.min(a.length, b.length); i++) s += a[i] * b[i];
    return s;
  }
  function cross(a, b) {
    a = __v(a); b = __v(b);
    const a2 = a[2] || 0, b2 = b[2] || 0;
    return [a[1] * b2 - a2 * b[1], a2 * b[0] - a[0] * b2, a[0] * b[1] - a[1] * b[0]];
  }
  function length(a, b) {
    a = __v(a);
    if (b !== undefined) a = sub(a, __v(b));
    if (!Array.isArray(a)) return Math.abs(a);
    let s = 0;
    for (let i = 0; i < a.length; i++) s += a[i] * a[i];
    return Math.sqrt(s);
  }
  function normalize(a) {
    a = __v(a);
    const l = length(a);
    return l === 0 ? a.map(function () { return 0; }) : div(a, l);
  }
  function lookAt(from, at) {
    const d = normalize(sub(__v(at), __v(from)));
    const x = d[0], y = d[1], z = d[2] || 0;
    const p = Math.asin(Math.max(-1, Math.min(1, -y)));
    const w = Math.atan2(x, z);
    const cw = Math.cos(w), sw = Math.sin(w), cp = Math.cos(p), sp = Math.sin(p);
    const oy = Math.asin(Math.max(-1, Math.min(1, sw * cp)));
    let ox, oz;
    if (Math.sqrt(cw * cw + sw * sw * sp * sp) > 1e-9) {
      ox = Math.atan2(sp, cw * cp);
      oz = Math.atan2(-sw * sp, cw);
    } else {
      ox = Math.atan2(cw * sp, cp);
      oz = 0;
    }
    return [ox, oy, oz].map(function (r) {
      const a = ((r * 180 / Math.PI) % 360 + 360) % 360;
      return a >= 360 - 1e-9 || Math.abs(a) < 1e-9 ? 0 : a;
    });
  }
  function degreesToRadians(d) { return d * Math.PI / 180; }
  function radiansToDegrees(r) { return r * 180 / Math.PI; }

  function __interp(shape, args) {
    let t, tMin, tMax, v1, v2;
    if (args.length <= 3) {
      t = args[0]; tMin = 0; tMax = 1; v1 = args[1]; v2 = args[2];
    } else {
      t = args[0]; tMin = args[1]; tMax = args[2]; v1 = args[3]; v2 = args[4];
    }
    t = __v(t); v1 = __v(v1); v2 = __v(v2);
    tMin = Number(__v(tMin)); tMax = Number(__v(tMax));
    if (tMin > tMax) { const lo = tMax; tMax = tMin; tMin = lo; }
    let u;
    if (tMax === tMin) u = 0;
    else u = (t - tMin) / (tMax - tMin);
    u = Math.max(0, Math.min(1, u));
    u = shape(u);
    if (Array.isArray(v1) || Array.isArray(v2)) return add(v1, mul(sub(v2, v1), u));
    return v1 + (v2 - v1) * u;
  }
  function __lin(u) { return u; }
  function __ease(u) { return u * u * (3 - 2 * u); }
  function __easeIn(u) { return u * u * (2 - u); }
  function __easeOut(u) { const w = 1 - u; return 1 - w * w * (2 - w); }
  function linear() { return __interp(__lin, arguments); }
  function ease() { return __interp(__ease, arguments); }
  function easeIn() { return __interp(__easeIn, arguments); }
  function easeOut() { return __interp(__easeOut, arguments); }
  function __cubicBezier(curve) {
    let x1, y1, x2, y2;
    if (Array.isArray(curve) && curve.length === 4) {
      x1 = curve[0]; y1 = curve[1]; x2 = curve[2]; y2 = curve[3];
    }
    if (typeof x1 !== 'number' || typeof y1 !== 'number' || typeof x2 !== 'number' || typeof y2 !== 'number' ||
        !Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(x2) || !Number.isFinite(y2)) {
      return __lin;
    }
    x1 = Math.max(0, Math.min(1, x1));
    x2 = Math.max(0, Math.min(1, x2));
    function bx(u) { const v = 1 - u; return 3 * v * v * u * x1 + 3 * v * u * u * x2 + u * u * u; }
    function dbx(u) { const v = 1 - u; return 3 * v * v * x1 + 6 * v * u * (x2 - x1) + 3 * u * u * (1 - x2); }
    function by(u) { const v = 1 - u; return 3 * v * v * u * y1 + 3 * v * u * u * y2 + u * u * u; }
    function dby(u) { const v = 1 - u; return 3 * v * v * y1 + 6 * v * u * (y2 - y1) + 3 * u * u * (1 - y2); }
    return function (x) {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      let u = x;
      for (let i = 0; i < 8; i++) {
        const f = bx(u) - x;
        const d = dbx(u);
        if (Math.abs(d) < 1e-12) break;
        if (Math.abs(f * dby(u) / d) < 1e-9) return by(u);
        const n = u - f / d;
        if (!(n >= 0 && n <= 1)) break;
        u = n;
      }
      let lo = 0, hi = 1;
      for (let j = 0; j < 60; j++) {
        const mid = (lo + hi) / 2;
        if (bx(mid) < x) lo = mid; else hi = mid;
      }
      return by((lo + hi) / 2);
    };
  }
  function bezier() {
    const a = arguments, n = a.length;
    if (n >= 6) return __interp(__cubicBezier(a[5]), [a[0], a[1], a[2], a[3], a[4]]);
    if (n === 5) return __interp(__lin, [a[0], a[1], a[2], a[3], a[4]]);
    if (n === 4) return __interp(__cubicBezier(a[3]), [a[0], a[1], a[2]]);
    return __interp(__lin, [a[0], a[1], a[2]]);
  }

  function __bits(x) { f64[0] = Number(x); return u64[0]; }
  function __h64(x) {
    let v = (x + 0x9e3779b97f4a7c15n) & MASK64;
    v = ((v ^ (v >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK64;
    v = ((v ^ (v >> 27n)) * 0x94d049bb133111ebn) & MASK64;
    return (v ^ (v >> 31n)) & MASK64;
  }
  function __mix(parts) {
    let h = 0x2545f4914f6cdd1dn;
    for (let i = 0; i < parts.length; i++) h = __h64(h ^ __h64(parts[i] & MASK64));
    return h;
  }
  function __unit(seed) { return Number(__h64(seed & MASK64) >> 11n) / 9007199254740992; }
  function __i64(x) {
    if (!Number.isFinite(x)) return 0n;
    let b = BigInt(Math.trunc(x));
    if (b > 9223372036854775807n) b = 9223372036854775807n;
    if (b < -9223372036854775808n) b = -9223372036854775808n;
    return b;
  }
  function __u64(x) { return BigInt.asUintN(64, x); }
  function __fade(t) { return t * t * t * (t * (t * 6 - 15) + 10); }
  function __lattice(seed, bi) { return __unit(seed ^ __h64(bi)) * 2 - 1; }
  function __noise1(seed, x) {
    if (!Number.isFinite(x)) return 0;
    const i = Math.floor(x);
    const u = __fade(x - i);
    const bi = __i64(i);
    const a = __lattice(seed, __u64(bi));
    const b = __lattice(seed, __u64(bi + 1n));
    return a + (b - a) * u;
  }
  function __noise3(x, y, z) {
    if (!(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z))) return 0;
    const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z);
    const u = __fade(x - fx), v = __fade(y - fy), w = __fade(z - fz);
    const ix = __i64(fx), iy = __i64(fy), iz = __i64(fz);
    function g(dx, dy, dz) {
      return __unit(__mix([__u64(ix + BigInt(dx)), __u64(iy + BigInt(dy)), __u64(iz + BigInt(dz))])) * 2 - 1;
    }
    function l(a, b, t) { return a + (b - a) * t; }
    const x00 = l(g(0, 0, 0), g(1, 0, 0), u);
    const x10 = l(g(0, 1, 0), g(1, 1, 0), u);
    const x01 = l(g(0, 0, 1), g(1, 0, 1), u);
    const x11 = l(g(0, 1, 1), g(1, 1, 1), u);
    return l(l(x00, x10, v), l(x01, x11, v), w);
  }
  function __wigRaw(seed, dims, freq, amp, octaves, ampMult, t) {
    let oct = Number.isFinite(octaves) ? Math.trunc(octaves) : 1;
    if (oct < 1) oct = 1;
    if (oct > 16) oct = 16;
    const out = [];
    for (let d = 0; d < dims; d++) {
      let a = amp, f = freq, sum = 0;
      for (let k = 0; k < oct; k++) {
        const s = __mix([seed, __u64(BigInt(d)), __u64(BigInt(k))]);
        sum += a * __noise1(s, f * t + __unit(s) * 1000);
        a *= ampMult;
        f *= 2;
      }
      out.push(sum);
    }
    return out;
  }
  function __rnd(idx, uid, userSeed, timeless, t, counter) {
    const tt = timeless ? 0 : t;
    return __unit(__mix([__bits(idx), __bits(uid), __bits(userSeed), __bits(tt), __bits(counter)]));
  }

  let __seed = DATA.seed === undefined ? 1 : DATA.seed;
  let __timeless = false;
  let __rc = 0;
  function seedRandom(offset, timeless) {
    __seed = offset;
    __timeless = !!timeless;
    __rc = 0;
  }
  function __r01() {
    return __rnd(DATA.layerIndex === undefined ? 0 : DATA.layerIndex, DATA.uid === undefined ? 0 : DATA.uid, __seed, __timeless, globalThis.time, __rc++);
  }
  function __scaleRand(r, args) {
    if (args.length === 0) return r();
    const a = __v(args[0]);
    if (args.length === 1) {
      if (Array.isArray(a)) return a.map(function (m) { return r() * m; });
      return r() * a;
    }
    const b = __v(args[1]);
    if (Array.isArray(a) || Array.isArray(b)) {
      const n = Math.max(Array.isArray(a) ? a.length : 1, Array.isArray(b) ? b.length : 1);
      const out = [];
      for (let i = 0; i < n; i++) {
        const lo = Array.isArray(a) ? (a[i] || 0) : a, hi = Array.isArray(b) ? (b[i] || 0) : b;
        out.push(lo + r() * (hi - lo));
      }
      return out;
    }
    return a + r() * (b - a);
  }
  function random() { return __scaleRand(__r01, arguments); }
  function __gauss01() {
    const u1 = Math.max(__r01(), 1e-12), u2 = __r01();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    return 0.5 + z * 0.304;
  }
  function gaussRandom() { return __scaleRand(__gauss01, arguments); }
  function noise(x) {
    x = __v(x);
    if (Array.isArray(x)) return __noise3(x[0] || 0, x[1] || 0, x[2] || 0);
    return __noise3(x, 0, 0);
  }

  function displayStart() {
    return globalThis.thisComp && globalThis.thisComp.displayStartTime ? globalThis.thisComp.displayStartTime : 0;
  }
  function __frames(t, fps, isDuration) {
    const frames = t * fps;
    if (isDuration && frames !== 0) return frames < 0 ? Math.floor(frames + 1e-6) : Math.ceil(frames - 1e-6);
    return Math.floor(frames + 1e-6);
  }
  function timeToFrames(t, fps, isDuration) {
    if (t === undefined) t = globalThis.time + displayStart();
    if (fps === undefined) fps = globalThis.frameRate || 30;
    return __frames(__v(t), __v(fps), isDuration);
  }
  function framesToTime(frames, fps) {
    if (fps === undefined) fps = globalThis.frameRate || 30;
    return __v(frames) / __v(fps);
  }
  function __pad(n) { return n < 10 ? '0' + n : '' + n; }
  function timeToTimecode(t, base, isDuration) {
    if (t === undefined) t = globalThis.time + displayStart();
    if (base === undefined) base = 30;
    let f = __frames(__v(t), __v(base), isDuration);
    const neg = f < 0;
    f = Math.abs(f);
    const nb = Math.max(1, Math.round(__v(base)));
    const ff = f % nb, s = Math.floor(f / nb), ss = s % 60, m = Math.floor(s / 60), mm = m % 60, h = Math.floor(m / 60);
    return (neg ? '-' : '') + h + ':' + __pad(mm) + ':' + __pad(ss) + ':' + __pad(ff);
  }
  function timeToFeetAndFrames(t, fps, framesPerFoot, isDuration) {
    if (t === undefined) t = globalThis.time + displayStart();
    if (fps === undefined) fps = globalThis.frameRate || 30;
    if (framesPerFoot === undefined) framesPerFoot = 16;
    let f = __frames(__v(t), __v(fps), isDuration);
    const neg = f < 0;
    f = Math.abs(f);
    const feet = Math.floor(f / framesPerFoot), fr = f % framesPerFoot;
    let s = String(fr);
    while (s.length < 2) s = '0' + s;
    return (neg ? '-' : '') + feet + '+' + s;
  }
  function timeToCurrentFormat(t, fps, isDuration) {
    if (fps === undefined) fps = globalThis.frameRate || 30;
    return timeToTimecode(t, fps, isDuration);
  }
  function posterizeTime(fps) {
    if (!(fps > 0)) return;
    const t = Math.floor(globalThis.time * fps + 1e-6) / fps;
    if (t !== globalThis.time) {
      const v = globalThis.thisProperty.valueAtTime(t);
      globalThis.time = t;
      globalThis.value = v;
    }
  }

  function rgbToHsl(c) {
    c = __v(c);
    const r = c[0], g = c[1], b = c[2], a = c.length > 3 ? c[3] : 1;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
    let h = 0, s = 0;
    if (mx !== mn) {
      const d = mx - mn;
      s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
      if (mx === r) h = (g - b) / d + (g < b ? 6 : 0);
      else if (mx === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h /= 6;
    }
    return [h, s, l, a];
  }
  function hslToRgb(c) {
    c = __v(c);
    const h = c[0], s = c[1], l = c[2], a = c.length > 3 ? c[3] : 1;
    if (s === 0) return [l, l, l, a];
    function hue(p, q, t) {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    }
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    return [hue(p, q, h + 1 / 3), hue(p, q, h), hue(p, q, h - 1 / 3), a];
  }
  function hexToRgb(hex) {
    let s = String(hex).replace(/^#|^0x/i, '');
    if (s.length === 3) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
    const n = Number.parseInt(s.slice(0, 6), 16);
    const a = s.length >= 8 ? Number.parseInt(s.slice(6, 8), 16) / 255 : 1;
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, a];
  }

  function uidFor(name) {
    let h = 0;
    const s = String(name);
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 1000003;
    return h;
  }
  function layerSeed(layerIndex, uid) {
    return __mix([__bits(layerIndex === undefined ? 0 : layerIndex), __bits(uid === undefined ? 0 : uid), __bits(DATA.seed === undefined ? 1 : DATA.seed)]);
  }
  function sampleKeys(keys, t) {
    if (!keys || keys.length === 0) return undefined;
    if (t <= keys[0].time) return keys[0].value;
    for (let i = 0; i < keys.length - 1; i++) {
      const a = keys[i], b = keys[i + 1];
      if (t <= b.time) {
        if (b.time <= a.time) return b.value;
        return __interp(__lin, [t, a.time, b.time, a.value, b.value]);
      }
    }
    return keys[keys.length - 1].value;
  }
  function __mod(a, d) { return ((a % d) + d) % d; }
  function __loop(p, out, type, n, dur) {
    type = type === undefined ? 'cycle' : String(type).toLowerCase();
    const keys = p.__keys || [];
    const N = keys.length;
    const t = globalThis.time;
    if (N === 0) return p.value;
    const times = keys.map(function (k) { return k.time; });
    let tStart, tEnd, k, ph;
    const h = 1e-3;
    if (out) {
      tEnd = times[N - 1];
      if (t <= tEnd) return p.value;
      if (dur !== undefined && dur > 0) tStart = tEnd - dur;
      else if (n > 0 && N - 1 - n >= 0) tStart = times[N - 1 - n];
      else tStart = times[0];
    } else {
      tStart = times[0];
      if (t >= tStart) return p.value;
      if (dur !== undefined && dur > 0) tEnd = tStart + dur;
      else if (n > 0 && n < N) tEnd = times[n];
      else tEnd = times[N - 1];
    }
    const d = tEnd - tStart;
    if (type === 'continue') {
      if (out) {
        const ve = p.valueAtTime(tEnd);
        return add(ve, mul(div(sub(ve, p.valueAtTime(tEnd - h)), h), t - tEnd));
      }
      const vs = p.valueAtTime(tStart);
      return add(vs, mul(div(sub(p.valueAtTime(tStart + h), vs), h), t - tStart));
    }
    if (!(d > 0)) return p.value;
    ph = __mod(t - tStart, d);
    if (type === 'pingpong') {
      if (out) {
        k = Math.floor((t - tStart) / d);
        return p.valueAtTime(k % 2 === 1 ? tEnd - ph : tStart + ph);
      }
      k = Math.floor((tEnd - t) / d);
      return p.valueAtTime(k % 2 === 1 ? tStart + __mod(tStart - t, d) : tEnd - __mod(tStart - t, d));
    }
    if (type === 'offset') {
      k = Math.floor((t - tStart) / d);
      return add(p.valueAtTime(tStart + ph), mul(sub(p.valueAtTime(tEnd), p.valueAtTime(tStart)), k));
    }
    return p.valueAtTime(tStart + ph);
  }
  function makeProp(currentValue, keys, options) {
    options = options || {};
    const sortedKeys = (keys || []).slice().sort(function (a, b) { return a.time - b.time; });
    const prop = {
      __isProp: true,
      name: options.name || 'value',
      numKeys: sortedKeys.length,
      propertyIndex: 1,
      matchName: options.name || 'value',
      valueAtTime: function (t) {
        t = __v(t);
        if (options.self && t === globalThis.time) return globalThis.value;
        if (sortedKeys.length === 0) return currentValue;
        return sampleKeys(sortedKeys, t);
      },
      velocityAtTime: function (t) {
        const h = 1e-3;
        return div(sub(prop.valueAtTime(t + h), prop.valueAtTime(t - h)), 2 * h);
      },
      speedAtTime: function (t) { return length(prop.velocityAtTime(t)); },
      key: function (n) {
        if (!(n >= 1 && n <= sortedKeys.length)) throw new Error('Key index ' + n + ' out of range (property has ' + sortedKeys.length + ' keys)');
        n = Math.floor(n);
        return { time: sortedKeys[n - 1].time, value: sortedKeys[n - 1].value, index: n };
      },
      nearestKey: function (t) {
        if (sortedKeys.length === 0) throw new Error('Property has no keyframes');
        let best = 0;
        for (let i = 1; i < sortedKeys.length; i++) if (Math.abs(sortedKeys[i].time - t) < Math.abs(sortedKeys[best].time - t)) best = i;
        return prop.key(best + 1);
      },
      wiggle: function (freq, amp, octaves, ampMult, t) {
        if (octaves === undefined) octaves = 1;
        if (ampMult === undefined) ampMult = 0.5;
        if (t === undefined) t = globalThis.time;
        const base = prop.valueAtTime(t);
        const dims = Array.isArray(base) ? base.length : 1;
        const off = __wigRaw(layerSeed(options.layerIndex, options.uid), dims, __v(freq), __v(amp), octaves, ampMult, t);
        if (!Array.isArray(base)) return base + off[0];
        const r = base.slice();
        for (let i = 0; i < r.length; i++) r[i] += off[i];
        return r;
      },
      temporalWiggle: function (freq, amp, octaves, ampMult, t) {
        if (octaves === undefined) octaves = 1;
        if (ampMult === undefined) ampMult = 0.5;
        if (t === undefined) t = globalThis.time;
        const off = __wigRaw(layerSeed(options.layerIndex, options.uid), 1, __v(freq), __v(amp), octaves, ampMult, t);
        return prop.valueAtTime(t + off[0]);
      },
      smooth: function (width, samples, t) {
        if (width === undefined) width = 0.2;
        if (samples === undefined) samples = 5;
        if (t === undefined) t = globalThis.time;
        samples = Math.max(1, Math.round(samples));
        if (samples === 1) return prop.valueAtTime(t);
        let acc = 0;
        for (let i = 0; i < samples; i++) {
          const v = prop.valueAtTime(t - width / 2 + width * i / (samples - 1));
          acc = i === 0 ? v : add(acc, v);
        }
        return div(acc, samples);
      },
      loopOut: function (type, n) { return __loop(prop, true, type, n || 0, undefined); },
      loopIn: function (type, n) { return __loop(prop, false, type, n || 0, undefined); },
      loopOutDuration: function (type, d) { return __loop(prop, true, type, 0, d === undefined ? 0 : d); },
      loopInDuration: function (type, d) { return __loop(prop, false, type, 0, d === undefined ? 0 : d); }
    };
    Object.defineProperty(prop, 'value', {
      get: function () { return options.self ? globalThis.value : currentValue; },
      enumerable: true
    });
    prop.__keys = sortedKeys;
    return prop;
  }

  function layerPointToComp(layer, p) {
    p = __v(p);
    const W = DATA.comp ? DATA.comp.width : 0;
    const H = DATA.comp ? DATA.comp.height : 0;
    const tr = layer.transform;
    const s = tr.scale === undefined ? 1 : tr.scale;
    const r = ((tr.rotation || 0) * Math.PI) / 180;
    const x = p[0] * s, y = p[1] * s;
    const rx = x * Math.cos(r) - y * Math.sin(r);
    const ry = x * Math.sin(r) + y * Math.cos(r);
    return [rx + (tr.x === undefined ? 0.5 : tr.x) * W, ry + (tr.y === undefined ? 0.5 : tr.y) * H];
  }
  function layerPointFromComp(layer, p) {
    p = __v(p);
    const W = DATA.comp ? DATA.comp.width : 0;
    const H = DATA.comp ? DATA.comp.height : 0;
    const tr = layer.transform;
    const x = p[0] - (tr.x === undefined ? 0.5 : tr.x) * W;
    const y = p[1] - (tr.y === undefined ? 0.5 : tr.y) * H;
    const r = -(((tr.rotation || 0) * Math.PI) / 180);
    const rx = x * Math.cos(r) - y * Math.sin(r);
    const ry = x * Math.sin(r) + y * Math.cos(r);
    const s = tr.scale === undefined ? 1 : tr.scale;
    return [rx / s, ry / s];
  }
  function layerVecToComp(layer, p) {
    p = __v(p);
    const tr = layer.transform;
    const s = tr.scale === undefined ? 1 : tr.scale;
    const r = ((tr.rotation || 0) * Math.PI) / 180;
    const x = p[0] * s, y = p[1] * s;
    return [x * Math.cos(r) - y * Math.sin(r), x * Math.sin(r) + y * Math.cos(r)];
  }
  function layerVecFromComp(layer, p) {
    p = __v(p);
    const tr = layer.transform;
    const r = -(((tr.rotation || 0) * Math.PI) / 180);
    const x = p[0] * Math.cos(r) - p[1] * Math.sin(r);
    const y = p[0] * Math.sin(r) + p[1] * Math.cos(r);
    const s = tr.scale === undefined ? 1 : tr.scale;
    return [x / s, y / s];
  }
  function layerObject(l) {
    const props = l.properties || {};
    const W = DATA.comp ? DATA.comp.width : 0;
    const H = DATA.comp ? DATA.comp.height : 0;
    const lw = l.width === undefined ? W : l.width;
    const lh = l.height === undefined ? H : l.height;
    const transform = {
      position: [props.x, props.y],
      x: props.x,
      y: props.y,
      scale: props.scale,
      rotation: props.rotation,
      opacity: props.opacity,
      anchorPoint: [0.5, 0.5]
    };
    const obj = {
      name: l.name,
      index: l.index,
      start: l.start,
      startTime: l.start,
      duration: l.duration,
      inPoint: l.inPoint,
      outPoint: l.outPoint,
      width: lw,
      height: lh,
      transform: transform,
      hasParent: false,
      parent: null,
      propertyGroup: function (n) { return n === undefined || n === 1 ? transform : obj; },
      sourceRectAtTime: function (t, includeExtents) {
        if (l.text !== undefined) {
          const fs = l.fontSize === undefined ? 48 : l.fontSize;
          const lines = String(l.text).split('\\n');
          let maxLen = 0;
          for (let i = 0; i < lines.length; i++) maxLen = Math.max(maxLen, lines[i].length);
          return { left: 0, top: 0, width: maxLen * fs * 0.55, height: lines.length * fs * 1.2 };
        }
        return { left: 0, top: 0, width: lw, height: lh };
      },
      toComp: function (p, t) { return layerPointToComp(obj, p); },
      fromComp: function (p, t) { return layerPointFromComp(obj, p); },
      toWorld: function (p, t) { return layerPointToComp(obj, p); },
      fromWorld: function (p, t) { return layerPointFromComp(obj, p); },
      toCompVec: function (p, t) { return layerVecToComp(obj, p); },
      fromCompVec: function (p, t) { return layerVecFromComp(obj, p); },
      toWorldVec: function (p, t) { return layerVecToComp(obj, p); },
      fromWorldVec: function (p, t) { return layerVecFromComp(obj, p); },
      marker: { numKeys: 0, key: function () { return null; } },
      mask: function () { return undefined; }
    };
    for (const k of Object.keys(props)) {
      obj[k] = props[k];
      if (k !== 'volume') transform[k] = props[k];
    }
    obj.property = function (name) {
      if (name === 'position') return makeProp([props.x, props.y], [], { name: 'position', uid: uidFor('position'), layerIndex: l.index });
      if (name === 'anchorPoint') return makeProp([0.5, 0.5], [], { name: 'anchorPoint', uid: uidFor('anchorPoint'), layerIndex: l.index });
      const keys = (l.keyframes && l.keyframes[name]) || [];
      const base = name in props ? props[name] : 0;
      return makeProp(base, keys, { name: name, uid: uidFor(name), layerIndex: l.index });
    };
    obj.effect = function (name) {
      const strength = l.effects && Object.prototype.hasOwnProperty.call(l.effects, name) ? l.effects[name] : 0;
      const fn = function (param) { return strength; };
      fn.value = strength;
      fn.name = name;
      return fn;
    };
    if (l.text !== undefined) {
      const sourceText = {
        value: l.text,
        toString: function () { return String(l.text); }
      };
      obj.text = { sourceText: sourceText };
    }
    return obj;
  }

  globalThis.time = DATA.time;
  globalThis.value = DATA.value;
  globalThis.frameRate = DATA.frameRate || 30;

  const compLayers = DATA.comp ? DATA.comp.layers.map(layerObject) : [];
  globalThis.thisComp = DATA.comp ? {
    name: DATA.comp.name,
    width: DATA.comp.width,
    height: DATA.comp.height,
    fps: DATA.comp.fps,
    frameRate: DATA.comp.fps,
    duration: DATA.comp.duration,
    displayStartTime: DATA.comp.displayStartTime || 0,
    numLayers: compLayers.length,
    layers: compLayers,
    layer: function (nameOrIndex) {
      if (typeof nameOrIndex === 'number') {
        for (let i = 0; i < compLayers.length; i++) if (compLayers[i].index === nameOrIndex) return compLayers[i];
        return compLayers[nameOrIndex - 1];
      }
      for (let i = 0; i < compLayers.length; i++) if (compLayers[i].name === nameOrIndex) return compLayers[i];
      return undefined;
    },
    marker: { numKeys: 0, key: function () { return null; } }
  } : undefined;
  globalThis.thisLayer = DATA.layer ? layerObject(DATA.layer) : undefined;
  globalThis.thisProperty = makeProp(DATA.value, DATA.keyframes || [], {
    self: true,
    name: DATA.property || 'value',
    uid: DATA.uid === undefined ? uidFor(DATA.property || 'value') : DATA.uid,
    layerIndex: DATA.layerIndex === undefined ? 0 : DATA.layerIndex
  });
  globalThis.comp = function (name) { return globalThis.thisComp; };

  if (globalThis.thisLayer) {
    const TL = globalThis.thisLayer;
    globalThis.transform = TL.transform;
    globalThis.position = TL.transform.position;
    globalThis.scale = TL.transform.scale;
    globalThis.rotation = TL.transform.rotation;
    globalThis.opacity = TL.transform.opacity;
    globalThis.anchorPoint = TL.transform.anchorPoint;
    globalThis.width = TL.width;
    globalThis.height = TL.height;
    globalThis.index = TL.index;
    globalThis.name = TL.name;
    globalThis.inPoint = TL.inPoint;
    globalThis.outPoint = TL.outPoint;
    globalThis.startTime = TL.start;
    if (TL.text) globalThis.text = TL.text;
    globalThis.marker = TL.marker;
  }

  globalThis.__v = __v;
  globalThis.__add = __add;
  globalThis.__sub = __sub;
  globalThis.__mul = __mul;
  globalThis.__div = __div;
  globalThis.__neg = __neg;
  globalThis.add = add;
  globalThis.sub = sub;
  globalThis.mul = mul;
  globalThis.div = div;
  globalThis.clamp = clamp;
  globalThis.dot = dot;
  globalThis.cross = cross;
  globalThis.length = length;
  globalThis.normalize = normalize;
  globalThis.lookAt = lookAt;
  globalThis.degreesToRadians = degreesToRadians;
  globalThis.radiansToDegrees = radiansToDegrees;
  globalThis.linear = linear;
  globalThis.ease = ease;
  globalThis.easeIn = easeIn;
  globalThis.easeOut = easeOut;
  globalThis.bezier = bezier;
  globalThis.seedRandom = seedRandom;
  globalThis.random = random;
  globalThis.gaussRandom = gaussRandom;
  globalThis.noise = noise;
  globalThis.timeToFrames = timeToFrames;
  globalThis.framesToTime = framesToTime;
  globalThis.timeToTimecode = timeToTimecode;
  globalThis.timeToFeetAndFrames = timeToFeetAndFrames;
  globalThis.timeToCurrentFormat = timeToCurrentFormat;
  globalThis.posterizeTime = posterizeTime;
  globalThis.rgbToHsl = rgbToHsl;
  globalThis.hslToRgb = hslToRgb;
  globalThis.hexToRgb = hexToRgb;
  globalThis.wiggle = function (f, a, o, m, t) { return globalThis.thisProperty.wiggle(f, a, o, m, t); };
  globalThis.temporalWiggle = function (f, a, o, m, t) { return globalThis.thisProperty.temporalWiggle(f, a, o, m, t); };
  globalThis.smooth = function (w, s, t) { return globalThis.thisProperty.smooth(w, s, t); };
  globalThis.loopOut = function (type, n) { return globalThis.thisProperty.loopOut(type, n); };
  globalThis.loopIn = function (type, n) { return globalThis.thisProperty.loopIn(type, n); };
  globalThis.loopOutDuration = function (type, d) { return globalThis.thisProperty.loopOutDuration(type, d); };
  globalThis.loopInDuration = function (type, d) { return globalThis.thisProperty.loopInDuration(type, d); };
  globalThis.valueAtTime = function (t) { return globalThis.thisProperty.valueAtTime(t); };
  globalThis.velocityAtTime = function (t) { return globalThis.thisProperty.velocityAtTime(t); };
  globalThis.speedAtTime = function (t) { return globalThis.thisProperty.speedAtTime(t); };
  globalThis.key = function (n) { return globalThis.thisProperty.key(n); };
  globalThis.nearestKey = function (t) { return globalThis.thisProperty.nearestKey(t); };
  globalThis.effect = function (k) { return globalThis.thisLayer ? globalThis.thisLayer.effect(k) : undefined; };
  globalThis.toComp = function (p, t) { return globalThis.thisLayer ? globalThis.thisLayer.toComp(p, t) : p; };
  globalThis.fromComp = function (p, t) { return globalThis.thisLayer ? globalThis.thisLayer.fromComp(p, t) : p; };
  globalThis.toWorld = function (p, t) { return globalThis.thisLayer ? globalThis.thisLayer.toWorld(p, t) : p; };
  globalThis.fromWorld = function (p, t) { return globalThis.thisLayer ? globalThis.thisLayer.fromWorld(p, t) : p; };
  globalThis.toCompVec = function (p, t) { return globalThis.thisLayer ? globalThis.thisLayer.toCompVec(p, t) : p; };
  globalThis.fromCompVec = function (p, t) { return globalThis.thisLayer ? globalThis.thisLayer.fromCompVec(p, t) : p; };
  globalThis.toWorldVec = function (p, t) { return globalThis.thisLayer ? globalThis.thisLayer.toWorldVec(p, t) : p; };
  globalThis.fromWorldVec = function (p, t) { return globalThis.thisLayer ? globalThis.thisLayer.fromWorldVec(p, t) : p; };
  globalThis.sourceRectAtTime = function (t, e) {
    return globalThis.thisLayer ? globalThis.thisLayer.sourceRectAtTime(t, e) : { left: 0, top: 0, width: 0, height: 0 };
  };
})();
`;

function sandbox(snapshot: unknown): ReturnType<typeof createContext> {
  const context = createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false } });
  const json = JSON.stringify(JSON.stringify(snapshot));
  runInContext(BOOTSTRAP.replace('__SNAPSHOT__', json), context, { timeout: DEFAULT_TIMEOUT_MS });
  return context;
}

function propertyUid(property: string): number {
  let hash = 0;
  for (let i = 0; i < property.length; i += 1) hash = (hash * 31 + property.charCodeAt(i)) % 1000003;
  return hash;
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
 * Evaluate one JavaScript expression against a context snapshot. The code
 * runs in a fresh `node:vm` context with code generation disabled and a short timeout; only the
 * JSON snapshot crosses the boundary, so the sandbox has no access to Node or the host realm.
 *
 * Source arithmetic is rewritten for array-aware semantics (`[1, 2] + 10`, `scale * 2`), and the
 * completion value of the last statement is the expression result (expression semantics).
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
  const property = context.property ?? 'value';
  const vm = sandbox({
    time: context.time,
    value: context.value ?? 0,
    frameRate: context.frameRate ?? 30,
    comp: context.comp ?? null,
    layer: context.layer ?? null,
    property,
    keyframes: context.keyframes ?? [],
    seed: context.seed ?? 1,
    layerIndex: context.layer === undefined ? 0 : context.layer.index,
    uid: propertyUid(property),
  });
  const rewritten = rewriteArrayMath(source);
  let raw: unknown;
  try {
    raw = runInContext(`"use strict";\n${rewritten}`, vm, { timeout });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const syntaxError =
      error instanceof SyntaxError ||
      (error instanceof Error && error.name === 'SyntaxError') ||
      /Unexpected token|Unexpected identifier|missing \)|Illegal return/i.test(message);
    if (syntaxError) {
      try {
        raw = runInContext(`"use strict";\n(function () {\n${rewritten}\n})()`, vm, { timeout });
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

/**
 * Build the expression comp snapshot from a project: every root clip becomes a layer. With `at`
 * (film seconds), keyframed clip properties are sampled at that time and layer keyframes are
 * exposed in comp time; without it the clip's base values are used.
 */
export function expressionCompFromProject(project: Project, at?: number): ExpressionCompSnapshot {
  const assetById = new Map(project.assets.map((asset) => [asset.id, asset]));
  const layers: ExpressionLayerSnapshot[] = [];
  let index = 1;
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      const local = at === undefined ? undefined : at - clip.start;
      const sample = (property: 'x' | 'y' | 'scale' | 'rotation' | 'opacity' | 'volume'): number =>
        local === undefined ? clip[property] : evaluateKeyframes(clip.keyframes[property], clip[property], local);
      const properties: Record<string, number> = {
        x: sample('x'),
        y: sample('y'),
        scale: sample('scale'),
        rotation: sample('rotation'),
        opacity: sample('opacity'),
        volume: sample('volume'),
      };
      const keyframes: Record<string, ExpressionKeyframe[]> = {};
      for (const [property, keys] of Object.entries(clip.keyframes)) {
        if (keys !== undefined && keys.length > 0) {
          keyframes[property] = keys.map((key) => ({ time: clip.start + key.at, value: key.value }));
        }
      }
      const asset = clip.assetId === null ? undefined : assetById.get(clip.assetId);
      const effects: Record<string, number> = {};
      for (const effect of clip.effects) effects[effect.id] = effect.strength;
      const layer: ExpressionLayerSnapshot = {
        name: clip.id,
        index,
        start: clip.start,
        duration: clip.duration,
        inPoint: clip.start,
        outPoint: clip.start + clip.duration,
        properties,
        ...(asset !== undefined && asset.width !== null ? { width: asset.width } : {}),
        ...(asset !== undefined && asset.height !== null ? { height: asset.height } : {}),
        ...(clip.text !== null ? { text: clip.text.value, fontSize: clip.text.fontSize } : {}),
        ...(Object.keys(effects).length > 0 ? { effects } : {}),
        ...(Object.keys(keyframes).length > 0 ? { keyframes } : {}),
      };
      layers.push(layer);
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
    keyframes?: ExpressionKeyframe[];
    seed?: number;
    timeoutMs?: number;
  } = {},
): ExpressionValue {
  const time = options.time ?? 0;
  const comp = expressionCompFromProject(project, time);
  const layer = options.clipId === undefined ? undefined : comp.layers.find((entry) => entry.name === options.clipId);
  const property = options.property;
  const layerKeys = layer !== undefined && property !== undefined ? layer.keyframes?.[property] : undefined;
  const keyframes = options.keyframes ?? layerKeys;
  const value =
    options.value ?? (layer !== undefined && property !== undefined ? (layer.properties[property] ?? 0) : 0);
  return evaluateExpression(
    expression,
    {
      time,
      value,
      frameRate: project.fps,
      comp,
      layer,
      property,
      ...(keyframes === undefined ? {} : { keyframes }),
      ...(options.seed === undefined ? {} : { seed: options.seed }),
    },
    options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs },
  );
}
