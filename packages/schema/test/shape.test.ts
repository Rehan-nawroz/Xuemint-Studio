import { describe, expect, it } from 'vitest';
import {
  SHAPE_MAX_ITEMS,
  SHAPE_MAX_OPERATORS,
  ShapeItemSchema,
  ShapeLayerSchema,
  parseProject,
  rasterizeShapeLayer,
  shapeItemCopies,
  shapeItemNodesAt,
  shapeItemProblem,
  shapeLayerGroups,
  shapeLayerIsStatic,
  type ShapeItem,
  type ShapeLayer,
} from '../src/index.js';

const rect = (overrides: Record<string, unknown> = {}): ShapeItem =>
  ShapeItemSchema.parse({ kind: 'rect', center: { x: 0.5, y: 0.5 }, size: { w: 0.5, h: 0.5 }, fill: { color: '#FF0000' }, ...overrides });

const layer = (shapes: ShapeItem[]): ShapeLayer => ShapeLayerSchema.parse({ shapes });

function pixel(raster: ReturnType<typeof rasterizeShapeLayer>, x: number, y: number): number[] {
  const i = (y * raster.width + x) * 4;
  return [raster.data[i]!, raster.data[i + 1]!, raster.data[i + 2]!, raster.data[i + 3]!];
}

const base = {
  schemaVersion: 4,
  id: 'prj_shape',
  name: 'Shape',
  width: 320,
  height: 180,
  fps: 30,
  background: '#000000',
  revision: 0,
  updatedAt: '2026-01-01T00:00:00.000Z',
  assets: [],
};

