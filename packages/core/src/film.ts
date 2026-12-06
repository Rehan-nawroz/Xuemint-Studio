import { durationOf, type Project } from '@xuemint/schema';

export type FilmTimecode = { frames: number; timecode: string };

export type FilmIssue = {
  kind: 'missing-asset' | 'empty-project' | 'clip-outside-asset';
  message: string;
  assetId?: string;
  clipId?: string;
};

export type FilmSummary = {
  width: number;
  height: number;
  fps: number;
  duration: number;
  frames: number;
  timecode: string;
  tracks: number;
  clips: number;
  assets: number;
  captions: number;
  transitions: number;
  missingAssets: string[];
  issues: FilmIssue[];
};

/** Frame-accurate clock for a whole second value; frames are counted at the project rate. */
export function filmClock(seconds: number, fps: number): FilmTimecode {
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 30;
  const bounded = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const totalFrames = Math.max(0, Math.round(bounded * safeFps));
  const whole = Math.floor(totalFrames / safeFps);
  const frames = totalFrames % Math.round(safeFps);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  const pad = (value: number) => String(value).padStart(2, '0');
  return {
    frames: totalFrames,
    timecode: `${pad(hours)}:${pad(minutes)}:${pad(secs)}:${pad(frames)}`,
  };
}

/** Everything the Film panel needs, derived from the document without touching media files. */
export function describeFilm(project: Project): FilmSummary {
  const duration = durationOf(project);
  const assets = new Set(project.assets.map((asset) => asset.id));
  const missing = new Set<string>();
  const issues: FilmIssue[] = [];
  let clips = 0;
  let captions = 0;
  let transitions = 0;

  for (const track of project.tracks) {
    for (const clip of track.clips) {
      clips += 1;
      if (track.kind === 'caption') captions += 1;
      if (clip.transition !== null) transitions += 1;
      if (clip.assetId !== null && !assets.has(clip.assetId)) {
        missing.add(clip.assetId);
        issues.push({
          kind: 'missing-asset',
          message: `Clip ${clip.id} references an asset that is not in the project.`,
          assetId: clip.assetId,
          clipId: clip.id,
        });
      }
    }
  }

  if (clips === 0) issues.unshift({ kind: 'empty-project', message: 'The film has no clips yet.' });
  const clock = filmClock(duration, project.fps);
  return {
    width: project.width,
    height: project.height,
    fps: project.fps,
    duration,
    frames: clock.frames,
    timecode: clock.timecode,
    tracks: project.tracks.length,
    clips,
    assets: project.assets.length,
    captions,
    transitions,
    missingAssets: [...missing],
    issues,
  };
}