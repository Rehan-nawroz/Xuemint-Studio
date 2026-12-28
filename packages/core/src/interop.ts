import {
  SHAPE_MAX_ITEMS,
  SHAPE_MAX_NODES,
  type Project,
  type ShapeItem,
  type ShapeNode,
  type ShapePoint,
} from '@xuemint/schema';

/* ------------------------------------------------------------------ shared helpers */

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function rgbToHex(r: number, g: number, b: number): string {
  const to = (v: number) => clamp(Math.round(v <= 1 ? v * 255 : v), 0, 255).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`.toUpperCase();
}

const NAMED_COLORS: Record<string, string> = {
  black: '#000000',
  white: '#FFFFFF',
  red: '#FF0000',
  green: '#008000',
  blue: '#0000FF',
  yellow: '#FFFF00',
  cyan: '#00FFFF',
  magenta: '#FF00FF',
  orange: '#FFA500',
  purple: '#800080',
  gray: '#808080',
  grey: '#808080',
  none: 'none',
  transparent: 'none',
};

function cssColor(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const value = raw.trim().toLowerCase();
  if (value === '' || value === 'none' || value === 'transparent') return null;
  if (value.startsWith('#')) {
    const hex = value.slice(1);
    if (hex.length === 3) return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`.toUpperCase();
    if (hex.length === 6) return `#${hex.toUpperCase()}`;
    return null;
  }
  const named = NAMED_COLORS[value];
  if (named !== undefined) return named === 'none' ? null : named;
  const rgb = /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/.exec(value);
  if (rgb !== null) return rgbToHex(Number(rgb[1]), Number(rgb[2]), Number(rgb[3]));
  return null;
}

/* ------------------------------------------------------------------ Lottie import */

type LottieProp = { a?: number; k?: unknown };

function lottieValue(prop: unknown, fallback: number): number {
  if (prop === null || typeof prop !== 'object') return fallback;
  const p = prop as LottieProp;
  let k = p.k;
  if (p.a === 1 && Array.isArray(k) && k.length > 0) {
    const first = k[0] as { s?: unknown };
    k = first.s ?? k;
  }
  if (typeof k === 'number') return k;
  if (Array.isArray(k) && typeof k[0] === 'number') return k[0] as number;
  if (Array.isArray(k) && Array.isArray(k[0])) return (k[0] as number[])[0] ?? fallback;
  return fallback;
}

function lottieVec(prop: unknown, fallback: [number, number]): [number, number] {
  if (prop === null || typeof prop !== 'object') return fallback;
  const p = prop as LottieProp;
  let k = p.k;
  if (p.a === 1 && Array.isArray(k) && k.length > 0) {
    const first = k[0] as { s?: unknown };
    k = first.s ?? k;
  }
  if (Array.isArray(k) && typeof k[0] === 'number') return [k[0] as number, (k[1] as number | undefined) ?? (k[0] as number)];
  if (Array.isArray(k) && Array.isArray(k[0])) {
    const inner = k[0] as number[];
    return [inner[0] ?? fallback[0], inner[1] ?? fallback[1]];
  }
  return fallback;
}

function lottieColor(prop: unknown, fallback: [number, number, number]): [number, number, number] {
  if (prop === null || typeof prop !== 'object') return fallback;
  const p = prop as LottieProp;
  let k = p.k;
  if (p.a === 1 && Array.isArray(k) && k.length > 0) {
    const first = k[0] as { s?: unknown };
    k = first.s ?? k;
  }
  if (Array.isArray(k) && typeof k[0] === 'number') {
    return [k[0] as number, (k[1] as number | undefined) ?? 0, (k[2] as number | undefined) ?? 0];
  }
  return fallback;
}

type LottieTransform = { p: [number, number]; s: [number, number]; r: number; o: number; a: [number, number] };

function lottieTransform(raw: unknown): LottieTransform {
  const tr = (raw ?? {}) as Record<string, unknown>;
  return {
    p: lottieVec(tr.p, [0, 0]),
    s: lottieVec(tr.s, [100, 100]),
    r: lottieValue(tr.r, 0),
    o: lottieValue(tr.o, 100),
    a: lottieVec(tr.a, [0, 0]),
  };
}

