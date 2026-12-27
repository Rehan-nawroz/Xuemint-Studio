import {
  ClipEffectsSchema,
  GRADE_NONE,
  GROUP_NAME_MAX,
  GradePatchSchema,
  GroupKeyframesSchema,
  LayerGroupSchema,
  LookSchema,
  MAX_GROUPS,
  MotionSchema,
  SelectiveSchema,
  XuemintError,
  compOfTrack,
  mergeGrade,
  newId,
  type Clip,
  type LayerGroup,
  type Project,
  type Track,
} from '@xuemint/schema';
import { z } from 'zod';
import { assertGroup, clearLinkReferences, findClip } from './lookup.js';
import { defineOp } from './registry.js';

function findGroup(project: Project, groupId: string): LayerGroup {
  const group = project.groups.find((candidate) => candidate.id === groupId);
  if (group === undefined) throw new XuemintError('GROUP_NOT_FOUND', `Layer group ${groupId} was not found.`, { groupId });
  return group;
}

/** Replace the root tracks with an updated copy (groups only ever hold root-film clips). */
function withRootTracks(project: Project, update: (tracks: Track[]) => Track[]): Project {
  return { ...project, tracks: update(project.tracks) };
}

/** Validate a clip before it joins a group: root film, video track, picture/comp/null, not text/adjustment. */
function assertCanJoin(project: Project, clip: Clip, track: Track, groupId: string): void {
  if (compOfTrack(project, track.id) !== null) {
    throw new XuemintError(
      'INVALID_ARGS',
      `Clip ${clip.id} is inside a composition; layer groups hold clips on the film timeline (group the comp clip instead).`,
      { clipId: clip.id, groupId },
    );
  }
  assertGroup(project, track, { ...clip, groupId });
}

export const groupAddArgs = z
  .object({
    id: z.string().min(1).optional().describe('Optional group id; a fresh grp_… id is minted when omitted.'),
    name: z.string().max(GROUP_NAME_MAX).optional().describe('Display name for the group.'),
    clipIds: z.array(z.string().min(1)).max(64).optional().describe('Clips to put in the new group straight away.'),
    collapsed: z.boolean().optional().describe('Start collapsed in the timeline.'),
  })
  .strict();

export type GroupAddArgs = z.infer<typeof groupAddArgs>;

/**
 * A layer group is a selectable group of picture, composition and null object clips on the film's
 * video tracks that behaves as one object: a shared transform (x/y/scale/rotation/opacity,
 * keyframes and motion), a collapse state for the timeline, and a group-level effect applied to
 * the composite of its members as one picture.
 */
export const groupAdd = defineOp<GroupAddArgs>({
  name: 'group.add',
  description:
    'Create a layer group: a selectable group of picture, composition and null object clips on the film video tracks that moves, scales, turns and grades as one object. Pass clipIds to put clips in it straight away (or use clip.update {groupId} / group.assign later). The group has a shared transform (x, y, scale, rotation, opacity + keyframes and motion), a collapsed flag for the timeline, and a group-level effect (look, sliders, advanced grade, VFX stack, invert, selective key, opacity) applied to the composite of its members. Groups live on the film timeline; comp-internal clips cannot join (group the comp clip instead).',
  schema: groupAddArgs,
  readOnly: false,
  destructive: false,
  expose: false,
  apply(project, args) {
    const id = args.id ?? newId('grp');
    if (project.groups.some((group) => group.id === id)) {
      throw new XuemintError('INVALID_ARGS', `Layer group id ${id} is already used in this project.`, { groupId: id });
    }
    if (project.groups.length >= MAX_GROUPS) {
      throw new XuemintError('INVALID_ARGS', `A film holds at most ${MAX_GROUPS} layer groups.`, { limit: MAX_GROUPS });
    }
    const parsed = LayerGroupSchema.safeParse({ id, name: args.name ?? '', collapsed: args.collapsed ?? false });
    if (!parsed.success) {
      throw new XuemintError('INVALID_ARGS', `Invalid layer group: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`, {
        groupId: id,
        issues: parsed.error.issues,
      });
    }
    const group = parsed.data;
    let next: Project = { ...project, groups: [...project.groups, group] };
    const clipIds = args.clipIds ?? [];
    if (clipIds.length > 0) {
      const wanted = new Set(clipIds);
      for (const clipId of clipIds) {
        const { clip, track } = findClip(next, clipId);
        assertCanJoin(next, clip, track, id);
      }
      next = withRootTracks(next, (tracks) =>
        tracks.map((track) => ({
          ...track,
          clips: track.clips.map((clip) => (wanted.has(clip.id) ? { ...clip, groupId: id } : clip)),
        })),
      );
    }
    return next;
  },
});

