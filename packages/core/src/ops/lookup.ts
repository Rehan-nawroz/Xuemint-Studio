import {
  MAX_COMP_DEPTH,
  MIN_TRANSITION_DURATION,
  XuemintError,
  compAncestorDepth,
  compClipLocalSpan,
  compDepth,
  compDuration,
  compHasAudio,
  compOfTrack,
  compReaches,
  canBeMatteSource,
  canBeParentLayer,
  childrenOf,
  findComp,
  groupProblem,
  linkTableProblem,
  matteProblem,
  matteTargetsOf,
  parentProblem,
  touchingBefore,
  type Asset,
  type Clip,
  type ClipText,
  type Composition,
  type Project,
  type Track,
} from '@xuemint/schema';

/** A clip and the track it sits on, which every clip operation needs. */
export type ClipLocation = { track: Track; clip: Clip };

/** Every track in the film: the root timeline first, then each composition's tracks. */
export function allTracks(project: Pick<Project, 'tracks' | 'compositions'>): Track[] {
  return [...project.tracks, ...project.compositions.flatMap((comp) => comp.tracks)];
}

export function findTrack(project: Project, trackId: string): Track {
  const track = allTracks(project).find((candidate) => candidate.id === trackId);
  if (!track) throw new XuemintError('TRACK_NOT_FOUND', `No track ${trackId} in this project.`, { trackId });
  return track;
}

export function findClip(project: Project, clipId: string): ClipLocation {
  for (const track of allTracks(project)) {
    const clip = track.clips.find((candidate) => candidate.id === clipId);
    if (clip) return { track, clip };
  }
  throw new XuemintError('CLIP_NOT_FOUND', `No clip ${clipId} in this project.`, { clipId });
}

/** Clip ids are unique across the film and its compositions, so a new id must be free everywhere. */
export function assertClipIdFree(project: Project, clipId: string): void {
  const taken = allTracks(project).some((track) => track.clips.some((clip) => clip.id === clipId));
  if (taken) throw new XuemintError('INVALID_ARGS', `Clip id ${clipId} is already used in this project.`, { clipId });
}

export function findComposition(project: Project, compId: string): Composition {
  const comp = findComp(project, compId);
  if (!comp) throw new XuemintError('COMP_NOT_FOUND', `No composition ${compId} in this project.`, { compId });
  return comp;
}

/** A locked track refuses every clip edit until it is unlocked through `track.update`. */
export function assertTrackEditable(track: Track): void {
  if (!track.locked) return;
  throw new XuemintError('TRACK_LOCKED', `Track ${track.id} is locked; unlock it before editing its clips.`, {
    trackId: track.id,
  });
}

/** Two fades that overlap would draw the same frame twice, so they must fit inside the clip. */
export function assertFades(clip: Pick<Clip, 'id' | 'duration' | 'fadeIn' | 'fadeOut'>): void {
  if (clip.fadeIn + clip.fadeOut <= clip.duration) return;
  throw new XuemintError(
    'INVALID_ARGS',
    `Clip ${clip.id} cannot fade ${clip.fadeIn}s in and ${clip.fadeOut}s out inside ${clip.duration}s; the fades overlap.`,
    { clipId: clip.id, fadeIn: clip.fadeIn, fadeOut: clip.fadeOut, duration: clip.duration },
  );
}

/** Fades shorten rather than fail when a trim or split makes the clip too short to hold them. */
export function clampFades(clip: Clip, duration: number): Clip {
  const fadeIn = Math.min(clip.fadeIn, duration);
  const fadeOut = Math.min(clip.fadeOut, Math.max(duration - fadeIn, 0));
  return { ...clip, duration, fadeIn, fadeOut };
}

/**
 * A transition needs material on both sides of the cut. Keeping the check here means a
 * transition cannot be attached to a gap or to a clip with no picture before it.
 */
