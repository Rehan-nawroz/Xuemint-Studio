import {
  PARTICLE_BLENDS,
  PARTICLE_FADES,
  PARTICLE_PRESETS,
  PARTICLE_SHAPES,
  XuemintError,
  resolveParticleLayer,
  type Clip,
  type ParticleLayer,
  type Project,
} from '@xuemint/schema';
import { particlePlacementOps } from '@xuemint/core';
import { UsageError, number, value } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

const NUMBER_FLAGS = [
  'count',
  'seed',
  'direction',
  'spread',
  'speed',
  'gravity',
  'wind',
  'turbulence',
  'lifetime',
  'size',
  'size-variance',
  'opacity',
  'trail',
] as const;

const FIELD_OF: Record<(typeof NUMBER_FLAGS)[number], keyof ParticleLayer> = {
  count: 'count',
  seed: 'seed',
  direction: 'direction',
  spread: 'spread',
  speed: 'speed',
  gravity: 'gravity',
  wind: 'wind',
  turbulence: 'turbulence',
  lifetime: 'lifetime',
  size: 'size',
  'size-variance': 'sizeVariance',
  opacity: 'opacity',
  trail: 'trail',
};

function findClip(project: Project, clipId: string): Clip {
  const tracks = [...project.tracks, ...project.compositions.flatMap((comp) => comp.tracks)];
  for (const track of tracks) {
    const clip = track.clips.find((candidate) => candidate.id === clipId);
    if (clip !== undefined) return clip;
  }
  throw new XuemintError('CLIP_NOT_FOUND', `Clip ${clipId} is not in this project.`, { clipId });
}

function particlesOf(project: Project, clipId: string): ParticleLayer {
  const clip = findClip(project, clipId);
  if (clip.particles === null) {
    throw new XuemintError('NOT_PARTICLE_CLIP', `Clip ${clipId} has no particle layer; only particle clips can be edited.`, { clipId });
  }
  return clip.particles;
}

function choice<T extends string>(flag: string, raw: string, allowed: readonly T[]): T {
  if (!(allowed as readonly string[]).includes(raw)) {
    throw new UsageError(`--${flag} must be one of ${allowed.join(', ')}`);
  }
  return raw as T;
}

/** `particles` adds a particle layer, edits its settings, or prints them. */
export async function particlesCommand(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed } = context;
  const action = parsed.positionals[1];
  if (action === 'add') {
    const project = store.read();
    const preset = choice('preset', value(parsed, 'preset') ?? 'dust', PARTICLE_PRESETS);
    const at = number(parsed, 'at', 0);
    const duration = number(parsed, 'duration', 4);
    const track = value(parsed, 'track');
    const spriteRaw = value(parsed, 'sprite');
    const sprite = spriteRaw === undefined || spriteRaw === 'none' ? undefined : spriteRaw;
    const placement = particlePlacementOps(project, at, preset, duration, track, sprite);
    const result = await store.apply({ author, ops: placement.ops });
    return {
      project: result.project,
      note: `Added a ${preset} particle layer ${placement.clipId} on ${placement.trackId} at ${placement.start}s.`,
    };
  }
  if (action === 'set') {
    const clipId = parsed.positionals[2];
    if (clipId === undefined) {
      throw new UsageError(
        'particles set needs a clip id: particles <dir> set <clipId> [--preset dust|sparks|snow|confetti|smoke|trail|crowd|bokeh|light-leak|streak] [--count 60] [--seed 1] [--emitter x,y,w,h] [--direction -90] [--spread 180] [--speed 0.04] [--gravity -0.01] [--wind 0] [--turbulence 0.3] [--lifetime 6] [--size 0.006] [--size-variance 0.5] [--color #fff4d6] [--color2 #ffffff] [--opacity 0.8] [--shape circle|square|spark|snowflake|confetti|smoke|bokeh|streak] [--sprite <assetId>|none] [--blend normal|add|screen] [--fade none|in|out|both] [--trail 0] [--loop|--no-loop]',
      );
    }
    const project = store.read();
    const layer = particlesOf(project, clipId);
    const next: Record<string, unknown> = { ...layer };
    let changed = false;
    const presetRaw = value(parsed, 'preset');
    if (presetRaw !== undefined) {
      next.preset = choice('preset', presetRaw, PARTICLE_PRESETS);
      changed = true;
    }
    for (const flag of NUMBER_FLAGS) {
      if (value(parsed, flag) !== undefined) {
        next[FIELD_OF[flag]] = number(parsed, flag);
        changed = true;
      }
    }
    const shapeRaw = value(parsed, 'shape');
    if (shapeRaw !== undefined) {
      next.shape = choice('shape', shapeRaw, PARTICLE_SHAPES);
      changed = true;
    }
    const spriteRaw = value(parsed, 'sprite');
    if (spriteRaw !== undefined) {
      next.sprite = spriteRaw === 'none' ? null : spriteRaw;
      changed = true;
    }
    const blendRaw = value(parsed, 'blend');
    if (blendRaw !== undefined) {
      next.blend = choice('blend', blendRaw, PARTICLE_BLENDS);
      changed = true;
    }
    const fadeRaw = value(parsed, 'fade');
    if (fadeRaw !== undefined) {
      next.fade = choice('fade', fadeRaw, PARTICLE_FADES);
      changed = true;
    }
    const color = value(parsed, 'color');
    if (color !== undefined) {
      next.color = color;
      changed = true;
    }
    const color2 = value(parsed, 'color2');
    if (color2 !== undefined) {
      next.color2 = color2;
      changed = true;
    }
    const emitterRaw = value(parsed, 'emitter');
    if (emitterRaw !== undefined) {
      const parts = emitterRaw.split(',').map((part) => Number(part.trim()));
      if (parts.length !== 4 || parts.some((part) => !Number.isFinite(part))) {
        throw new UsageError('--emitter must be four numbers: x,y,width,height (0..1)');
      }
      next.emitter = { x: parts[0], y: parts[1], width: parts[2], height: parts[3] };
      changed = true;
    }
    if (parsed.switches.has('loop')) {
      next.loop = true;
      changed = true;
    }
    if (parsed.switches.has('no-loop')) {
      next.loop = false;
      changed = true;
    }
    if (!changed) {
      throw new UsageError(
        'particles set needs one of --preset, --count, --seed, --emitter, --direction, --spread, --speed, --gravity, --wind, --turbulence, --lifetime, --size, --size-variance, --color, --color2, --opacity, --shape, --sprite, --blend, --fade, --trail or --loop/--no-loop',
      );
    }
    const result = await store.apply({ author, ops: [{ op: 'clip.setParticles', args: { clipId, particles: next } }] });
    return { project: result.project, note: `Updated particles ${clipId}.` };
  }
  if (action === 'show') {
    const clipId = parsed.positionals[2];
    if (clipId === undefined) throw new UsageError('particles show needs a clip id: particles <dir> show <clipId>');
    const project = store.read();
    const layer = particlesOf(project, clipId);
    return { project, note: '', raw: JSON.stringify({ layer, resolved: resolveParticleLayer(layer) }, null, 2) };
  }
  throw new UsageError('particles needs add, set <clipId> or show <clipId>');
}