describe('shape layer schema', () => {
  it('defaults fill, stroke, operators and keys on each shape kind', () => {
    const r = rect();
    expect(r.fill).toEqual({ enabled: true, color: '#ff0000', opacity: 1, gradient: null });
    expect(r.stroke).toEqual({ enabled: false, color: '#ffffff', width: 0.01, opacity: 1, cap: 'round' });
    expect(r.roundness).toBe(0);
    expect(r.closed).toBe(true);
    expect(r.operators).toEqual([]);
    expect(r.keys).toEqual([]);
    const ellipse = ShapeItemSchema.parse({ kind: 'ellipse', center: { x: 0.5, y: 0.5 }, size: { w: 0.4, h: 0.4 } });
    expect(ellipse.kind).toBe('ellipse');
    const polygon = ShapeItemSchema.parse({ kind: 'polygon', points: [{ x: 0.2, y: 0.2 }, { x: 0.8, y: 0.2 }, { x: 0.5, y: 0.8 }] });
    expect(polygon.points).toHaveLength(3);
    const path = ShapeItemSchema.parse({ kind: 'path', nodes: [{ x: 0.1, y: 0.5, out: { x: 0.2, y: -0.2 } }, { x: 0.9, y: 0.5 }] });
    expect(path.nodes[0]!.out).toEqual({ x: 0.2, y: -0.2 });
  });

  it('refuses mismatched geometry, bad keys and oversized layers', () => {
    expect(() => ShapeItemSchema.parse({ kind: 'rect' })).toThrow(/needs center/);
    expect(() => ShapeItemSchema.parse({ kind: 'rect', center: { x: 0.5, y: 0.5 } })).toThrow(/needs size/);
    expect(() => ShapeItemSchema.parse({ kind: 'ellipse', center: { x: 0.5, y: 0.5 }, size: { w: 0.4, h: 0.4 }, roundness: 0.2 })).toThrow(/roundness is for rect/);
    expect(() => ShapeItemSchema.parse({ kind: 'polygon', nodes: [{ x: 0, y: 0 }, { x: 1, y: 1 }] })).toThrow(/needs points/);
    expect(() => ShapeItemSchema.parse({ kind: 'path', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }] })).toThrow(/needs nodes/);
    expect(() => ShapeItemSchema.parse({ kind: 'rect', center: { x: 0.5, y: 0.5 }, size: { w: 0.4, h: 0.4 }, keys: [{ at: 0, nodes: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }] })).toThrow(/path keys are for polygon and path/);
    expect(() => ShapeItemSchema.parse({ kind: 'path', nodes: [{ x: 0, y: 0 }, { x: 1, y: 0 }], keys: [{ at: 0, nodes: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }] }] })).toThrow(/must match the path's 2 node/);
    expect(() => ShapeItemSchema.parse({ kind: 'path', nodes: [{ x: 0, y: 0 }, { x: 1, y: 0 }], keys: [{ at: 1, nodes: [{ x: 0, y: 0 }, { x: 1, y: 0 }] }, { at: 1, nodes: [{ x: 0, y: 0 }, { x: 1, y: 0 }] }] })).toThrow(/strictly ascending/);
    expect(() => ShapeLayerSchema.parse({ shapes: [] })).toThrow(/at least 1/);
    expect(() => ShapeLayerSchema.parse({ shapes: Array.from({ length: SHAPE_MAX_ITEMS + 1 }, () => rect()) })).toThrow(/at most 16/);
    expect(() => ShapeItemSchema.parse({ kind: 'rect', center: { x: 0.5, y: 0.5 }, size: { w: 0.4, h: 0.4 }, operators: Array.from({ length: SHAPE_MAX_OPERATORS + 1 }, () => ({ kind: 'round' })) })).toThrow();
    expect(() => ShapeItemSchema.parse({ kind: 'rect', center: { x: 0.5, y: 0.5 }, size: { w: 0.4, h: 0.4 }, fill: { color: 'red' } })).toThrow();
    expect(() => ShapeItemSchema.parse({ kind: 'rect', center: { x: 0.5, y: 0.5 }, size: { w: 0.4, h: 0.4 }, stroke: { width: 2 } })).toThrow();
    expect(shapeItemProblem(rect(), 1)).toBeNull();
    expect(shapeItemProblem(ShapeItemSchema.parse({ kind: 'path', nodes: [{ x: 0, y: 0 }, { x: 1, y: 0 }], keys: [{ at: 2, nodes: [{ x: 0, y: 0 }, { x: 1, y: 0 }] }] }), 1)).toMatch(/past the clip's end/);
  });

  it('accepts a shape clip on a video track and refuses invalid clip combinations', () => {
    const shapeClip = (extra: Record<string, unknown> = {}) => ({
      id: 'clp_shape',
      start: 0,
      duration: 2,
      shape: { shapes: [{ kind: 'rect', center: { x: 0.5, y: 0.5 }, size: { w: 0.5, h: 0.5 } }] },
      ...extra,
    });
    const project = parseProject({ ...base, tracks: [{ id: 'trk_v', kind: 'video', clips: [shapeClip()] }] });
    expect(project.tracks[0]!.clips[0]!.shape?.shapes).toHaveLength(1);
    expect(() => parseProject({ ...base, tracks: [{ id: 'trk_v', kind: 'video', clips: [shapeClip({ assetId: 'ast_a' })] }] })).toThrow(/no media asset/);
    expect(() => parseProject({ ...base, tracks: [{ id: 'trk_v', kind: 'video', clips: [shapeClip({ text: { value: 'Hi' } })] }] })).toThrow(/either a text layer or a shape layer/);
    expect(() => parseProject({ ...base, tracks: [{ id: 'trk_v', kind: 'video', clips: [shapeClip({ in: 1 })] }] })).toThrow(/in stays 0/);
    expect(() => parseProject({ ...base, tracks: [{ id: 'trk_v', kind: 'video', clips: [shapeClip({ speed: 2 })] }] })).toThrow(/speed stays 1/);
    expect(() => parseProject({ ...base, tracks: [{ id: 'trk_v', kind: 'video', clips: [shapeClip({ volume: 0.5 })] }] })).toThrow(/no sound/);
    expect(() => parseProject({ ...base, tracks: [{ id: 'trk_a', kind: 'audio', clips: [shapeClip()] }] })).toThrow(/only sit on a video track/);
    expect(() => parseProject({ ...base, tracks: [{ id: 'trk_v', kind: 'video', clips: [shapeClip({ shape: { shapes: [{ kind: 'path', nodes: [{ x: 0, y: 0 }, { x: 1, y: 0 }], keys: [{ at: 3, nodes: [{ x: 0, y: 0 }, { x: 1, y: 0 }] }] }] } })] }] })).toThrow(/past the clip's end/);
  });
});

