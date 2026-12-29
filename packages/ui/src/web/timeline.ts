import type { Asset, Clip, Project } from '@xuemint/schema';

/** One picture layer playing at a moment, with the asset it draws and its local source time. */
export type VisibleLayer = {
  clip: Clip;
  asset: Asset | null;
  trackId: string;
  trackKind: string;
  /** Source time in seconds (clip.in + elapsed * speed). */
  localTime: number;
  opacity: number;
};

/** Every picture clip active at `time` seconds, in track order (bottom to top). */
export function visibleLayers(project: Project, time: number): VisibleLayer[] {
  const layers: VisibleLayer[] = [];
  for (const track of project.tracks) {
    if (track.kind !== 'video') continue;
    for (const clip of track.clips) {
      if (time < clip.start || time >= clip.start + clip.duration) continue;
      if (clip.nullObject || clip.adjustment) continue;
      const asset = clip.assetId === null ? null : project.assets.find((candidate) => candidate.id === clip.assetId) ?? null;
      layers.push({
        clip,
        asset,
        trackId: track.id,
        trackKind: track.kind,
        localTime: clip.in + (time - clip.start) * clip.speed,
        opacity: clip.opacity,
      });
    }
  }
  return layers;
}

/** The film length in seconds: the end of the last clip on any track. */
export function filmSeconds(project: Project): number {
  let end = 0;
  for (const track of project.tracks) {
    for (const clip of track.clips) end = Math.max(end, clip.start + clip.duration);
  }
  return end;
}
