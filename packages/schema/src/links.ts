/**
 * Declarative property links and procedural generators (A26): a clip or layer-group property can
 * follow another property (with an optional delay), or be driven by a seeded wiggle, loop,
 * oscillate, ramp or random generator, through a scale/offset/clamp map. Links are pure data —
 * no arbitrary code — and the same formulas drive the Stage preview and the renderer.
 */
import { z } from 'zod';
import { evaluateKeyframes, type Keyframe } from './keyframes.js';
import { evaluateMotion, type Motion } from './motion.js';
import { groupOf, groupOpacityAt, groupSpan, groupTransformAt, type LayerGroup } from './groups.js';
import type { AudioAnalysis } from './audio.js';
import { dataSeriesFor, type DataSeries } from './data.js';
import { TRACK_PROPERTIES, trackFor, trackValueAt, type MotionTrack } from './tracking.js';

/** How many links one film may carry. */
export const MAX_LINKS = 128;

/** How deep a chain of property links may go. */
export const LINK_DEPTH = 8;

/** Properties a link can drive on a clip. */
export const CLIP_LINK_TARGETS = ['x', 'y', 'scale', 'rotation', 'opacity', 'volume'] as const;

/** Properties a link can drive on a layer group. */
export const GROUP_LINK_TARGETS = ['x', 'y', 'scale', 'rotation', 'opacity'] as const;

/** Properties a link can read from a clip (targets plus the grade/look/motion sliders). */
export const CLIP_LINK_SOURCES = [
  'x',
  'y',
  'scale',
  'rotation',
  'opacity',
  'volume',
  'brightness',
  'contrast',
  'saturation',
  'temperature',
  'invert',
  'lookStrength',
  'motionStrength',
] as const;

/** Properties a link can read from a layer group. */
export const GROUP_LINK_SOURCES = [
  'x',
  'y',
  'scale',
  'rotation',
  'opacity',
  'brightness',
  'contrast',
  'saturation',
  'temperature',
  'invert',
  'lookStrength',
  'motionStrength',
] as const;

export type ClipLinkTarget = (typeof CLIP_LINK_TARGETS)[number];
export type GroupLinkTarget = (typeof GROUP_LINK_TARGETS)[number];
export type ClipLinkSource = (typeof CLIP_LINK_SOURCES)[number];
export type GroupLinkSource = (typeof GROUP_LINK_SOURCES)[number];

/** Valid ranges for every linkable property; the map clamps to these unless it overrides them. */
export const LINK_PROPERTY_RANGES: Record<string, { min: number; max: number }> = {
  x: { min: 0, max: 1 },
  y: { min: 0, max: 1 },
  scale: { min: 0.05, max: 10 },
  rotation: { min: -360, max: 360 },
  opacity: { min: 0, max: 1 },
  volume: { min: 0, max: 4 },
  brightness: { min: -1, max: 1 },
  contrast: { min: -0.9, max: 2 },
  saturation: { min: -1, max: 2 },
  temperature: { min: -1, max: 1 },
  invert: { min: 0, max: 1 },
  lookStrength: { min: 0, max: 1 },
  motionStrength: { min: 0, max: 2 },
};

export const LinkTargetSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('clip'),
      clipId: z.string().min(1),
      property: z.enum(CLIP_LINK_TARGETS),
    })
    .strict(),
  z
    .object({
      kind: z.literal('group'),
      groupId: z.string().min(1),
      property: z.enum(GROUP_LINK_TARGETS),
    })
    .strict(),
]);

export type LinkTarget = z.infer<typeof LinkTargetSchema>;

const delaySchema = z.number().finite().min(-600).max(600).default(0);

export const WiggleSourceSchema = z
  .object({
    kind: z.literal('wiggle'),
    frequency: z.number().finite().min(0.01).max(20).default(2),
    amplitude: z.number().finite().min(0).max(360).default(0.05),
    seed: z.number().int().min(0).max(9999).default(1),
    octaves: z.number().int().min(1).max(4).default(1),
  })
  .strict();