describe('shape geometry and operators', () => {
  it('samples rect, ellipse, polygon and bezier path geometry', () => {
    const r = shapeItemCopies(rect(), 0, 16 / 9);
    expect(r.copies).toHaveLength(1);
    expect(r.copies[0]!.subpaths[0]!.points).toHaveLength(4);
    expect(r.copies[0]!.subpaths[0]!.closed).toBe(true);
    const e = shapeItemCopies(ShapeItemSchema.parse({ kind: 'ellipse', center: { x: 0.5, y: 0.5 }, size: { w: 0.4, h: 0.4 } }), 0, 1);
    expect(e.copies[0]!.subpaths[0]!.points).toHaveLength(48);
    const p = shapeItemCopies(ShapeItemSchema.parse({ kind: 'polygon', points: [{ x: 0.2, y: 0.2 }, { x: 0.8, y: 0.2 }, { x: 0.5, y: 0.8 }] }), 0, 1);
    expect(p.copies[0]!.subpaths[0]!.points).toHaveLength(3);
    const straight = shapeItemCopies(ShapeItemSchema.parse({ kind: 'path', nodes: [{ x: 0.1, y: 0.5 }, { x: 0.9, y: 0.5 }], closed: false }), 0, 1);
    expect(straight.copies[0]!.subpaths[0]!.points).toHaveLength(2);
    const curved = shapeItemCopies(ShapeItemSchema.parse({ kind: 'path', nodes: [{ x: 0.1, y: 0.5, out: { x: 0.2, y: -0.4 } }, { x: 0.9, y: 0.5, in: { x: -0.2, y: -0.4 } }], closed: false }), 0, 1);
    const pts = curved.copies[0]!.subpaths[0]!.points;
    expect(pts).toHaveLength(13);
    expect(pts[6]!.y).toBeLessThan(0.4);
  });

  it('interpolates path keys with ease and hold', () => {
    const item = ShapeItemSchema.parse({
      kind: 'path',
      nodes: [{ x: 0.1, y: 0.5 }, { x: 0.9, y: 0.5 }],
      closed: false,
      keys: [
        { at: 0, nodes: [{ x: 0.1, y: 0.5 }, { x: 0.9, y: 0.5 }] },
        { at: 1, nodes: [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.1 }], ease: 'ease-in' },
        { at: 2, nodes: [{ x: 0.1, y: 0.9 }, { x: 0.9, y: 0.9 }], ease: 'hold' },
      ],
    });
    expect(shapeItemNodesAt(item, 0)[0]!.y).toBeCloseTo(0.5, 6);
    expect(shapeItemNodesAt(item, 0.5)[0]!.y).toBeCloseTo(0.4, 6);
    expect(shapeItemNodesAt(item, 1)[0]!.y).toBeCloseTo(0.1, 6);
    expect(shapeItemNodesAt(item, 1.5)[0]!.y).toBeCloseTo(0.1, 6);
    expect(shapeItemNodesAt(item, 2)[0]!.y).toBeCloseTo(0.9, 6);
    expect(shapeItemNodesAt(item, 5)[0]!.y).toBeCloseTo(0.9, 6);
  });

  it('trims paths by length with offset and wrap', () => {
    const line = ShapeItemSchema.parse({
      kind: 'path',
      nodes: [{ x: 0.1, y: 0.5 }, { x: 0.9, y: 0.5 }],
      closed: false,
      operators: [{ kind: 'trim', start: 0, end: 50, offset: 0 }],
    });
    const half = shapeItemCopies(line, 0, 1).copies[0]!.subpaths[0]!;
    expect(half.points[0]!.x).toBeCloseTo(0.1, 6);
    expect(half.points[half.points.length - 1]!.x).toBeCloseTo(0.5, 6);
    const shifted = ShapeItemSchema.parse({ ...line, operators: [{ kind: 'trim', start: 0, end: 50, offset: 50 }] });
    const second = shapeItemCopies(shifted, 0, 1).copies[0]!.subpaths[0]!;
    expect(second.points[0]!.x).toBeCloseTo(0.5, 6);
    expect(second.points[second.points.length - 1]!.x).toBeCloseTo(0.9, 6);
    const animated = ShapeItemSchema.parse({ ...line, operators: [{ kind: 'trim', start: 0, end: 0, keys: [{ at: 0, end: 0 }, { at: 1, end: 100 }] }] });
    expect(shapeItemCopies(animated, 0, 1).copies[0]!.subpaths).toHaveLength(0);
    expect(shapeItemCopies(animated, 0.5, 1).copies[0]!.subpaths[0]!.points.at(-1)!.x).toBeCloseTo(0.5, 6);
    expect(shapeItemCopies(animated, 1, 1).copies[0]!.subpaths[0]!.points.at(-1)!.x).toBeCloseTo(0.9, 6);
    const closed = ShapeItemSchema.parse({ kind: 'rect', center: { x: 0.5, y: 0.5 }, size: { w: 0.4, h: 0.4 }, operators: [{ kind: 'trim', start: 0, end: 100 }] });
    expect(shapeItemCopies(closed, 0, 1).copies[0]!.subpaths[0]!.closed).toBe(true);
    const wrapped = ShapeItemSchema.parse({ kind: 'rect', center: { x: 0.5, y: 0.5 }, size: { w: 0.4, h: 0.4 }, operators: [{ kind: 'trim', start: 0, end: 50, offset: 75 }] });
    expect(shapeItemCopies(wrapped, 0, 1).copies[0]!.subpaths).toHaveLength(2);
  });

  it('repeats, rounds, offsets and wiggles paths deterministically', () => {
    const repeated = ShapeItemSchema.parse({ kind: 'rect', center: { x: 0.2, y: 0.5 }, size: { w: 0.1, h: 0.1 }, operators: [{ kind: 'repeater', copies: 3, offsetX: 0.3, offsetY: 0, rotation: 0, scale: 1, opacity: 0.5 }] });
    const copies = shapeItemCopies(repeated, 0, 1).copies;
    expect(copies).toHaveLength(3);
    expect(copies[0]!.opacity).toBe(1);
    expect(copies[1]!.opacity).toBeCloseTo(0.5, 6);
    expect(copies[2]!.opacity).toBeCloseTo(0.25, 6);
    expect(copies[1]!.subpaths[0]!.points[0]!.x - copies[0]!.subpaths[0]!.points[0]!.x).toBeCloseTo(0.3, 6);
    const rounded = ShapeItemSchema.parse({ kind: 'polygon', points: [{ x: 0.2, y: 0.2 }, { x: 0.8, y: 0.2 }, { x: 0.5, y: 0.8 }], operators: [{ kind: 'round', radius: 0.05 }] });
    expect(shapeItemCopies(rounded, 0, 1).copies[0]!.subpaths[0]!.points.length).toBeGreaterThan(3);
    const offset = ShapeItemSchema.parse({ kind: 'rect', center: { x: 0.5, y: 0.5 }, size: { w: 0.4, h: 0.4 }, operators: [{ kind: 'offset', distance: 0.05 }] });
    const grown = shapeItemCopies(offset, 0, 1).copies[0]!.subpaths[0]!.points;
    const plain = shapeItemCopies(rect({ center: { x: 0.5, y: 0.5 }, size: { w: 0.4, h: 0.4 } }), 0, 1).copies[0]!.subpaths[0]!.points;
    expect(Math.abs(grown[0]!.x - plain[0]!.x)).toBeGreaterThan(0.02);
    const wiggled = ShapeItemSchema.parse({ kind: 'path', nodes: [{ x: 0.1, y: 0.5 }, { x: 0.9, y: 0.5 }], closed: false, operators: [{ kind: 'wiggle', frequency: 2, amplitude: 0.05, seed: 7 }] });
    const a = shapeItemCopies(wiggled, 0.25, 1).copies[0]!.subpaths[0]!.points;
    const b = shapeItemCopies(wiggled, 0.25, 1).copies[0]!.subpaths[0]!.points;
    const c = shapeItemCopies(wiggled, 0.75, 1).copies[0]!.subpaths[0]!.points;
    expect(a).toEqual(b);
    expect(a[0]!.y).not.toBeCloseTo(0.5, 4);
    expect(a[0]!.y).not.toBeCloseTo(c[0]!.y, 4);
    expect(shapeLayerIsStatic(layer([rect()]))).toBe(true);
    expect(shapeLayerIsStatic(layer([wiggled]))).toBe(false);
    expect(shapeLayerIsStatic(layer([ShapeItemSchema.parse({ kind: 'rect', center: { x: 0.5, y: 0.5 }, size: { w: 0.4, h: 0.4 }, operators: [{ kind: 'trim', keys: [{ at: 0, end: 50 }] }] })]))).toBe(false);
  });

  it('records the boolean merge mode on the group', () => {
    const groups = shapeLayerGroups(layer([rect(), rect({ operators: [{ kind: 'merge', mode: 'subtract' }] })]), 0, 1);
    expect(groups).toHaveLength(2);
    expect(groups[0]!.merge).toBeNull();
    expect(groups[1]!.merge).toBe('subtract');
  });
});

