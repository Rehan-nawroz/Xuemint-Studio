import { newId, type Asset, type Project, type Track } from '@xuemint/schema';
import type { Translator } from '../i18n/index.js';
import type { Op } from '../store/editor.js';

export type MediaTarget = { trackId?: string; start?: number };
export type MediaInsert = { ops: Op[]; trackId: string; clipId: string; start: number };
export type MediaBatchInsert = { ops: Op[]; placements: Array<{ trackId: string; clipId: string; start: number }> };

const EPSILON = 0.001;
export const MEDIA_FIT_SKIP_KEY = 'xuemint.mediaFit.skip';

/** The preference is local to this browser, so a project file travels without UI state. */
export function readMediaFitSkip(): boolean {
  try {
    return globalThis.localStorage?.getItem(MEDIA_FIT_SKIP_KEY) === '1';
  } catch {
    return false;
  }
}

export function rememberMediaFitSkip(skip: boolean): void {
  try {
    if (skip) globalThis.localStorage?.setItem(MEDIA_FIT_SKIP_KEY, '1');
    else globalThis.localStorage?.removeItem(MEDIA_FIT_SKIP_KEY);
  } catch {
    // A blocked storage area only means the prompt appears again next launch.
  }
}

export function assetFps(asset: Asset): number | null {
  return typeof asset.fps === 'number' && Number.isFinite(asset.fps) ? asset.fps : null;
}

export function trackKindForAsset(asset: Asset): 'video' | 'audio' {
  return asset.kind === 'audio' ? 'audio' : 'video';
}

function differs(left: number, right: number): boolean {
  return Math.abs(left - right) > 0.01;
}

/** A still or moving picture whose pixels or frame rate fight the canvas settings. */
export function mediaSettingsMismatch(project: Project, asset: Asset): boolean {
  if (asset.kind === 'audio') return false;
  const pixelsDiffer =
    asset.width !== null &&
    asset.height !== null &&
    (asset.width !== project.width || asset.height !== project.height);
  const fps = assetFps(asset);
  const fpsDiffer = asset.kind === 'video' && fps !== null && differs(fps, project.fps);
  return pixelsDiffer || fpsDiffer;
}

export function mismatchCopy(project: Project, asset: Asset, t: Translator): string {
  const pixelsDiffer =
    asset.width !== null &&
    asset.height !== null &&
    (asset.width !== project.width || asset.height !== project.height);
  const fps = assetFps(asset);
  const fpsDiffer = asset.kind === 'video' && fps !== null && differs(fps, project.fps);
  if (asset.kind === 'image') {
    return t('media.mismatchImage');
  }
  if (fpsDiffer && !pixelsDiffer) {
    return t('media.mismatchFps');
  }
  if (pixelsDiffer && !fpsDiffer) {
    return t('media.mismatchPixels');
  }
  return t('media.mismatchBoth');
}

function cleanFps(fps: number): string {
  const rounded = Math.round(fps * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded).replace(/\.0+$/, '');
}

export function mediaFitLabel(asset: Asset, t: Translator): string {
  const parts: string[] = [];
  if (asset.width !== null && asset.height !== null) parts.push(`${asset.width} × ${asset.height}`);
  const fps = assetFps(asset);
  if (asset.kind === 'video' && fps !== null) parts.push(`${cleanFps(fps)} fps`);
  return parts.length === 0 ? t('media.originalMedia') : parts.join(' · ');
}

export function projectFitLabel(project: Project): string {
  return `${project.width} × ${project.height} · ${cleanFps(project.fps)} fps`;
}

/** The project fields that should follow the media; only fields the probe actually knows. */
export function matchProjectOps(project: Project, asset: Asset): Op[] {
  const args: Record<string, number> = {};
  if (asset.width !== null && asset.height !== null) {
    if (asset.width !== project.width) args.width = asset.width;
    if (asset.height !== project.height) args.height = asset.height;
  }
  const fps = assetFps(asset);
  if (asset.kind === 'video' && fps !== null && differs(fps, project.fps)) args.fps = fps;
  return Object.keys(args).length === 0 ? [] : [{ op: 'project.update', args }];
}

