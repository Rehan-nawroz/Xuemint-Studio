import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SHAPE_KINDS, ShapeLayerSchema, XuemintError, type Clip, type Project, type ShapeKind, type ShapeLayer } from '@xuemint/schema';
import { shapePlacementOps } from '@xuemint/core';
import { UsageError, number, value } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

function readLayer(raw: string, cwd: string): ShapeLayer {
  let text = raw;
  if (!raw.trimStart().startsWith('{')) {
    try {
      text = readFileSync(resolve(cwd, raw), 'utf8');
    } catch {
      throw new UsageError(`cannot read shape file "${raw}"`);
    }
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    throw new UsageError(
      '--shape must be a shape layer object: {"shapes":[{"kind":"rect","center":{"x":0.5,"y":0.5},"size":{"w":0.4,"h":0.4}}]}',
    );
  }
  const result = ShapeLayerSchema.safeParse(parsed);
  if (!result.success) {
    throw new XuemintError('INVALID_ARGS', `Shape layer is invalid: ${result.error.issues[0]?.message ?? 'bad shape'}`, {
      issues: result.error.issues,
    });
  }
  return result.data;
}

function findClip(project: Project, clipId: string): Clip {
  const tracks = [...project.tracks, ...project.compositions.flatMap((comp) => comp.tracks)];
  for (const track of tracks) {
    const clip = track.clips.find((candidate) => candidate.id === clipId);
    if (clip !== undefined) return clip;
  }
  throw new XuemintError('CLIP_NOT_FOUND', `Clip ${clipId} is not in this project.`, { clipId });
}

/** `shape` adds a vector shape layer, replaces its shapes, or prints them. */
export async function shapeCommand(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed, io } = context;
  const action = parsed.positionals[1];
  if (action === 'add') {
    const project = store.read();
    const kindRaw = value(parsed, 'kind') ?? 'rect';
    if (!(SHAPE_KINDS as readonly string[]).includes(kindRaw)) {
      throw new UsageError(`--kind must be one of ${SHAPE_KINDS.join(', ')}`);
    }
    const at = number(parsed, 'at', 0);
    const duration = number(parsed, 'duration', 3);
    const track = value(parsed, 'track');
    const placement = shapePlacementOps(project, at, duration, kindRaw as ShapeKind, track);
    const result = await store.apply({ author, ops: placement.ops });
    return {
      project: result.project,
      note: `Added a ${kindRaw} shape layer ${placement.clipId} on ${placement.trackId} at ${placement.start}s.`,
    };
  }
  if (action === 'set') {
    const clipId = parsed.positionals[2];
    if (clipId === undefined) {
      throw new UsageError("shape set needs a clip id: shape <dir> set <clipId> --shape '<shape layer JSON>'");
    }
    const raw = value(parsed, 'shape') ?? value(parsed, 'file');
    if (raw === undefined) {
      throw new UsageError("shape set needs --shape '<shape layer JSON>' or --file <layer.json>");
    }
    const shape = readLayer(raw, io.cwd);
    const result = await store.apply({ author, ops: [{ op: 'clip.setShape', args: { clipId, shape } }] });
    return { project: result.project, note: `Set ${shape.shapes.length} shape(s) on ${clipId}.` };
  }
  if (action === 'show') {
    const clipId = parsed.positionals[2];
    if (clipId === undefined) throw new UsageError('shape show needs a clip id: shape <dir> show <clipId>');
    const project = store.read();
    const clip = findClip(project, clipId);
    if (clip.shape === null) {
      throw new XuemintError('NOT_SHAPE_CLIP', `Clip ${clipId} is not a shape layer.`, { clipId });
    }
    return { project, note: '', raw: JSON.stringify(clip.shape, null, 2) };
  }
  throw new UsageError('shape needs add, set <clipId> or show <clipId>');
}