function applyTransform(x: number, y: number, tr: LottieTransform): [number, number] {
  const sx = tr.s[0] / 100;
  const sy = tr.s[1] / 100;
  let px = (x - tr.a[0]) * sx + tr.a[0];
  let py = (y - tr.a[1]) * sy + tr.a[1];
  if (tr.r !== 0) {
    const rad = (tr.r * Math.PI) / 180;
    const dx = px - tr.a[0];
    const dy = py - tr.a[1];
    px = tr.a[0] + dx * Math.cos(rad) - dy * Math.sin(rad);
    py = tr.a[1] + dx * Math.sin(rad) + dy * Math.cos(rad);
  }
  return [px + tr.p[0], py + tr.p[1]];
}

export type LottieTextLayer = {
  value: string;
  x: number;
  y: number;
  fontSize: number;
  color: string;
};

export type LottieImport = {
  width: number;
  height: number;
  fps: number;
  duration: number;
  shapes: ShapeItem[];
  texts: LottieTextLayer[];
  skipped: string[];
};

type ShapeStyle = { fill: string; fillOpacity: number; stroke: string | null; strokeOpacity: number; strokeWidth: number };

function defaultStyle(): ShapeStyle {
  return { fill: '#FFFFFF', fillOpacity: 1, stroke: null, strokeOpacity: 1, strokeWidth: 0.01 };
}