/** The next spot at or after `desired` where a clip of this length does not overlap. */
export function nextFreeStart(track: Track, desired: number, duration: number): number {
  let start = Math.max(0, desired);
  const clips = [...track.clips].sort((left, right) => left.start - right.start);
  for (const clip of clips) {
    if (start + duration <= clip.start + EPSILON) break;
    if (clip.start + clip.duration > start) start = clip.start + clip.duration;
  }
  return Math.round(start * 1000) / 1000;
}

function tracksFor(project: Project, compId: string | null): Track[] {
  if (compId === null) return project.tracks;
  return (project.compositions ?? []).find((comp) => comp.id === compId)?.tracks ?? [];
}

function firstTrack(project: Project, kind: 'video' | 'audio', compId: string | null = null): Track | undefined {
  return tracksFor(project, compId).find((track) => track.kind === kind && !track.locked);
}

/**
 * Build one batch that optionally adopts the media settings and then places the clip. An explicit
 * drop target must be an unlocked track of the right kind; the Add button falls back to a new track.
 */
export function buildMediaInsert(
  project: Project,
  asset: Asset,
  target: MediaTarget,
  playhead: number,
  match: boolean,
  compId: string | null = null,
): MediaInsert | null {
  const kind = trackKindForAsset(asset);
  let track = target.trackId === undefined
    ? firstTrack(project, kind, compId)
    : tracksFor(project, compId).find((candidate) => candidate.id === target.trackId);
  if (track !== undefined && (track.kind !== kind || track.locked)) return null;

  const ops: Op[] = match && compId === null ? matchProjectOps(project, asset) : [];
  if (track === undefined) {
    track = {
      id: newId('trk'),
      kind,
      clips: [],
      name: '',
      locked: false,
      hidden: false,
      muted: false,
      caption: null,
    };
    ops.push({ op: 'track.add', args: { id: track.id, kind, ...(compId === null ? {} : { comp: compId }) } });
  }

  const duration = asset.duration !== null && asset.duration > 0 ? asset.duration : 5;
  /* An explicit drop lands where it was dropped, even over another clip; the Add button
     still finds the next free spot from the playhead. */
  const start = target.start !== undefined ? Math.max(0, target.start) : nextFreeStart(track, playhead, duration);
  const clipId = newId('clp');
  ops.push({ op: 'clip.add', args: { id: clipId, trackId: track.id, assetId: asset.id, start, duration } });
  return { ops, trackId: track.id, clipId, start };
}
/**
 * Places several assets one after another in a single revision. Stills last four seconds; moving
 * media keeps its own length. An explicit drop target only accepts a batch of one compatible kind.
 */
export function buildMediaBatchInsert(
  project: Project,
  assets: readonly Asset[],
  target: MediaTarget,
  playhead: number,
  compId: string | null = null,
): MediaBatchInsert | null {
  if (assets.length === 0) return null;
  const targetTrack = target.trackId === undefined
    ? undefined
    : tracksFor(project, compId).find((candidate) => candidate.id === target.trackId);
  if (target.trackId !== undefined && targetTrack === undefined) return null;

  const ops: Op[] = [];
  const placements: MediaBatchInsert['placements'] = [];
  const tracks = new Map<string, Track | undefined>();
  const cursors = new Map<string, number>();

  for (const asset of assets) {
    const kind = trackKindForAsset(asset);
    if (targetTrack !== undefined && targetTrack.kind !== kind) return null;
    let track = targetTrack ?? tracks.get(kind) ?? firstTrack(project, kind, compId);
    if (targetTrack !== undefined && targetTrack.locked) return null;
    if (track !== undefined && track.locked) return null;
    if (track === undefined) {
      track = {
        id: newId('trk'),
        kind,
        clips: [],
        name: '',
        locked: false,
        hidden: false,
        muted: false,
        caption: null,
      };
      ops.push({ op: 'track.add', args: { id: track.id, kind, ...(compId === null ? {} : { comp: compId }) } });
    }
    tracks.set(kind, track);
    const duration = asset.duration !== null && asset.duration > 0
      ? asset.duration
      : asset.kind === 'image' ? 4 : 5;
    const cursor = cursors.get(kind) ?? target.start ?? playhead;
    const start = nextFreeStart(track, cursor, duration);
    const clipId = newId('clp');
    ops.push({ op: 'clip.add', args: { id: clipId, trackId: track.id, assetId: asset.id, start, duration } });
    placements.push({ trackId: track.id, clipId, start });
    cursors.set(kind, start + duration);
  }
  return { ops, placements };
}