export function assertTransition(project: Project, track: Track, clip: Clip): void {
  if (clip.transition === null) return;
  if (track.kind !== 'video' || clip.text !== null || (clip.assetId === null && clip.compId === null)) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} needs picture before it can carry a transition.`, {
      clipId: clip.id,
      trackId: track.id,
    });
  }
  /* Clips may overlap, so the cut's left side is found by the cut time, not the sorted neighbour. */
  const pictures = track.clips.filter(
    (candidate) => candidate.text === null && (candidate.assetId !== null || candidate.compId !== null),
  );
  const previous = touchingBefore(pictures, clip);
  if (previous === null) {
    throw new XuemintError('TRANSITION_NEEDS_CUT', `Clip ${clip.id} needs a touching picture clip on its left for a transition.`, {
      clipId: clip.id,
      start: clip.start,
    });
  }
  if (clip.transition.duration > Math.min(previous.duration, clip.duration) + 1e-9) {
    throw new XuemintError(
      'INVALID_ARGS',
      `Transition on clip ${clip.id} is ${clip.transition.duration}s but the clips at this cut are only ${Math.min(previous.duration, clip.duration)}s long.`,
      { clipId: clip.id, duration: clip.transition.duration, limit: Math.min(previous.duration, clip.duration) },
    );
  }
}

/**
 * Ducking points at another track by id and expects that track to carry the voice (or other
 * sound) the clip drops under. Refusing bad references at edit time keeps the renderer from
 * silently skipping a key it cannot find.
 */
export function assertDuck(project: Project, track: Track, clip: Clip): void {
  if (clip.duck === null) return;
  const triggerId = clip.duck.by;
  const parent = compOfTrack(project, track.id);
  const siblings = parent === null ? project.tracks : parent.tracks;
  const trigger = siblings.find((candidate) => candidate.id === triggerId);
  if (!trigger) {
    throw new XuemintError('TRACK_NOT_FOUND', `No track ${triggerId} in this project to duck under.`, {
      clipId: clip.id,
      trackId: triggerId,
    });
  }
  if (trigger.id === track.id) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} cannot duck against its own track ${track.id}; pick the other track.`, {
      clipId: clip.id,
      trackId: track.id,
    });
  }
  if (trigger.kind === 'caption') {
    throw new XuemintError('INVALID_ARGS', `Track ${trigger.id} is a caption track; captions have no sound to duck under.`, {
      clipId: clip.id,
      trackId: trigger.id,
    });
  }
  if (clip.compId !== null) {
    if (!compHasAudio(project, clip.compId)) {
      throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} has no sound to duck; ducking is for clips whose source has audio.`, {
        clipId: clip.id,
        compId: clip.compId,
      });
    }
    return;
  }
  const asset = clip.assetId === null ? undefined : project.assets.find((candidate) => candidate.id === clip.assetId);
  if (!asset || (asset.kind !== 'audio' && !asset.hasAudio)) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} has no sound to duck; ducking is for clips whose source has audio.`, {
      clipId: clip.id,
      assetId: clip.assetId,
    });
  }
}

/** The tracks of the container a track lives in: the film's root tracks or one composition's tracks. */
export function containerTracks(project: Project, track: Track): Track[] {
  const parent = compOfTrack(project, track.id);
  return parent === null ? project.tracks : parent.tracks;
}

/** Replace the tracks of the container a track lives in, leaving the rest of the document alone. */
export function withContainerTracks(project: Project, track: Track, update: (tracks: Track[]) => Track[]): Project {
  const parent = compOfTrack(project, track.id);
  if (parent === null) return { ...project, tracks: update(project.tracks) };
  return {
    ...project,
    compositions: project.compositions.map((comp) => (comp.id === parent.id ? { ...comp, tracks: update(comp.tracks) } : comp)),
  };
}

/** Drop every parent reference to removed clips so the rest of the timeline stays valid. */
export function clearParentReferences(project: Project, track: Track, removedIds: ReadonlySet<string>): Project {
  return withContainerTracks(project, track, (tracks) =>
    tracks.map((candidate) =>
      candidate.clips.some((clip) => clip.parentId !== null && removedIds.has(clip.parentId))
        ? {
            ...candidate,
            clips: candidate.clips.map((clip) =>
              clip.parentId !== null && removedIds.has(clip.parentId) ? { ...clip, parentId: null } : clip,
            ),
          }
        : candidate,
    ),
  );
}