export const groupUpdateArgs = z
  .object({
    groupId: z.string().min(1).describe('The layer group to change.'),
    name: z.string().max(GROUP_NAME_MAX).optional().describe('Display name for the group.'),
    collapsed: z.boolean().optional().describe('Collapse the group in the timeline (hides its member clips; the film is unchanged).'),
    x: z.number().finite().min(0).max(1).optional().describe('Group centre x as a canvas fraction (0..1).'),
    y: z.number().finite().min(0).max(1).optional().describe('Group centre y as a canvas fraction (0..1).'),
    scale: z.number().finite().min(0.05).max(10).optional().describe('Group scale multiplier.'),
    rotation: z.number().finite().min(-360).max(360).optional().describe('Group rotation in degrees.'),
    opacity: z.number().finite().min(0).max(1).optional().describe('Group opacity applied to the composite of its members (0..1).'),
    motion: MotionSchema.optional().describe('Camera motion preset for the group over its span (none, zoom-in, pan-right, shake, ...).'),
    motionStrength: z.number().finite().min(0).max(2).optional().describe('How far the group motion travels (1 = built-in travel).'),
    look: LookSchema.optional().describe('Named group grade: none, warm, cool, mono, vintage, cinematic, vivid.'),
    lookStrength: z.number().finite().min(0).max(1).optional().describe('How strongly the named look applies (0..1).'),
    brightness: z.number().finite().min(-1).max(1).optional().describe('Group brightness shift (-1..1).'),
    contrast: z.number().finite().min(-0.9).max(2).optional().describe('Group contrast shift (-0.9..2).'),
    saturation: z.number().finite().min(-1).max(2).optional().describe('Group saturation shift (-1..2).'),
    temperature: z.number().finite().min(-1).max(1).optional().describe('Group temperature shift (-1 cool .. 1 warm).'),
    grade: GradePatchSchema.nullable().optional().describe('Advanced group grade, merged over the current grade section by section; null resets it to neutral.'),
    effects: ClipEffectsSchema.optional().describe('Group VFX stack (same effect ids as clip effects, max 6); [] clears.'),
    invert: z.number().finite().min(0).max(1).optional().describe('Group negative mix (0..1).'),
    selective: SelectiveSchema.nullable().optional().describe('Group selective colour key; null clears.'),
    keyframes: GroupKeyframesSchema.optional().describe('Group keyframes for scale, x, y, rotation and opacity on the group span; {} clears.'),
  })
  .strict();

export type GroupUpdateArgs = z.infer<typeof groupUpdateArgs>;