describe('shape rasteriser', () => {
  it('fills a rect and an ellipse with coverage and leaves the outside transparent', () => {
    const r = rasterizeShapeLayer(layer([rect({ center: { x: 0.5, y: 0.5 }, size: { w: 0.5, h: 0.5 }, fill: { color: '#FF0000' } })]), 0, 100, 100);
    expect(pixel(r, 50, 50)).toEqual([255, 0, 0, 255]);
    expect(pixel(r, 5, 5)).toEqual([0, 0, 0, 0]);
    expect(pixel(r, 26, 50)[3]).toBe(255);
    expect(pixel(r, 24, 50)[3]).toBe(0);
    const e = rasterizeShapeLayer(layer([ShapeItemSchema.parse({ kind: 'ellipse', center: { x: 0.5, y: 0.5 }, size: { w: 0.6, h: 0.6 }, fill: { color: '#0000FF' } })]), 0, 100, 100);
    expect(pixel(e, 50, 50)).toEqual([0, 0, 255, 255]);
    expect(pixel(e, 22, 22)).toEqual([0, 0, 0, 0]);
    expect(pixel(e, 50, 22)[3]).toBe(255);
  });

  it('strokes an open path with caps and trims it', () => {
    const line = ShapeItemSchema.parse({
      kind: 'path',
      nodes: [{ x: 0.1, y: 0.5 }, { x: 0.9, y: 0.5 }],
      closed: false,
      fill: { enabled: false },
      stroke: { enabled: true, color: '#00FF00', width: 0.1, cap: 'butt' },
    });
    const full = rasterizeShapeLayer(layer([line]), 0, 100, 100);
    expect(pixel(full, 50, 50)).toEqual([0, 255, 0, 255]);
    expect(pixel(full, 50, 40)[3]).toBe(0);
    expect(pixel(full, 5, 50)[3]).toBe(0);
    const trimmed = rasterizeShapeLayer(layer([ShapeItemSchema.parse({ ...line, operators: [{ kind: 'trim', start: 0, end: 50 }] })]), 0, 100, 100);
    expect(pixel(trimmed, 25, 50)).toEqual([0, 255, 0, 255]);
    expect(pixel(trimmed, 75, 50)[3]).toBe(0);
  });

  it('blends a linear gradient across the fill', () => {
    const gradient = rasterizeShapeLayer(
      layer([rect({ center: { x: 0.5, y: 0.5 }, size: { w: 0.8, h: 0.8 }, fill: { color: '#FF0000', gradient: { type: 'linear', from: { x: 0.1, y: 0.5 }, to: { x: 0.9, y: 0.5 }, color2: '#0000FF' } } })]),
      0,
      100,
      100,
    );
    const left = pixel(gradient, 15, 50);
    const right = pixel(gradient, 85, 50);
    expect(left[0]).toBeGreaterThan(200);
    expect(left[2]).toBeLessThan(60);
    expect(right[2]).toBeGreaterThan(200);
    expect(right[0]).toBeLessThan(60);
  });

  it('subtracts a merged shape and repeats copies', () => {
    const merged = rasterizeShapeLayer(
      layer([
        rect({ center: { x: 0.5, y: 0.5 }, size: { w: 0.6, h: 0.6 }, fill: { color: '#FF0000' } }),
        ShapeItemSchema.parse({ kind: 'ellipse', center: { x: 0.5, y: 0.5 }, size: { w: 0.3, h: 0.3 }, operators: [{ kind: 'merge', mode: 'subtract' }] }),
      ]),
      0,
      100,
      100,
    );
    expect(pixel(merged, 50, 50)[3]).toBe(0);
    expect(pixel(merged, 25, 50)).toEqual([255, 0, 0, 255]);
    const repeated = rasterizeShapeLayer(
      layer([rect({ center: { x: 0.2, y: 0.5 }, size: { w: 0.1, h: 0.2 }, fill: { color: '#FFFFFF' }, operators: [{ kind: 'repeater', copies: 3, offsetX: 0.3, offsetY: 0, rotation: 0, scale: 1, opacity: 1 }] })]),
      0,
      100,
      100,
    );
    expect(pixel(repeated, 20, 50)).toEqual([255, 255, 255, 255]);
    expect(pixel(repeated, 50, 50)).toEqual([255, 255, 255, 255]);
    expect(pixel(repeated, 80, 50)).toEqual([255, 255, 255, 255]);
    expect(pixel(repeated, 35, 50)[3]).toBe(0);
  });

  it('animates a path with keys and respects the aspect ratio', () => {
    const moving = ShapeItemSchema.parse({
      kind: 'path',
      nodes: [{ x: 0.1, y: 0.4 }, { x: 0.3, y: 0.4 }, { x: 0.3, y: 0.6 }, { x: 0.1, y: 0.6 }],
      fill: { color: '#FF0000' },
      keys: [
        { at: 0, nodes: [{ x: 0.1, y: 0.4 }, { x: 0.3, y: 0.4 }, { x: 0.3, y: 0.6 }, { x: 0.1, y: 0.6 }] },
        { at: 1, nodes: [{ x: 0.6, y: 0.4 }, { x: 0.8, y: 0.4 }, { x: 0.8, y: 0.6 }, { x: 0.6, y: 0.6 }] },
      ],
    });
    const start = rasterizeShapeLayer(layer([moving]), 0, 100, 100);
    const end = rasterizeShapeLayer(layer([moving]), 1, 100, 100);
    expect(pixel(start, 20, 50)).toEqual([255, 0, 0, 255]);
    expect(pixel(start, 70, 50)[3]).toBe(0);
    expect(pixel(end, 70, 50)).toEqual([255, 0, 0, 255]);
    expect(pixel(end, 20, 50)[3]).toBe(0);
    const wide = rasterizeShapeLayer(layer([ShapeItemSchema.parse({ kind: 'ellipse', center: { x: 0.5, y: 0.5 }, size: { w: 0.5, h: 0.5 }, fill: { color: '#FF0000' } })]), 0, 200, 100);
    expect(wide.width).toBe(200);
    expect(pixel(wide, 100, 50)).toEqual([255, 0, 0, 255]);
    expect(pixel(wide, 30, 50)[3]).toBe(0);
  });
});
