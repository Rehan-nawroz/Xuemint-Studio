import { useEffect, useRef, useState, type ReactNode } from 'react';

/*
 * A lacquer pill whose surface senses the pointer, oozes pseudopods toward it, latches on and
 * coats the cartoon glove pointer. Ported from the Originkit "Venom Button" and tuned for the
 * title bar and Xuemint Studio's rose theme: the goo takes its colour from the live CSS
 * variables, so light and dark themes each get the right lacquer.
 */

/* A cartoon glove pointer, drawn in a 32 x 36 box. The fingertip (the hotspot) sits at (11.5, 1). */
const GLOVE =
  'M9 14V3.6a2.5 2.5 0 0 1 5 0V12.2a2.2 2.2 0 0 1 4.4 0.4a2.2 2.2 0 0 1 4.4 0.8a2.2 2.2 0 0 1 4.2 1.6V22c0 4-2.6 7-6 7H14.6c-3 0-5.4-1.8-6.6-4.4L4.1 18.6a2.3 2.3 0 0 1 3.6-2.8L9 17.4Z';
const GLOVE_LINES = 'M18.4 12.6V17.2M22.8 13.4V17.6M14 12.2V16.6';
const CUFF = 'M12.6 28.6h12.2a1.6 1.6 0 0 1 1.6 1.6v3.4a1.6 1.6 0 0 1-1.6 1.6H12.6a1.6 1.6 0 0 1-1.6-1.6v-3.4a1.6 1.6 0 0 1 1.6-1.6Z';
const CUFF_LINES = 'M15.4 29.2v5.4M18.7 29.2v5.4M22 29.2v5.4';
const HOT_X = 11.5;
const HOT_Y = 1;
/* Where the goo grabs the glove, in the same 32 x 36 box: index tip, the three knuckles, the
   thumb, the index joint, the palm and the cuff. */
const GRIPS: [number, number][] = [[11.5, 3.6], [16.2, 13.2], [20.6, 14], [24.9, 15.8], [5.6, 18], [11.5, 10], [18.5, 22], [18.7, 31.6]];
/* For each grip: the angle of the band of goo across it (radians) and its length in glove units. */
const BANDS: [number, number][] = [[0, 5.6], [0, 4.6], [0, 4.6], [0, 4.4], [Math.PI / 4, 4.8], [0, 5.6], [0.08, 11], [0, 15]];

/* Limits baked into the shader. */
const MS = 7; // thick strands rendered as goo
const NP = 12; // points per strand
const MSPK = 8;
const MDROP = 6;

/* The stage is a fixed box around the pill: big enough for a glove and a lunge, small enough
   that the WebGL buffer stays cheap inside the title bar. */
const STAGE_W = 560;
const STAGE_H = 220;
const REACH = 74;

const VERT = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}';

/*
 * The goo is one signed distance field: the pill, a mound pulled toward the hand, the strands
 * (tapered capsules), spikes and droplets, all joined with a smooth minimum so every join melts
 * into the next. The field also carries a "thickness" so each part is shaded with its own round
 * profile: a pillow for the pill, a tube for a strand. Normals come from that height, and the
 * colour is a lacquer reflecting a simple studio: a softbox above, a window on the left, the
 * pale floor below, plus two sharp glints.
 */
const FRAG = `precision highp float;
uniform vec2 uRes;      // canvas px
uniform float uDpr;
uniform vec4 uPill;     // x, y, w, h in css px
uniform vec4 uPts[${MS * NP}]; // x, y, radius, unused
uniform vec4 uBox[${MS}];      // each strand's bounds, radius included: min x, min y, max x, max y
uniform float uCount;   // strands in use
uniform vec4 uSpk[${MSPK}];    // base x, y, tip x, y
uniform vec4 uSpkR[${MSPK}];   // base radius, alive
uniform vec4 uDrop[${MDROP}];  // x, y, r, alive
uniform vec4 uMound;    // from x, y to x, y
uniform vec2 uMoundR;   // radius at base, radius at tip
uniform float uLean;
uniform vec3 uBase;     // the lacquer itself
uniform vec3 uShine;    // the studio it reflects
uniform float uRim;     // studio brightness
uniform float uGlint;   // the two sharp highlights
uniform float uShadow;  // contact shadow strength

vec2 smin(vec2 a, vec2 b, float k){
  // smooth union of (distance, thickness) pairs
  float h = clamp(0.5 + 0.5 * (b.x - a.x) / k, 0.0, 1.0);
  return vec2(mix(b.x, a.x, h) - k * h * (1.0 - h), mix(b.y, a.y, h));
}
// exact distance to a tapered capsule (a circle of radius ra at a, rb at b, joined by tangents)
float cone(vec2 p, vec2 a, vec2 b, float ra, float rb, out float r){
  vec2 pb = b - a;
  p -= a;
  float h = dot(pb, pb);
  float t = clamp(dot(p, pb) / (h + 1e-4), 0.0, 1.0);
  r = mix(ra, rb, t);
  float bb = ra - rb;
  if (h <= bb * bb + 1e-3) {
    // too short to taper: the larger circle swallows the smaller one
    return ra > rb ? length(p) - ra : length(p - pb) - rb;
  }
  vec2 q = vec2(dot(p, vec2(pb.y, -pb.x)), dot(p, pb)) / h;
  q.x = abs(q.x);
  vec2 c = vec2(sqrt(h - bb * bb), bb);
  float k = c.x * q.y - c.y * q.x;
  float m = dot(c, q);
  float n = dot(q, q);
  if (k < 0.0) return sqrt(h * n) - ra;
  if (k > c.x) return sqrt(h * (n + 1.0 - 2.0 * q.y)) - rb;
  return m - ra;
}
vec2 field(vec2 p){
  // the pill itself (a stadium) with a soft bevel thickness
  float rr = uPill.w * 0.5;
  vec2 c = vec2(uPill.x + uPill.z * 0.5, uPill.y + rr);
  float a = max(0.0, uPill.z * 0.5 - rr);
  vec2 q = p - c;
  vec2 body = vec2(length(q - vec2(clamp(q.x, -a, a), 0.0)) - rr, rr);
  float r;
  if (uMoundR.x > 0.01) {
    float dm = cone(p, uMound.xy, uMound.zw, uMoundR.x, uMoundR.y, r);
    body = smin(body, vec2(dm, rr), 14.0);
  }
  // strands, melted into each other a little and into the body a lot
  vec2 st = vec2(1e5, 2.0);
  for (int s = 0; s < ${MS}; s++) {
    if (float(s) >= uCount) break;
    // A strand more than 20 px away cannot change anything drawn: the widest melt is 11 px and the
    // shadow reaches 16 px past its 9 px offset only where nothing nearer already decides it. Most
    // pixels are far from most strands, so this skips most of the work.
    vec4 bx = uBox[s];
    vec2 ob = max(max(bx.xy - p, p - bx.zw), 0.0);
    if (dot(ob, ob) > 400.0) continue;
    // one strand is a hard union of its pieces (no beads at the joints)...
    vec2 one = vec2(1e5, 2.0);
    for (int i = 0; i < ${NP - 1}; i++) {
      vec4 A = uPts[s * ${NP} + i];
      vec4 B = uPts[s * ${NP} + i + 1];
      // a piece whose bounding circle is farther than the nearest piece so far cannot be nearer
      if (length(p - (A.xy + B.xy) * 0.5) - 0.5 * length(B.xy - A.xy) - max(A.z, B.z) > one.x) continue;
      float d = cone(p, A.xy, B.xy, A.z, B.z, r);
      if (d < one.x) one = vec2(d, r + 0.3);
    }
    // ...and neighbouring strands melt together where they touch
    st = smin(st, one, 3.5);
  }
  for (int k = 0; k < ${MSPK}; k++) {
    if (uSpkR[k].y < 0.5) continue;
    float d = cone(p, uSpk[k].xy, uSpk[k].zw, uSpkR[k].x, 0.35, r);
    st = smin(st, vec2(d, r + 1.0), 3.0);
  }
  for (int k = 0; k < ${MDROP}; k++) {
    if (uDrop[k].w < 0.5) continue;
    st = smin(st, vec2(length(p - uDrop[k].xy) - uDrop[k].z, uDrop[k].z), 5.0);
  }
  vec2 res = smin(body, st, 11.0);
  // deep inside the body, keep the body's round profile even where a strand root overlaps it
  res.y = max(res.y, body.y * clamp(-body.x / 6.0, 0.0, 1.0));
  return res;
}
float dist(vec2 p){ return field(p).x; }

float env(vec3 R){
  R.x += uLean * 0.18;
  float up = -R.y;
  float e = 0.015;
  e += smoothstep(0.3, 0.5, up) * smoothstep(0.75, 0.55, up) * smoothstep(0.8, 0.5, abs(R.x)) * 2.6; // softbox above
  e += smoothstep(0.8, 0.95, up) * 0.6;                                                                 // ceiling
  e += smoothstep(-0.5, -0.7, R.x) * smoothstep(0.5, 0.25, abs(R.y))
       * 1.1;                                                                                            // window, left
  e += smoothstep(0.6, 0.85, R.x) * smoothstep(0.6, 0.2, abs(R.y)) * 0.5;                              // fill, right
  e += smoothstep(0.25, 0.7, R.y) * 1.25;                                                               // pale floor
  return e;
}

void main(){
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uDpr;
  vec2 f = field(p);
  float d = f.x;
  float aa = clamp(0.5 - d * uDpr, 0.0, 1.0);

  // soft contact shadow, cast down and a little right
  float sh = 0.0;
  if (aa < 1.0 && uShadow > 0.0 && d < 30.0) {
    float ds = dist(p - vec2(2.0, 9.0));
    sh = (1.0 - smoothstep(-4.0, 16.0, ds)) * uShadow;
  }

  vec3 col = vec3(0.0);
  if (aa > 0.0) {
    // round profile: a circle of radius = local thickness. The slope comes from the profile
    // analytically, the direction from the distance field, so the surface stays smooth.
    float B = max(f.y, 0.8);
    float s = clamp(-d, 0.0, B);
    float z = sqrt(max(1e-3, s * (2.0 * B - s)));
    float slope = min((B - s) / z, 6.0);
    float e = 0.5;
    vec2 g = vec2(dist(p + vec2(e, 0.0)) - d, dist(p + vec2(0.0, e)) - d);
    g = length(g) > 1e-6 ? normalize(g) : vec2(0.0);
    vec3 n = normalize(vec3(g * slope, 1.0));
    vec3 R = reflect(vec3(0.0, 0.0, -1.0), n);
    float fres = 0.05 + 0.95 * pow(1.0 - max(n.z, 0.0), 3.0);
    col = uBase + min(env(R) * fres * uRim, 1.0) * uShine;
    col += pow(max(dot(R, normalize(vec3(-0.35, -0.75, 0.56))), 0.0), 70.0) * 1.2 * uGlint;
    col += pow(max(dot(R, normalize(vec3(0.55, -0.35, 0.76))), 0.0), 140.0) * 0.55 * uGlint;
  }
  float alpha = aa + (1.0 - aa) * sh;
  gl_FragColor = vec4(col * aa, alpha);
}`;

