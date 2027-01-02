import {
  WAVEFORM_BLENDS,
  WAVEFORM_STYLES,
  XuemintError,
  type Clip,
  type Project,
  type WaveformLayer,
} from '@xuemint/schema';
import { waveformPlacementOps } from '@xuemint/core';
import { UsageError, number, value } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

const NUMBER_FLAGS = [
  'bars',
  'gap',
  'height',
  'min-height',
  'slant',
  'variation',
  'pulse',
  'seed',
  'center-gap',
  'opacity',
  'glow',
] as const;

const FIELD_OF: Record<(typeof NUMBER_FLAGS)[number], keyof WaveformLayer> = {
  bars: 'bars',
  gap: 'gap',
  height: 'height',
  'min-height': 'minHeight',
  slant: 'slant',
  variation: 'variation',
  pulse: 'pulse',
  seed: 'seed',
  'center-gap': 'centerGap',
  opacity: 'opacity',
  glow: 'glow',
};

const FLAG_LIST =
  '--source <clipId> [--style bars|dots|dashes|line] [--bars 64] [--gap 0.35] [--height 0.22] [--min-height 0.04] [--slant -30] [--variation 0.35] [--pulse 1.2] [--seed 1] [--center-gap 0] [--color #ffffff] [--color2 #ffffff] [--opacity 1] [--glow 0] [--blend normal|add|screen]';

function findClip(project: Project, clipId: string): Clip {
  const tracks = [...project.tracks, ...project.compositions.flatMap((comp) => comp.tracks)];
  for (const track of tracks) {
    const clip = track.clips.find((candidate) => candidate.id === clipId);
    if (clip !== undefined) return clip;
  }
  throw new XuemintError('CLIP_NOT_FOUND', `Clip ${clipId} is not in this project.`, { clipId });
}

function choice<T extends string>(flag: string, raw: string, allowed: readonly T[]): T {
  if (!(allowed as readonly string[]).includes(raw)) {
    throw new UsageError(`--${flag} must be one of ${allowed.join(', ')}`);
  }
  return raw as T;
}

/** Apply the shared waveform flags to a mutable layer record; returns whether anything changed. */
function applyFlags(
  parsed: CommandContext['parsed'],
  next: Record<string, unknown>,
): boolean {
  let changed = false;
  const source = value(parsed, 'source');
  if (source !== undefined) {
    next.sourceClipId = source;
    changed = true;
  }
  const styleRaw = value(parsed, 'style');
  if (styleRaw !== undefined) {
    next.style = choice('style', styleRaw, WAVEFORM_STYLES);
    changed = true;
  }
  const blendRaw = value(parsed, 'blend');
  if (blendRaw !== undefined) {
    next.blend = choice('blend', blendRaw, WAVEFORM_BLENDS);
    changed = true;
  }
  for (const flag of NUMBER_FLAGS) {
    if (value(parsed, flag) !== undefined) {
      next[FIELD_OF[flag]] = number(parsed, flag);
      changed = true;
    }
  }
  for (const flag of ['color', 'color2'] as const) {
    const raw = value(parsed, flag);
    if (raw !== undefined) {
      next[flag] = raw;
      changed = true;
    }
  }
  return changed;
}

/** `waveform` adds an audio-reactive waveform layer, edits its settings, or prints them. */
export async function waveformCommand(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed } = context;
  const action = parsed.positionals[1];
  if (action === 'add') {
    const project = store.read();
    const source = value(parsed, 'source');
    if (source === undefined) throw new UsageError(`waveform add needs --source <clipId>: waveform <dir> add ${FLAG_LIST}`);
    const layer: Record<string, unknown> = { sourceClipId: source };
    applyFlags(parsed, layer);
    const at = number(parsed, 'at', 0);
    const duration = number(parsed, 'duration', 4);
    const placement = waveformPlacementOps(project, at, layer as Partial<WaveformLayer> & { sourceClipId: string }, duration, value(parsed, 'track'));
    const result = await store.apply({ author, ops: placement.ops });
    return {
      project: result.project,
      note: `Added waveform layer ${placement.clipId} on ${placement.trackId} at ${placement.start}s.`,
    };
  }
  if (action === 'set') {
    const clipId = parsed.positionals[2];
    if (clipId === undefined) throw new UsageError(`waveform set needs a clip id: waveform <dir> set <clipId> ${FLAG_LIST}`);
    const project = store.read();
    const clip = findClip(project, clipId);
    if (clip.waveform === null) {
      throw new XuemintError('NOT_WAVEFORM_CLIP', `Clip ${clipId} has no waveform layer; only waveform clips can be edited.`, { clipId });
    }
    const next: Record<string, unknown> = { ...clip.waveform };
    if (!applyFlags(parsed, next)) {
      throw new UsageError(`waveform set needs one of ${FLAG_LIST.replace(/\[|\]/g, '').replace(/\|/g, ' or ')}`);
    }
    const result = await store.apply({ author, ops: [{ op: 'clip.setWaveform', args: { clipId, waveform: next } }] });
    return { project: result.project, note: `Updated waveform ${clipId}.` };
  }
  if (action === 'show') {
    const clipId = parsed.positionals[2];
    if (clipId === undefined) throw new UsageError('waveform show needs a clip id: waveform <dir> show <clipId>');
    const project = store.read();
    const clip = findClip(project, clipId);
    if (clip.waveform === null) {
      throw new XuemintError('NOT_WAVEFORM_CLIP', `Clip ${clipId} has no waveform layer; only waveform clips can be shown.`, { clipId });
    }
    return { project, note: '', raw: JSON.stringify({ layer: clip.waveform }, null, 2) };
  }
  throw new UsageError('waveform needs add, set <clipId> or show <clipId>');
}