export const LoopSourceSchema = z
  .object({
    kind: z.literal('loop'),
    period: z.number().finite().min(0.05).max(600).default(2),
    from: z.number().finite().min(-10000).max(10000).default(0),
    to: z.number().finite().min(-10000).max(10000).default(1),
    ease: z.enum(['linear', 'ease-in-out']).default('linear'),
  })
  .strict();

export const OscillateSourceSchema = z
  .object({
    kind: z.literal('oscillate'),
    frequency: z.number().finite().min(0.01).max(20).default(1),
    amplitude: z.number().finite().min(0).max(360).default(0.05),
    phase: z.number().finite().min(0).max(1).default(0),
    waveform: z.enum(['sine', 'triangle', 'square']).default('sine'),
  })
  .strict();

export const RampSourceSchema = z
  .object({
    kind: z.literal('ramp'),
    from: z.number().finite().min(-10000).max(10000).default(0),
    to: z.number().finite().min(-10000).max(10000).default(1),
    start: z.number().finite().min(0).max(10000).default(0),
    end: z.number().finite().min(0).max(10000).default(1),
    ease: z.enum(['linear', 'ease-in', 'ease-out', 'ease-in-out', 'hold']).default('linear'),
  })
  .strict();

export const RandomSourceSchema = z
  .object({
    kind: z.literal('random'),
    seed: z.number().int().min(0).max(9999).default(1),
    min: z.number().finite().min(-10000).max(10000).default(0),
    max: z.number().finite().min(-10000).max(10000).default(1),
    hold: z.number().finite().min(0).max(600).default(0),
  })
  .strict();

/**
 * An audio-driven source (A28): beats, onsets or the normalised energy envelope of a root-film
 * clip's audio analysis. Beat/onset events become impulses with an attack ramp and a linear
 * decay; energy is the interpolated envelope. `delay` shifts the source later in film time.
 */
/**
 * A counter (A30): an eased ramp from `from` to `to` over `start..end` film seconds, quantised
 * to `step` toward the travel direction (exact `to` once the ramp ends).
 */
export const CounterSourceSchema = z
  .object({
    kind: z.literal('counter'),
    from: z.number().finite().min(-10000).max(10000).default(0),
    to: z.number().finite().min(-10000).max(10000).default(100),
    start: z.number().finite().min(0).max(10000).default(0),
    end: z.number().finite().min(0).max(10000).default(1),
    step: z.number().finite().min(0.001).max(10000).default(1),
    ease: z.enum(['linear', 'ease-in', 'ease-out', 'ease-in-out', 'hold']).default('linear'),
  })
  .strict();

/**
 * A data-driven value (A30): step through a named series in the project data table every `hold`
 * seconds, wrapping when `loop` is set and holding the last value otherwise.
 */
export const DataSourceSchema = z
  .object({
    kind: z.literal('data'),
    key: z.string().min(1).max(64),
    hold: z.number().finite().min(0.01).max(600).default(0.5),
    loop: z.boolean().default(true),
  })
  .strict();

export const AudioSourceSchema = z
  .object({
    kind: z.literal('audio'),
    clipId: z.string().min(1),
    feature: z.enum(['beat', 'onset', 'energy']).default('beat'),
    attack: z.number().finite().min(0).max(2).default(0),
    decay: z.number().finite().min(0.01).max(10).default(0.2),
    delay: delaySchema,
  })
  .strict();

/** A motion-track source (A36): reads x, y, scale or rotation from a stored track on its source clock. */
export const TrackSourceSchema = z
  .object({
    kind: z.literal('track'),
    trackId: z.string().min(1),
    property: z.enum(TRACK_PROPERTIES).default('x'),
    delay: delaySchema,
  })
  .strict();