export const groupUpdate = defineOp<GroupUpdateArgs>({
  name: 'group.update',
  description:
    'Change a layer group: name, collapsed, shared transform (x, y, scale, rotation, opacity), motion + motionStrength, group-level effect (look, lookStrength, brightness, contrast, saturation, temperature, grade, effects, invert, selective) or keyframes (scale, x, y, rotation, opacity on the group span). Only the fields sent change.',
  schema: groupUpdateArgs,
  readOnly: false,
  destructive: false,
  expose: false,
  apply(project, args) {
    const group = findGroup(project, args.groupId);
    const merged: Record<string, unknown> = { ...group };
    for (const key of ['name', 'collapsed', 'x', 'y', 'scale', 'rotation', 'opacity', 'motion', 'motionStrength', 'look', 'lookStrength', 'brightness', 'contrast', 'saturation', 'temperature', 'invert'] as const) {
      if (args[key] !== undefined) merged[key] = args[key];
    }
    if (args.grade !== undefined) merged.grade = args.grade === null ? GRADE_NONE : mergeGrade(group.grade, args.grade);
    if (args.effects !== undefined) merged.effects = args.effects;
    if (args.selective !== undefined) merged.selective = args.selective;
    if (args.keyframes !== undefined) merged.keyframes = args.keyframes ?? {};
    const parsed = LayerGroupSchema.safeParse(merged);
    if (!parsed.success) {
      throw new XuemintError('INVALID_ARGS', `Invalid layer group: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`, {
        groupId: group.id,
        issues: parsed.error.issues,
      });
    }
    return {
      ...project,
      groups: project.groups.map((candidate) => (candidate.id === group.id ? parsed.data : candidate)),
    };
  },
});

export const groupRemoveArgs = z.object({ groupId: z.string().min(1).describe('The layer group to remove.') }).strict();

export type GroupRemoveArgs = z.infer<typeof groupRemoveArgs>;

export const groupRemove = defineOp<GroupRemoveArgs>({
  name: 'group.remove',
  description: 'Remove a layer group; its member clips stay on the timeline and keep their own transforms and effects.',
  schema: groupRemoveArgs,
  readOnly: false,
  destructive: true,
  expose: false,
  apply(project, args) {
    const group = findGroup(project, args.groupId);
    const clear = (tracks: Track[]): Track[] =>
      tracks.map((track) =>
        track.clips.some((clip) => clip.groupId === group.id)
          ? { ...track, clips: track.clips.map((clip) => (clip.groupId === group.id ? { ...clip, groupId: null } : clip)) }
          : track,
      );
    return clearLinkReferences(
      {
        ...project,
        tracks: clear(project.tracks),
        compositions: project.compositions.map((comp) => ({ ...comp, tracks: clear(comp.tracks) })),
        groups: project.groups.filter((candidate) => candidate.id !== group.id),
      },
      new Set(),
      new Set([group.id]),
    );
  },
});

export const groupAssignArgs = z
  .object({
    groupId: z.string().min(1).nullable().describe('The layer group to join, or null to remove the clips from their group.'),
    clipIds: z.array(z.string().min(1)).min(1).max(64).describe('The clips to move into the group (or out of it when groupId is null).'),
  })
  .strict();

export type GroupAssignArgs = z.infer<typeof groupAssignArgs>;

export const groupAssign = defineOp<GroupAssignArgs>({
  name: 'group.assign',
  description:
    'Put clips into a layer group (groupId) or take them out (groupId: null). A clip belongs to at most one group; assigning moves it. Only picture, composition and null object clips on the film video tracks can join a group.',
  schema: groupAssignArgs,
  readOnly: false,
  destructive: false,
  expose: false,
  apply(project, args) {
    if (args.groupId !== null) findGroup(project, args.groupId);
    const wanted = new Set(args.clipIds);
    for (const clipId of args.clipIds) {
      const { clip, track } = findClip(project, clipId);
      if (args.groupId !== null) assertCanJoin(project, clip, track, args.groupId);
    }
    const apply = (tracks: Track[]): Track[] =>
      tracks.map((track) =>
        track.clips.some((clip) => wanted.has(clip.id))
          ? { ...track, clips: track.clips.map((clip) => (wanted.has(clip.id) ? { ...clip, groupId: args.groupId } : clip)) }
          : track,
      );
    return { ...project, tracks: apply(project.tracks), compositions: project.compositions.map((comp) => ({ ...comp, tracks: apply(comp.tracks) })) };
  },
});