/**
 * A parent points at another clip on the same timeline (the film's root tracks or the same
 * composition): a picture, composition or null object layer on a video track, never itself, a
 * text or adjustment layer, a cycle or a chain deeper than MAX_PARENT_DEPTH. A clip that is a
 * parent must stay a picture, composition or null object clip.
 */
export function assertParent(project: Project, track: Track, clip: Clip): void {
  const tracks = containerTracks(project, track);
  if (clip.parentId !== null) {
    if (track.kind !== 'video') {
      throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} has a parent and can only sit on a video track, not a ${track.kind} track.`, {
        clipId: clip.id,
        trackId: track.id,
      });
    }
    if (clip.text !== null) {
      throw new XuemintError('INVALID_ARGS', 'A parent is for picture, composition and null layers; text layers keep their own animation.', {
        clipId: clip.id,
      });
    }
    if (clip.adjustment) {
      throw new XuemintError('INVALID_ARGS', 'An adjustment layer has no transform of its own; parenting is for picture, composition and null layers.', {
        clipId: clip.id,
      });
    }
    const problem = parentProblem(tracks, clip);
    if (problem !== null) throw new XuemintError('INVALID_ARGS', problem, { clipId: clip.id, parentId: clip.parentId });
  }
  const children = childrenOf(tracks, clip.id);
  if (children.length > 0 && !canBeParentLayer(clip)) {
    throw new XuemintError(
      'INVALID_ARGS',
      `Clip ${clip.id} is a parent of ${children.length} clip(s); a parent must stay a picture, composition or null object clip.`,
      { clipId: clip.id, children: children.map((child) => child.id) },
    );
  }
}

/**
 * A group membership points at a layer group on the film timeline: a picture, composition or
 * null object clip on a root video track. Text, adjustment, comp-internal and non-video clips
 * cannot join a group.
 */
export function assertGroup(project: Project, track: Track, clip: Clip): void {
  if (clip.groupId === null) return;
  if (compOfTrack(project, track.id) !== null) {
    throw new XuemintError(
      'INVALID_ARGS',
      `Clip ${clip.id} is inside a composition; layer groups hold clips on the film timeline (group the comp clip instead).`,
      { clipId: clip.id, groupId: clip.groupId },
    );
  }
  if (track.kind !== 'video') {
    throw new XuemintError(
      'INVALID_ARGS',
      `Clip ${clip.id} belongs to a layer group and can only sit on a video track, not a ${track.kind} track.`,
      { clipId: clip.id, trackId: track.id },
    );
  }
  if (clip.text !== null) {
    throw new XuemintError('INVALID_ARGS', 'A layer group holds picture, composition and null object clips; text layers keep their own animation.', {
      clipId: clip.id,
    });
  }
  if (clip.adjustment) {
    throw new XuemintError('INVALID_ARGS', 'An adjustment layer has no transform; it cannot join a layer group.', {
      clipId: clip.id,
    });
  }
  const problem = groupProblem(project, clip, track.kind);
  if (problem !== null) throw new XuemintError('INVALID_ARGS', problem, { clipId: clip.id, groupId: clip.groupId });
}

/** Drop every link that targets or reads a removed clip or layer group so the rest stays valid. */
export function clearLinkReferences(
  project: Project,
  removedClipIds: ReadonlySet<string>,
  removedGroupIds: ReadonlySet<string> = new Set(),
): Project {
  const links = project.links.filter((link) => {
    const targetGone = link.target.kind === 'clip' ? removedClipIds.has(link.target.clipId) : removedGroupIds.has(link.target.groupId);
    const sourceGone =
      link.source.kind === 'clip' || link.source.kind === 'audio'
        ? removedClipIds.has(link.source.clipId)
        : link.source.kind === 'group'
          ? removedGroupIds.has(link.source.groupId)
          : false;
    return !targetGone && !sourceGone;
  });
  return links.length === project.links.length ? project : { ...project, links };
}

/** Refuse a change that would leave a link pointing at nothing or at an unlinkable clip. */
export function assertLinksValid(project: Project): void {
  const problem = linkTableProblem(project);
  if (problem !== null) throw new XuemintError('INVALID_ARGS', problem);
}

/** Drop every matte reference to a removed clip so the rest of the timeline stays valid. */
export function clearMatteReferences(project: Project, track: Track, sourceId: string): Project {
  return withContainerTracks(project, track, (tracks) =>
    tracks.map((candidate) =>
      candidate.clips.some((clip) => clip.matte?.clipId === sourceId)
        ? { ...candidate, clips: candidate.clips.map((clip) => (clip.matte?.clipId === sourceId ? { ...clip, matte: null } : clip)) }
        : candidate,
    ),
  );
}

/**
 * A track matte points at another picture clip on the same timeline (the film's root tracks or
 * the same composition). The matte layer must be a video or image clip with no matte of its
 * own, and a clip used as a matte layer cannot itself gain a matte or stop being a picture clip.
 */
export function assertMatte(project: Project, track: Track, clip: Clip): void {
  const tracks = containerTracks(project, track);
  if (clip.matte !== null) {
    if (track.kind !== 'video') {
      throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} has a matte and can only sit on a video track, not a ${track.kind} track.`, {
        clipId: clip.id,
        trackId: track.id,
      });
    }
    if (clip.text !== null) {
      throw new XuemintError('INVALID_ARGS', 'A matte is for picture clips; text layers keep their own style.', { clipId: clip.id });
    }
    if (clip.adjustment) {
      throw new XuemintError('INVALID_ARGS', 'An adjustment layer has no picture of its own; mattes are for picture clips.', {
        clipId: clip.id,
      });
    }
    const problem = matteProblem(tracks, clip);
    if (problem !== null) throw new XuemintError('INVALID_ARGS', problem, { clipId: clip.id, matte: clip.matte });
    const targets = matteTargetsOf(tracks, clip.id);
    if (targets.length > 0) {
      throw new XuemintError(
        'INVALID_ARGS',
        `Clip ${clip.id} is used as a matte layer by ${targets.length} clip(s); a matte layer cannot have a matte of its own.`,
        { clipId: clip.id, targets: targets.map((target) => target.id) },
      );
    }
  }
  const targets = matteTargetsOf(tracks, clip.id);
  if (targets.length > 0 && !canBeMatteSource(clip)) {
    throw new XuemintError(
      'INVALID_ARGS',
      `Clip ${clip.id} is used as a matte layer by ${targets.length} clip(s); a matte layer must stay a video or image clip.`,
      { clipId: clip.id, targets: targets.map((target) => target.id) },
    );
  }
}

