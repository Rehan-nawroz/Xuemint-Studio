/**
 * Layer groups, mirroring After Effects' grouped scene hierarchy: a named, selectable group of
 * picture, composition and null object clips on the film's video tracks that behaves as one
 * object — a shared transform (position, scale, rotation, opacity, keyframes and motion), a
 * collapse state for the timeline, and a group-level effect applied to the composite of its
 * members as one picture.
 */
import { z } from 'zod';
import { KEYFRAME_RANGES, KeyframeSchema, evaluateKeyframes } from './keyframes.js';
import { MotionSchema, evaluateMotion } from './motion.js';
import { ClipEffectsSchema } from './effects.js';
import { LookSchema } from './looks.js';
import { GradeSchema, neutralGrade } from './grade.js';
import { SelectiveSchema } from './selective.js';
import type { LayerTransform } from './parenting.js';

/** How many layer groups one film may carry. */
export const MAX_GROUPS = 32;

/** Longest group name, matching track and composition names. */
export const GROUP_NAME_MAX = 100;

const optionalKeys = () => z.array(KeyframeSchema).max(240).optional();

/** The properties a group's keyframes can animate (its transform and opacity). */
export const GROUP_KEYFRAME_PROPERTIES = ['scale', 'x', 'y', 'rotation', 'opacity'] as const;

export type GroupKeyframeProperty = (typeof GROUP_KEYFRAME_PROPERTIES)[number];

/** Per-property keyframe tracks on the group's own span (earliest member start .. latest end). */
export const GroupKeyframesSchema = z
  .object({
    scale: optionalKeys(),
    x: optionalKeys(),
    y: optionalKeys(),
    rotation: optionalKeys(),
    opacity: optionalKeys(),
  })
  .strict()
  .default({});

export type GroupKeyframes = z.infer<typeof GroupKeyframesSchema>;

/**
 * One layer group: a shared transform (x/y/scale/rotation/opacity, keyframes and motion) and a
 * group-level effect (look, sliders, advanced grade, VFX stack, invert, selective key) applied
 * to the composite of its members as one picture.
 */
export const LayerGroupSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().max(GROUP_NAME_MAX).default(''),
    /** Collapsed groups hide their member clips in the timeline; the film is unchanged. */
    collapsed: z.boolean().default(false),
    x: z.number().finite().min(0).max(1).default(0.5),
    y: z.number().finite().min(0).max(1).default(0.5),
    scale: z.number().finite().min(0.05).max(10).default(1),
    rotation: z.number().finite().min(-360).max(360).default(0),
    opacity: z.number().finite().min(0).max(1).default(1),
    motion: MotionSchema.default('none'),
    motionStrength: z.number().finite().min(0).max(2).default(1),
    effects: ClipEffectsSchema,
    look: LookSchema.default('none'),
    lookStrength: z.number().finite().min(0).max(1).default(1),
    brightness: z.number().finite().min(-1).max(1).default(0),
    contrast: z.number().finite().min(-0.9).max(2).default(0),
    saturation: z.number().finite().min(-1).max(2).default(0),
    temperature: z.number().finite().min(-1).max(1).default(0),
    grade: GradeSchema.default(neutralGrade),
    invert: z.number().finite().min(0).max(1).default(0),
    selective: SelectiveSchema.nullable().default(null),
    keyframes: GroupKeyframesSchema,
  })
  .strict()
  .superRefine((group, ctx) => {
    for (const property of GROUP_KEYFRAME_PROPERTIES) {
      const keys = group.keyframes[property];
      if (keys === undefined) continue;
      const range = KEYFRAME_RANGES[property];
      let previous = Number.NEGATIVE_INFINITY;
      keys.forEach((key, index) => {
        if (index > 0 && key.at <= previous) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['keyframes', property, index, 'at'],
            message: 'Keyframe times must be strictly ascending.',
          });
        }
        if (key.value < range.min || key.value > range.max) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['keyframes', property, index, 'value'],
            message: `Keyframe value ${key.value} is outside ${range.min}..${range.max} for ${property}.`,
          });
        }
        previous = key.at;
      });
    }
  });

export type LayerGroup = z.infer<typeof LayerGroupSchema>;

/** A clip shape the group helpers need; loose so schema, core, renderer and UI can pass their clips. */
export interface GroupClipLike {
  id: string;
  groupId?: string | null;
  assetId?: string | null;
  compId?: string | null;
  nullObject?: boolean;
  text?: unknown;
  shape?: unknown;
  adjustment?: boolean;
  start: number;
  duration: number;
}

export interface GroupTrackLike<T extends GroupClipLike = GroupClipLike> {
  kind?: string;
  clips: readonly T[];
}

/** A clip that can join a layer group: a picture, composition or null object layer. */
export function canJoinGroup(clip: GroupClipLike): boolean {
  return clip.nullObject === true || clip.assetId != null || clip.compId != null || clip.shape != null;
}

/** The group with this id, or undefined when the id is null or unknown. */
export function groupOf(
  project: { groups?: readonly LayerGroup[] },
  groupId: string | null | undefined,
): LayerGroup | undefined {
  if (groupId == null) return undefined;
  return (project.groups ?? []).find((group) => group.id === groupId);
}

