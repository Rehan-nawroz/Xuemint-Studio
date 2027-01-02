import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { XuemintError, compDuration, newId, type Project } from '@xuemint/schema';
import type { OpInvocation } from '@xuemint/core';
import { UsageError, number, required, value } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

const TRACK_KINDS = new Set(['video', 'audio', 'caption']);

function findClipStart(project: Project, clipId: string): number {
  const tracks = [...project.tracks, ...project.compositions.flatMap((comp) => comp.tracks)];
  for (const track of tracks) {
    const clip = track.clips.find((candidate) => candidate.id === clipId);
    if (clip) return clip.start;
  }
  throw new XuemintError('CLIP_NOT_FOUND', `Clip ${clipId} is not in this project.`, { clipId });
}

/**
 * `add` is three writes that belong together: the file is copied in and probed, a track of the
 * asset's kind is made when none exists, and the clip is placed. Each stays in the history.
 */
export async function addAsset(context: CommandContext): Promise<CommandResult> {
  const { store, io, author, parsed } = context;
  const project = store.read();
  const compId = value(parsed, 'comp');
  if (compId !== undefined) {
    const comp = project.compositions.find((candidate) => candidate.id === compId);
    if (!comp) throw new XuemintError('COMP_NOT_FOUND', `No composition ${compId} in this project.`, { compId });
    const ops: OpInvocation[] = [];
    const requested = value(parsed, 'track');
    let trackId = requested;
    if (trackId === undefined) {
      const videoTrack = project.tracks.find((track) => track.kind === 'video');
      trackId = videoTrack?.id ?? newId('trk');
      if (!videoTrack) ops.push({ op: 'track.add', args: { id: trackId, kind: 'video' } });
    }
    const start = number(parsed, 'at', 0);
    const inPoint = number(parsed, 'in', 0);
    const length = value(parsed, 'duration') === undefined ? compDuration(comp) - inPoint : number(parsed, 'duration');
    if (length <= 0) {
      throw new XuemintError('INVALID_ARGS', `Composition ${compId} has nothing left to play after ${inPoint}s.`, {
        compId,
        in: inPoint,
      });
    }
    ops.push({ op: 'clip.add', args: { trackId, compId, start, duration: length, in: inPoint } });
    const result = await store.apply({ author, ops });
    return { project: result.project, note: `Placed composition ${compId} on ${trackId}.` };
  }
  /* `add --asset` places media on the timeline; `--track` may name a track inside a composition. */
  const file = resolve(io.cwd, required(parsed, 'asset'));
  const asset = await store.importAsset(file, author);
  const length =
    value(parsed, 'duration') === undefined
      ? asset.duration ?? (asset.kind === 'image' ? 4 : null)
      : number(parsed, 'duration');
  if (length === null || length === undefined) {
    throw new XuemintError('INVALID_ARGS', `${basename(file)} has no length of its own; pass --duration for a still image.`, {
      assetId: asset.id,
    });
  }

  const ops: OpInvocation[] = [];
  const kind = asset.kind === 'audio' ? 'audio' : 'video';
  const requested = value(parsed, 'track');
  const trackId = requested ?? project.tracks.find((track) => track.kind === kind)?.id ?? newId('trk');
  if (!requested && !project.tracks.some((track) => track.id === trackId)) {
    ops.push({ op: 'track.add', args: { id: trackId, kind } });
  }
  const volume = value(parsed, 'volume') === undefined ? undefined : number(parsed, 'volume');
  ops.push({
    op: 'clip.add',
    args: { trackId, assetId: asset.id, start: number(parsed, 'at', 0), duration: length, in: 0, ...(volume === undefined ? {} : { volume }) },
  });

  const result = await store.apply({ author, ops });
  return { project: result.project, note: `Imported ${basename(file)} as ${asset.id} and placed it on ${trackId}.` };
}

/**
 * `text` either changes an existing caption or places a new one. A new caption needs a caption
 * track, and both operations go in one batch so the history gains one entry, not two.
 */