export const LinkSourceSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('clip'),
      clipId: z.string().min(1),
      property: z.enum(CLIP_LINK_SOURCES),
      delay: delaySchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('group'),
      groupId: z.string().min(1),
      property: z.enum(GROUP_LINK_SOURCES),
      delay: delaySchema,
    })
    .strict(),
  WiggleSourceSchema,
  LoopSourceSchema,
  OscillateSourceSchema,
  RampSourceSchema,
  RandomSourceSchema,
  CounterSourceSchema,
  DataSourceSchema,
  AudioSourceSchema,
  TrackSourceSchema,
]);

export type LinkSource = z.infer<typeof LinkSourceSchema>;
export type AudioSource = z.infer<typeof AudioSourceSchema>;
export type TrackSource = z.infer<typeof TrackSourceSchema>;
export type CounterSource = z.infer<typeof CounterSourceSchema>;
export type DataSource = z.infer<typeof DataSourceSchema>;

export const LinkMapSchema = z
  .object({
    scale: z.number().finite().min(-1000).max(1000).default(1),
    offset: z.number().finite().min(-10000).max(10000).default(0),
    min: z.number().finite().min(-10000).max(10000).optional(),
    max: z.number().finite().min(-10000).max(10000).optional(),
    clamp: z.boolean().default(true),
  })
  .strict()
  .superRefine((map, ctx) => {
    if (map.min !== undefined && map.max !== undefined && map.min > map.max) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['min'], message: 'Link map min must not exceed max.' });
    }
  })
  .default({});

export type LinkMap = z.infer<typeof LinkMapSchema>;

export const LinkSchema = z
  .object({
    id: z.string().min(1),
    target: LinkTargetSchema,
    source: LinkSourceSchema,
    map: LinkMapSchema,
    enabled: z.boolean().default(true),
  })
  .strict();

export type Link = z.infer<typeof LinkSchema>;

/** A clip shape the link evaluator needs; loose so schema, renderer and UI can pass their clips. */
export interface LinkClipLike {
  id: string;
  assetId?: string | null;
  start: number;
  duration: number;
  in: number;
  speed: number;
  x: number;
  y: number;
  scale: number;
  rotation: number;
  opacity: number;
  volume: number;
  brightness: number;
  contrast: number;
  saturation: number;
  temperature: number;
  invert: number;
  lookStrength: number;
  motionStrength: number;
  motion: Motion;
  keyframes: {
    x?: readonly Keyframe[];
    y?: readonly Keyframe[];
    scale?: readonly Keyframe[];
    rotation?: readonly Keyframe[];
    opacity?: readonly Keyframe[];
    volume?: readonly Keyframe[];
  };
  text?: unknown;
  adjustment?: boolean;
}

export interface LinkTrackLike<T extends LinkClipLike = LinkClipLike> {
  kind?: string;
  clips: readonly T[];
}

export interface LinkAssetLike {
  id: string;
  kind?: string;
  hasAudio?: boolean;
}

export interface LinkProjectLike {
  tracks: readonly LinkTrackLike[];
  groups?: readonly LayerGroup[];
  links?: readonly Link[];
  assets?: readonly LinkAssetLike[];
  audio?: readonly AudioAnalysis[];
  data?: readonly DataSeries[];
  motionTracks?: readonly MotionTrack[];
}

/** Stable key for one linkable property: `clip:<id>:<property>` or `group:<id>:<property>`. */
export function linkTargetKey(target: LinkTarget): string {
  return target.kind === 'clip' ? `clip:${target.clipId}:${target.property}` : `group:${target.groupId}:${target.property}`;
}

function rootClipEntry(project: LinkProjectLike, clipId: string): { clip: LinkClipLike; track: LinkTrackLike } | undefined {
  for (const track of project.tracks) {
    const clip = track.clips.find((candidate) => candidate.id === clipId);
    if (clip !== undefined) return { clip, track };
  }
  return undefined;
}