/* Tuning values for the compact title-bar pill. */
const TUNE = {
  hover: 50,
  sense: 150,
  release: 112,
  rim: 110,
  glint: 110,
  shadow: 20,
  gloveScale: 115,
  pressScale: 96,
  strandWidth: 85,
  pulse: 24,
  stretchThin: 50,
  gravity: 260,
  damping: 92,
  snapDamping: 86,
  sway: 10,
  dart: 24,
  lungeMs: 260,
  coil: 8,
  coilAngle: 468,
  mound: 90,
  recoil: 90,
  spikes: 100,
  drops: 0,
  skinInMs: 1400,
  skinOutMs: 500,
  lingerMs: 1700,
  fingerLift: 52,
  ghostDelayMs: 2500,
  hairs: true,
  webs: true,
} as const;

type RGB = [number, number, number];
type Tone = 'accent' | 'muted' | 'ready' | 'danger';
type Palette = { goo: RGB; shine: RGB };

const GOO_FALLBACK: RGB = [0.839, 0.2, 0.424];
const DANGER_FALLBACK: RGB = [0.894, 0.392, 0.439];

const RGB_CACHE = new Map<string, RGB | null>();
function parseRgb(raw: string): RGB | null {
  const s = raw.trim();
  const hex = /^#([0-9a-f]{3,8})$/i.exec(s);
  if (hex) {
    let h = hex[1] ?? '';
    if (h.length === 3 || h.length === 4) h = h.slice(0, 3).split('').map((c) => c + c).join('');
    if (h.length < 6) return null;
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as RGB;
  }
  const fn = /^rgba?\(([^)]*)\)$/i.exec(s);
  if (fn) {
    const p = (fn[1] ?? '').split(/[\s,/]+/).filter(Boolean).map(parseFloat);
    if (p.length >= 3 && p.slice(0, 3).every(Number.isFinite)) {
      return [(p[0] ?? 0) / 255, (p[1] ?? 0) / 255, (p[2] ?? 0) / 255];
    }
  }
  return null;
}
function toRgb(input: string, fallback: RGB): RGB {
  let hit = RGB_CACHE.get(input);
  if (hit === undefined) {
    hit = parseRgb(input);
    RGB_CACHE.set(input, hit);
  }
  return hit ?? fallback;
}
const mixRgb = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

function cssRgb(c: RGB, a = 1): string {
  return `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a})`;
}

function themeColor(name: string, fallback: string): string {
  if (typeof window === 'undefined') return fallback;
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value === '' ? fallback : value;
}

function readPalette(tone: Tone): Palette {
  const raw = tone === 'danger' ? themeColor('--danger', '#e46470') : themeColor('--accent', '#d6336c');
  const goo = toRgb(raw, tone === 'danger' ? DANGER_FALLBACK : GOO_FALLBACK);
  /* A pale tint of the goo gives the lacquer its studio reflections and soft pink glints. */
  return { goo, shine: mixRgb(goo, [1, 1, 1], 0.78) };
}

const GLOVE_PATH = GLOVE;
const GLOVE_LINES_PATH = GLOVE_LINES;
const CUFF_PATH = CUFF;
const CUFF_LINES_PATH = CUFF_LINES;

type Strand = {
  x: Float32Array;
  y: Float32Array;
  px: Float32Array;
  py: Float32Array;
  spread: number;
  s: number;
  slack: number;
  width: number;
  grip: [number, number];
  band: [number, number];
  gi: number;
  reachK: number;
  ex: number;
  ey: number;
  follow: number;
  seg: number;
  phase: number;
  hair: boolean;
};
type Spike = { s: number; tilt: number; len: number; age: number; life: number };
type Drop = { x: number; y: number; vx: number; vy: number; r: number; age: number };

