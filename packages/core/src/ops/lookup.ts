import { MintditError, type Asset, type Clip, type ClipText, type Project, type Track } from '@mintdit/schema';

/** A clip and the track it sits on, which every clip operation needs. */
export type ClipLocation = { track: Track; clip: Clip };

export function findTrack(project: Project, trackId: string): Track {
  const track = project.tracks.find((candidate) => candidate.id === trackId);
  if (!track) throw new MintditError('TRACK_NOT_FOUND', `No track ${trackId} in this project.`, { trackId });
  return track;
}

export function findClip(project: Project, clipId: string): ClipLocation {
  for (const track of project.tracks) {
    const clip = track.clips.find((candidate) => candidate.id === clipId);
    if (clip) return { track, clip };
  }
  throw new MintditError('CLIP_NOT_FOUND', `No clip ${clipId} in this project.`, { clipId });
}

export function findAsset(project: Project, assetId: string): Asset {
  const asset = project.assets.find((candidate) => candidate.id === assetId);
  if (!asset) throw new MintditError('ASSET_NOT_FOUND', `No asset ${assetId} in this project.`, { assetId });
  return asset;
}

/** Picture and sound do not share a track, and images count as picture. */
export function assertMediaFits(project: Project, track: Track, assetId: string): void {
  const asset = findAsset(project, assetId);
  const wantsAudio = track.kind === 'audio';
  if (wantsAudio !== (asset.kind === 'audio')) {
    throw new MintditError(
      'INVALID_ARGS',
      `Asset ${asset.id} is ${asset.kind} and cannot go on ${track.kind} track ${track.id}.`,
      { assetId: asset.id, trackId: track.id, assetKind: asset.kind, trackKind: track.kind },
    );
  }
}

/** A clip is text or a slice of an asset, never both, and it must match its track. */
export function assertClipFitsTrack(
  project: Project,
  track: Track,
  clip: { id: string; text: ClipText | null; assetId: string | null },
): void {
  if (clip.text && clip.assetId) {
    throw new MintditError('INVALID_ARGS', `Clip ${clip.id} has both text and an asset; a clip is one or the other.`, {
      clipId: clip.id,
    });
  }
  if (clip.text) {
    if (track.kind === 'audio') {
      throw new MintditError('INVALID_ARGS', `Clip ${clip.id} is text and cannot go on audio track ${track.id}.`, {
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
