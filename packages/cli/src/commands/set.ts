import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { OpInvocation } from '@xuemint/core';
import { UsageError, number, value } from '../flags.js';
import { textStyleArgs } from './edit.js';
import type { CommandContext, CommandResult } from '../run.js';

/* Every placement field takes a number; the names differ only in their dash. */
const CLIP_FLAGS = ['x', 'y', 'scale', 'rotation', 'z', 'rotate-x', 'rotate-y', 'opacity', 'fade-in', 'fade-out', 'speed', 'volume', 'invert', 'pitch', 'motion-strength', 'shutter-angle', 'shutter-samples', 'shutter-phase'] as const;
const TRACK_SWITCHES = ['locked', 'hidden', 'muted'] as const;

function field(name: string): string {
  return name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

/** Keyframes arrive as inline JSON or a JSON file; `{}` clears every key on the clip. */
function keyframesArg(context: CommandContext): unknown {
  const { parsed, io } = context;
  const inline = value(parsed, 'keyframes');
  const file = value(parsed, 'keyframes-file');
  if (inline !== undefined && file !== undefined) {
    throw new UsageError('pass either --keyframes or --keyframes-file, not both');
  }
  if (inline === undefined && file === undefined) return undefined;
  let text = inline;
  if (file !== undefined) {
    try {
      text = readFileSync(resolve(io.cwd, file), 'utf8');
    } catch {
      throw new UsageError(`cannot read keyframes file "${file}"`);
    }
  }
  try {
    return JSON.parse(text!) as unknown;
  } catch {
    throw new UsageError('--keyframes must be JSON, for example \'{"scale":[{"at":0,"value":1},{"at":2,"value":1.5}]}\'');
  }
}

/** The selective colour key arrives as inline JSON, a JSON file, or `null` to clear it. */
function selectiveArg(context: CommandContext): unknown {
  const { parsed, io } = context;
  const inline = value(parsed, 'selective');
  const file = value(parsed, 'selective-file');
  if (inline !== undefined && file !== undefined) {
    throw new UsageError('pass either --selective or --selective-file, not both');
  }
  if (inline === undefined && file === undefined) return undefined;
  let text = inline;
  if (file !== undefined) {
    try {
      text = readFileSync(resolve(io.cwd, file), 'utf8');
    } catch {
      throw new UsageError(`cannot read selective file "${file}"`);
    }
  }
  try {
    return JSON.parse(text!) as unknown;
  } catch {
    throw new UsageError('--selective must be JSON, for example \'{"target":"#0000ff","hue":-120,"saturation":0.2}\' or null');
  }
}

/** Frame bars arrive as inline JSON or a JSON file; zeros clear them. */
function barsArg(context: CommandContext): unknown {
  const { parsed, io } = context;
  const inline = value(parsed, 'bars');
  const file = value(parsed, 'bars-file');
  if (inline !== undefined && file !== undefined) {
    throw new UsageError('pass either --bars or --bars-file, not both');
  }
  if (inline === undefined && file === undefined) return undefined;
  let text = inline;
  if (file !== undefined) {
    try {
      text = readFileSync(resolve(io.cwd, file), 'utf8');
    } catch {
      throw new UsageError(`cannot read bars file "${file}"`);
    }
  }
  try {
    return JSON.parse(text!) as unknown;
  } catch {
    throw new UsageError('--bars must be JSON, for example \'{"top":0.12,"bottom":0.12,"color":"#ffffff"}\'');
  }
}

/** Clip masks arrive as inline JSON or a JSON file; `[]` clears them. */
function masksArg(context: CommandContext): unknown {
  const { parsed, io } = context;
  const inline = value(parsed, 'masks');
  const file = value(parsed, 'masks-file');
  if (inline !== undefined && file !== undefined) {
    throw new UsageError('pass either --masks or --masks-file, not both');
  }
  if (inline === undefined && file === undefined) return undefined;
  let text = inline;
  if (file !== undefined) {
    try {
      text = readFileSync(resolve(io.cwd, file), 'utf8');
    } catch {
      throw new UsageError(`cannot read masks file "${file}"`);
    }
  }
  try {
    return JSON.parse(text!) as unknown;
  } catch {
    throw new UsageError('--masks must be JSON, for example \'[{"x":0.6,"y":0.8,"width":0.4,"height":0.15,"mode":"blur"}]\'');
  }
}

/** Shape masks (rotoscoping) arrive as inline JSON or a JSON file; `[]` clears them. */
function maskArg(context: CommandContext): unknown {
  const { parsed, io } = context;
  const inline = value(parsed, 'mask');
  const file = value(parsed, 'mask-file');
  if (inline !== undefined && file !== undefined) {
    throw new UsageError('pass either --mask or --mask-file, not both');
  }
  if (inline === undefined && file === undefined) return undefined;
  let text = inline;
  if (file !== undefined) {
    try {
      text = readFileSync(resolve(io.cwd, file), 'utf8');
    } catch {
      throw new UsageError(`cannot read mask file "${file}"`);
    }
  }
  try {
    return JSON.parse(text!) as unknown;
  } catch {
    throw new UsageError(
      '--mask must be JSON, for example \'[{"shape":"ellipse","points":[{"x":0.3,"y":0.3},{"x":0.7,"y":0.7}],"feather":0.04,"mode":"blur","blurRadius":12}]\'',
    );
  }
}

/** Three-band EQ arrives as inline JSON or a JSON file; flat gains clear it. */
function eqArg(context: CommandContext): unknown {
  const { parsed, io } = context;
  const inline = value(parsed, 'eq');
  const file = value(parsed, 'eq-file');
  if (inline !== undefined && file !== undefined) {
    throw new UsageError('pass either --eq or --eq-file, not both');
  }
  if (inline === undefined && file === undefined) return undefined;
  let text = inline;
  if (file !== undefined) {
    try {
      text = readFileSync(resolve(io.cwd, file), 'utf8');
    } catch {
      throw new UsageError(`cannot read eq file "${file}"`);
    }
  }
  try {
    return JSON.parse(text!) as unknown;
  } catch {
    throw new UsageError('--eq must be JSON, for example \'{"low":6,"mid":-3,"high":2}\'');
  }
}

/** Ducking arrives as inline JSON, a JSON file, or `null` to clear it. */
function duckArg(context: CommandContext): unknown {
  const { parsed, io } = context;
  const inline = value(parsed, 'duck');
  const file = value(parsed, 'duck-file');
  if (inline !== undefined && file !== undefined) {
    throw new UsageError('pass either --duck or --duck-file, not both');
  }
  if (inline === undefined && file === undefined) return undefined;
  let text = inline;
  if (file !== undefined) {
    try {
      text = readFileSync(resolve(io.cwd, file), 'utf8');
    } catch {
      throw new UsageError(`cannot read duck file "${file}"`);
    }
  }
  try {
    return JSON.parse(text!) as unknown;
  } catch {
    throw new UsageError('--duck must be JSON, for example \'{"by":"trk_voice","amount":12}\' or null');
  }
}

/** Inline JSON or a JSON file for one flag pair (--name / --name-file); null clears. */
function jsonArg(context: CommandContext, name: string, example: string): unknown {
  const { parsed, io } = context;
  const inline = value(parsed, name);
  const file = value(parsed, `${name}-file`);
  if (inline !== undefined && file !== undefined) {
    throw new UsageError(`pass either --${name} or --${name}-file, not both`);
  }
  if (inline === undefined && file === undefined) return undefined;
  let text = inline;
  if (file !== undefined) {
    try {
      text = readFileSync(resolve(io.cwd, file), 'utf8');
    } catch {
      throw new UsageError(`cannot read ${name} file "${file}"`);
    }
  }
  try {
    return JSON.parse(text!) as unknown;
  } catch {
    throw new UsageError(`--${name} must be JSON, for example ${example}`);
  }
}

/** Advanced grade arrives as inline JSON or a JSON file; {} resets every grade field. */
function gradeArg(context: CommandContext): unknown {
  const { parsed, io } = context;
  const inline = value(parsed, 'grade');
  const file = value(parsed, 'grade-file');
  if (inline !== undefined && file !== undefined) {
    throw new UsageError('pass either --grade or --grade-file, not both');
  }
  if (inline === undefined && file === undefined) return undefined;
  let text = inline;
  if (file !== undefined) {
    try {
      text = readFileSync(resolve(io.cwd, file), 'utf8');
    } catch {
      throw new UsageError(`cannot read grade file "${file}"`);
    }
  }
  try {
    return JSON.parse(text!) as unknown;
  } catch {
    throw new UsageError('--grade must be JSON, for example \'{"exposure":0.5,"effects":{"vignette":0.4}}\'');
  }
}

/** Visual effects arrive as inline JSON or a JSON file; `[]` clears them. */
function effectsArg(context: CommandContext): unknown {
  const { parsed, io } = context;
  const inline = value(parsed, 'effects');
  const file = value(parsed, 'effects-file');
  if (inline !== undefined && file !== undefined) {
    throw new UsageError('pass either --effects or --effects-file, not both');
  }
  if (inline === undefined && file === undefined) return undefined;
  let text = inline;
  if (file !== undefined) {
    try {
      text = readFileSync(resolve(io.cwd, file), 'utf8');
    } catch {
      throw new UsageError(`cannot read effects file "${file}"`);
    }
  }
  try {
    return JSON.parse(text!) as unknown;
  } catch {
    throw new UsageError('--effects must be JSON, for example \'[{"id":"rgb-split","strength":1}]\'');
  }
}

/** Third-party VFX plug-in effects arrive as inline JSON or a JSON file; `[]` clears them. */
function pluginEffectsArg(context: CommandContext): unknown {
  const { parsed, io } = context;
  const inline = value(parsed, 'plugin-effects');
  const file = value(parsed, 'plugin-effects-file');
  if (inline !== undefined && file !== undefined) {
    throw new UsageError('pass either --plugin-effects or --plugin-effects-file, not both');
  }
  if (inline === undefined && file === undefined) return undefined;
  let text = inline;
  if (file !== undefined) {
    try {
      text = readFileSync(resolve(io.cwd, file), 'utf8');
    } catch {
      throw new UsageError(`cannot read plugin effects file "${file}"`);
    }
  }
  try {
    return JSON.parse(text!) as unknown;
  } catch {
    throw new UsageError('--plugin-effects must be JSON, for example \'[{"plugin":"acme.fx","effect":"red-gain","params":{"gain":2}}]\'');
  }
}

/** Exposed template values for a comp clip whose composition has a template (A46); `{}` or null clears. */
function templateValuesArg(context: CommandContext): unknown {
  const text = value(context.parsed, 'template-values');
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new UsageError('--template-values must be JSON, for example \'{"title":"Hello","accent":"#ffcc00"}\'');
  }
}