export type VenomButtonProps = {
  children: ReactNode;
  className?: string;
  title?: string;
  ariaLabel?: string;
  disabled?: boolean;
  onClick?: () => void;
  tone?: Tone;
  autoplay?: boolean;
};

export function VenomButton({
  children,
  className = '',
  title,
  ariaLabel,
  disabled,
  onClick,
  tone = 'accent',
  autoplay = false,
}: VenomButtonProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const glRef = useRef<HTMLCanvasElement>(null);
  const handRef = useRef<HTMLCanvasElement>(null);
  const [fallback, setFallback] = useState(true);
  const live = useRef({ autoplay, tone, disabled: disabled === true });
  live.current = { autoplay, tone, disabled: disabled === true };
  const paletteRef = useRef<Palette | null>(null);
  if (paletteRef.current === null) paletteRef.current = readPalette(tone);

  /* Follow theme switches without re-running the WebGL setup. */
  useEffect(() => {
    paletteRef.current = readPalette(tone);
  }, [tone]);

  useEffect(() => {
    const host = hostRef.current;
    const btn = btnRef.current;
    const glc = glRef.current;
    const hc = handRef.current;
    if (!host || !btn || !glc || !hc) return;

    /* Reduced motion, or a test/jsdom document without WebGL: keep the CSS glossy pill. */
    const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || typeof WebGLRenderingContext === 'undefined') return;

    const gl = glc.getContext('webgl', { premultipliedAlpha: true, antialias: false, alpha: true });
    if (!gl) return;
    const hx = hc.getContext('2d');
    if (!hx) return;

    // ---- WebGL setup ----
    const shaders: WebGLShader[] = [];
    let prog: WebGLProgram | null = null;
    let quad: WebGLBuffer | null = null;
    const disposeGL = () => {
      if (quad) gl.deleteBuffer(quad);
      if (prog) gl.deleteProgram(prog);
      for (const s of shaders) gl.deleteShader(s);
      quad = null;
      prog = null;
      shaders.length = 0;
    };
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type);
      if (!s) return null;
      shaders.push(s);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    const vs = sh(gl.VERTEX_SHADER, VERT);
    const fs = sh(gl.FRAGMENT_SHADER, FRAG);
    const p = gl.createProgram();
    if (p) {
      if (vs && fs) {
        gl.attachShader(p, vs);
        gl.attachShader(p, fs);
        gl.linkProgram(p);
      }
      if (vs && fs && gl.getProgramParameter(p, gl.LINK_STATUS)) prog = p;
      else gl.deleteProgram(p);
    }
    if (!prog) {
      disposeGL();
      return;
    }
    const program = prog;
    const onContextLost = (e: Event) => {
      e.preventDefault();
      setFallback(true);
    };
    glc.addEventListener('webglcontextlost', onContextLost);
    gl.useProgram(program);
    const uni = (name: string) => gl.getUniformLocation(program, name);
    const U = {
      uRes: uni('uRes'),
      uDpr: uni('uDpr'),
      uPill: uni('uPill'),
      uPts: uni('uPts'),
      uBox: uni('uBox'),
      uCount: uni('uCount'),
      uSpk: uni('uSpk'),
      uSpkR: uni('uSpkR'),
      uDrop: uni('uDrop'),
      uMound: uni('uMound'),
      uMoundR: uni('uMoundR'),
      uLean: uni('uLean'),
      uBase: uni('uBase'),
      uShine: uni('uShine'),
      uRim: uni('uRim'),
      uGlint: uni('uGlint'),
      uShadow: uni('uShadow'),
    };
    quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    const aLoc = gl.getAttribLocation(program, 'a');
    gl.enableVertexAttribArray(aLoc);
    gl.vertexAttribPointer(aLoc, 2, gl.FLOAT, false, 0, 0);
    const quadData = new Float32Array(8);
    const pts = new Float32Array(MS * NP * 4);
    const box = new Float32Array(MS * 4);
    const spk = new Float32Array(MSPK * 4);
    const spkR = new Float32Array(MSPK * 4);
    const drp = new Float32Array(MDROP * 4);

    let w = STAGE_W;
    let h = STAGE_H;
    let dpr = 1;
    /* The goo's resolution, as a share of the screen's. It starts sharp and steps down (to no
       less than 0.8 px per CSS px) when frames run slow while the goo moves. */
    let glScale = 1;
    let slow = 16;
    let slowN = 0;
    let lastGlKey = '';
    let ovDirty = true;

    const gloveP = new Path2D(GLOVE_PATH);
    const gloveL = new Path2D(GLOVE_LINES_PATH);
    const cuffP = new Path2D(CUFF_PATH);
    const cuffL = new Path2D(CUFF_LINES_PATH);
    const handClip = new Path2D();
    handClip.addPath(gloveP);
    handClip.addPath(cuffP);

    type Shape = {
      shadow: Path2D[];
      fill: Path2D[];
      stroke: [Path2D, number][];
      clip: Path2D;
      grips: [number, number][];
      bands: [number, number][];
      hot: [number, number];
      mid: [number, number];
      creep: [number, number];
    };
    const shape: Shape = {
      shadow: [gloveP, cuffP],
      fill: [cuffP, gloveP],
      stroke: [[cuffP, 1.9], [cuffL, 1.1], [gloveP, 1.9], [gloveL, 1.1]],
      clip: handClip,
      grips: GRIPS,
      bands: BANDS,
      hot: [HOT_X, HOT_Y],
      mid: [16, 18],
      creep: [17, 20],
    };

    // the press: a stiff, lightly damped spring (stiffness 420, damping 18), so it bounces a little
    let pressed = false;
    let press = 1;
    let pressV = 0;

    // the pill in stage coordinates, re-measured every frame (it scales when pressed)
    const pill = { x: 0, y: 0, w: 0, h: 0, r: 0, ls: 0, P: 1 };
    const measure = () => {
      const br = btn.getBoundingClientRect();
      const cr = glc.getBoundingClientRect();
      const bw = btn.offsetWidth;
      const bh = btn.offsetHeight;
      pill.w = bw * press;
      pill.h = bh * press;
      const cx = br.left + br.width / 2 - cr.left;
      const cy = br.top + br.height / 2 - cr.top;
      pill.x = cx - pill.w / 2;
      pill.y = cy - pill.h / 2;
      pill.r = pill.h / 2;
      pill.ls = Math.max(0, pill.w - pill.h);
      pill.P = 2 * pill.ls + 2 * Math.PI * pill.r || 1;
    };
    const at = (s: number) => {
      const { x, y, w: W, h: H, r, ls, P } = pill;
      s = ((s % P) + P) % P;
      if (s < ls) return { x: x + r + s, y, nx: 0, ny: -1 };
      s -= ls;
      if (s < Math.PI * r) {
        const a = -Math.PI / 2 + s / r;
        return { x: x + W - r + Math.cos(a) * r, y: y + r + Math.sin(a) * r, nx: Math.cos(a), ny: Math.sin(a) };
      }
      s -= Math.PI * r;
      if (s < ls) return { x: x + W - r - s, y: y + H, nx: 0, ny: 1 };
      s -= ls;
      const a = Math.PI / 2 + s / r;
      return { x: x + r + Math.cos(a) * r, y: y + r + Math.sin(a) * r, nx: Math.cos(a), ny: Math.sin(a) };
    };
    const nearest = (qx: number, qy: number) => {
      const { x, w: W, r, ls } = pill;
      const cy = pill.y + r;
      const cx = Math.max(x + r, Math.min(x + W - r, qx));
      const dist = Math.hypot(qx - cx, qy - cy) - r;
      let s: number;
      if (qx > x + W - r) s = ls + (Math.atan2(qy - cy, qx - cx) + Math.PI / 2) * r;
      else if (qx < x + r) {
        let a = Math.atan2(qy - cy, qx - cx);
        if (a < -Math.PI / 2) a += Math.PI * 2;
        s = 2 * ls + Math.PI * r + (a - Math.PI / 2) * r;
      } else s = qy < cy ? qx - (x + r) : ls + Math.PI * r + (x + W - r - qx);
      return { s, dist };
    };
    const loopDiff = (a: number, b: number) => {
      const P = pill.P;
      let d = (b - a) % P;
      if (d > P / 2) d -= P;
      if (d < -P / 2) d += P;
      return d;
    };

    const fit = () => {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      w = STAGE_W;
      h = STAGE_H;
      hc.width = Math.max(1, Math.round(w * dpr));
      hc.height = Math.max(1, Math.round(h * dpr));
      glc.width = Math.max(1, Math.round(w * dpr * glScale));
      glc.height = Math.max(1, Math.round(h * dpr * glScale));
      gl.viewport(0, 0, glc.width, glc.height);
      gl.clearColor(0, 0, 0, 0);
      lastGlKey = '';
      measure();
    };

    // Touch has no hover, so the hand follows a finger only while it is down, lingers a moment
    // after it lifts, and lets go at once if the browser takes the gesture to scroll.
    const touchOnly = !!window.matchMedia?.('(hover: none) and (pointer: coarse)').matches;
    const ptr = { x: -999, y: -999, inside: false, last: 0, touch: false, down: false, upAt: 0 };
    let touched = false;
    const place = (e: PointerEvent) => {
      const cr = glc.getBoundingClientRect();
      ptr.x = e.clientX - cr.left;
      ptr.y = e.clientY - cr.top;
      ptr.inside = ptr.x >= 0 && ptr.y >= 0 && ptr.x <= w && ptr.y <= h;
      if (ptr.inside) {
        touched = true;
        ptr.last = performance.now();
      }
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch') {
        if (!ptr.down || !e.isPrimary) return;
        ptr.touch = true;
      } else ptr.touch = false;
      place(e);
    };
    const onDown = (e: PointerEvent) => {
      if (e.target === btn) pressed = true;
      if (e.pointerType !== 'touch' || !e.isPrimary) return;
      ptr.touch = true;
      ptr.down = true;
      place(e);
    };
    const onUp = (e: PointerEvent) => {
      pressed = false;
      if (e.pointerType !== 'touch' || !e.isPrimary || !ptr.down) return;
      ptr.down = false;
      ptr.upAt = performance.now();
      if (e.type === 'pointercancel') {
        ptr.inside = false;
        ptr.last = ptr.upAt;
      }
    };
    const onLeave = () => {
      if (!ptr.touch) ptr.inside = false;
    };
    const onDocOut = (e: PointerEvent) => {
      if (e.relatedTarget === null && !ptr.touch) ptr.inside = false;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === ' ' || e.key === 'Enter') pressed = true;
    };
    const onKeyUp = () => {
      pressed = false;
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerdown', onDown, { passive: true });
    window.addEventListener('pointerup', onUp, { passive: true });
    window.addEventListener('pointercancel', onUp, { passive: true });
    window.addEventListener('blur', onLeave);
    document.addEventListener('pointerout', onDocOut);
    btn.addEventListener('keydown', onKeyDown);
    btn.addEventListener('keyup', onKeyUp);
    btn.addEventListener('blur', onKeyUp);

    // ghost path for autoplay, in fractions of a box round the button, with seconds per leg
    const GHOST: [number, number, number][] = [
      [0.5, 0.8, 1.1], [0.36, 0.74, 1.0], [0.6, 0.82, 0.9], [0.8, 0.64, 0.55], [0.98, 0.97, 1.4],
      [0.86, 0.28, 1.1], [0.7, 0.18, 1.0], [0.5, 0.12, 1.0], [0.3, 0.2, 0.55], [0.03, 0.04, 1.4],
      [0.16, 0.58, 1.1], [0.32, 0.86, 1.0],
    ];
    const ghostTotal = GHOST.reduce((a, p) => a + p[2], 0);
    const ghostAt = (t: number) => {
      let u = t % ghostTotal;
      let i = 0;
      while (u > GHOST[i]![2]) {
        u -= GHOST[i]![2];
        i += 1;
      }
      const leg = GHOST[i]!;
      const f = u / leg[2];
      const p = (k: number) => GHOST[(k + GHOST.length) % GHOST.length]!;
      const p0 = p(i - 1);
      const p1 = p(i);
      const p2 = p(i + 1);
      const p3 = p(i + 2);
      const e = f * f * (3 - 2 * f);
      const cr = (a: number, b: number, c: number, d: number) =>
        0.5 * (2 * b + (-a + c) * e + (2 * a - 5 * b + 4 * c - d) * e * e + (-a + 3 * b - 3 * c + d) * e * e * e);
      const gw = Math.min(w, 840);
      const gh = Math.min(h, 420);
      return { x: (w - gw) / 2 + cr(p0[0], p1[0], p2[0], p3[0]) * gw, y: (h - gh) / 2 + cr(p0[1], p1[1], p2[1], p3[1]) * gh };
    };

    // ---- goo state ----
    // idle -> seek (pseudopods reach for the hand) -> grow (they lunge for the fingers) -> hold -> snap
    let mode: 'idle' | 'seek' | 'grow' | 'hold' | 'snap' = 'idle';
    let violentSnap = false;
    let grow = 0;
    let seekF = 0;
    let list: Strand[] = [];
    let webs: [number, number, number, number, number][] = [];
    const spikes: Spike[] = [];
    const drops: Drop[] = [];
    let near = { s: 0, dist: 999 };
    let hand = { x: -999, y: -999 };
    let anchor = { x: 0, y: 0 };
    let stretch = 0;
    // the mound is a damped spring, so it wobbles when the strands let go
    let mound = 0;
    let moundV = 0;
    let moundS = 0;
    let moundDir = { x: 0, y: 1 };
    let lean = 0;
    const sc = TUNE.gloveScale / 100;
    const coats = new Float32Array(GRIPS.length);

    const gripAt = (g: [number, number]) => {
      const hot = shape.hot;
      return { x: hand.x + (g[0] - hot[0]) * sc, y: hand.y + (g[1] - hot[1]) * sc };
    };

    const spawn = () => {
      list = [];
      const total = MS * 2 - 1;
      const root = at(near.s);
      for (let k = 0; k < total; k += 1) {
        const hair = k % 2 === 1;
        const mi = Math.floor(k / 2);
        // each thick strand claims a finger; each hair takes a spot between two of them
        const g: [number, number] = hair
          ? [
              (GRIPS[mi % GRIPS.length]![0] + GRIPS[(mi + 1) % GRIPS.length]![0]) / 2,
              (GRIPS[mi % GRIPS.length]![1] + GRIPS[(mi + 1) % GRIPS.length]![1]) / 2,
            ]
          : GRIPS[mi % GRIPS.length]!;
        list.push({
          x: new Float32Array(NP).fill(root.x),
          y: new Float32Array(NP).fill(root.y),
          px: new Float32Array(NP).fill(root.x),
          py: new Float32Array(NP).fill(root.y),
          spread: (k / (total - 1)) * 2 - 1 + (Math.random() - 0.5) * 0.15,
          s: near.s,
          slack: 1.02 + Math.random() * (hair ? 0.2 : 0.12),
          width: hair ? 0.5 : 0.8 + Math.random() * 0.45,
          grip: g,
          band: hair ? [0, 0] : BANDS[mi % BANDS.length]!,
          gi: hair ? -1 : mi % GRIPS.length,
          reachK: hair ? 0.35 : 0.55 + Math.random() * 0.4,
          ex: root.x,
          ey: root.y,
          follow: 9 + Math.random() * 8,
          seg: 0,
          phase: Math.random() * 10,
          hair,
        });
      }
      webs = [];
      for (let k = 0; k < list.length - 1; k += 1) {
        const count = 1 + Math.floor(Math.random() * 2);
        for (let c = 0; c < count; c += 1) {
          const i = 3 + Math.floor(Math.random() * (NP - 5));
          const j = Math.max(2, Math.min(NP - 2, i + Math.round((Math.random() - 0.5) * 3)));
          webs.push([k, k + 1, i, j, (Math.random() - 0.5) * 5]);
        }
      }
      grow = 0;
      mode = 'seek';
    };

    const snap = (violent: boolean) => {
      if (mode === 'idle' || mode === 'snap') return;
      mode = 'snap';
      violentSnap = violent;
      if (!violent) return;
      moundV -= TUNE.recoil; // the body recoils
      const spikeK = TUNE.spikes / 100;
      const dropP = TUNE.drops / 100;
      const seen = new Set<number>();
      for (const st of list) {
        if (st.hair) continue;
        const key = Math.round(st.s / 8);
        if (seen.has(key) || spikes.length >= MSPK) continue;
        seen.add(key);
        if (spikeK > 0) {
          spikes.push({
            s: st.s,
            tilt: (Math.random() - 0.5) * 0.8,
            len: (10 + Math.random() * 16) * spikeK,
            age: 0,
            life: 1.1 + Math.random() * 0.6,
          });
        }
        if (Math.random() < dropP && drops.length < MDROP) {
          const i = 4 + Math.floor(Math.random() * 4);
          const root = at(st.s);
          drops.push({ x: st.x[i]!, y: st.y[i]!, vx: (root.x - st.x[i]!) * 2, vy: (root.y - st.y[i]!) * 2 - 40, r: 2 + Math.random() * 2.2, age: 0 });
        }
      }
    };

    let raf = 0;
    let prev = -1;
    let t0 = -1;
    let cursorHidden = false;
    const setDocumentCursor = (hidden: boolean) => {
      if (hidden === cursorHidden) return;
      cursorHidden = hidden;
      document.documentElement.style.cursor = hidden ? 'none' : '';
    };
    const draw = (now: number) => {
      // first frame dt = 0; capped at 1/30 s, the step the verlet ropes were tuned for
      const dt = prev < 0 ? 0 : Math.min(0.033, (now - prev) / 1000);
      const frameMs = prev < 0 ? 16 : now - prev;
      prev = now;
      if (t0 < 0) t0 = now;
      if (!w || !h) return;
      const A = TUNE;
      const pal = paletteRef.current ?? readPalette(live.current.tone);
      const thinK = A.stretchThin / 100;
      const widthK = A.strandWidth / 100;

      // the press spring, in small steps so it stays stable at a long frame
      const pressTo = pressed ? A.pressScale / 100 : 1;
      for (let i = 0; i < 4; i += 1) {
        const q = dt / 4;
        pressV += (420 * (pressTo - press) - 18 * pressV) * q;
        press += pressV * q;
      }
      if (Math.abs(press - 1) < 1e-4 && Math.abs(pressV) < 1e-3) {
        press = 1;
        pressV = 0;
      }
      const transform = press === 1 ? '' : `scale(${press})`;
      if (btn.style.transform !== transform) btn.style.transform = transform;
      measure();
      const time = (now - t0) / 1000;

      // a lifted finger keeps hold for a moment, then lets go
      if (ptr.touch && !ptr.down && ptr.inside && now - ptr.upAt > A.lingerMs) {
        ptr.inside = false;
        ptr.last = now;
      }
      const interactive = !live.current.disabled;
      if (!interactive && (mode === 'seek' || mode === 'grow' || mode === 'hold')) snap(false);
      const ghostOn = live.current.autoplay && interactive;
      const ghost = ghostOn && !ptr.down && (!touched || (!ptr.inside && now - ptr.last > A.ghostDelayMs));
      let present = interactive && ptr.inside;
      if (ghost) {
        hand = ghostAt(time);
        present = true;
      } else hand = { x: ptr.x, y: ptr.touch ? ptr.y - A.fingerLift : ptr.y };
      // distance is measured from the middle of the hand; over the button it counts as touching
      anchor = { x: hand.x + (shape.mid[0] - shape.hot[0]) * sc, y: hand.y + (shape.mid[1] - shape.hot[1]) * sc };
      near = nearest(anchor.x, anchor.y);
      const D = Math.max(0, near.dist);
      const dk = ptr.touch || (touchOnly && ghost) ? Math.max(0.55, Math.min(1, w / 560)) : 1;
      const hk = A.hover / 50;
      const sn = A.sense * dk * hk;
      const rc = REACH * dk * hk;
      const rl = A.release * dk * hk;
      /* In the title bar the rest of the window sits inside the invisible stage box, so the
         cartoon glove only takes over the pointer once the goo has actually sensed it near the
         pill; neighbouring controls keep their ordinary cursor. */
      const handOn = present && (ghost || D < sn);
      setDocumentCursor(handOn && !ghost);
      const btnCursor = handOn && !ghost ? 'none' : '';
      if (btn.style.cursor !== btnCursor) btn.style.cursor = btnCursor;
      const cx = pill.x + pill.w / 2;
      lean += ((present ? Math.max(-1, Math.min(1, (hand.x - cx) / (pill.w * 1.5))) * Math.min(1, hk) : 0) - lean) * Math.min(1, dt * 4);

      if (mode === 'idle' && present && D < sn) spawn();
      else if (mode === 'snap' && !violentSnap && present && D < sn) mode = 'seek'; // changed its mind
      else if (mode === 'seek' && (!present || D > sn + 25)) snap(false);
      else if (mode === 'seek' && D < rc) {
        mode = 'grow';
        grow = 0;
      } else if ((mode === 'grow' || mode === 'hold') && (!present || D > rl)) snap(true);
      const holding = mode === 'hold' || mode === 'grow';
      const seeking = mode === 'seek';
      // how hard it is reaching: nothing at the edge of its senses, everything at grabbing range
      const fT = seeking ? Math.max(0, Math.min(1, (sn - D) / Math.max(1, sn - rc))) : holding ? 1 : 0;
      seekF += (fT - seekF) * Math.min(1, dt * 5);
      stretch = holding ? Math.min(1, D / Math.max(1, rl)) : 0;
      if (mode === 'grow') {
        grow = Math.min(1, grow + dt / (A.lungeMs / 1000));
        if (grow >= 1) mode = 'hold';
      }

      // ---- simulate ----
      const gravity = A.gravity;
      const swayAmp = A.sway;
      const dartK = A.dart / 100;
      const coilPx = A.coil;
      const coilRad = (A.coilAngle * Math.PI) / 180;
      const spreadPx = Math.max(14, Math.min(pill.w * 0.3, D * 0.4 + 14)) * (seeking ? 0.65 : 1);
      let alive = 0;
      for (const st of list) {
        const target = near.s + st.spread * spreadPx;
        st.s += loopDiff(st.s, target) * Math.min(1, dt * (mode === 'snap' ? 1.5 : 6));
        const root = at(st.s);
        const rx = root.x - root.nx * 3;
        const ry = root.y - root.ny * 3;
        let pinTip = false;
        const gp = gripAt(st.grip);
        if (seeking) {
          // a pseudopod reaching for its finger: part of the way there, feeling about as it goes
          const vx = gp.x - rx;
          const vy = gp.y - ry;
          const vl = Math.hypot(vx, vy) || 1;
          const ease = seekF * seekF * (3 - 2 * seekF);
          // it hesitates, then darts a little further, then draws back, like it is testing the air
          const dart = Math.pow(Math.max(0, Math.sin(time * 1.9 + st.phase * 3.1)), 10) * dartK;
          const len = Math.max(3, vl * st.reachK * 0.85 * ease * (1 + dart));
          const sway = Math.sin(time * 2.7 + st.phase) * (3 + 9 * ease) + Math.sin(time * 5.3 + st.phase * 2) * 2 * ease;
          const tx = rx + (vx / vl) * len - (vy / vl) * sway;
          const ty = ry + (vy / vl) * len + (vx / vl) * sway;
          const k = 1 - Math.exp(-dt * 6);
          st.ex += (tx - st.ex) * k;
          st.ey += (ty - st.ey) * k;
          pinTip = true;
          st.seg = (Math.hypot(st.ex - rx, st.ey - ry) * (st.slack + 0.06)) / (NP - 1);
        } else if (holding) {
          // lunge for the finger and coil in around it, then hold on and trail it like syrup
          let gx = gp.x;
          let gy = gp.y;
          if (mode === 'grow') {
            const coil = Math.pow(1 - grow, 1.6) * (st.hair ? coilPx * 0.54 : coilPx);
            const a = st.phase + grow * coilRad;
            gx += Math.cos(a) * coil;
            gy += Math.sin(a) * coil * 0.8;
          }
          const k = 1 - Math.exp(-dt * (mode === 'grow' ? 20 + st.follow : st.follow * 1.4));
          st.ex += (gx - st.ex) * k;
          st.ey += (gy - st.ey) * k;
          pinTip = true;
          st.seg = (Math.hypot(st.ex - rx, st.ey - ry) * st.slack) / (NP - 1);
        } else {
          st.seg *= Math.exp(-dt * 5.5); // reel back in, slowly, like something heavy
          if (st.seg * (NP - 1) > 1.5) alive += 1;
        }
        const damp = mode === 'snap' ? A.snapDamping / 100 : A.damping / 100;
        for (let i = 1; i < NP; i += 1) {
          const vx = (st.x[i]! - st.px[i]!) * damp;
          const vy = (st.y[i]! - st.py[i]!) * damp;
          st.px[i] = st.x[i]!;
          st.py[i] = st.y[i]!;
          const mid = Math.sin((i / (NP - 1)) * Math.PI);
          const wx = Math.sin(time * 1.6 + st.phase + i * 0.55) * swayAmp * mid;
          const wy = Math.cos(time * 1.3 + st.phase * 1.3 + i * 0.45) * swayAmp * mid;
          st.x[i]! += vx + wx * dt * dt;
          st.y[i]! += vy + (gravity + wy) * dt * dt;
        }
        st.x[0] = st.px[0] = rx;
        st.y[0] = st.py[0] = ry;
        if (pinTip) {
          st.x[NP - 1] = st.ex;
          st.y[NP - 1] = st.ey;
        }
        const len = Math.max(0.01, st.seg);
        for (let it = 0; it < 14; it += 1) {
          for (let i = 0; i < NP - 1; i += 1) {
            const dx = st.x[i + 1]! - st.x[i]!;
            const dy = st.y[i + 1]! - st.y[i]!;
            const d = Math.hypot(dx, dy) || 0.0001;
            const diff = (d - len) / d;
            const a = i === 0 ? 0 : 0.5;
            const b = pinTip && i + 1 === NP - 1 ? 0 : i === 0 ? 1 : 0.5;
            const m = a + b || 1;
            st.x[i]! += dx * diff * (a / m);
            st.y[i]! += dy * diff * (a / m);
            st.x[i + 1]! -= dx * diff * (b / m);
            st.y[i + 1]! -= dy * diff * (b / m);
          }
        }
        // a little bending stiffness, so a strand curves like goo instead of folding into kinks
        for (let pass = 0; pass < 2; pass += 1) {
          for (let i = 1; i < NP - 1; i += 1) {
            if (pinTip && i === NP - 1) continue;
            st.x[i]! += ((st.x[i - 1]! + st.x[i + 1]!) / 2 - st.x[i]!) * 0.22;
            st.y[i]! += ((st.y[i - 1]! + st.y[i + 1]!) / 2 - st.y[i]!) * 0.22;
          }
        }
        if (!Number.isFinite(st.x[NP - 1]!)) {
          st.x.fill(rx);
          st.y.fill(ry);
          st.px.fill(rx);
          st.py.fill(ry);
        }
      }
      if (mode === 'snap' && alive === 0) {
        mode = 'idle';
        list = [];
        webs = [];
      }

      // mound spring
      const moundK = A.mound / 100;
      const moundTarget = (holding ? 5 + 16 * stretch : seeking ? 3 + 9 * seekF : 0) * moundK;
      moundV += ((moundTarget - mound) * 150 - moundV * 9) * dt;
      mound += moundV * dt;
      if (holding || seeking) {
        moundS += loopDiff(moundS, near.s) * Math.min(1, dt * 6);
        const e = at(moundS);
        const tx = anchor.x - e.x;
        const ty = anchor.y - e.y;
        const tl = Math.hypot(tx, ty) || 1;
        moundDir = { x: e.nx * 0.55 + (tx / tl) * 0.45, y: e.ny * 0.55 + (ty / tl) * 0.45 };
      }

      for (let k = spikes.length - 1; k >= 0; k -= 1) {
        const sp = spikes[k]!;
        sp.age += dt;
        if (sp.age > sp.life) spikes.splice(k, 1);
      }
      for (let k = drops.length - 1; k >= 0; k -= 1) {
        const d = drops[k]!;
        d.age += dt;
        d.vy += 520 * dt;
        d.vx *= Math.exp(-dt * 2);
        d.vy *= Math.exp(-dt * 1);
        d.x += d.vx * dt;
        d.y += d.vy * dt;
        d.r *= Math.exp(-dt * 1.5);
        if (d.age > 0.9 || nearest(d.x, d.y).dist < -d.r) drops.splice(k, 1);
      }

      // ---- upload to the shader ----
      const thin = 1 - thinK * stretch;
      const pulseK = A.pulse / 100;
      const mains = list.filter((s) => !s.hair).slice(0, MS);
      let minX = pill.x;
      let minY = pill.y;
      let maxX = pill.x + pill.w;
      let maxY = pill.y + pill.h;
      const grow2 = seeking ? 0.55 + 0.45 * seekF : 1;
      mains.forEach((st, si) => {
        let bx0 = Infinity;
        let by0 = Infinity;
        let bx1 = -Infinity;
        let by1 = -Infinity;
        for (let i = 0; i < NP; i += 1) {
          const f = i / (NP - 1);
          // thick where it leaves the body, a fine thread at the hand
          let r = st.width * (3.0 - 1.9 * f) * thin * grow2 * widthK;
          // a slow pulse travels from the body toward the hand, as if it is feeding
          if (holding) r *= 1 + pulseK * Math.sin(f * 9 - time * 6 + st.phase) * Math.sin(f * Math.PI);
          if (mode === 'snap') r *= 1.15; // gathering up as it slumps back
          const o = (si * NP + i) * 4;
          const rr = Math.max(0.55, r);
          pts[o] = st.x[i]!;
          pts[o + 1] = st.y[i]!;
          pts[o + 2] = rr;
          pts[o + 3] = 1;
          bx0 = Math.min(bx0, st.x[i]! - rr);
          bx1 = Math.max(bx1, st.x[i]! + rr);
          by0 = Math.min(by0, st.y[i]! - rr);
          by1 = Math.max(by1, st.y[i]! + rr);
        }
        box[si * 4] = bx0;
        box[si * 4 + 1] = by0;
        box[si * 4 + 2] = bx1;
        box[si * 4 + 3] = by1;
        minX = Math.min(minX, bx0);
        maxX = Math.max(maxX, bx1);
        minY = Math.min(minY, by0);
        maxY = Math.max(maxY, by1);
      });
      spk.fill(0);
      spkR.fill(0);
      spikes.forEach((sp, k) => {
        const p = sp.age / sp.life;
        const up = p < 0.15 ? 1 - Math.pow(1 - p / 0.15, 3) : p > 0.45 ? Math.max(0, 1 - (p - 0.45) / 0.55) : 1;
        const len = sp.len * (p > 0.45 ? up * up * (3 - 2 * up) : up);
        const b = at(sp.s);
        const sway = Math.sin(sp.age * 14) * Math.exp(-sp.age * 3) * 0.35;
        const ang = Math.atan2(b.ny, b.nx) + sp.tilt + sway;
        const tx = b.x + Math.cos(ang) * len;
        const ty = b.y + Math.sin(ang) * len;
        spk[k * 4] = b.x - b.nx * 2;
        spk[k * 4 + 1] = b.y - b.ny * 2;
        spk[k * 4 + 2] = tx;
        spk[k * 4 + 3] = ty;
        spkR[k * 4] = 2.6 * Math.min(1, up + 0.2);
        spkR[k * 4 + 1] = len > 0.6 ? 1 : 0;
        minX = Math.min(minX, tx);
        maxX = Math.max(maxX, tx);
        minY = Math.min(minY, ty);
        maxY = Math.max(maxY, ty);
      });
      drp.fill(0);
      drops.forEach((d, k) => {
        drp[k * 4] = d.x;
        drp[k * 4 + 1] = d.y;
        drp[k * 4 + 2] = d.r;
        drp[k * 4 + 3] = 1;
        minX = Math.min(minX, d.x);
        maxX = Math.max(maxX, d.x);
        minY = Math.min(minY, d.y);
        maxY = Math.max(maxY, d.y);
      });
      const me = at(moundS);
      const mlen = Math.max(0, mound);
      const mr = Math.max(0, mound) > 0.3 ? (9 + spreadPx * 0.32) * Math.min(1, mound / 6) : 0;
      const mtx = me.x + moundDir.x * mlen;
      const mty = me.y + moundDir.y * mlen;

      const rim = A.rim / 100;
      const glint = A.glint / 100;
      const shadowK = A.shadow / 100;
      // At rest (no strands, spikes, drops or mound) the goo is a still pill: drawn once, then
      // left alone until something about it changes. Most of the time that is all there is.
      const still = mode === 'idle' && spikes.length === 0 && drops.length === 0 && mr === 0;
      // the governor: only frames where the goo moves say anything about what the shader costs
      if (!still && frameMs < 250) {
        slow += (frameMs - slow) * 0.08;
        if (++slowN > 45 && slow > 38 && dpr * glScale * 0.75 >= 0.8) {
          glScale *= 0.75;
          slow = 16;
          slowN = 0;
          fit();
        }
      }
      const glKey = still ? [w, h, glScale, pill.x, pill.y, pill.w, pill.h, lean.toFixed(3), pal.goo.join(','), pal.shine.join(','), rim, glint, shadowK].join('|') : '';
      if (!still || glKey !== lastGlKey) {
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.uniform2f(U.uRes, glc.width, glc.height);
        gl.uniform1f(U.uDpr, dpr * glScale);
        gl.uniform4f(U.uPill, pill.x, pill.y, pill.w, pill.h);
        gl.uniform4fv(U.uPts, pts);
        gl.uniform4fv(U.uBox, box);
        gl.uniform1f(U.uCount, mains.length);
        gl.uniform4fv(U.uSpk, spk);
        gl.uniform4fv(U.uSpkR, spkR);
        gl.uniform4fv(U.uDrop, drp);
        gl.uniform4f(U.uMound, me.x - me.nx * 6, me.y - me.ny * 6, mtx, mty);
        gl.uniform2f(U.uMoundR, mr, mr * 0.45);
        gl.uniform1f(U.uLean, lean);
        gl.uniform3f(U.uBase, pal.goo[0], pal.goo[1], pal.goo[2]);
        gl.uniform3f(U.uShine, pal.shine[0], pal.shine[1], pal.shine[2]);
        gl.uniform1f(U.uRim, rim);
        gl.uniform1f(U.uGlint, glint);
        gl.uniform1f(U.uShadow, shadowK);
        // only shade the box around the goo (plus room for its shadow)
        const pad = 34;
        const x0 = Math.max(0, minX - pad);
        const x1 = Math.min(w, maxX + pad);
        const y0 = Math.max(0, minY - pad);
        const y1 = Math.min(h, maxY + pad + 10);
        const X = (v: number) => (v / w) * 2 - 1;
        const Y = (v: number) => 1 - (v / h) * 2;
        quadData.set([X(x0), Y(y0), X(x1), Y(y0), X(x0), Y(y1), X(x1), Y(y1)]);
        gl.bufferData(gl.ARRAY_BUFFER, quadData, gl.DYNAMIC_DRAW);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
      lastGlKey = glKey;

      // ---- the goo creeping over the glove ----
      const skinIn = 1000 / A.skinInMs;
      const skinOut = 1000 / A.skinOutMs;
      for (let g = 0; g < coats.length; g += 1) {
        const caught = holding && list.some((st) => st.gi === g && Math.hypot(st.ex - gripAt(st.grip).x, st.ey - gripAt(st.grip).y) < 6);
        // it spreads slowly while it holds on, and slides off quickly when it lets go
        coats[g] = caught ? Math.min(1, coats[g]! + dt * skinIn) : Math.max(0, coats[g]! - dt * skinOut);
      }

      // ---- the overlay: fine hairs and web threads, then the pointer on top ----
      const ovDraw = list.length > 0 || handOn;
      if (ovDraw || ovDirty) {
        hx.setTransform(dpr, 0, 0, dpr, 0, 0);
        hx.clearRect(0, 0, w, h);
      }
      ovDirty = ovDraw;
      hx.lineCap = 'round';
      hx.lineJoin = 'round';
      if (list.length && (holding || mode === 'snap')) {
        if (A.hairs) {
          hx.strokeStyle = cssRgb(mixRgb(pal.goo, pal.shine, 0.01), 0.9);
          for (const st of list) {
            if (!st.hair) continue;
            hx.lineWidth = 0.7 * thin * widthK;
            hx.beginPath();
            hx.moveTo(st.x[0]!, st.y[0]!);
            for (let i = 1; i < NP - 1; i += 1) {
              hx.quadraticCurveTo(st.x[i]!, st.y[i]!, (st.x[i]! + st.x[i + 1]!) / 2, (st.y[i]! + st.y[i + 1]!) / 2);
            }
            hx.lineTo(st.x[NP - 1]!, st.y[NP - 1]!);
            hx.stroke();
          }
        }
        if (mode === 'hold' && A.webs) {
          hx.strokeStyle = cssRgb(mixRgb(pal.goo, pal.shine, 0.03), 0.6);
          hx.lineWidth = 0.5;
          for (const [a, b, i, j, kink] of webs) {
            const As = list[a];
            const Bs = list[b];
            if (!As || !Bs) continue;
            hx.beginPath();
            hx.moveTo(As.x[i]!, As.y[i]!);
            hx.lineTo((As.x[i]! + Bs.x[j]!) / 2 + kink, (As.y[i]! + Bs.y[j]!) / 2 - Math.abs(kink) * 0.4);
            hx.lineTo(Bs.x[j]!, Bs.y[j]!);
            hx.stroke();
          }
        }
      }

      // ---- the pointer, always on top, then the goo wrapped round each part it has caught ----
      if (handOn) {
        hx.save();
        hx.translate(hand.x - shape.hot[0] * sc, hand.y - shape.hot[1] * sc);
        hx.scale(sc, sc);
        hx.save();
        hx.translate(2.5, 4.5);
        hx.fillStyle = 'rgba(0,0,0,0.15)';
        for (const p2 of shape.shadow) hx.fill(p2);
        hx.restore();
        hx.fillStyle = '#ffffff';
        for (const p2 of shape.fill) hx.fill(p2);
        // living black skin spreading out from each part it holds, clipped to the pointer
        if (Array.from(coats).some((c) => c > 0.01)) {
          const skinHi = cssRgb(mixRgb(pal.goo, pal.shine, 0.33));
          const skinMid = cssRgb(mixRgb(pal.goo, pal.shine, 0.06));
          const skinLo = cssRgb(pal.goo);
          hx.save();
          hx.clip(shape.clip);
          for (let g = 0; g < coats.length; g += 1) {
            const c = coats[g]!;
            if (c < 0.01) continue;
            const e = c * c * (3 - 2 * c);
            const grip = shape.grips[g]!;
            // it creeps from where it holds toward the middle of the pointer as it spreads
            const cx0 = grip[0] + (shape.creep[0] - grip[0]) * e * 0.35;
            const cy0 = grip[1] + (shape.creep[1] - grip[1]) * e * 0.35;
            const R = 2.4 + e * 7.5;
            hx.beginPath();
            for (let k = 0; k <= 28; k += 1) {
              const a = (k / 28) * Math.PI * 2;
              const rr = R * (1 + 0.17 * Math.sin(4 * a + g * 1.7 + time * 2.2) + 0.08 * Math.sin(7 * a - time * 3.1 + g));
              const x = cx0 + Math.cos(a) * rr;
              const y = cy0 + Math.sin(a) * rr;
              if (k === 0) hx.moveTo(x, y);
              else hx.lineTo(x, y);
            }
            hx.closePath();
            const grad = hx.createRadialGradient(cx0 - R * 0.35, cy0 - R * 0.4, 0, cx0, cy0, R * 1.15);
            grad.addColorStop(0, skinHi);
            grad.addColorStop(0.28, skinMid);
            grad.addColorStop(1, skinLo);
            hx.fillStyle = grad;
            hx.fill();
          }
          hx.restore();
        }
        hx.strokeStyle = '#0b0b0b';
        hx.lineJoin = 'round';
        for (const [p2, lw] of shape.stroke) {
          hx.lineWidth = lw;
          hx.stroke(p2);
        }
        hx.restore();
      }
      if (holding && list.length) {
        hx.lineCap = 'round';
        hx.lineJoin = 'round';
        hx.strokeStyle = cssRgb(mixRgb(pal.goo, pal.shine, 0.005));
        for (const st of list) {
          const gp = gripAt(st.grip);
          const gap = Math.hypot(st.ex - gp.x, st.ey - gp.y);
          const on = Math.max(0, Math.min(1, 1 - gap / 14));
          if (on <= 0) continue;
          // the last stretch of the strand runs over the glove, drawn as one smooth taper
          const from = NP - 4;
          hx.globalAlpha = on;
          for (let i = from; i < NP - 1; i += 1) {
            const f = i / (NP - 1);
            hx.lineWidth = Math.max(0.6, st.width * (3.0 - 1.9 * f) * thin * 2 * widthK) * (st.hair ? 0.45 : 1);
            const x0 = i === from ? st.x[i]! : (st.x[i - 1]! + st.x[i]!) / 2;
            const y0 = i === from ? st.y[i]! : (st.y[i - 1]! + st.y[i]!) / 2;
            const last = i === NP - 2;
            hx.beginPath();
            hx.moveTo(x0, y0);
            hx.quadraticCurveTo(
              st.x[i]!,
              st.y[i]!,
              last ? st.x[NP - 1]! : (st.x[i]! + st.x[i + 1]!) / 2,
              last ? st.y[NP - 1]! : (st.y[i]! + st.y[i + 1]!) / 2,
            );
            hx.stroke();
          }
          hx.globalAlpha = 1;
        }
      }
    };

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      /* With the update pill sitting quietly in the title bar, the loop can sleep until the
         pointer, a press or autoplay wakes it; the last rendered frame stays on the canvas. */
      const asleep =
        mode === 'idle' &&
        !pressed &&
        !ptr.inside &&
        !live.current.autoplay &&
        list.length === 0 &&
        spikes.length === 0 &&
        drops.length === 0 &&
        press === 1 &&
        pressV === 0 &&
        Math.abs(mound) < 0.3 &&
        Math.abs(moundV) < 1 &&
        coats.every((c) => c === 0);
      if (asleep) {
        prev = -1;
        t0 = -1;
        return;
      }
      draw(now);
    };
    const ro = new ResizeObserver(fit);
    ro.observe(host);
    ro.observe(btn);
    window.addEventListener('resize', fit);
    const themeObserver = new MutationObserver(() => {
      paletteRef.current = readPalette(live.current.tone);
    });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    fit();
    setFallback(false);
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      themeObserver.disconnect();
      window.removeEventListener('resize', fit);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('blur', onLeave);
      document.removeEventListener('pointerout', onDocOut);
      btn.removeEventListener('keydown', onKeyDown);
      btn.removeEventListener('keyup', onKeyUp);
      btn.removeEventListener('blur', onKeyUp);
      glc.removeEventListener('webglcontextlost', onContextLost);
      setDocumentCursor(false);
      btn.style.cursor = '';
      btn.style.transform = '';
      disposeGL();
    };
  }, []);

  return (
    <div ref={hostRef} className={`venom-pill-host${disabled === true ? ' venom-pill-host--disabled' : ''}`}>
      <canvas ref={handRef} className="venom-pill__canvas venom-pill__canvas--hand" aria-hidden="true" />
      <canvas ref={glRef} className="venom-pill__canvas venom-pill__canvas--goo" aria-hidden="true" />
      <button
        ref={btnRef}
        type="button"
        className={`${className}${fallback ? '' : ' titlebar__update--goo'}`}
        title={title}
        aria-label={ariaLabel ?? title}
        disabled={disabled}
        onClick={onClick}
      >
        {children}
      </button>
    </div>
  );
}