function styleFromItems(items: unknown[], base: ShapeStyle): ShapeStyle {
  const style = { ...base };
  for (const raw of items) {
    if (raw === null || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    if (item.ty === 'fl') {
      const [r, g, b] = lottieColor(item.c, [1, 1, 1]);
      style.fill = rgbToHex(r, g, b);
      style.fillOpacity = clamp(lottieValue(item.o, 100) / 100, 0, 1);
    } else if (item.ty === 'st') {
      const [r, g, b] = lottieColor(item.c, [1, 1, 1]);
      style.stroke = rgbToHex(r, g, b);
      style.strokeOpacity = clamp(lottieValue(item.o, 100) / 100, 0, 1);
      style.strokeWidth = lottieValue(item.w, 2);
    }
  }
  return style;
}

function lottiePathNodes(raw: unknown, width: number, height: number, tr: LottieTransform): { nodes: ShapeNode[]; closed: boolean } | null {
  if (raw === null || typeof raw !== 'object') return null;
  const ks = (raw as Record<string, unknown>).ks as Record<string, unknown> | undefined;
  if (ks === undefined) return null;
  let k = ks.k;
  if (ks.a === 1 && Array.isArray(k) && k.length > 0) {
    const first = k[0] as { s?: unknown };
    k = first.s ?? k;
  }
  if (Array.isArray(k) && k.length > 0 && Array.isArray(k[0]) && typeof (k[0] as unknown[])[0] === 'number') {
    k = k[0];
  }
  if (k === null || typeof k !== 'object') return null;
  const shape = k as { v?: number[][]; i?: number[][]; o?: number[][]; c?: boolean };
  const vertices = shape.v ?? [];
  if (vertices.length < 2) return null;
  const nodes: ShapeNode[] = [];
  for (let index = 0; index < Math.min(vertices.length, SHAPE_MAX_NODES); index += 1) {
    const v = vertices[index]!;
    const [tx, ty] = applyTransform(v[0]!, v[1]!, tr);
    const node: ShapeNode = { x: round(tx / width), y: round(ty / height) };
    const out = shape.o?.[index];
    const inn = shape.i?.[index];
    if (out !== undefined && (out[0] !== 0 || out[1] !== 0)) {
      node.out = { x: round(out[0]! / width), y: round(out[1]! / height) };
    }
    if (inn !== undefined && (inn[0] !== 0 || inn[1] !== 0)) {
      node.in = { x: round(inn[0]! / width), y: round(inn[1]! / height) };
    }
    nodes.push(node);
  }
  return { nodes, closed: shape.c !== false };
}

function lottieShapeItems(
  items: unknown[],
  width: number,
  height: number,
  tr: LottieTransform,
  style: ShapeStyle,
  out: ShapeItem[],
  skipped: string[],
): void {
  const localStyle = styleFromItems(items, style);
  for (const raw of items) {
    if (out.length >= SHAPE_MAX_ITEMS) {
      skipped.push('shape limit reached');
      return;
    }
    if (raw === null || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const ty = item.ty;
    if (ty === 'gr') {
      const children = Array.isArray(item.it) ? (item.it as unknown[]) : [];
      const trItem = children.find((child) => child !== null && typeof child === 'object' && (child as Record<string, unknown>).ty === 'tr');
      const groupTr = lottieTransform(trItem);
      const combined: LottieTransform = {
        p: [tr.p[0] + groupTr.p[0] * (tr.s[0] / 100), tr.p[1] + groupTr.p[1] * (tr.s[1] / 100)],
        s: [(tr.s[0] * groupTr.s[0]) / 100, (tr.s[1] * groupTr.s[1]) / 100],
        r: tr.r + groupTr.r,
        o: (tr.o * groupTr.o) / 100,
        a: groupTr.a,
      };
      lottieShapeItems(children, width, height, combined, localStyle, out, skipped);
      continue;
    }
    if (ty === 'rc' || ty === 'el') {
      const center = lottieVec(item.p, [0, 0]);
      const size = lottieVec(item.s, [0, 0]);
      const [tx, ty2] = applyTransform(center[0], center[1], tr);
      const sx = tr.s[0] / 100;
      const sy = tr.s[1] / 100;
      const w = Math.abs(size[0] * sx) / width;
      const h = Math.abs(size[1] * sy) / height;
      if (w < 0.001 || h < 0.001) continue;
      const roundness = ty === 'rc' ? clamp(lottieValue(item.r, 0) / Math.max(1, Math.min(Math.abs(size[0] * sx), Math.abs(size[1] * sy))), 0, 0.5) : 0;
      out.push({
        kind: ty === 'rc' ? 'rect' : 'ellipse',
        center: { x: round(clamp(tx / width, -1, 2)), y: round(clamp(ty2 / height, -1, 2)) },
        size: { w: round(clamp(w, 0.001, 4)), h: round(clamp(h, 0.001, 4)) },
        roundness: round(roundness),
        closed: true,
        fill: { enabled: true, color: localStyle.fill, opacity: round(localStyle.fillOpacity * clamp(tr.o / 100, 0, 1)), gradient: null },
        stroke: {
          enabled: localStyle.stroke !== null,
          color: localStyle.stroke ?? '#FFFFFF',
          width: round(clamp(localStyle.strokeWidth / Math.min(width, height), 0.0005, 0.5)),
          opacity: round(localStyle.strokeOpacity),
          cap: 'round',
        },
        operators: [],
        keys: [],
      });
      continue;
    }
    if (ty === 'sh') {
      const path = lottiePathNodes(item, width, height, tr);
      if (path === null) continue;
      out.push({
        kind: 'path',
        nodes: path.nodes,
        closed: path.closed,
        roundness: 0,
        fill: { enabled: true, color: localStyle.fill, opacity: round(localStyle.fillOpacity * clamp(tr.o / 100, 0, 1)), gradient: null },
        stroke: {
          enabled: localStyle.stroke !== null,
          color: localStyle.stroke ?? '#FFFFFF',
          width: round(clamp(localStyle.strokeWidth / Math.min(width, height), 0.0005, 0.5)),
          opacity: round(localStyle.strokeOpacity),
          cap: 'round',
        },
        operators: [],
        keys: [],
      });
      continue;
    }
    if (ty === 'fl' || ty === 'st' || ty === 'tr' || ty === 'tm' || ty === 'rd' || ty === 'rp' || ty === 'mm') continue;
    skipped.push(`shape item ${String(ty)}`);
  }
}

/**
 * Convert a Lottie animation (`.json` body) into Xuemint shape items and text drafts. Shape
 * layers (rect, ellipse, path, groups, fills, strokes) and solid layers become shape items in
 * canvas fractions; text layers become text drafts; image and precomp layers are reported as
 * skipped. Static values are taken from the first keyframe of animated properties.
 */
export function importLottie(data: unknown): LottieImport {
  if (data === null || typeof data !== 'object') {
    throw new Error('Lottie data must be a JSON object.');
  }
  const doc = data as Record<string, unknown>;
  const width = Math.max(1, Number(doc.w ?? 512));
  const height = Math.max(1, Number(doc.h ?? 512));
  const fps = Math.max(1, Number(doc.fr ?? 30));
  const ip = Number(doc.ip ?? 0);
  const op = Number(doc.op ?? fps);
  const duration = Math.max(0.01, (op - ip) / fps);
  const layers = Array.isArray(doc.layers) ? (doc.layers as unknown[]) : [];
  const shapes: ShapeItem[] = [];
  const texts: LottieTextLayer[] = [];
  const skipped: string[] = [];
  for (const raw of layers) {
    if (raw === null || typeof raw !== 'object') continue;
    const layer = raw as Record<string, unknown>;
    const ty = layer.ty;
    const name = typeof layer.nm === 'string' ? layer.nm : `layer ${String(ty)}`;
    if (ty === 4) {
      const ks = (layer.ks ?? {}) as Record<string, unknown>;
      const tr = lottieTransform(ks);
      const items = Array.isArray(layer.shapes) ? (layer.shapes as unknown[]) : [];
      lottieShapeItems(items, width, height, tr, defaultStyle(), shapes, skipped);
    } else if (ty === 1) {
      const ks = (layer.ks ?? {}) as Record<string, unknown>;
      const tr = lottieTransform(ks);
      const sw = Number(layer.sw ?? width);
      const sh = Number(layer.sh ?? height);
      const color = cssColor(typeof layer.sc === 'string' ? layer.sc : undefined) ?? '#FFFFFF';
      const [tx, ty2] = applyTransform(tr.p[0], tr.p[1], tr);
      if (shapes.length < SHAPE_MAX_ITEMS) {
        shapes.push({
          kind: 'rect',
          center: { x: round(clamp((tx + sw / 2) / width, -1, 2)), y: round(clamp((ty2 + sh / 2) / height, -1, 2)) },
          size: { w: round(clamp(sw / width, 0.001, 4)), h: round(clamp(sh / height, 0.001, 4)) },
          roundness: 0,
          closed: true,
          fill: { enabled: true, color, opacity: round(clamp(tr.o / 100, 0, 1)), gradient: null },
          stroke: { enabled: false, color: '#FFFFFF', width: 0.01, opacity: 1, cap: 'round' },
          operators: [],
          keys: [],
        });
      }
    } else if (ty === 5) {
      const t = (layer.t ?? {}) as Record<string, unknown>;
      const d = (t.d ?? {}) as Record<string, unknown>;
      const keys = Array.isArray(d.k) ? (d.k as unknown[]) : [];
      const first = (keys[0] ?? {}) as { s?: Record<string, unknown> };
      const s = first.s ?? {};
      const text = typeof s.t === 'string' ? s.t : '';
      if (text === '') {
        skipped.push(`text layer ${name} (no text)`);
        continue;
      }
      const ks = (layer.ks ?? {}) as Record<string, unknown>;
      const pos = lottieVec(ks.p, [width / 2, height / 2]);
      const fc = Array.isArray(s.fc) ? (s.fc as number[]) : [1, 1, 1];
      texts.push({
        value: text,
        x: round(clamp(pos[0] / width, 0, 1)),
        y: round(clamp(pos[1] / height, 0, 1)),
        fontSize: Math.max(8, Math.round(Number(s.s ?? 48))),
        color: rgbToHex(fc[0] ?? 1, fc[1] ?? 1, fc[2] ?? 1),
      });
    } else {
      skipped.push(`layer ${name} (type ${String(ty)})`);
    }
  }
  return { width, height, fps, duration, shapes, texts, skipped };
}

/* ------------------------------------------------------------------ SVG import */

type SvgContext = { vbX: number; vbY: number; vbW: number; vbH: number };

function svgAttr(tag: string, name: string): string | undefined {
  const match = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`).exec(tag);
  return match === null ? undefined : (match[2] ?? match[3]);
}

function svgNum(tag: string, name: string, fallback = 0): number {
  const raw = svgAttr(tag, name);
  if (raw === undefined) return fallback;
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) ? value : fallback;
}

function svgStyle(tag: string): { fill: string | null; fillOpacity: number; stroke: string | null; strokeOpacity: number; strokeWidth: number } {
  const styleAttr = svgAttr(tag, 'style') ?? '';
  const styleMap = new Map<string, string>();
  for (const part of styleAttr.split(';')) {
    const [key, value] = part.split(':');
    if (key !== undefined && value !== undefined) styleMap.set(key.trim(), value.trim());
  }
  const pick = (name: string) => styleMap.get(name) ?? svgAttr(tag, name);
  const fillRaw = pick('fill');
  const strokeRaw = pick('stroke');
  const fill = fillRaw === undefined ? '#000000' : cssColor(fillRaw);
  const stroke = strokeRaw === undefined ? null : cssColor(strokeRaw);
  const opacity = Number.parseFloat(pick('opacity') ?? '1');
  const fillOpacity = Number.parseFloat(pick('fill-opacity') ?? '1') * (Number.isFinite(opacity) ? opacity : 1);
  const strokeOpacity = Number.parseFloat(pick('stroke-opacity') ?? '1') * (Number.isFinite(opacity) ? opacity : 1);
  const strokeWidth = Number.parseFloat(pick('stroke-width') ?? '1');
  return {
    fill,
    fillOpacity: Number.isFinite(fillOpacity) ? clamp(fillOpacity, 0, 1) : 1,
    stroke,
    strokeOpacity: Number.isFinite(strokeOpacity) ? clamp(strokeOpacity, 0, 1) : 1,
    strokeWidth: Number.isFinite(strokeWidth) ? strokeWidth : 1,
  };
}

function svgPoint(x: number, y: number, ctx: SvgContext): ShapePoint {
  return { x: round(clamp((x - ctx.vbX) / ctx.vbW, -1, 2)), y: round(clamp((y - ctx.vbY) / ctx.vbH, -1, 2)) };
}

function svgShapeBase(tag: string, ctx: SvgContext): Pick<ShapeItem, 'fill' | 'stroke' | 'roundness' | 'closed' | 'operators' | 'keys'> {
  const style = svgStyle(tag);
  return {
    roundness: 0,
    closed: true,
    fill: { enabled: style.fill !== null, color: style.fill ?? '#FFFFFF', opacity: round(style.fillOpacity), gradient: null },
    stroke: {
      enabled: style.stroke !== null,
      color: style.stroke ?? '#FFFFFF',
      width: round(clamp(style.strokeWidth / Math.min(ctx.vbW, ctx.vbH), 0.0005, 0.5)),
      opacity: round(style.strokeOpacity),
      cap: 'round',
    },
    operators: [],
    keys: [],
  };
}

/** Parse an SVG path `d` attribute into our path nodes (first subpath, cubic segments). */
export function parseSvgPath(d: string, ctx: SvgContext): { nodes: ShapeNode[]; closed: boolean } | null {
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) ?? [];
  let index = 0;
  let command = '';
  let cx = 0;
  let cy = 0;
  let startX = 0;
  let startY = 0;
  let lastControl: [number, number] | null = null;
  let lastCommand = '';
  const nodes: ShapeNode[] = [];
  let closed = false;
  const pushNode = (x: number, y: number) => {
    if (nodes.length >= SHAPE_MAX_NODES) return;
    nodes.push({ ...svgPoint(x, y, ctx) });
  };
  const num = (): number => Number.parseFloat(tokens[index++] ?? '0');
  const isCommand = (token: string | undefined) => token !== undefined && /^[a-zA-Z]$/.test(token);
  while (index < tokens.length) {
    if (isCommand(tokens[index])) {
      command = tokens[index]!;
      index += 1;
    } else if (command === '') {
      break;
    }
    const relative = command === command.toLowerCase();
    const upper = command.toUpperCase();
    if (upper === 'Z') {
      closed = true;
      cx = startX;
      cy = startY;
      lastControl = null;
      lastCommand = 'Z';
      continue;
    }
    if (upper === 'M') {
      const x = num() + (relative ? cx : 0);
      const y = num() + (relative ? cy : 0);
      if (nodes.length > 0) break;
      cx = x;
      cy = y;
      startX = x;
      startY = y;
      pushNode(x, y);
      command = relative ? 'l' : 'L';
      lastControl = null;
      lastCommand = 'M';
      continue;
    }
    if (upper === 'L') {
      const x = num() + (relative ? cx : 0);
      const y = num() + (relative ? cy : 0);
      cx = x;
      cy = y;
      pushNode(x, y);
      lastControl = null;
      lastCommand = 'L';
      continue;
    }
    if (upper === 'H') {
      const x = num() + (relative ? cx : 0);
      cx = x;
      pushNode(cx, cy);
      lastControl = null;
      lastCommand = 'H';
      continue;
    }
    if (upper === 'V') {
      const y = num() + (relative ? cy : 0);
      cy = y;
      pushNode(cx, cy);
      lastControl = null;
      lastCommand = 'V';
      continue;
    }
    if (upper === 'C' || upper === 'S') {
      let c1x: number;
      let c1y: number;
      if (upper === 'C') {
        c1x = num() + (relative ? cx : 0);
        c1y = num() + (relative ? cy : 0);
      } else if (lastControl !== null && (lastCommand === 'C' || lastCommand === 'S')) {
        c1x = 2 * cx - lastControl[0];
        c1y = 2 * cy - lastControl[1];
      } else {
        c1x = cx;
        c1y = cy;
      }
      const c2x = num() + (relative ? cx : 0);
      const c2y = num() + (relative ? cy : 0);
      const x = num() + (relative ? cx : 0);
      const y = num() + (relative ? cy : 0);
      const prev = nodes[nodes.length - 1];
      if (prev !== undefined) {
        const out = svgPoint(c1x, c1y, ctx);
        prev.out = { x: round(out.x - prev.x), y: round(out.y - prev.y) };
      }
      pushNode(x, y);
      const node = nodes[nodes.length - 1];
      if (node !== undefined) {
        const inn = svgPoint(c2x, c2y, ctx);
        node.in = { x: round(inn.x - node.x), y: round(inn.y - node.y) };
      }
      lastControl = [c2x, c2y];
      cx = x;
      cy = y;
      lastCommand = upper;
      continue;
    }
    if (upper === 'Q' || upper === 'T') {
      let qx: number;
      let qy: number;
      if (upper === 'Q') {
        qx = num() + (relative ? cx : 0);
        qy = num() + (relative ? cy : 0);
      } else if (lastControl !== null && (lastCommand === 'Q' || lastCommand === 'T')) {
        qx = 2 * cx - lastControl[0];
        qy = 2 * cy - lastControl[1];
      } else {
        qx = cx;
        qy = cy;
      }
      const x = num() + (relative ? cx : 0);
      const y = num() + (relative ? cy : 0);
      const c1x = cx + (2 / 3) * (qx - cx);
      const c1y = cy + (2 / 3) * (qy - cy);
      const c2x = x + (2 / 3) * (qx - x);
      const c2y = y + (2 / 3) * (qy - y);
      const prev = nodes[nodes.length - 1];
      if (prev !== undefined) {
        const out = svgPoint(c1x, c1y, ctx);
        prev.out = { x: round(out.x - prev.x), y: round(out.y - prev.y) };
      }
      pushNode(x, y);
      const node = nodes[nodes.length - 1];
      if (node !== undefined) {
        const inn = svgPoint(c2x, c2y, ctx);
        node.in = { x: round(inn.x - node.x), y: round(inn.y - node.y) };
      }
      lastControl = [qx, qy];
      cx = x;
      cy = y;
      lastCommand = upper;
      continue;
    }
    index += 1;
  }
  if (nodes.length < 2) return null;
  return { nodes, closed };
}

/**
 * Convert the shapes of an SVG document (rect, circle, ellipse, polygon, polyline, path) into
 * Xuemint shape items in canvas fractions of the viewBox. Text, images, gradients and nested
 * transforms are not converted.
 */
export function importSvg(svg: string): { shapes: ShapeItem[]; width: number; height: number; viewBox: [number, number, number, number] } {
  const viewBoxRaw = /viewBox\s*=\s*["']([^"']+)["']/.exec(svg)?.[1];
  const svgTag = /<svg\b[^>]*>/i.exec(svg)?.[0] ?? '';
  const width = svgNum(svgTag, 'width', 0) || 512;
  const height = svgNum(svgTag, 'height', 0) || 512;
  let vb: [number, number, number, number] = [0, 0, width, height];
  if (viewBoxRaw !== undefined) {
    const parts = viewBoxRaw.trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts.every((n) => Number.isFinite(n)) && parts[2]! > 0 && parts[3]! > 0) {
      vb = [parts[0]!, parts[1]!, parts[2]!, parts[3]!];
    }
  }
  const ctx: SvgContext = { vbX: vb[0], vbY: vb[1], vbW: vb[2], vbH: vb[3] };
  const shapes: ShapeItem[] = [];
  const tags = svg.match(/<(rect|circle|ellipse|polygon|polyline|path)\b[^>]*>/gi) ?? [];
  for (const tag of tags) {
    if (shapes.length >= SHAPE_MAX_ITEMS) break;
    const name = /^<(\w+)/.exec(tag)?.[1]?.toLowerCase() ?? '';
    const base = svgShapeBase(tag, ctx);
    if (name === 'rect') {
      const x = svgNum(tag, 'x');
      const y = svgNum(tag, 'y');
      const w = svgNum(tag, 'width');
      const h = svgNum(tag, 'height');
      if (w <= 0 || h <= 0) continue;
      const rx = Math.min(svgNum(tag, 'rx', 0), svgNum(tag, 'ry', svgNum(tag, 'rx', 0)));
      const center = svgPoint(x + w / 2, y + h / 2, ctx);
      shapes.push({
        ...base,
        kind: 'rect',
        center,
        size: { w: round(clamp(w / ctx.vbW, 0.001, 4)), h: round(clamp(h / ctx.vbH, 0.001, 4)) },
        roundness: round(clamp(rx / Math.max(1, Math.min(w, h)), 0, 0.5)),
      });
    } else if (name === 'circle' || name === 'ellipse') {
      const cx = svgNum(tag, 'cx');
      const cy = svgNum(tag, 'cy');
      const rx = name === 'circle' ? svgNum(tag, 'r') : svgNum(tag, 'rx');
      const ry = name === 'circle' ? svgNum(tag, 'r') : svgNum(tag, 'ry');
      if (rx <= 0 || ry <= 0) continue;
      shapes.push({
        ...base,
        kind: 'ellipse',
        center: svgPoint(cx, cy, ctx),
        size: { w: round(clamp((2 * rx) / ctx.vbW, 0.001, 4)), h: round(clamp((2 * ry) / ctx.vbH, 0.001, 4)) },
      });
    } else if (name === 'polygon' || name === 'polyline') {
      const raw = svgAttr(tag, 'points') ?? '';
      const nums = raw.trim().split(/[\s,]+/).map(Number).filter((n) => Number.isFinite(n));
      const points: ShapePoint[] = [];
      for (let i = 0; i + 1 < nums.length && points.length < SHAPE_MAX_NODES; i += 2) {
        points.push(svgPoint(nums[i]!, nums[i + 1]!, ctx));
      }
      if (points.length < 3) continue;
      shapes.push({ ...base, kind: 'polygon', points, closed: name === 'polygon' });
    } else if (name === 'path') {
      const d = svgAttr(tag, 'd') ?? '';
      const parsed = parseSvgPath(d, ctx);
      if (parsed === null) continue;
      shapes.push({ ...base, kind: 'path', nodes: parsed.nodes, closed: parsed.closed });
    }
  }
  return { shapes, width: vb[2], height: vb[3], viewBox: vb };
}

/* ------------------------------------------------------------------ timeline export */

function xmlEscape(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** HH:MM:SS:FF timecode for a time in seconds at a frame rate. */
export function timecode(seconds: number, fps: number): string {
  const totalFrames = Math.max(0, Math.round(seconds * fps));
  const frames = totalFrames % Math.round(fps);
  const totalSeconds = Math.floor(totalFrames / Math.round(fps));
  const secs = totalSeconds % 60;
  const mins = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(hours)}:${pad(mins)}:${pad(secs)}:${pad(frames)}`;
}

function projectDuration(project: Project): number {
  let end = 0;
  for (const track of project.tracks) for (const clip of track.clips) end = Math.max(end, clip.start + clip.duration);
  return end;
}

function assetPath(project: Project, assetId: string | null): string {
  if (assetId === null) return '';
  return project.assets.find((asset) => asset.id === assetId)?.path ?? '';
}

/** FCPXML 1.9 export of the root timeline (video clips in the spine, audio clips on lane -1). */
export function exportFcpxml(project: Project): string {
  const fps = project.fps;
  const frameDuration = `1/${Math.round(fps)}s`;
  const total = projectDuration(project);
  const lines: string[] = [];
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push('<!DOCTYPE fcpxml>');
  lines.push('<fcpxml version="1.9">');
  lines.push('  <resources>');
  lines.push(`    <format id="r1" name="FFVideoFormat${project.width}x${project.height}p${Math.round(fps)}" frameDuration="${frameDuration}" width="${project.width}" height="${project.height}"/>`);
  const assetIds = new Map<string, string>();
  let nextRef = 2;
  for (const asset of project.assets) {
    const ref = `r${nextRef++}`;
    assetIds.set(asset.id, ref);
    const duration = asset.duration ?? total;
    lines.push(
      `    <asset id="${ref}" name="${xmlEscape(asset.path.split('/').pop() ?? asset.id)}" src="file://${xmlEscape(asset.path)}" start="0s" duration="${round(duration, 3)}s" hasVideo="${asset.kind === 'audio' ? 0 : 1}" hasAudio="${asset.kind === 'audio' || asset.hasAudio === true ? 1 : 0}"/>`,
    );
  }
  lines.push('  </resources>');
  lines.push('  <library>');
  lines.push(`    <event name="${xmlEscape(project.name)}">`);
  lines.push(`      <project name="${xmlEscape(project.name)}">`);
  lines.push(`        <sequence format="r1" duration="${round(total, 3)}s" tcStart="0s" tcFormat="NDF">`);
  lines.push('          <spine>');
  const videoClips = project.tracks
    .filter((track) => track.kind === 'video')
    .flatMap((track) => track.clips)
    .sort((a, b) => a.start - b.start);
  let cursor = 0;
  for (const clip of videoClips) {
    if (clip.start > cursor + 1e-6) {
      lines.push(`            <gap offset="${round(cursor, 3)}s" duration="${round(clip.start - cursor, 3)}s"/>`);
    }
    const ref = clip.assetId === null ? null : assetIds.get(clip.assetId);
    const offset = round(clip.start, 3);
    if (ref === null) {
      lines.push(`            <gap offset="${offset}s" duration="${round(clip.duration, 3)}s"/>`);
    } else {
      lines.push(
        `            <asset-clip ref="${ref}" offset="${offset}s" name="${xmlEscape(clip.id)}" start="${round(clip.in, 3)}s" duration="${round(clip.duration, 3)}s"/>`,
      );
    }
    cursor = Math.max(cursor, clip.start + clip.duration);
  }
  for (const track of project.tracks.filter((entry) => entry.kind === 'audio')) {
    for (const clip of track.clips) {
      const ref = clip.assetId === null ? null : assetIds.get(clip.assetId);
      if (ref === null) continue;
      lines.push(
        `            <asset-clip ref="${ref}" lane="-1" offset="${round(clip.start, 3)}s" name="${xmlEscape(clip.id)}" start="${round(clip.in, 3)}s" duration="${round(clip.duration, 3)}s"/>`,
      );
    }
  }
  lines.push('          </spine>');
  lines.push('        </sequence>');
  lines.push('      </project>');
  lines.push('    </event>');
  lines.push('  </library>');
  lines.push('</fcpxml>');
  return `${lines.join('\n')}\n`;
}

/** OpenTimelineIO JSON export of the root timeline (one track per project track). */
export function exportOtio(project: Project): string {
  const fps = project.fps;
  const rational = (seconds: number) => ({ OTIO_SCHEMA: 'RationalTime.1', rate: fps, value: round(seconds * fps, 3) });
  const tracks = project.tracks.map((track) => ({
    OTIO_SCHEMA: 'Track.1',
    name: track.id,
    kind: track.kind === 'audio' ? 'Audio' : 'Video',
    metadata: { xuemint: { kind: track.kind } },
    source_range: null,
    children: track.clips.map((clip) => ({
      OTIO_SCHEMA: 'Clip.1',
      name: clip.id,
      source_range: {
        OTIO_SCHEMA: 'TimeRange.1',
        start_time: rational(clip.in),
        duration: rational(clip.duration),
      },
      media_reference:
        clip.assetId === null
          ? { OTIO_SCHEMA: 'MissingReference.1', metadata: {} }
          : {
              OTIO_SCHEMA: 'ExternalReference.1',
              target_url: assetPath(project, clip.assetId),
              available_range: null,
              metadata: {},
            },
      metadata: {
        xuemint: {
          start: clip.start,
          duration: clip.duration,
          in: clip.in,
          speed: clip.speed,
          volume: clip.volume,
        },
      },
    })),
  }));
  const timeline = {
    OTIO_SCHEMA: 'Timeline.1',
    name: project.name,
    global_start_time: rational(0),
    metadata: { xuemint: { width: project.width, height: project.height, fps } },
    tracks: {
      OTIO_SCHEMA: 'Stack.1',
      name: 'tracks',
      source_range: null,
      metadata: {},
      children: tracks,
    },
  };
  return `${JSON.stringify(timeline, null, 2)}\n`;
}

/** CMX3600 EDL export of the root timeline (video clips as events, audio as B-roll events). */
export function exportEdl(project: Project, options: { title?: string } = {}): string {
  const fps = project.fps;
  const lines: string[] = [];
  lines.push(`TITLE: ${options.title ?? project.name}`);
  lines.push('FCM: NON-DROP FRAME');
  lines.push('');
  let event = 1;
  const pad = (n: number) => String(n).padStart(3, '0');
  for (const track of project.tracks) {
    const kind = track.kind === 'audio' ? 'A' : 'V';
    for (const clip of track.clips) {
      const srcIn = timecode(clip.in, fps);
      const srcOut = timecode(clip.in + clip.duration * clip.speed, fps);
      const recIn = timecode(clip.start, fps);
      const recOut = timecode(clip.start + clip.duration, fps);
      lines.push(`${pad(event)}  AX       ${kind}     C        ${srcIn} ${srcOut} ${recIn} ${recOut}`);
      lines.push(`* FROM CLIP NAME: ${clip.id}${clip.assetId === null ? '' : ` (${assetPath(project, clip.assetId)})`}`);
      event += 1;
    }
  }
  return `${lines.join('\n')}\n`;
}
