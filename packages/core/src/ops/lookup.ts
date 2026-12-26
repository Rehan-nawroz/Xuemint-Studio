import { MIN_TRANSITION_DURATION, XuemintError, touchingBefore, type Asset, type Clip, type ClipText, type Project, type Track } from '@xuemint/schema';

/** A clip and the track it sits on, which every clip operation needs. */
export type ClipLocation = { track: Track; clip: Clip };

export function findTrack(project: Project, trackId: string): Track {
  const track = project.tracks.find((candidate) => candidate.id === trackId);
  if (!track) throw new XuemintError('TRACK_NOT_FOUND', `No track ${trackId} in this project.`, { trackId });
  return track;
}

export function findClip(project: Project, clipId: string): ClipLocation {
  for (const track of project.tracks) {
    const clip = track.clips.find((candidate) => candidate.id === clipId);
    if (clip) return { track, clip };
  }
  throw new XuemintError('CLIP_NOT_FOUND', `No clip ${clipId} in this project.`, { clipId });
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
  if (track.kind !== 'video' || clip.text !== null || clip.assetId === null) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} needs picture before it can carry a transition.`, {
      clipId: clip.id,
      trackId: track.id,
    });
  }
  /* Clips may overlap, so the cut's left side is found by the cut time, not the sorted neighbour. */
  const pictures = track.clips.filter((candidate) => candidate.text === null && candidate.assetId !== null);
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
  const trigger = project.tracks.find((candidate) => candidate.id === triggerId);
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
  const asset = clip.assetId === null ? undefined : project.assets.find((candidate) => candidate.id === clip.assetId);
  if (!asset || (asset.kind !== 'audio' && !asset.hasAudio)) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} has no sound to duck; ducking is for clips whose source has audio.`, {
      clipId: clip.id,
      assetId: clip.assetId,
    });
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
  const pictures = track.clips.filter((candidate) => candidate.text === null && candidate.assetId !== null);
  const fixed = new Map<string, Clip>();
  for (const clip of track.clips) {
    if (clip.transition === null) continue;
    const previous = touchingBefore(pictures, clip);
    if (track.kind !== 'video' || previous === null || clip.text !== null || clip.assetId === null) {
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

/** A clip is text, an adjustment layer or a slice of an asset, and it must match its track. */
export function assertClipFitsTrack(
  project: Project,
  track: Track,
  clip: { id: string; text: ClipText | null; assetId: string | null; adjustment?: boolean },
): void {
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

/** Replace one track without touching the rest of the document. */
export function withTrack(project: Project, trackId: string, update: (track: Track) => Track): Project {
  return { ...project, tracks: project.tracks.map((track) => (track.id === trackId ? update(track) : track)) };
}
