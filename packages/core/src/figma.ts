import { SHAPE_MAX_ITEMS, SHAPE_MAX_NODES, type ShapeItem, type ShapeNode, type ShapePoint } from '@xuemint/schema';
import { parseSvgPath } from './interop.js';

/* ------------------------------------------------------------------ Figma import (BM4) */

export type FigmaRef = { fileKey: string; nodeId?: string };

export type FigmaFetch = (url: string, init?: { headers?: Record<string, string> }) => Promise<Response>;

export type FigmaErrorCode = 'NO_TOKEN' | 'BAD_TOKEN' | 'FORBIDDEN' | 'RATE_LIMITED' | 'NODE_NOT_FOUND' | 'HTTP_ERROR';

export class FigmaError extends Error {
  readonly code: FigmaErrorCode;
  readonly status: number | undefined;

  constructor(code: FigmaErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'FigmaError';
    this.code = code;
    this.status = status;
  }
}

const FIGMA_FILE_KEY = /\/(?:design|file|proto)\/([A-Za-z0-9]+)/;

function normalizeNodeId(raw: string): string {
  return raw.replaceAll('-', ':');
}

/**
 * Parse a Figma URL (`https://www.figma.com/design/<key>/...?node-id=1-2`), a `fileKey:nodeId`
 * pair or a bare file key into `{ fileKey, nodeId }`.
 */