/** Why a clip cannot be a link target, or null when it can. */
function targetClipProblem(entry: { clip: LinkClipLike; track: LinkTrackLike }, property: string): string | null {
  const { clip, track } = entry;
  if (track.kind !== undefined && track.kind !== 'video' && track.kind !== 'audio') {
    return `Clip ${clip.id} sits on a ${track.kind} track; links drive picture and sound clips on the film timeline.`;
  }
  if (clip.text != null) return `Clip ${clip.id} is a text layer; text layers keep their own animation and cannot be linked.`;
  if (clip.adjustment === true) {
    return `Clip ${clip.id} is an adjustment layer; adjustment layers have no transform and cannot be linked.`;
  }
  if (track.kind === 'audio' && property !== 'volume') {
    return `Clip ${clip.id} sits on an audio track; audio clips can only link volume, not ${property}.`;
  }
  return null;
}

/**
 * Validate the link table against the film: max count, unique ids, one link per target, root-film
 * clips/groups only, no self-links, no cycles and a bounded chain depth.
 */
export function linkTableProblem(project: LinkProjectLike): string | null {
  const links = project.links ?? [];
  if (links.length > MAX_LINKS) return `A film may carry at most ${MAX_LINKS} links (${links.length} given).`;
  const ids = new Set<string>();
  const byTarget = new Map<string, Link>();
  for (const link of links) {
    if (ids.has(link.id)) return `Link id ${link.id} is used more than once; link ids are unique.`;
    ids.add(link.id);
    const key = linkTargetKey(link.target);
    if (byTarget.has(key)) return `Property ${key} already has a link; a property takes one link (update or remove it first).`;
    byTarget.set(key, link);
    if (link.target.kind === 'clip') {
      const entry = rootClipEntry(project, link.target.clipId);
      if (entry === undefined) {
        return `Link target clip ${link.target.clipId} was not found on the film timeline; links apply to root-film clips.`;
      }
      const problem = targetClipProblem(entry, link.target.property);
      if (problem !== null) return problem;
    } else if (groupOf(project, link.target.groupId) === undefined) {
      return `Link target layer group ${link.target.groupId} was not found.`;
    }
    if (link.source.kind === 'clip') {
      if (rootClipEntry(project, link.source.clipId) === undefined) {
        return `Link source clip ${link.source.clipId} was not found on the film timeline; links read root-film clips.`;
      }
    } else if (link.source.kind === 'group' && groupOf(project, link.source.groupId) === undefined) {
      return `Link source layer group ${link.source.groupId} was not found.`;
    } else if (link.source.kind === 'data') {
      if (dataSeriesFor(project, link.source.key) === undefined) {
        return `Link data source "${link.source.key}" is not in the project data table; add it with data.set first.`;
      }
    } else if (link.source.kind === 'audio') {
      const entry = rootClipEntry(project, link.source.clipId);
      if (entry === undefined) {
        return `Link audio source clip ${link.source.clipId} was not found on the film timeline; links read root-film clips.`;
      }
      const assetId = entry.clip.assetId ?? null;
      const asset = assetId === null ? undefined : (project.assets ?? []).find((candidate) => candidate.id === assetId);
      if (asset === undefined) return `Link audio source clip ${link.source.clipId} has no media asset to analyse.`;
      if (asset.kind === 'image' || (asset.kind === 'video' && asset.hasAudio !== true)) {
        return `Link audio source clip ${link.source.clipId} has no sound to analyse.`;
      }
      if (!(project.audio ?? []).some((candidate) => candidate.assetId === assetId)) {
        return `Asset ${assetId} has no audio analysis yet; run audio_beats with store: true (or CLI beats --store) first.`;
      }
    } else if (link.source.kind === 'track') {
      if (trackFor(project, link.source.trackId) === undefined) {
        return `Link track source ${link.source.trackId} was not found; add a motion track with track.add first.`;
      }
    }
  }
  for (const link of links) {
    const seen = new Set<string>([linkTargetKey(link.target)]);
    let current: Link | undefined = link;
    let depth = 0;
    while (current !== undefined) {
      const source = current.source;
      if (source.kind !== 'clip' && source.kind !== 'group') break;
      const nextKey = source.kind === 'clip' ? `clip:${source.clipId}:${source.property}` : `group:${source.groupId}:${source.property}`;
      if (seen.has(nextKey)) return `Link cycle: ${[...seen, nextKey].join(' → ')}.`;
      seen.add(nextKey);
      depth += 1;
      if (depth > LINK_DEPTH) return `Link chain for ${linkTargetKey(link.target)} is deeper than ${LINK_DEPTH} levels.`;
      current = byTarget.get(nextKey);
    }
  }
  return null;
}

