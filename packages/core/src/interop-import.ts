import { defaultShapeItem, newId, type Project, type ShapeItem } from '@xuemint/schema';
import { shapePlacementOps } from './presets.js';

export type ImportOp = { op: string; args: unknown };

export type ImportTextDraft = { value: string; fontSize: number; color: string; x: number; y: number };

export type ImportPlan = {
  ops: ImportOp[];
  shapeClipId: string | null;
  textClipIds: string[];
  imageClipIds: string[];
};

export type ImportOptions = {
  at: number;
  duration: number;
  track?: string;
  maxTexts?: number;
  maxShapes?: number;
};

/** A solid rectangle shape item in canvas fractions filled with `color`. */
export function solidRectShape(color: string, x = 0, y = 0, w = 1, h = 1): ShapeItem {
  const base = defaultShapeItem('rect');
  if (base.kind !== 'rect') return base;
  return {
    ...base,
    center: { x: Math.min(1, Math.max(0, x + w / 2)), y: Math.min(1, Math.max(0, y + h / 2)) },
    size: { w: Math.min(4, Math.max(0.001, w)), h: Math.min(4, Math.max(0.001, h)) },
    fill: { enabled: true, color, opacity: 1, gradient: null },
  };
}

/** Put a shape layer on a fresh video track at `at`, so stacked layers never overlap. */
export function shapeClipOps(shapes: ShapeItem[], options: { at: number; duration: number; name?: string }): { ops: ImportOp[]; trackId: string; clipId: string } {
  const trackId = newId('trk');
  const clipId = newId('clp');
  const ops: ImportOp[] = [
    { op: 'track.add', args: { id: trackId, kind: 'video', ...(options.name === undefined ? {} : { name: options.name.slice(0, 100) }) } },
    { op: 'clip.add', args: { id: clipId, trackId, assetId: null, start: options.at, duration: options.duration, shape: { shapes } } },
  ];
  return { ops, trackId, clipId };
}

/** Put an imported image asset on a fresh video track at `at`. */
export function imageClipOps(assetId: string, options: { at: number; duration: number; name?: string }): { ops: ImportOp[]; trackId: string; clipId: string } {
  const trackId = newId('trk');
  const clipId = newId('clp');
  const ops: ImportOp[] = [
    { op: 'track.add', args: { id: trackId, kind: 'video', ...(options.name === undefined ? {} : { name: options.name.slice(0, 100) }) } },
    { op: 'clip.add', args: { id: clipId, trackId, assetId, start: options.at, duration: options.duration } },
  ];
  return { ops, trackId, clipId };
}

/** Put a text block on its own caption track at `at`, so simultaneous blocks stay visible together. */
export function textClipOps(draft: ImportTextDraft, options: { at: number; duration: number; name?: string }): { ops: ImportOp[]; trackId: string; clipId: string } {
  const trackId = newId('trk');
  const clipId = newId('clp');
  const ops: ImportOp[] = [
    { op: 'track.add', args: { id: trackId, kind: 'caption', name: (options.name ?? draft.value).slice(0, 40) } },
    {
      op: 'clip.add',
      args: {
        id: clipId,
        trackId,
        assetId: null,
        start: options.at,
        duration: options.duration,
        text: { value: draft.value, fontSize: draft.fontSize, color: draft.color, x: draft.x, y: draft.y },
      },
    },
  ];
  return { ops, trackId, clipId };
}

/**
 * Turn imported vector shapes and text blocks (PDF, EPS/AI, Figma) into project ops: one shape
 * clip holding up to 16 shapes on a video track, and one caption clip per text block.
 */
export function vectorImportOps(
  project: Project,
  imported: { shapes: ShapeItem[]; texts: ImportTextDraft[] },
  options: ImportOptions,
): ImportPlan {
  const ops: ImportOp[] = [];
  let shapeClipId: string | null = null;
  const shapes = imported.shapes.slice(0, options.maxShapes ?? 16);
  if (shapes.length > 0) {
    const placement = shapePlacementOps(project, options.at, options.duration, shapes[0]!.kind, options.track);
    ops.push(...placement.ops);
    ops.push({ op: 'clip.setShape', args: { clipId: placement.clipId, shape: { shapes } } });
    shapeClipId = placement.clipId;
  }
  const textClipIds: string[] = [];
  for (const draft of imported.texts.slice(0, options.maxTexts ?? 8)) {
    const placed = textClipOps(draft, { at: options.at, duration: options.duration });
    ops.push(...placed.ops);
    textClipIds.push(placed.clipId);
  }
  return { ops, shapeClipId, textClipIds, imageClipIds: [] };
}

/** Clamp a normalised position into the 0..1 range the text anchor accepts. */
export function anchor01(value: number): number {
  return Math.round(Math.min(1, Math.max(0, value)) * 10000) / 10000;
}