/** A trim or split shortens rather than fails when the cut no longer has room for the transition. */
export function clampTransition(clip: Clip, duration: number): Clip {
  if (clip.transition === null) return clip;
  const next = Math.min(clip.transition.duration, duration);
  return next >= MIN_TRANSITION_DURATION ? { ...clip, transition: { ...clip.transition, duration: next } } : { ...clip, transition: null };
}

/**
 * Structural edits can leave a transition on a clip whose cut moved, or shorten the clips that
 * hold one. Clear it when the cut is gone and clamp it when the cut still exists but is shorter.
 */
export function reconcileTransitions(track: Track): Track {
  if (!track.clips.some((clip) => clip.transition !== null)) return track;
  const pictures = track.clips.filter(
    (candidate) => candidate.text === null && (candidate.assetId !== null || candidate.compId !== null),
  );
  const fixed = new Map<string, Clip>();
  for (const clip of track.clips) {
    if (clip.transition === null) continue;
    const previous = touchingBefore(pictures, clip);
    if (track.kind !== 'video' || previous === null || clip.text !== null || (clip.assetId === null && clip.compId === null)) {
      fixed.set(clip.id, { ...clip, transition: null });
      continue;
    }
    const duration = Math.min(clip.transition.duration, previous.duration, clip.duration);
    if (duration < MIN_TRANSITION_DURATION) fixed.set(clip.id, { ...clip, transition: null });
    else if (duration !== clip.transition.duration) fixed.set(clip.id, { ...clip, transition: { ...clip.transition, duration } });
  }
  if (fixed.size === 0) return track;
  return { ...track, clips: track.clips.map((clip) => fixed.get(clip.id) ?? clip) };
}
export function findAsset(project: Project, assetId: string): Asset {
  const asset = project.assets.find((candidate) => candidate.id === assetId);
  if (!asset) throw new XuemintError('ASSET_NOT_FOUND', `No asset ${assetId} in this project.`, { assetId });
  return asset;
}