/** The enabled link driving a target property, or undefined. */
export function linkFor(project: LinkProjectLike, target: LinkTarget): Link | undefined {
  const key = linkTargetKey(target);
  return (project.links ?? []).find((link) => link.enabled && linkTargetKey(link.target) === key);
}

function frac(value: number): number {
  return value - Math.floor(value);
}

/** Deterministic 0..1 hash shared with the renderer's ffmpeg expression. */
export function linkHash01(seed: number, n: number): number {
  const value = Math.sin(n * 12.9898 + seed * 78.233) * 43758.5453;
  return value - Math.floor(value);
}

/** Seeded piecewise-linear value noise in -1..1, octaves halving amplitude and doubling frequency. */
export function wiggleValue(frequency: number, amplitude: number, seed: number, octaves: number, at: number): number {
  let sum = 0;
  let norm = 0;
  let amp = 1;
  let freq = frequency;
  for (let octave = 0; octave < octaves; octave += 1) {
    const x = at * freq;
    const n = Math.floor(x);
    const f = x - n;
    const a = linkHash01(seed + octave * 101, n);
    const b = linkHash01(seed + octave * 101, n + 1);
    sum += amp * (2 * (a + (b - a) * f) - 1);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return amplitude * (sum / norm);
}

export function oscillateValue(
  frequency: number,
  amplitude: number,
  phase: number,
  waveform: 'sine' | 'triangle' | 'square',
  at: number,
): number {
  const u = frequency * at + phase;
  const s = Math.sin(2 * Math.PI * u);
  if (waveform === 'square') return amplitude * (s >= 0 ? 1 : -1);
  if (waveform === 'triangle') return amplitude * (1 - 4 * Math.abs(frac(u + 0.25) - 0.5));
  return amplitude * s;
}

export function loopValue(period: number, from: number, to: number, ease: 'linear' | 'ease-in-out', at: number): number {
  const p = frac(at / period);
  const e = ease === 'ease-in-out' ? p * p * (3 - 2 * p) : p;
  return from + (to - from) * e;
}

export function rampValue(
  from: number,
  to: number,
  start: number,
  end: number,
  ease: 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out' | 'hold',
  at: number,
): number {
  if (end <= start) return at < end ? from : to;
  const p = Math.min(1, Math.max(0, (at - start) / (end - start)));
  switch (ease) {
    case 'ease-in':
      return from + (to - from) * p * p;
    case 'ease-out':
      return to - (to - from) * (1 - p) * (1 - p);
    case 'ease-in-out':
      return from + (to - from) * p * p * (3 - 2 * p);
    case 'hold':
      return at < end ? from : to;
    default:
      return from + (to - from) * p;
  }
}

export function randomValue(seed: number, min: number, max: number, hold: number, at: number): number {
  const n = hold > 0 ? Math.floor(at / hold) : 0;
  return min + (max - min) * linkHash01(seed, n);
}

/** A counter (A30): an eased ramp quantised to `step` toward the travel direction, exact `to` at the end. */
export function counterValue(
  from: number,
  to: number,
  start: number,
  end: number,
  step: number,
  ease: 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out' | 'hold',
  at: number,
): number {
  if (to === from) return from;
  const eased = rampValue(from, to, start, end, ease, at);
  if (eased === to) return to;
  const steps = Math.floor(Math.abs(eased - from) / step + 1e-9);
  return from + Math.sign(to - from) * steps * step;
}

/** A data-driven value (A30): step through a series every `hold` seconds, looping or holding the last value. */
export function dataValue(values: readonly number[], hold: number, loop: boolean, at: number): number {
  if (values.length === 0) return 0;
  const index = Math.floor(at / hold);
  if (index <= 0) return values[0]!;
  if (loop) return values[index % values.length]!;
  return values[Math.min(index, values.length - 1)]!;
}

function clipMotionAt(clip: LinkClipLike, at: number): { zoom: number; dx: number; dy: number; rotateDeg: number } {
  const span = Math.max(clip.duration * clip.speed, 0.01);
  const progress = Math.min(1, Math.max(0, (at - clip.start) / span));
  return evaluateMotion(clip.motion, clip.motionStrength, progress, at);
}

function clipPropertyAt(project: LinkProjectLike, clip: LinkClipLike, property: ClipLinkSource, at: number, depth: number): number {
  const linked = linkValueAt(project, { kind: 'clip', clipId: clip.id, property: property as ClipLinkTarget }, at, depth);
  if (linked !== null) return linked;
  const local = at - clip.start;
  switch (property) {
    case 'x':
      return evaluateKeyframes(clip.keyframes.x, clip.x, local) + clipMotionAt(clip, at).dx;
    case 'y':
      return evaluateKeyframes(clip.keyframes.y, clip.y, local) + clipMotionAt(clip, at).dy;
    case 'scale':
      return evaluateKeyframes(clip.keyframes.scale, clip.scale, local) * clipMotionAt(clip, at).zoom;
    case 'rotation':
      return evaluateKeyframes(clip.keyframes.rotation, clip.rotation, local) + clipMotionAt(clip, at).rotateDeg;
    case 'opacity':
      return evaluateKeyframes(clip.keyframes.opacity, clip.opacity, local);
    case 'volume':
      return evaluateKeyframes(clip.keyframes.volume, clip.volume, local);
    default:
      return clip[property];
  }
}

function groupPropertyAt(project: LinkProjectLike, group: LayerGroup, property: GroupLinkSource, at: number, depth: number): number {
  const linked = linkValueAt(project, { kind: 'group', groupId: group.id, property: property as GroupLinkTarget }, at, depth);
  if (linked !== null) return linked;
  const span = groupSpan(project.tracks, group.id);
  switch (property) {
    case 'x':
      return groupTransformAt(group, span, at).x;
    case 'y':
      return groupTransformAt(group, span, at).y;
    case 'scale':
      return groupTransformAt(group, span, at).scale;
    case 'rotation':
      return groupTransformAt(group, span, at).rotation;
    case 'opacity':
      return groupOpacityAt(group, span, at);
    default:
      return group[property];
  }
}

/** The stored audio analysis for a root-film clip's asset, or undefined when none exists. */
export function audioAnalysisFor(project: LinkProjectLike, clipId: string): AudioAnalysis | undefined {
  const entry = rootClipEntry(project, clipId);
  const assetId = entry?.clip.assetId ?? null;
  if (assetId === null) return undefined;
  return (project.audio ?? []).find((candidate) => candidate.assetId === assetId);
}

/** One impulse: 0 before the event, an attack ramp, then a linear decay to 0 over `decay` seconds. */
export function audioImpulse(d: number, attack: number, decay: number): number {
  if (d < 0) return 0;
  if (attack > 0 && d < attack) return d / attack;
  return Math.max(0, 1 - (d - attack) / decay);
}

/**
 * The value an audio link source gives at film time `at`: beat/onset impulses on the source
 * clip's audible window (max over events) or the interpolated energy envelope. The clip's base
 * speed maps its source clock to film time; `delay` shifts the source later.
 */
export function audioSourceValue(project: LinkProjectLike, source: AudioSource, at: number): number {
  const entry = rootClipEntry(project, source.clipId);
  if (entry === undefined) return 0;
  const clip = entry.clip;
  const assetId = clip.assetId ?? null;
  if (assetId === null) return 0;
  const analysis = (project.audio ?? []).find((candidate) => candidate.assetId === assetId);
  if (analysis === undefined) return 0;
  const speed = clip.speed > 0 ? clip.speed : 1;
  if (source.feature === 'energy') {
    const energy = analysis.energy;
    if (energy === null || energy.values.length === 0) return 0;
    const sourceTime = clip.in + (at - source.delay - clip.start) * speed;
    const u = (sourceTime - energy.start) / energy.hop;
    if (u < 0) return 0;
    const clamped = Math.min(u, energy.values.length - 1);
    const lo = Math.floor(clamped);
    const hi = Math.min(energy.values.length - 1, lo + 1);
    const f = clamped - lo;
    return energy.values[lo]! * (1 - f) + energy.values[hi]! * f;
  }
  const events = source.feature === 'beat' ? analysis.beats : analysis.onsets;
  const sourceStart = clip.in;
  const sourceEnd = clip.in + clip.duration * speed;
  let value = 0;
  for (const event of events) {
    if (event < sourceStart - 1e-6 || event > sourceEnd + 1e-6) continue;
    const filmAt = clip.start + (event - clip.in) / speed + source.delay;
    const impulse = audioImpulse(at - filmAt, source.attack, source.decay);
    if (impulse > value) value = impulse;
  }
  return value;
}

function sourceValueAt(project: LinkProjectLike, source: LinkSource, at: number, depth: number): number {
  switch (source.kind) {
    case 'clip': {
      const entry = rootClipEntry(project, source.clipId);
      return entry === undefined ? 0 : clipPropertyAt(project, entry.clip, source.property, at - source.delay, depth);
    }
    case 'group': {
      const group = groupOf(project, source.groupId);
      return group === undefined ? 0 : groupPropertyAt(project, group, source.property, at - source.delay, depth);
    }
    case 'wiggle':
      return wiggleValue(source.frequency, source.amplitude, source.seed, source.octaves, at);
    case 'loop':
      return loopValue(source.period, source.from, source.to, source.ease, at);
    case 'oscillate':
      return oscillateValue(source.frequency, source.amplitude, source.phase, source.waveform, at);
    case 'ramp':
      return rampValue(source.from, source.to, source.start, source.end, source.ease, at);
    case 'random':
      return randomValue(source.seed, source.min, source.max, source.hold, at);
    case 'counter':
      return counterValue(source.from, source.to, source.start, source.end, source.step, source.ease, at);
    case 'data':
      return dataValue(dataSeriesFor(project, source.key)?.values ?? [], source.hold, source.loop, at);
    case 'audio':
      return audioSourceValue(project, source, at);
    case 'track': {
      const track = trackFor(project, source.trackId);
      return track === undefined ? 0 : trackValueAt(track, source.property, at - source.delay);
    }
  }
}

function applyMap(raw: number, map: LinkMap, range: { min: number; max: number }): number {
  let value = raw * map.scale + map.offset;
  if (map.clamp) {
    const min = map.min ?? range.min;
    const max = map.max ?? range.max;
    value = Math.min(max, Math.max(min, value));
  }
  return value;
}

/**
 * The value a link gives its target property at film time `at`, or null when no enabled link
 * drives that property. Chains follow the source's own link recursively (cycle-safe).
 */
export function linkValueAt(project: LinkProjectLike, target: LinkTarget, at: number, depth = 0): number | null {
  if (depth > LINK_DEPTH) return null;
  const link = linkFor(project, target);
  if (link === undefined) return null;
  const raw = sourceValueAt(project, link.source, at, depth + 1);
  return applyMap(raw, link.map, LINK_PROPERTY_RANGES[target.property] ?? { min: -Infinity, max: Infinity });
}

const compact = (value: number): string => String(Number(value.toFixed(4)));

/** A compact human-readable description of one link, shared by MCP, the agent prompt and the UI. */
export function describeLink(link: Link, project?: LinkProjectLike): string {
  const target = link.target.kind === 'clip' ? `${link.target.clipId}.${link.target.property}` : `${link.target.groupId}.${link.target.property}`;
  const source = link.source;
  let text: string;
  switch (source.kind) {
    case 'clip':
      text = `${source.clipId}.${source.property}${source.delay === 0 ? '' : ` delay ${compact(source.delay)}s`}`;
      break;
    case 'group':
      text = `${source.groupId}.${source.property}${source.delay === 0 ? '' : ` delay ${compact(source.delay)}s`}`;
      break;
    case 'wiggle':
      text = `wiggle ${compact(source.frequency)}Hz ±${compact(source.amplitude)} seed ${source.seed}${source.octaves > 1 ? ` ×${source.octaves}` : ''}`;
      break;
    case 'loop':
      text = `loop ${compact(source.from)}→${compact(source.to)} /${compact(source.period)}s${source.ease === 'linear' ? '' : ` ${source.ease}`}`;
      break;
    case 'oscillate':
      text = `oscillate ${compact(source.frequency)}Hz ±${compact(source.amplitude)}${source.waveform === 'sine' ? '' : ` ${source.waveform}`}${source.phase === 0 ? '' : ` phase ${compact(source.phase)}`}`;
      break;
    case 'ramp':
      text = `ramp ${compact(source.from)}→${compact(source.to)} ${compact(source.start)}→${compact(source.end)}s${source.ease === 'linear' ? '' : ` ${source.ease}`}`;
      break;
    case 'random':
      text = `random ${compact(source.min)}..${compact(source.max)} seed ${source.seed}${source.hold === 0 ? '' : ` hold ${compact(source.hold)}s`}`;
      break;
    case 'counter':
      text = `counter ${compact(source.from)}→${compact(source.to)} ${compact(source.start)}→${compact(source.end)}s step ${compact(source.step)}${source.ease === 'linear' ? '' : ` ${source.ease}`}`;
      break;
    case 'data':
      text = `data ${source.key} hold ${compact(source.hold)}s${source.loop ? ' loop' : ''}`;
      break;
    case 'audio':
      text = `audio ${source.clipId} ${source.feature}${source.feature === 'energy' ? '' : `${source.attack > 0 ? ` attack ${compact(source.attack)}s` : ''} decay ${compact(source.decay)}s`}${source.delay === 0 ? '' : ` delay ${compact(source.delay)}s`}`;
      break;
    case 'track': {
      const name = project === undefined ? source.trackId : (trackFor(project, source.trackId)?.name ?? source.trackId);
      text = `track ${name} ${source.property}${source.delay === 0 ? '' : ` delay ${compact(source.delay)}s`}`;
      break;
    }
  }
  const map = link.map;
  const mapParts: string[] = [];
  if (map.scale !== 1) mapParts.push(`×${compact(map.scale)}`);
  if (map.offset !== 0) mapParts.push(`${map.offset >= 0 ? '+' : ''}${compact(map.offset)}`);
  if (map.min !== undefined || map.max !== undefined) mapParts.push(`[${map.min === undefined ? '…' : compact(map.min)}..${map.max === undefined ? '…' : compact(map.max)}]`);
  if (!map.clamp) mapParts.push('noclamp');
  return `${target} ← ${text}${mapParts.length === 0 ? '' : ` ${mapParts.join(' ')}`}${link.enabled ? '' : ' (off)'}`;
}