/** Inline runs arrive as JSON or a JSON file. */
function runsArg(parsed: CommandContext['parsed'], io: CommandContext['io']): unknown {
  const inline = value(parsed, 'runs');
  const file = value(parsed, 'runs-file');
  if (inline !== undefined && file !== undefined) {
    throw new UsageError('pass either --runs or --runs-file, not both');
  }
  if (inline === undefined && file === undefined) return undefined;
  let text = inline;
  if (file !== undefined) {
    try {
      text = readFileSync(resolve(io.cwd, file), 'utf8');
    } catch {
      throw new UsageError(`cannot read runs file "${file}"`);
    }
  }
  try {
    return JSON.parse(text!) as unknown;
  } catch {
    throw new UsageError('--runs must be JSON, for example \'[{"start":0,"end":4,"bold":true}]\'');
  }
}

export function textStyleArgs(
  parsed: CommandContext['parsed'],
  anchors?: 'x' | 'text',
): Record<string, unknown> {
  const args: Record<string, unknown> = {};
  const textFields: Array<[string, string]> = [
    ['font', 'fontFamily'],
    ['color', 'color'],
    ['align', 'align'],
    ['fill', 'fill'],
    ['fill-color2', 'fillColor2'],
    ['reveal', 'reveal'],
    ['animation', 'animation'],
    ['highlight-color', 'highlightColor'],
    ['glow-color', 'glowColor'],
    ['outline-color', 'outlineColor'],
    ['outline2-color', 'outline2Color'],
    ['frame', 'frame'],
    ['frame-color', 'frameColor'],
    ['extrude-color', 'extrudeColor'],
    ['texture', 'texture'],
    ['text-blend', 'textBlend'],
    ['easing', 'easing'],
    ['exit', 'exitAnimation'],
    ['shadow-color', 'shadowColor'],
    ['box-color', 'boxColor'],
  ];
  for (const [flag, key] of textFields) {
    const entry = value(parsed, flag);
    if (entry !== undefined) args[key] = entry;
  }
  if (value(parsed, 'fill-angle') !== undefined) args.fillAngle = number(parsed, 'fill-angle');
  if (value(parsed, 'reveal-interval') !== undefined) args.revealInterval = number(parsed, 'reveal-interval');
  const animators = value(parsed, 'animators');
  if (animators !== undefined) {
    try {
      args.animators = JSON.parse(animators) as unknown;
    } catch {
      throw new UsageError(`--animators must be JSON, for example '[{"property":"opacity","from":0,"to":1,"selector":{"type":"words","start":0,"end":50}}]'`);
    }
  }
  const fontVariations = value(parsed, 'font-variations');
  if (fontVariations !== undefined) {
    try {
      args.fontVariations = JSON.parse(fontVariations) as unknown;
    } catch {
      throw new UsageError(`--font-variations must be JSON, for example '[{"axis":"wght","value":700}]'`);
    }
  }
  if (value(parsed, 'curve') !== undefined) args.curve = number(parsed, 'curve');
  const textNumbers: Array<[string, string]> = [
    ['font-size', 'fontSize'],
    ['letter-spacing', 'letterSpacing'],
    ['outline-width', 'outlineWidth'],
    ['shadow', 'shadow'],
    ['box-opacity', 'boxOpacity'],
    ['glow', 'glow'],
    ['glow-strength', 'glowStrength'],
    ['outline2', 'outline2Width'],
    ['frame-width', 'frameWidth'],
    ['frame-padding', 'framePadding'],
    ['extrude', 'extrude'],
    ['extrude-angle', 'extrudeAngle'],
    ['rgb-split', 'rgbSplit'],
    ['rgb-angle', 'rgbAngle'],
    ['texture-strength', 'textureStrength'],
    ['motion-blur', 'motionBlur'],
    ['motion-blur-angle', 'motionBlurAngle'],
    ['shadow-layers', 'shadowLayers'],
    ['shadow-blur', 'shadowBlur'],
    ['exit-duration', 'exitDuration'],
  ];
  for (const [flag, key] of textNumbers) {
    if (value(parsed, flag) !== undefined) args[key] = number(parsed, flag);
  }
  for (const key of ['bold', 'italic', 'underline', 'uppercase', 'box'] as const) {
    if (parsed.switches.has(key)) args[key] = true;
    else if (parsed.switches.has(`no-${key}`)) args[key] = false;
  }
  if (anchors === 'x') {
    if (value(parsed, 'x') !== undefined) args.x = number(parsed, 'x');
    if (value(parsed, 'y') !== undefined) args.y = number(parsed, 'y');
  } else if (anchors === 'text') {
    for (const [flag, key] of [['text-x', 'x'], ['text-y', 'y']] as const) {
      const raw = value(parsed, flag);
      if (raw === undefined) continue;
      args[key] = raw === 'none' || raw === 'null' ? null : number(parsed, flag);
    }
  }
  return args;
}