/** Picture and sound do not share a track, and images count as picture. */
export function assertMediaFits(project: Project, track: Track, assetId: string): void {
  const asset = findAsset(project, assetId);
  const wantsAudio = track.kind === 'audio';
  if (wantsAudio !== (asset.kind === 'audio')) {
    throw new XuemintError(
      'INVALID_ARGS',
      `Asset ${asset.id} is ${asset.kind} and cannot go on ${track.kind} track ${track.id}.`,
      { assetId: asset.id, trackId: track.id, assetKind: asset.kind, trackKind: track.kind },
    );
  }
}

/**
 * A composition clip must sit on a video track, play a comp that exists and has content, fit
 * inside that comp's length, and never close a cycle or nest deeper than MAX_COMP_DEPTH.
 */
export function assertCompFits(
  project: Project,
  track: Track,
  clip: { id: string; compId: string; in?: number; duration?: number; speed?: number; keyframes?: Clip['keyframes'] },
): void {
  if (track.kind !== 'video') {
    throw new XuemintError(
      'INVALID_ARGS',
      `Clip ${clip.id} is a composition and can only sit on a video track, not a ${track.kind} track.`,
      { clipId: clip.id, trackId: track.id },
    );
  }
  const comp = findComp(project, clip.compId);
  if (!comp) {
    throw new XuemintError('INVALID_ARGS', `No composition ${clip.compId} in this project.`, {
      clipId: clip.id,
      compId: clip.compId,
    });
  }
  const length = compDuration(comp);
  if (length <= 0) {
    throw new XuemintError('INVALID_ARGS', `Composition ${comp.id} is empty; add a clip inside it before placing it.`, {
      clipId: clip.id,
      compId: comp.id,
    });
  }
  const parent = compOfTrack(project, track.id);
  if (parent !== null) {
    if (compReaches(project, comp.id, parent.id)) {
      throw new XuemintError(
        'INVALID_ARGS',
        `Composition ${comp.id} cannot go inside ${parent.id}; that would make a cycle.`,
        { clipId: clip.id, compId: comp.id, parentCompId: parent.id },
      );
    }
    const depth = Math.max(
      compDepth(project, parent.id),
      compAncestorDepth(project, parent.id) + 1 + compDepth(project, comp.id),
    );
    if (depth > MAX_COMP_DEPTH) {
      throw new XuemintError(
        'INVALID_ARGS',
        `Putting composition ${comp.id} inside ${parent.id} would nest ${depth} levels deep; compositions nest at most ${MAX_COMP_DEPTH} deep.`,
        { clipId: clip.id, compId: comp.id, depth, limit: MAX_COMP_DEPTH },
      );
    }
  }
  if (clip.in !== undefined && clip.duration !== undefined) {
    const span = compClipLocalSpan({
      in: clip.in,
      duration: clip.duration,
      speed: clip.speed ?? 1,
      keyframes: clip.keyframes ?? ({} as Clip['keyframes']),
    });
    if (span > length + 1e-6) {
      throw new XuemintError(
        'INVALID_ARGS',
        `Clip ${clip.id} plays ${Number(span.toFixed(3))}s of composition ${comp.id}, which is only ${Number(length.toFixed(3))}s long.`,
        { clipId: clip.id, compId: comp.id, span, length },
      );
    }
  }
}

