/**
 * Parenting and null objects, mirroring After Effects: a clip may name another clip on the same
 * timeline as its parent and inherit the parent's transform (position, scale and rotation — not
 * opacity) through the whole chain; a null object is an invisible controller layer with no
 * picture or sound whose transform, keyframes and motion drive every child.
 */

/** How many parents a clip may sit under; keeps chains finite and renderer expressions small. */
export const MAX_PARENT_DEPTH = 8;

/** A clip shape the parenting helpers need; loose so schema, core, renderer and UI can all pass their clips. */
export interface ParentClipLike {
  id: string;
  parentId?: string | null;
  nullObject?: boolean;
  assetId?: string | null;
  compId?: string | null;
  text?: unknown;
  shape?: unknown;
  adjustment?: boolean;
  matte?: unknown;
}

export interface ParentTrackLike<T extends ParentClipLike = ParentClipLike> {
  kind?: string;
  clips: readonly T[];
}

/** A clip that can take a parent or be one: a picture, composition or null object layer. */
export function canBeParentLayer(clip: ParentClipLike): boolean {
  return clip.nullObject === true || clip.assetId != null || clip.compId != null || clip.shape != null;
}

export type ParentLookup<T extends ParentClipLike> = readonly (T | ParentTrackLike<T>)[] | ReadonlyMap<string, T>;

function parentMap<T extends ParentClipLike>(lookup: ParentLookup<T>): ReadonlyMap<string, T> {
  if (lookup instanceof Map) return lookup;
  const map = new Map<string, T>();
  for (const item of lookup as readonly (T | ParentTrackLike<T>)[]) {
    if ('clips' in item && Array.isArray((item as ParentTrackLike<T>).clips)) {
      for (const clip of (item as ParentTrackLike<T>).clips) map.set(clip.id, clip);
    } else {
      const clip = item as T;
      map.set(clip.id, clip);
    }
  }
  return map;
}

/**
 * The ancestors of a clip, nearest parent first, walking `parentId` until the chain ends, a
 * parent is missing, a cycle appears or MAX_PARENT_DEPTH is reached.
 */
export function parentChain<T extends ParentClipLike>(lookup: ParentLookup<T>, clip: ParentClipLike): T[] {
  const byId = parentMap(lookup);
  const chain: T[] = [];
  const seen = new Set<string>([clip.id]);
  let current: ParentClipLike | undefined = clip;
  while (current?.parentId != null && chain.length < MAX_PARENT_DEPTH) {
    const parent = byId.get(current.parentId);
    if (parent === undefined || seen.has(parent.id)) break;
    seen.add(parent.id);
    chain.push(parent);
    current = parent;
  }
  return chain;
}

/** How many parents a clip sits under (0 when it has none). */
export function parentDepth(lookup: ParentLookup<ParentClipLike>, clip: ParentClipLike): number {
  return parentChain(lookup, clip).length;
}

/** Every clip id used as a parent by some clip in these tracks. */
export function parentIdsOf(tracks: readonly ParentTrackLike[]): Set<string> {
  const ids = new Set<string>();
  for (const track of tracks) {
    for (const clip of track.clips) {
      if (clip.parentId != null) ids.add(clip.parentId);
    }
  }
  return ids;
}

/** The clips in these tracks whose parent is `parentId`. */
export function childrenOf<T extends ParentClipLike>(tracks: readonly { clips: readonly T[] }[], parentId: string): T[] {
  const children: T[] = [];
  for (const track of tracks) {
    for (const clip of track.clips) {
      if (clip.parentId === parentId) children.push(clip);
    }
  }
  return children;
}

/**
 * Validate one clip's parent against the tracks of its own container (the film's root tracks or
 * one composition's tracks). Returns a human-readable problem, or null when the parent is valid.
 */
export function parentProblem(tracks: readonly ParentTrackLike[], clip: ParentClipLike): string | null {
  if (clip.parentId == null) return null;
  const parentId = clip.parentId;
  if (parentId === clip.id) return `Clip ${clip.id} cannot be its own parent.`;
  let parent: ParentClipLike | undefined;
  let parentTrack: ParentTrackLike | undefined;
  for (const track of tracks) {
    const found = track.clips.find((candidate) => candidate.id === parentId);
    if (found !== undefined) {
      parent = found;
      parentTrack = track;
      break;
    }
  }
  if (parent === undefined || parentTrack === undefined) {
    return `Parent clip ${parentId} was not found on this timeline; a parent must be a clip on the same timeline.`;
  }
  if (parentTrack.kind !== undefined && parentTrack.kind !== 'video') {
    return `Parent clip ${parentId} sits on a ${parentTrack.kind} track; a parent must be on a video track.`;
  }
  if (parent.text != null) {
    return `Parent clip ${parentId} is a text layer; text layers cannot be parents.`;
  }
  if (parent.adjustment === true) {
    return `Parent clip ${parentId} is an adjustment layer; adjustment layers have no transform to inherit.`;
  }
  if (!canBeParentLayer(parent)) {
    return `Parent clip ${parentId} has no transform to inherit; a parent must be a picture, composition or null object clip.`;
  }
  const byId = new Map<string, ParentClipLike>();
  for (const track of tracks) for (const candidate of track.clips) byId.set(candidate.id, candidate);
  let depth = 1;
  let current: ParentClipLike = parent;
  const seen = new Set<string>([clip.id, parent.id]);
  while (current.parentId != null) {
    const next = byId.get(current.parentId);
    if (next === undefined) break;
    if (next.id === clip.id) return `Parenting clip ${clip.id} to ${parentId} would create a cycle.`;
    if (seen.has(next.id)) break;
    seen.add(next.id);
    depth += 1;
    if (depth > MAX_PARENT_DEPTH) {
      return `Parent chain for clip ${clip.id} would be deeper than ${MAX_PARENT_DEPTH} levels.`;
    }
    current = next;
  }
  return null;
}

/** A clip's own transform: centre as canvas fractions, uniform scale and rotation in degrees. */
export interface LayerTransform {
  x: number;
  y: number;
  scale: number;
  rotation: number;
}

/**
 * Compose a child's own transform with its parent's, After Effects style: the child's centre is
 * a point in the parent's layer space (canvas fractions, where the parent's anchor is the canvas
 * centre 0.5/0.5), and the parent's transform maps it to the parent's position, scaled and turned
 * around that anchor in pixel space (`aspect` is canvas width / height). Scale multiplies and
 * rotation adds down the chain; opacity is not inherited.
 */
export function composeParentTransform(child: LayerTransform, parent: LayerTransform, aspect: number): LayerTransform {
  const rad = (parent.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = (child.x - 0.5) * aspect;
  const dy = child.y - 0.5;
  const rx = parent.scale * (cos * dx - sin * dy);
  const ry = parent.scale * (sin * dx + cos * dy);
  return {
    x: parent.x + rx / aspect,
    y: parent.y + ry,
    scale: child.scale * parent.scale,
    rotation: child.rotation + parent.rotation,
  };
}

/** Apply a chain of ancestors (nearest first) to a clip's own transform. */
export function resolveParentTransform(
  own: LayerTransform,
  ancestors: readonly LayerTransform[],
  aspect: number,
): LayerTransform {
  let result = own;
  for (const parent of ancestors) result = composeParentTransform(result, parent, aspect);
  return result;
}