export async function textClip(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed, io } = context;
  const text = required(parsed, 'text');
  const existing = value(parsed, 'clip');
  const runs = runsArg(parsed, io);
  const style = textStyleArgs(parsed, 'x');

  if (existing !== undefined) {
    const args: Record<string, unknown> = { clipId: existing, value: text, ...style };
    if (runs !== undefined) args.runs = runs;
    const result = await store.apply({ author, ops: [{ op: 'clip.setText', args }] });
    return { project: result.project, note: `Set the caption on ${existing}.` };
  }

  const project = store.read();
  const ops: OpInvocation[] = [];
  let trackId = value(parsed, 'track');
  if (trackId === undefined) {
    const captionTrack = project.tracks.find((track) => track.kind === 'caption');
    trackId = captionTrack?.id ?? newId('trk');
    if (!captionTrack) ops.push({ op: 'track.add', args: { id: trackId, kind: 'caption' } });
  }
  const textBlock: Record<string, unknown> = { value: text, ...style };
  if (runs !== undefined) textBlock.runs = runs;
  ops.push({
    op: 'clip.add',
    args: { trackId, start: number(parsed, 'at', 0), duration: number(parsed, 'duration', 2), text: textBlock },
  });

  const result = await store.apply({ author, ops });
  return { project: result.project, note: `Caption on ${trackId}.` };
}

/**
 * `adjust` places an adjustment layer: no asset and no text, on a video track (the first one
 * unless --track names another). Its look, grade, VFX, selective key and invert then filter every
 * layer beneath it for its span; `set clip <id> --no-adjustment` bypasses it.
 */
export async function adjustClip(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed } = context;
  const project = store.read();
  const ops: OpInvocation[] = [];
  let trackId = value(parsed, 'track');
  if (trackId === undefined) {
    const videoTrack = project.tracks.find((track) => track.kind === 'video');
    trackId = videoTrack?.id ?? newId('trk');
    if (!videoTrack) ops.push({ op: 'track.add', args: { id: trackId, kind: 'video' } });
  }
  const args: Record<string, unknown> = {
    trackId,
    adjustment: true,
    start: number(parsed, 'at', 0),
    duration: number(parsed, 'duration', 2),
  };
  if (parsed.switches.has('above-text')) args.aboveText = true;
  ops.push({ op: 'clip.add', args });
  const result = await store.apply({ author, ops });
  return { project: result.project, note: `Adjustment layer on ${trackId}.` };
}

/**
 * `null` places a null object controller: an invisible video-track layer with no asset or text
 * whose transform, keyframes and motion drive every clip that names it as parent.
 */
export async function nullClip(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed } = context;
  const project = store.read();
  const ops: OpInvocation[] = [];
  let trackId = value(parsed, 'track');
  if (trackId === undefined) {
    const videoTrack = project.tracks.find((track) => track.kind === 'video');
    trackId = videoTrack?.id ?? newId('trk');
    if (!videoTrack) ops.push({ op: 'track.add', args: { id: trackId, kind: 'video' } });
  }
  const args: Record<string, unknown> = {
    trackId,
    nullObject: true,
    start: number(parsed, 'at', 0),
    duration: number(parsed, 'duration', 2),
  };
  for (const flag of ['x', 'y', 'scale', 'rotation'] as const) {
    if (value(parsed, flag) !== undefined) args[flag] = number(parsed, flag);
  }
  ops.push({ op: 'clip.add', args });
  const result = await store.apply({ author, ops });
  return { project: result.project, note: `Null object on ${trackId}.` };
}