/** A clip is text, an adjustment layer, a composition or a slice of an asset, and it must match its track. */
export function assertClipFitsTrack(
  project: Project,
  track: Track,
  clip: {
    id: string;
    text: ClipText | null;
    shape?: unknown;
    particles?: unknown;
    waveform?: unknown;
    assetId: string | null;
    compId?: string | null;
    adjustment?: boolean;
    nullObject?: boolean;
    in?: number;
    duration?: number;
    speed?: number;
    keyframes?: Clip['keyframes'];
  },
): void {
  if (clip.nullObject) {
    if (track.kind !== 'video') {
      throw new XuemintError(
        'INVALID_ARGS',
        `Clip ${clip.id} is a null object and can only sit on a video track, not a ${track.kind} track.`,
        { clipId: clip.id, trackId: track.id },
      );
    }
    return;
  }
  if (clip.adjustment) {
    if (track.kind !== 'video') {
      throw new XuemintError(
        'INVALID_ARGS',
        `Clip ${clip.id} is an adjustment layer and can only sit on a video track, not a ${track.kind} track.`,
        { clipId: clip.id, trackId: track.id },
      );
    }
    return;
  }
  if (clip.compId) {
    if (clip.assetId) {
      throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} has both an asset and a composition; a clip is one or the other.`, {
        clipId: clip.id,
      });
    }
    if (clip.text) {
      throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} has both text and a composition; a clip is one or the other.`, {
        clipId: clip.id,
      });
    }
    assertCompFits(project, track, { ...clip, compId: clip.compId });
    return;
  }
  if (clip.shape !== undefined && clip.shape !== null) {
    if (track.kind !== 'video') {
      throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} is a shape layer and can only sit on a video track, not a ${track.kind} track.`, {
        clipId: clip.id,
        trackId: track.id,
      });
    }
    if (clip.assetId) {
      throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} has both a shape layer and an asset; a clip is one or the other.`, {
        clipId: clip.id,
      });
    }
    if (clip.text) {
      throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} has both a shape layer and text; a clip is one or the other.`, {
        clipId: clip.id,
      });
    }
    return;
  }
  if (clip.particles !== undefined && clip.particles !== null) {
    if (track.kind !== 'video') {
      throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} is a particle layer and can only sit on a video track, not a ${track.kind} track.`, {
        clipId: clip.id,
        trackId: track.id,
      });
    }
    if (clip.assetId) {
      throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} has both a particle layer and an asset; a clip is one or the other.`, {
        clipId: clip.id,
      });
    }
    if (clip.text) {
      throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} has both a particle layer and text; a clip is one or the other.`, {
        clipId: clip.id,
      });
    }
    return;
  }
  if (clip.waveform !== undefined && clip.waveform !== null) {
    if (track.kind !== 'video') {
      throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} is a waveform layer and can only sit on a video track, not a ${track.kind} track.`, {
        clipId: clip.id,
        trackId: track.id,
      });
    }
    if (clip.assetId) {
      throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} has both a waveform layer and an asset; a clip is one or the other.`, {
        clipId: clip.id,
      });
    }
    if (clip.text) {
      throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} has both a waveform layer and text; a clip is one or the other.`, {
        clipId: clip.id,
      });
    }
    return;
  }
  if (clip.text && clip.assetId) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} has both text and an asset; a clip is one or the other.`, {
      clipId: clip.id,
    });
  }
  if (clip.text) {
    if (track.kind === 'audio') {
      throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} is text and cannot go on audio track ${track.id}.`, {
        clipId: clip.id,
        trackId: track.id,
      });
    }
    return;
  }
  if (clip.assetId) assertMediaFits(project, track, clip.assetId);
}

/** Replace one track without touching the rest of the document; the track may live in a composition. */
export function withTrack(project: Project, trackId: string, update: (track: Track) => Track): Project {
  if (project.tracks.some((track) => track.id === trackId)) {
    return { ...project, tracks: project.tracks.map((track) => (track.id === trackId ? update(track) : track)) };
  }
  return {
    ...project,
    compositions: project.compositions.map((comp) =>
      comp.tracks.some((track) => track.id === trackId)
        ? { ...comp, tracks: comp.tracks.map((track) => (track.id === trackId ? update(track) : track)) }
        : comp,
    ),
  };
}
