import { MAX_COMPOSITIONS, XuemintError, newId, type Project, type Track } from '@xuemint/schema';
import { z } from 'zod';
import { allTracks, findComposition } from './lookup.js';
import { defineOp } from './registry.js';

function freshTrackId(project: Project): string {
  const taken = new Set(allTracks(project).map((track) => track.id));
  let id = newId('trk');
  while (taken.has(id)) id = newId('trk');
  return id;
}

export const compAddArgs = z
  .object({
    id: z.string().min(1).optional(),
    name: z.string().min(1).max(100).describe('Display name for the composition.'),
  })
  .strict();

export type CompAddArgs = z.infer<typeof compAddArgs>;

/**
 * A composition is a reusable mini-timeline: its own tracks and clips, edited with every existing
 * operation, then played as a clip on any video track. It starts with one empty video track and
 * one empty audio track so a first clip can land straight away.
 */
export const compAdd = defineOp<CompAddArgs>({
  name: 'comp.add',
  description:
    'Create a reusable composition (a nested mini-timeline) with one empty video track "Video" and one empty audio track "Audio". Build it with track.add {comp}, clip.add {trackId, compId} for nested comps and the usual clip ops; then place it on a video track with clip.add {compId, trackId, start, duration, in?}. Compositions nest at most 4 deep and never form a cycle.',
  schema: compAddArgs,
  readOnly: false,
  destructive: false,
  expose: false,
  apply(project, args) {
    const id = args.id ?? newId('cmp');
    if (project.compositions.some((comp) => comp.id === id)) {
      throw new XuemintError('INVALID_ARGS', `Composition id ${id} is already used in this project.`, { compId: id });
    }
    if (project.compositions.length >= MAX_COMPOSITIONS) {
      throw new XuemintError('INVALID_ARGS', `A project holds at most ${MAX_COMPOSITIONS} compositions.`, {
        limit: MAX_COMPOSITIONS,
      });
    }
    const video: Track = {
      id: freshTrackId(project),
      kind: 'video',
      clips: [],
      name: 'Video',
      locked: false,
      hidden: false,
      muted: false,
      caption: null,
    };
    const audio: Track = { ...video, id: freshTrackId({ ...project, tracks: [...project.tracks, video] }), kind: 'audio', name: 'Audio' };
    return { ...project, compositions: [...project.compositions, { id, name: args.name, tracks: [video, audio] }] };
  },
});

export const compUpdateArgs = z
  .object({
    comp: z.string().min(1).describe('The composition to rename.'),
    name: z.string().min(1).max(100).describe('The new display name.'),
  })
  .strict();

export type CompUpdateArgs = z.infer<typeof compUpdateArgs>;

export const compUpdate = defineOp<CompUpdateArgs>({
  name: 'comp.update',
  description: 'Rename a composition.',
  schema: compUpdateArgs,
  readOnly: false,
  destructive: false,
  expose: false,
  apply(project, args) {
    const comp = findComposition(project, args.comp);
    return {
      ...project,
      compositions: project.compositions.map((candidate) =>
        candidate.id === comp.id ? { ...candidate, name: args.name } : candidate,
      ),
    };
  },
});

export const compRemoveArgs = z
  .object({ comp: z.string().min(1).describe('The composition to delete.'), force: z.boolean().optional() })
  .strict();

export type CompRemoveArgs = z.infer<typeof compRemoveArgs>;

export const compRemove = defineOp<CompRemoveArgs>({
  name: 'comp.remove',
  description:
    'Delete a composition, refusing while any clip still plays it unless forced; force removes those clips too. timeline.clear only clears the root timeline, so this is how a composition goes away.',
  schema: compRemoveArgs,
  readOnly: false,
  destructive: true,
  expose: false,
  apply(project, args) {
    const comp = findComposition(project, args.comp);
    const tracks = allTracks(project);
    const clipIds = tracks.flatMap((track) =>
      track.clips.filter((clip) => clip.compId === comp.id).map((clip) => clip.id),
    );
    if (clipIds.length > 0 && !args.force) {
      throw new XuemintError(
        'COMP_IN_USE',
        `Composition ${comp.id} is used by ${clipIds.length} clip(s); remove them or pass force.`,
        { compId: comp.id, clipIds },
      );
    }
    const strip = (list: Track[]): Track[] =>
      list.map((track) => ({
        ...track,
        clips: track.clips.filter((clip) => clip.compId !== comp.id),
      }));
    return {
      ...project,
      tracks: strip(project.tracks),
      compositions: project.compositions
        .filter((candidate) => candidate.id !== comp.id)
        .map((candidate) => ({ ...candidate, tracks: strip(candidate.tracks) })),
    };
  },
});