export async function moveClip(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed } = context;
  const clipId = required(parsed, 'clip');
  const start = number(parsed, 'to', findClipStart(store.read(), clipId));
  const toTrackId = value(parsed, 'track');
  const args: Record<string, unknown> = { clipId, start };
  if (toTrackId !== undefined) args.toTrackId = toTrackId;
  const result = await store.apply({ author, ops: [{ op: 'clip.move', args }] });
  return { project: result.project, note: `Moved ${clipId} to ${start}s.` };
}

export async function trimClip(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed } = context;
  const clipId = required(parsed, 'clip');
  const args: Record<string, unknown> = { clipId };
  if (value(parsed, 'start') !== undefined) args.start = number(parsed, 'start');
  if (value(parsed, 'duration') !== undefined) args.duration = number(parsed, 'duration');
  if (args.start === undefined && args.duration === undefined) {
    throw new UsageError('trim needs --start, --duration, or both');
  }
  const result = await store.apply({ author, ops: [{ op: 'clip.trim', args }] });
  return { project: result.project, note: `Trimmed ${clipId}.` };
}

export async function splitClip(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed } = context;
  const clipId = required(parsed, 'clip');
  const at = number(parsed, 'at');
  const result = await store.apply({ author, ops: [{ op: 'clip.split', args: { clipId, at } }] });
  return { project: result.project, note: `Split ${clipId} at ${at}s.` };
}

export async function removeClip(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed } = context;
  const clipId = required(parsed, 'clip');
  const result = await store.apply({ author, ops: [{ op: 'clip.remove', args: { clipId } }] });
  return { project: result.project, note: `Removed ${clipId}.` };
}

export async function trackCommand(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed } = context;
  const action = parsed.positionals[1];
  const argument = parsed.positionals[2];
  if (action !== 'add' && action !== 'rm') throw new UsageError('track needs "add <kind>" or "rm <id>"');
  if (argument === undefined) {
    throw new UsageError(`track ${action} needs ${action === 'add' ? 'a kind: video, audio or caption' : 'a track id'}`);
  }

  if (action === 'add') {
    if (!TRACK_KINDS.has(argument)) throw new UsageError(`unknown track kind "${argument}"; use video, audio or caption`);
    const name = value(parsed, 'name');
    const comp = value(parsed, 'comp');
    const result = await store.apply({
      author,
      ops: [
        {
          op: 'track.add',
          args: { kind: argument, ...(name === undefined ? {} : { name }), ...(comp === undefined ? {} : { comp }) },
        },
      ],
    });
    return {
      project: result.project,
      note: `Added a ${argument} track${name === undefined ? '' : ` "${name}"`}${comp === undefined ? '' : ` to composition ${comp}`}.`,
    };
  }

  const result = await store.apply({
    author,
    ops: [{ op: 'track.remove', args: { trackId: argument, force: parsed.switches.has('force') } }],
  });
  return { project: result.project, note: `Removed track ${argument}.` };
}

export async function duplicateClip(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed } = context;
  const clipId = parsed.positionals[1];
  if (clipId === undefined) throw new UsageError('dup needs a clip id: dup <dir> <clipId>');
  const args: Record<string, unknown> = { clipId };
  if (value(parsed, 'at') !== undefined) args.start = number(parsed, 'at');
  const result = await store.apply({ author, ops: [{ op: 'clip.duplicate', args }] });
  return { project: result.project, note: `Duplicated ${clipId}.` };
}

export async function assetCommand(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed } = context;
  const action = parsed.positionals[1];
  const assetId = parsed.positionals[2];
  if (action !== 'rm' || assetId === undefined) {
    throw new UsageError('asset needs "rm <assetId>" after the project directory');
  }
  const result = await store.apply({
    author,
    ops: [{ op: 'asset.remove', args: { assetId, force: parsed.switches.has('force') } }],
  });
  return { project: result.project, note: `Removed asset ${assetId}.` };
}

export async function undoCommand(context: CommandContext): Promise<CommandResult> {
  const { store } = context;
  const before = store.read().revision;
  const result = await store.undo();
  return { project: result.project, note: `Undid revision ${before}; the content is back, at revision ${result.project.revision}.` };
}