/** `set` is the field-by-field edit: numeric clip fields, motion, blend, effects, transition, keyframes, the colour key, grade, frame bars, rectangular masks, shape masks and sound extras, and booleans for the track itself. */
export async function setCommand(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed } = context;
  const target = parsed.positionals[1];
  const id = parsed.positionals[2];
  if (id === undefined || (target !== 'clip' && target !== 'track')) {
    throw new UsageError('set needs "clip <id>" or "track <id>" after the project directory');
  }

  if (target === 'clip') {
    const args: Record<string, unknown> = { clipId: id };
    const compId = value(parsed, 'comp-id');
    if (compId !== undefined) args.compId = compId === 'none' || compId === 'null' ? null : compId;
    for (const name of CLIP_FLAGS) {
      if (value(parsed, name) !== undefined) args[field(name)] = number(parsed, name);
    }
    const motion = value(parsed, 'motion');
    if (motion !== undefined) args.motion = motion;
    const motionEdge = value(parsed, 'motion-edge');
    if (motionEdge !== undefined) args.motionEdge = motionEdge;
    const blend = value(parsed, 'blend');
    if (blend !== undefined) args.blend = blend;
    const effects = effectsArg(context);
    if (effects !== undefined) args.effects = effects;
    const pluginEffects = pluginEffectsArg(context);
    if (pluginEffects !== undefined) args.pluginEffects = pluginEffects;
    const templateValues = templateValuesArg(context);
    if (templateValues !== undefined) args.templateValues = templateValues;
    const transition = value(parsed, 'transition');
    if (transition !== undefined) {
      if (transition === 'none' || transition === 'null') args.transition = null;
      else {
        try {
          args.transition = JSON.parse(transition) as unknown;
        } catch {
          throw new UsageError('--transition must be JSON like \'{"kind":"wipe-left","duration":0.4}\' or "none"');
        }
      }
    }
    const keyframes = keyframesArg(context);
    if (keyframes !== undefined) args.keyframes = keyframes;
    const selective = selectiveArg(context);
    if (selective !== undefined) args.selective = selective;
    const bars = barsArg(context);
    if (bars !== undefined) args.bars = bars;
    const masks = masksArg(context);
    if (masks !== undefined) args.masks = masks;
    const mask = maskArg(context);
    if (mask !== undefined) args.mask = mask;
    const matte = value(parsed, 'matte');
    const matteMode = value(parsed, 'matte-mode');
    if (matte !== undefined || matteMode !== undefined) {
      if (matteMode !== undefined && !['alpha', 'alpha-inverted', 'luma', 'luma-inverted'].includes(matteMode)) {
        throw new UsageError('--matte-mode must be alpha, alpha-inverted, luma or luma-inverted');
      }
      if (matte === 'none' || matte === 'null') {
        if (matteMode !== undefined) throw new UsageError('--matte-mode needs a matte layer; drop --matte none');
        args.matte = null;
      } else if (matte !== undefined) {
        args.matte = { clipId: matte, mode: matteMode ?? 'alpha' };
      } else {
        const current = store.read();
        const found = [...current.tracks, ...current.compositions.flatMap((comp) => comp.tracks)]
          .flatMap((track) => track.clips)
          .find((clip) => clip.id === id);
        if (!found || found.matte === null) {
          throw new UsageError(`clip ${id} has no matte layer; pass --matte <clipId> with --matte-mode`);
        }
        args.matte = { ...found.matte, mode: matteMode };
      }
    }
    const eq = eqArg(context);
    if (eq !== undefined) args.eq = eq;
    const eqBands = jsonArg(context, 'eq-bands', '\'[{"kind":"peaking","hz":250,"gain":-3,"q":1.2}]\' or []');
    if (eqBands !== undefined) args.eqBands = eqBands;
    const duck = duckArg(context);
    if (duck !== undefined) args.duck = duck;
    const reverb = jsonArg(context, 'reverb', '\'{"send":0.5,"decay":2}\' or null');
    if (reverb !== undefined) args.reverb = reverb;
    const compressor = jsonArg(context, 'compressor', '\'{"threshold":-18,"ratio":4}\' or null');
    if (compressor !== undefined) args.compressor = compressor;
    const multiband = jsonArg(context, 'multiband', '\'{"lowHz":200,"highHz":4000,"low":{"ratio":4}}\' or null');
    if (multiband !== undefined) args.multiband = multiband;
    const grade = gradeArg(context);
    if (grade !== undefined) args.grade = grade;
    if (parsed.switches.has('above-text')) args.aboveText = true;
    else if (parsed.switches.has('no-above-text')) args.aboveText = false;
    if (parsed.switches.has('adjustment')) args.adjustment = true;
    else if (parsed.switches.has('no-adjustment')) args.adjustment = false;
    const parent = value(parsed, 'parent');
    if (parent !== undefined) args.parentId = parent === 'none' || parent === 'null' ? null : parent;
    if (parsed.switches.has('null')) args.nullObject = true;
    else if (parsed.switches.has('no-null')) args.nullObject = false;
    const group = value(parsed, 'group');
    if (group !== undefined) args.groupId = group === 'none' || group === 'null' ? null : group;
    if (parsed.switches.has('auto-fill')) args.autoFill = true;
    const textArgs = textStyleArgs(parsed, 'text');
    if (Object.keys(args).length === 1 && Object.keys(textArgs).length === 0) {
      throw new UsageError(
        `set clip needs one of ${CLIP_FLAGS.map((name) => `--${name}`).join(', ')}, --motion, --motion-edge, --shutter-angle, --shutter-samples, --shutter-phase, --blend, --effects, --effects-file, --plugin-effects, --plugin-effects-file, --template-values, --transition, --keyframes, --keyframes-file, --selective, --selective-file, --bars, --bars-file, --masks, --masks-file, --mask, --mask-file, --matte, --matte-mode, --eq, --eq-file, --eq-bands, --eq-bands-file, --duck, --duck-file, --reverb, --reverb-file, --compressor, --compressor-file, --multiband, --multiband-file, --grade, --grade-file, --comp-id, --above-text, --no-above-text, --adjustment or --no-adjustment, --parent, --null or --no-null, --group, --auto-fill, or a text style flag such as --font, --font-size, --color, --bold, --fill, --glow, --texture, --font-variations, --text-x or --text-y`,
      );
    }
    const ops: OpInvocation[] = [];
    if (Object.keys(args).length > 1) ops.push({ op: 'clip.update', args });
    if (Object.keys(textArgs).length > 0) {
      const current = store.read();
      const found = [...current.tracks, ...current.compositions.flatMap((comp) => comp.tracks)]
        .flatMap((track) => track.clips)
        .find((clip) => clip.id === id);
      if (!found || found.text === null) {
        throw new UsageError(`clip ${id} has no text block; text style flags such as --font/--font-size need a caption clip`);
      }
      ops.push({ op: 'clip.setText', args: { clipId: id, value: found.text.value, ...textArgs } });
    }
    const result = await store.apply({ author, ops });
    return { project: result.project, note: `Updated ${id}.` };
  }

  const args: Record<string, unknown> = { trackId: id };
  const name = value(parsed, 'name');
  if (name !== undefined) args.name = name;
  if (value(parsed, 'index') !== undefined) args.index = number(parsed, 'index');
  for (const flag of TRACK_SWITCHES) {
    if (parsed.switches.has(flag)) args[flag] = true;
    else if (parsed.switches.has(`no-${flag}`)) args[flag] = false;
  }
  if (Object.keys(args).length === 1) {
    throw new UsageError('set track needs --name, --index, --locked, --hidden or --muted');
  }
  const result = await store.apply({ author, ops: [{ op: 'track.update', args }] });
  return { project: result.project, note: `Updated track ${id}.` };
}