export function parseFigmaRef(input: string): FigmaRef {
  const trimmed = input.trim();
  if (trimmed.length === 0) throw new FigmaError('HTTP_ERROR', 'The Figma reference is empty.');
  if (!trimmed.includes('/')) {
    const colon = trimmed.indexOf(':');
    if (colon === -1) return { fileKey: trimmed };
    const fileKey = trimmed.slice(0, colon);
    const node = trimmed.slice(colon + 1);
    if (fileKey.length === 0) throw new FigmaError('HTTP_ERROR', `Invalid Figma reference "${input}".`);
    return node.length > 0 ? { fileKey, nodeId: normalizeNodeId(node) } : { fileKey };
  }
  const keyMatch = FIGMA_FILE_KEY.exec(trimmed);
  const fileKey = keyMatch?.[1];
  if (fileKey === undefined) throw new FigmaError('HTTP_ERROR', `No Figma file key in "${input}".`);
  const query = trimmed.indexOf('?');
  if (query !== -1) {
    const raw = new URLSearchParams(trimmed.slice(query + 1)).get('node-id');
    if (raw !== null && raw.length > 0) return { fileKey, nodeId: normalizeNodeId(raw) };
  }
  return { fileKey };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

async function readErrorMessage(res: Response): Promise<string | null> {
  let text: string;
  try {
    text = await res.text();
  } catch {
    return null;
  }
  try {
    const body: unknown = JSON.parse(text);
    if (isRecord(body)) {
      if (typeof body.err === 'string') return body.err;
      if (typeof body.message === 'string') return body.message;
    }
  } catch {
    // non-JSON body
  }
  return text.trim() === '' ? null : text.trim();
}

function statusError(status: number, detail: string | null): FigmaError {
  const suffix = detail === null ? '' : `: ${detail}`;
  if (status === 401) return new FigmaError('BAD_TOKEN', `Figma rejected the access token${suffix}`, status);
  if (status === 403) return new FigmaError('FORBIDDEN', `Figma refused the request (check the file content read scope)${suffix}`, status);
  if (status === 404) return new FigmaError('NODE_NOT_FOUND', `Figma file or node not found${suffix}`, status);
  if (status === 429) return new FigmaError('RATE_LIMITED', `Figma rate limit reached${suffix}`, status);
  return new FigmaError('HTTP_ERROR', `Figma request failed with HTTP ${status}${suffix}`, status);
}

export type FetchFigmaOptions = { fetch?: FigmaFetch; baseUrl?: string };

/**
 * Fetch a Figma file (or one node of it) through the REST API. The token is sent in the
 * `X-Figma-Token` header; HTTP failures map to `FigmaError` codes.
 */
export async function fetchFigmaFile(ref: FigmaRef, token: string, options: FetchFigmaOptions = {}): Promise<unknown> {
  const trimmed = token.trim();
  if (trimmed === '') throw new FigmaError('NO_TOKEN', 'Figma import needs an access token (FIGMA_TOKEN or --token).');
  const doFetch = options.fetch ?? (globalThis.fetch as unknown as FigmaFetch);
  const base = (options.baseUrl ?? 'https://api.figma.com').replace(/\/$/, '');
  const query = ref.nodeId === undefined ? '' : `?ids=${encodeURIComponent(ref.nodeId)}`;
  const res = await doFetch(`${base}/v1/files/${encodeURIComponent(ref.fileKey)}${query}`, { headers: { 'X-Figma-Token': trimmed } });
  if (!res.ok) throw statusError(res.status, await readErrorMessage(res));
  return (await res.json()) as unknown;
}

/** Resolve the download URL of each image fill reference in a file. */
export async function fetchFigmaImageUrls(fileKey: string, token: string, options: FetchFigmaOptions = {}): Promise<Record<string, string>> {
  const trimmed = token.trim();
  if (trimmed === '') throw new FigmaError('NO_TOKEN', 'Figma import needs an access token (FIGMA_TOKEN or --token).');
  const doFetch = options.fetch ?? (globalThis.fetch as unknown as FigmaFetch);
  const base = (options.baseUrl ?? 'https://api.figma.com').replace(/\/$/, '');
  const res = await doFetch(`${base}/v1/files/${encodeURIComponent(fileKey)}/images`, { headers: { 'X-Figma-Token': trimmed } });
  if (!res.ok) throw statusError(res.status, await readErrorMessage(res));
  const body = (await res.json()) as unknown;
  const images = isRecord(body) && isRecord(body.meta) && isRecord(body.meta.images) ? body.meta.images : {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(images)) {
    if (typeof value === 'string' && value.length > 0) out[key] = value;
  }
  return out;
}

export type FigmaText = {
  name: string;
  value: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize: number;
  color: string;
  align: 'left' | 'center' | 'right';
  bold: boolean;
  italic: boolean;
  opacity: number;
};

export type FigmaImage = {
  nodeId: string;
  name: string;
  imageRef: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

export type FigmaImport = {
  width: number;
  height: number;
  shapes: ShapeItem[];
  texts: FigmaText[];
  images: FigmaImage[];
  skipped: string[];
};

type Box = { x: number; y: number; w: number; h: number };

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  return [parseInt(clean.slice(0, 2), 16) / 255, parseInt(clean.slice(2, 4), 16) / 255, parseInt(clean.slice(4, 6), 16) / 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  const to = (v: number) => clamp(Math.round(v * 255), 0, 255).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`.toUpperCase();
}

type Paint = { type: string; color?: { r?: number; g?: number; b?: number; a?: number }; opacity?: number; visible?: boolean; imageRef?: string; gradientStops?: Array<{ position?: number; color?: { r?: number; g?: number; b?: number; a?: number } }> };

function paints(node: Record<string, unknown>, key: 'fills' | 'strokes'): Paint[] {
  const raw = node[key];
  if (!Array.isArray(raw)) return [];
  return raw.filter((paint): paint is Paint => isRecord(paint) && paint.visible !== false);
}

function solidColor(paint: Paint): string | null {
  if (paint.type !== 'SOLID' || !isRecord(paint.color)) return null;
  const c = paint.color;
  if (typeof c.r !== 'number' || typeof c.g !== 'number' || typeof c.b !== 'number') return null;
  return rgbToHex(c.r, c.g, c.b);
}

function paintOpacity(paint: Paint): number {
  return typeof paint.opacity === 'number' ? clamp(paint.opacity, 0, 1) : 1;
}

function boxOf(node: Record<string, unknown>, parent: Box | null): Box | null {
  const b = node.absoluteBoundingBox;
  if (isRecord(b) && typeof b.x === 'number' && typeof b.y === 'number' && typeof b.width === 'number' && typeof b.height === 'number') {
    return { x: b.x, y: b.y, w: b.width, h: b.height };
  }
  const size = node.size;
  if (isRecord(size) && typeof size.x === 'number' && typeof size.y === 'number') {
    const t = node.relativeTransform;
    let tx = 0;
    let ty = 0;
    if (Array.isArray(t) && Array.isArray(t[0]) && Array.isArray(t[1])) {
      tx = typeof t[0][2] === 'number' ? (t[0][2] as number) : 0;
      ty = typeof t[1][2] === 'number' ? (t[1][2] as number) : 0;
    }
    return { x: (parent?.x ?? 0) + tx, y: (parent?.y ?? 0) + ty, w: size.x, h: size.y };
  }
  return null;
}

function rotationOf(node: Record<string, unknown>): number {
  return typeof node.rotation === 'number' && Number.isFinite(node.rotation) ? node.rotation : 0;
}

function baseShape(fill: ShapeItem['fill'], stroke: ShapeItem['stroke']): Pick<ShapeItem, 'fill' | 'stroke' | 'roundness' | 'closed' | 'operators' | 'keys'> {
  return { roundness: 0, closed: true, fill, stroke, operators: [], keys: [] };
}

function shapeFill(node: Record<string, unknown>, opacity: number): { fill: ShapeItem['fill']; imageRef: string | null } {
  const list = paints(node, 'fills');
  for (const paint of list) {
    if (paint.type === 'IMAGE' && typeof paint.imageRef === 'string') {
      return { fill: { enabled: false, color: '#FFFFFF', opacity: 0, gradient: null }, imageRef: paint.imageRef };
    }
    const solid = solidColor(paint);
    if (solid !== null) {
      return { fill: { enabled: true, color: solid, opacity: round(paintOpacity(paint) * opacity), gradient: null }, imageRef: null };
    }
    if ((paint.type === 'GRADIENT_LINEAR' || paint.type === 'GRADIENT_RADIAL') && Array.isArray(paint.gradientStops) && paint.gradientStops.length >= 2) {
      const stops = paint.gradientStops.filter((s): s is { position?: number; color?: { r?: number; g?: number; b?: number } } => isRecord(s) && isRecord(s.color));
      if (stops.length >= 2) {
        const first = stops[0]!.color!;
        const last = stops[stops.length - 1]!.color!;
        const c1 = rgbToHex(first.r ?? 0, first.g ?? 0, first.b ?? 0);
        const c2 = rgbToHex(last.r ?? 0, last.g ?? 0, last.b ?? 0);
        return {
          fill: {
            enabled: true,
            color: c1,
            opacity: round(paintOpacity(paint) * opacity),
            gradient: { type: paint.type === 'GRADIENT_RADIAL' ? 'radial' : 'linear', from: { x: 0, y: 0 }, to: { x: 1, y: 0 }, color2: c2 },
          },
          imageRef: null,
        };
      }
    }
  }
  return { fill: { enabled: false, color: '#FFFFFF', opacity: 0, gradient: null }, imageRef: null };
}

function shapeStroke(node: Record<string, unknown>, opacity: number, canvasMin: number): ShapeItem['stroke'] {
  const list = paints(node, 'strokes');
  for (const paint of list) {
    const solid = solidColor(paint);
    if (solid === null) continue;
    const weight = typeof node.strokeWeight === 'number' && node.strokeWeight > 0 ? node.strokeWeight : 1;
    return {
      enabled: true,
      color: solid,
      width: round(clamp(weight / Math.max(1, canvasMin), 0.0005, 0.5)),
      opacity: round(paintOpacity(paint) * opacity),
      cap: 'round',
    };
  }
  return { enabled: false, color: '#FFFFFF', width: 0.01, opacity: 1, cap: 'round' };
}

function rotatedRectPath(box: Box, rotationDeg: number, canvasW: number, canvasH: number): ShapeNode[] {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const rad = (-rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const corners: Array<[number, number]> = [
    [-box.w / 2, -box.h / 2],
    [box.w / 2, -box.h / 2],
    [box.w / 2, box.h / 2],
    [-box.w / 2, box.h / 2],
  ];
  return corners.map(([dx, dy]) => ({
    x: round(clamp((cx + dx * cos - dy * sin) / canvasW, -1, 2)),
    y: round(clamp((cy + dx * sin + dy * cos) / canvasH, -1, 2)),
  }));
}

function polygonPoints(box: Box, count: number, innerRatio: number, canvasW: number, canvasH: number): ShapePoint[] {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const rx = box.w / 2;
  const ry = box.h / 2;
  const total = innerRatio > 0 ? count * 2 : count;
  const points: ShapePoint[] = [];
  for (let i = 0; i < total && points.length < SHAPE_MAX_NODES; i += 1) {
    const angle = (Math.PI * 2 * i) / total - Math.PI / 2;
    const radius = innerRatio > 0 && i % 2 === 1 ? innerRatio : 1;
    points.push({
      x: round(clamp((cx + Math.cos(angle) * rx * radius) / canvasW, -1, 2)),
      y: round(clamp((cy + Math.sin(angle) * ry * radius) / canvasH, -1, 2)),
    });
  }
  return points;
}

function findRoot(data: unknown, nodeId: string | undefined): Record<string, unknown> | null {
  if (!isRecord(data)) return null;
  if (isRecord(data.nodes)) {
    if (nodeId !== undefined && isRecord(data.nodes[nodeId]) && isRecord(data.nodes[nodeId].document)) {
      return data.nodes[nodeId].document as Record<string, unknown>;
    }
    for (const entry of Object.values(data.nodes)) {
      if (isRecord(entry) && isRecord(entry.document)) return entry.document;
    }
  }
  if (isRecord(data.document)) return data.document;
  if (typeof data.type === 'string') return data;
  return null;
}

/**
 * Convert a Figma file (or node) JSON document into editable Xuemint shapes, text drafts and
 * image references. Frames, components and groups are flattened with absolute positions; solid
 * and gradient fills, strokes, corner radius, rotation, polygons, stars, lines, vector paths,
 * text styles and image fills are mapped; other node types are reported in `skipped`.
 */
export function importFigma(data: unknown, options: { nodeId?: string; maxShapes?: number } = {}): FigmaImport {
  const root = findRoot(data, options.nodeId);
  if (root === null) throw new FigmaError('HTTP_ERROR', 'The Figma document has no document node.');
  const limit = Math.max(1, Math.min(SHAPE_MAX_ITEMS, options.maxShapes ?? SHAPE_MAX_ITEMS));
  let canvasNode: Record<string, unknown> = root;
  while (boxOf(canvasNode, null) === null && Array.isArray(canvasNode.children) && isRecord(canvasNode.children[0])) {
    canvasNode = canvasNode.children[0] as Record<string, unknown>;
  }
  const canvasBox = boxOf(canvasNode, null) ?? { x: 0, y: 0, w: 1920, h: 1080 };
  const canvasW = canvasBox.w > 0 ? canvasBox.w : 1920;
  const canvasH = canvasBox.h > 0 ? canvasBox.h : 1080;
  const originX = canvasBox.x;
  const originY = canvasBox.y;
  const canvasMin = Math.min(canvasW, canvasH);
  const shapes: ShapeItem[] = [];
  const texts: FigmaText[] = [];
  const images: FigmaImage[] = [];
  const skipped: string[] = [];

  const rel = (box: Box): Box => ({ x: box.x - originX, y: box.y - originY, w: box.w, h: box.h });

  const visit = (node: Record<string, unknown>, parent: Box | null, inheritedOpacity: number): void => {
    if (node.visible === false) return;
    const type = typeof node.type === 'string' ? node.type : '';
    const name = typeof node.name === 'string' ? node.name : type;
    const box = boxOf(node, parent);
    const opacity = clamp((typeof node.opacity === 'number' ? node.opacity : 1) * inheritedOpacity, 0, 1);
    const children = Array.isArray(node.children) ? node.children.filter(isRecord) : [];

    if (type === 'CANVAS' || type === 'DOCUMENT') {
      for (const child of children) visit(child, box, opacity);
      return;
    }
    if (type === 'GROUP' || type === 'SECTION') {
      for (const child of children) visit(child, box, opacity);
      return;
    }
    if (box === null || box.w <= 0 || box.h <= 0) {
      if (children.length === 0) skipped.push(`${type}:${name}`);
      for (const child of children) visit(child, box, opacity);
      return;
    }
    const local = rel(box);
    const stroke = shapeStroke(node, opacity, canvasMin);
    const { fill, imageRef } = shapeFill(node, opacity);
    const rotation = rotationOf(node);

    const emit = (shape: ShapeItem): void => {
      if (shapes.length >= limit) return;
      shapes.push(shape);
    };

    if (type === 'FRAME' || type === 'COMPONENT' || type === 'COMPONENT_SET' || type === 'INSTANCE') {
      if (fill.enabled || fill.gradient !== null) {
        emit({
          ...baseShape(fill, stroke),
          kind: 'rect',
          center: { x: round(clamp((local.x + local.w / 2) / canvasW, -1, 2)), y: round(clamp((local.y + local.h / 2) / canvasH, -1, 2)) },
          size: { w: round(clamp(local.w / canvasW, 0.001, 4)), h: round(clamp(local.h / canvasH, 0.001, 4)) },
          roundness: round(clamp((typeof node.cornerRadius === 'number' ? node.cornerRadius : 0) / Math.max(1, Math.min(local.w, local.h)), 0, 0.5)),
        });
      }
      for (const child of children) visit(child, box, opacity);
      return;
    }
    if (type === 'RECTANGLE') {
      if (imageRef !== null) {
        images.push({ nodeId: typeof node.id === 'string' ? node.id : name, name, imageRef, x: round(local.x / canvasW), y: round(local.y / canvasH), width: round(local.w / canvasW), height: round(local.h / canvasH) });
        return;
      }
      if (!fill.enabled && !stroke.enabled) return;
      if (rotation !== 0) {
        emit({ ...baseShape(fill, stroke), kind: 'path', nodes: rotatedRectPath(local, rotation, canvasW, canvasH), closed: true });
        return;
      }
      const radius = typeof node.cornerRadius === 'number' ? node.cornerRadius : 0;
      emit({
        ...baseShape(fill, stroke),
        kind: 'rect',
        center: { x: round(clamp((local.x + local.w / 2) / canvasW, -1, 2)), y: round(clamp((local.y + local.h / 2) / canvasH, -1, 2)) },
        size: { w: round(clamp(local.w / canvasW, 0.001, 4)), h: round(clamp(local.h / canvasH, 0.001, 4)) },
        roundness: round(clamp(radius / Math.max(1, Math.min(local.w, local.h)), 0, 0.5)),
      });
      return;
    }
    if (type === 'ELLIPSE') {
      if (!fill.enabled && !stroke.enabled) return;
      emit({
        ...baseShape(fill, stroke),
        kind: 'ellipse',
        center: { x: round(clamp((local.x + local.w / 2) / canvasW, -1, 2)), y: round(clamp((local.y + local.h / 2) / canvasH, -1, 2)) },
        size: { w: round(clamp(local.w / canvasW, 0.001, 4)), h: round(clamp(local.h / canvasH, 0.001, 4)) },
      });
      return;
    }
    if (type === 'REGULAR_POLYGON' || type === 'POLYGON' || type === 'STAR') {
      const count = typeof node.pointCount === 'number' && node.pointCount >= 3 ? Math.min(32, Math.round(node.pointCount)) : 3;
      const inner = type === 'STAR' ? (typeof node.starInnerRadius === 'number' ? clamp(node.starInnerRadius, 0.05, 0.95) : 0.382) : 0;
      const points = polygonPoints(local, count, inner, canvasW, canvasH);
      if (points.length < 3) return;
      emit({ ...baseShape(fill, stroke), kind: 'polygon', points, closed: true });
      return;
    }
    if (type === 'LINE') {
      const nodes: ShapeNode[] = [
        { x: round(clamp(local.x / canvasW, -1, 2)), y: round(clamp((local.y + local.h / 2) / canvasH, -1, 2)) },
        { x: round(clamp((local.x + local.w) / canvasW, -1, 2)), y: round(clamp((local.y + local.h / 2) / canvasH, -1, 2)) },
      ];
      emit({ ...baseShape({ enabled: false, color: '#FFFFFF', opacity: 0, gradient: null }, stroke.enabled ? stroke : { enabled: true, color: '#000000', width: 0.005, opacity: 1, cap: 'round' }), kind: 'path', nodes, closed: false });
      return;
    }
    if (type === 'VECTOR' || type === 'BOOLEAN_OPERATION') {
      const paths = Array.isArray(node.vectorPaths) ? node.vectorPaths.filter(isRecord) : [];
      let emitted = false;
      for (const path of paths) {
        if (typeof path.data !== 'string' || path.data.trim() === '') continue;
        const ctx = { vbX: -local.x, vbY: -local.y, vbW: canvasW, vbH: canvasH };
        const parsed = parseSvgPath(path.data, ctx);
        if (parsed === null) continue;
        emit({ ...baseShape(fill, stroke), kind: 'path', nodes: parsed.nodes, closed: parsed.closed });
        emitted = true;
      }
      if (!emitted) skipped.push(`${type}:${name}`);
      return;
    }
    if (type === 'TEXT') {
      const style = isRecord(node.style) ? node.style : {};
      const value = typeof node.characters === 'string' ? node.characters : '';
      if (value.trim() === '') return;
      const fillList = paints(node, 'fills');
      let color = '#FFFFFF';
      for (const paint of fillList) {
        const solid = solidColor(paint);
        if (solid !== null) {
          color = solid;
          break;
        }
      }
      const fontSize = typeof style.fontSize === 'number' && style.fontSize > 0 ? style.fontSize : 24;
      const alignRaw = typeof style.textAlignHorizontal === 'string' ? style.textAlignHorizontal.toUpperCase() : 'LEFT';
      const align: FigmaText['align'] = alignRaw === 'CENTER' ? 'center' : alignRaw === 'RIGHT' ? 'right' : 'left';
      const anchorX = align === 'left' ? local.x : align === 'right' ? local.x + local.w : local.x + local.w / 2;
      texts.push({
        name,
        value,
        x: round(clamp(anchorX / canvasW, 0, 1)),
        y: round(clamp((local.y + local.h / 2) / canvasH, 0, 1)),
        width: round(local.w / canvasW),
        height: round(local.h / canvasH),
        fontSize: round(fontSize),
        color,
        align,
        bold: typeof style.fontWeight === 'number' ? style.fontWeight >= 600 : false,
        italic: typeof style.italic === 'boolean' ? style.italic : false,
        opacity: round(opacity),
      });
      return;
    }
    skipped.push(`${type}:${name}`);
    for (const child of children) visit(child, box, opacity);
  };

  visit(root, null, 1);
  return { width: canvasW, height: canvasH, shapes, texts, images, skipped };
}

/** Convert a Figma hex colour to our `#RRGGBB` form (exported for callers mapping tokens). */
export function figmaHex(r: number, g: number, b: number): string {
  return rgbToHex(r, g, b);
}

/** Parse a `#RRGGBB` colour into 0..1 channels (exported for callers mapping tokens). */
export function figmaRgb(hex: string): [number, number, number] {
  return hexToRgb(hex);
}