/** The clips in these tracks that belong to the group, in track then start order. */
export function groupMembers<T extends GroupClipLike>(tracks: readonly GroupTrackLike<T>[], groupId: string): T[] {
  const members: T[] = [];
  for (const track of tracks) {
    for (const clip of [...track.clips].sort((a, b) => a.start - b.start)) {
      if (clip.groupId === groupId) members.push(clip);
    }
  }
  return members;
}

/** The film span of a group: earliest member start to latest member end (0..0 when empty). */
export function groupSpan(tracks: readonly GroupTrackLike[], groupId: string): { start: number; end: number; duration: number } {
  const members = groupMembers(tracks, groupId);
  if (members.length === 0) return { start: 0, end: 0, duration: 0 };
  const start = Math.min(...members.map((clip) => clip.start));
  const end = Math.max(...members.map((clip) => clip.start + clip.duration));
  return { start, end, duration: Math.max(0, end - start) };
}

/**
 * The group's transform at film time `at`: its keyframes ride on the group's own span (seconds
 * from the earliest member's start) and its motion runs over that span, exactly like a clip's
 * transform rides on its own clock.
 */
export function groupTransformAt(
  group: LayerGroup,
  span: { start: number; duration: number },
  at: number,
): LayerTransform {
  const local = at - span.start;
  const progress = Math.min(1, Math.max(0, local / Math.max(span.duration, 0.01)));
  const motion = evaluateMotion(group.motion, group.motionStrength, progress, at);
  return {
    x: evaluateKeyframes(group.keyframes.x, group.x, local) + motion.dx,
    y: evaluateKeyframes(group.keyframes.y, group.y, local) + motion.dy,
    scale: evaluateKeyframes(group.keyframes.scale, group.scale, local) * motion.zoom,
    rotation: evaluateKeyframes(group.keyframes.rotation, group.rotation, local) + motion.rotateDeg,
  };
}

/** The group's opacity at film time `at` (keyframed on the group's span, else the base value). */
export function groupOpacityAt(group: LayerGroup, span: { start: number; duration: number }, at: number): number {
  return Math.min(1, Math.max(0, evaluateKeyframes(group.keyframes.opacity, group.opacity, at - span.start)));
}

/** Whether a group carries any effect beyond a plain identity transform and full opacity. */
export function groupHasEffect(group: LayerGroup): boolean {
  return (
    group.opacity !== 1 ||
    group.look !== 'none' ||
    group.lookStrength !== 1 ||
    group.brightness !== 0 ||
    group.contrast !== 0 ||
    group.saturation !== 0 ||
    group.temperature !== 0 ||
    group.invert !== 0 ||
    group.selective !== null ||
    group.effects.length > 0 ||
    group.grade.exposure !== 0 ||
    group.grade.highlights !== 0 ||
    group.grade.shadows !== 0 ||
    group.grade.whites !== 0 ||
    group.grade.blacks !== 0 ||
    group.grade.vibrance !== 0 ||
    group.grade.hue !== 0 ||
    group.grade.lut !== null ||
    group.grade.effects.vignette > 0 ||
    group.grade.effects.grain > 0 ||
    group.grade.effects.glow > 0 ||
    group.grade.effects.sharpen > 0 ||
    group.grade.effects.blur > 0 ||
    (group.keyframes.opacity?.length ?? 0) > 0
  );
}

/** Problems with the group table itself: more than MAX_GROUPS or repeated ids. */
export function groupTableProblem(groups: readonly LayerGroup[]): string | null {
  if (groups.length > MAX_GROUPS) return `A film may carry at most ${MAX_GROUPS} layer groups (${groups.length} given).`;
  const seen = new Set<string>();
  for (const group of groups) {
    if (seen.has(group.id)) return `Layer group id ${group.id} is used more than once; group ids are unique.`;
    seen.add(group.id);
  }
  return null;
}

/**
 * Validate one clip's group membership against the film's root tracks and group table.
 * Returns a human-readable problem, or null when the membership is valid.
 */
export function groupProblem(
  project: { tracks: readonly GroupTrackLike[]; groups?: readonly LayerGroup[] },
  clip: GroupClipLike,
  trackKind?: string,
): string | null {
  if (clip.groupId == null) return null;
  const group = groupOf(project, clip.groupId);
  if (group === undefined) {
    return `Layer group ${clip.groupId} was not found; a clip can only join a group on the film timeline.`;
  }
  if (trackKind !== undefined && trackKind !== 'video') {
    return `Clip ${clip.id} sits on a ${trackKind} track; layer groups hold picture, composition and null object clips on video tracks.`;
  }
  if (clip.text != null) {
    return `Clip ${clip.id} is a text layer; text layers keep their own animation and cannot join a layer group.`;
  }
  if (clip.adjustment === true) {
    return `Clip ${clip.id} is an adjustment layer; adjustment layers have no transform and cannot join a layer group.`;
  }
  if (!canJoinGroup(clip)) {
    return `Clip ${clip.id} has no transform to group; a layer group holds picture, composition or null object clips.`;
  }
  return null;
}
