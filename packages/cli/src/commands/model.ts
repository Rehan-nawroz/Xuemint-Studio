import { XuemintError, modelRotationAt, type Clip, type ModelKey, type ModelLayer, type Project } from '@xuemint/schema';
import { UsageError, number, value } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

const MODEL_FLAGS = ['yaw', 'pitch', 'roll', 'spin', 'size', 'ambient'] as const;

function findClip(project: Project, clipId: string): Clip {
  const tracks = [...project.tracks, ...project.compositions.flatMap((comp) => comp.tracks)];
  for (const track of tracks) {
    const clip = track.clips.find((candidate) => candidate.id === clipId);
    if (clip !== undefined) return clip;
  }
  throw new XuemintError('CLIP_NOT_FOUND', `Clip ${clipId} is not in this project.`, { clipId });
}

function modelOf(project: Project, clipId: string): ModelLayer {
  const clip = findClip(project, clipId);
  if (clip.model === null) {
    throw new XuemintError('NOT_MODEL_CLIP', `Clip ${clipId} has no model layer; only model clips can be edited.`, { clipId });
  }
  return clip.model;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/** `model` edits a 3D model layer: rotation, spin, size, colour, ambient, wireframe and rotation keys. */
export async function modelCommand(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed } = context;
  const action = parsed.positionals[1];
  if (action === 'show') {
    const clipId = parsed.positionals[2];
    if (clipId === undefined) throw new UsageError('model show needs a clip id: model <dir> show <clipId>');
    const project = store.read();
    return { project, note: '', raw: JSON.stringify(modelOf(project, clipId), null, 2) };
  }
  if (action === 'set') {
    const clipId = parsed.positionals[2];
    if (clipId === undefined) {
      throw new UsageError(
        'model set needs a clip id: model <dir> set <clipId> [--yaw 0] [--pitch 0] [--roll 0] [--spin 0] [--size 0.8] [--color #ffffff] [--ambient 0.35] [--wireframe]',
      );
    }
    const project = store.read();
    const model = modelOf(project, clipId);
    const next: Record<string, unknown> = { ...model };
    let changed = false;
    for (const name of MODEL_FLAGS) {
      if (value(parsed, name) !== undefined) {
        next[name] = number(parsed, name);
        changed = true;
      }
    }
    const color = value(parsed, 'color');
    if (color !== undefined) {
      next.color = color;
      changed = true;
    }
    if (parsed.switches.has('wireframe')) {
      next.wireframe = true;
      changed = true;
    }
    if (!changed) {
      throw new UsageError('model set needs one of --yaw, --pitch, --roll, --spin, --size, --color, --ambient or --wireframe');
    }
    const result = await store.apply({ author, ops: [{ op: 'clip.setModel', args: { clipId, model: next } }] });
    return { project: result.project, note: `Updated model ${clipId}.` };
  }
  if (action === 'key') {
    const sub = parsed.positionals[2];
    const clipId = parsed.positionals[3];
    if (clipId === undefined) {
      throw new UsageError(
        'model key needs a clip id: model <dir> key add <clipId> --at 0 [--yaw 0] [--pitch 0] [--roll 0] | model <dir> key rm <clipId> <index>',
      );
    }
    const project = store.read();
    const model = modelOf(project, clipId);
    if (sub === 'add') {
      const clip = findClip(project, clipId);
      const at = round(Math.max(0, Math.min(clip.duration, number(parsed, 'at', 0))));
      const rotation = modelRotationAt(model, at);
      const key: ModelKey = {
        at,
        yaw: value(parsed, 'yaw') === undefined ? round(rotation.yaw) : number(parsed, 'yaw'),
        pitch: value(parsed, 'pitch') === undefined ? round(rotation.pitch) : number(parsed, 'pitch'),
        roll: value(parsed, 'roll') === undefined ? round(rotation.roll) : number(parsed, 'roll'),
        ease: 'linear',
      };
      const keys = [...model.keys.filter((existing) => Math.abs(existing.at - at) > 1e-6), key].sort((a, b) => a.at - b.at);
      const result = await store.apply({ author, ops: [{ op: 'clip.setModel', args: { clipId, model: { ...model, keys } } }] });
      return { project: result.project, note: `Added model key at ${at}s on ${clipId}.` };
    }
    if (sub === 'rm') {
      const raw = parsed.positionals[4];
      const index = Number(raw);
      if (raw === undefined || !Number.isInteger(index) || index < 0 || index >= model.keys.length) {
        throw new UsageError(`model key rm needs a key index 0..${Math.max(0, model.keys.length - 1)}: model <dir> key rm <clipId> <index>`);
      }
      const keys = model.keys.filter((_, i) => i !== index);
      const result = await store.apply({ author, ops: [{ op: 'clip.setModel', args: { clipId, model: { ...model, keys } } }] });
      return { project: result.project, note: `Removed model key ${index} on ${clipId}.` };
    }
    throw new UsageError('model key needs add <clipId> --at 0 [--yaw 0] [--pitch 0] [--roll 0] or rm <clipId> <index>');
  }
  throw new UsageError('model needs set <clipId> [flags], show <clipId>, or key add|rm <clipId>');
}

