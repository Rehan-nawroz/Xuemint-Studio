import { speedSourceSpan } from './keyframes.js';
import type { Clip, Composition, Project, Track } from './project.js';

/** Compositions nest at most this deep: a comp inside a comp inside a comp inside a comp. */
export const MAX_COMP_DEPTH = 4;

/** A project holds at most this many compositions. */
export const MAX_COMPOSITIONS = 32;

/** How long a composition runs: the furthest clip end across its tracks; an empty comp is 0 s. */
export function compDuration(comp: Pick<Composition, 'tracks'>): number {
  let end = 0;
  for (const track of comp.tracks) {
    for (const clip of track.clips) end = Math.max(end, clip.start + clip.duration);
  }
  return end;
}

/** Comp-local seconds a clip consumes: its in point plus the source span its speed plays. */
export function compClipLocalSpan(clip: Pick<Clip, 'in' | 'duration' | 'speed' | 'keyframes'>): number {
  return clip.in + speedSourceSpan(clip.speed, clip.keyframes.speed, 0, clip.duration);
}

export function findComp(project: Pick<Project, 'compositions'>, compId: string): Composition | undefined {
  return (project.compositions ?? []).find((comp) => comp.id === compId);
}

/** Every clip inside every composition, with the comp and track it sits on. */
export function iterCompClips(
  project: Pick<Project, 'compositions'>,
): Array<{ comp: Composition; track: Track; clip: Clip }> {
  const found: Array<{ comp: Composition; track: Track; clip: Clip }> = [];
  for (const comp of project.compositions) {
    for (const track of comp.tracks) {
      for (const clip of track.clips) found.push({ comp, track, clip });
    }
  }
  return found;
}

/** The composition a track belongs to, or null when the track is on the root timeline. */
export function compOfTrack(project: Pick<Project, 'compositions'>, trackId: string): Composition | null {
  for (const comp of project.compositions) {
    if (comp.tracks.some((track) => track.id === trackId)) return comp;
  }
  return null;
}

/** Composition ids a comp's clips point at, in first-seen order. */
export function compChildIds(comp: Pick<Composition, 'tracks'>): string[] {
  const ids: string[] = [];
  for (const track of comp.tracks) {
    for (const clip of track.clips) {
      if (clip.compId !== null && !ids.includes(clip.compId)) ids.push(clip.compId);
    }
  }
  return ids;
}

/** Nesting depth of one comp: a leaf comp is 1, a comp holding a leaf comp is 2. */
export function compDepth(project: Pick<Project, 'compositions'>, compId: string, seen: Set<string> = new Set()): number {
  if (seen.has(compId)) return 0;
  const comp = findComp(project, compId);
  if (comp === undefined) return 0;
  const next = new Set(seen);
  next.add(compId);
  let deepest = 0;
  for (const child of compChildIds(comp)) deepest = Math.max(deepest, compDepth(project, child, next));
  return 1 + deepest;
}

/** How many comps sit above this one: 0 when only the root timeline holds it. */
export function compAncestorDepth(project: Pick<Project, 'compositions'>, compId: string): number {
  let deepest = 0;
  for (const comp of project.compositions) {
    if (comp.id === compId) continue;
    if (compChildIds(comp).includes(compId)) deepest = Math.max(deepest, 1 + compAncestorDepth(project, comp.id));
  }
  return deepest;
}

/** True when `fromId` is `targetId` or reaches it through nested comp clips. */
export function compReaches(
  project: Pick<Project, 'compositions'>,
  fromId: string,
  targetId: string,
  seen: Set<string> = new Set(),
): boolean {
  if (fromId === targetId) return true;
  if (seen.has(fromId)) return false;
  const comp = findComp(project, fromId);
  if (comp === undefined) return false;
  const next = new Set(seen);
  next.add(fromId);
  return compChildIds(comp).some((child) => compReaches(project, child, targetId, next));
}

/** True when a comp carries sound of its own or through a nested comp. */
export function compHasAudio(
  project: Pick<Project, 'compositions' | 'assets'>,
  compId: string,
  seen: Set<string> = new Set(),
): boolean {
  if (seen.has(compId)) return false;
  const comp = findComp(project, compId);
  if (comp === undefined) return false;
  const next = new Set(seen);
  next.add(compId);
  for (const track of comp.tracks) {
    if (track.hidden || track.muted) continue;
    for (const clip of track.clips) {
      if (clip.compId !== null) {
        if (compHasAudio(project, clip.compId, next)) return true;
        continue;
      }
      if (clip.assetId === null) continue;
      const asset = project.assets.find((candidate) => candidate.id === clip.assetId);
      if (asset === undefined) continue;
      if (asset.kind === 'audio' || asset.hasAudio) return true;
    }
  }
  return false;
}

/**
 * The first structural problem with a project's compositions, or null when the graph is sound:
 * duplicate ids, too many comps, a clip pointing at a missing comp, a cycle, or nesting deeper
 * than MAX_COMP_DEPTH.
 */
export function compGraphProblem(project: Pick<Project, 'compositions' | 'tracks'>): string | null {
  const comps = project.compositions;
  if (comps.length > MAX_COMPOSITIONS) {
    return `A project holds at most ${MAX_COMPOSITIONS} compositions; this one has ${comps.length}.`;
  }
  const ids = new Set<string>();
  for (const comp of comps) {
    if (ids.has(comp.id)) return `Composition id ${comp.id} is used more than once.`;
    ids.add(comp.id);
  }
  const checkDangling = (tracks: Track[], where: string): string | null => {
    for (const track of tracks) {
      for (const clip of track.clips) {
        if (clip.compId !== null && !ids.has(clip.compId)) {
          return `Clip ${clip.id}${where} points at composition ${clip.compId}, which this project does not have.`;
        }
      }
    }
    return null;
  };
  const rootProblem = checkDangling(project.tracks, '');
  if (rootProblem !== null) return rootProblem;
  for (const comp of comps) {
    const problem = checkDangling(comp.tracks, ` in composition ${comp.id}`);
    if (problem !== null) return problem;
  }
  const state = new Map<string, 'visiting' | 'done'>();
  const depths = new Map<string, number>();
  const visit = (compId: string, trail: string[]): string | null => {
    const mark = state.get(compId);
    if (mark === 'visiting') {
      const loop = [...trail.slice(trail.indexOf(compId)), compId].join(' → ');
      return `Composition ${compId} forms a cycle (${loop}); a composition cannot contain itself.`;
    }
    if (mark === 'done') return null;
    state.set(compId, 'visiting');
    const comp = findComp(project, compId)!;
    let deepest = 0;
    for (const child of compChildIds(comp)) {
      const problem = visit(child, [...trail, compId]);
      if (problem !== null) return problem;
      deepest = Math.max(deepest, depths.get(child) ?? 1);
    }
    state.set(compId, 'done');
    depths.set(compId, 1 + deepest);
    return null;
  };
  for (const comp of comps) {
    const problem = visit(comp.id, []);
    if (problem !== null) return problem;
  }
  for (const comp of comps) {
    const depth = depths.get(comp.id) ?? 1;
    if (depth > MAX_COMP_DEPTH) {
      return `Composition ${comp.id} nests ${depth} levels deep; compositions nest at most ${MAX_COMP_DEPTH} deep.`;
    }
  }
  return null;
}
