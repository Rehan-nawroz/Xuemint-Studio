import { CaptionStyleSchema, type Asset, type CaptionStyle, type Clip, type Project, type Track } from '@mintdit/schema';

export type StageCanvas = { width: number; height: number };

export type StageLayer = {
  clipId: string;
  assetId: string;
  kind: 'video' | 'image';
  left: number;
  top: number;
  width: number;
  height: number;
  rotation: number;
  opacity: number;
  volume: number;
  src: string;
};

export type CaptionCue = { clipId: string; text: string; style: CaptionStyle };

export type StageModel = { layers: StageLayer[]; captions: CaptionCue[] };

const DEFAULTS = CaptionStyleSchema.parse({});

function assetOf(project: Project, id: string | null): Asset | undefined {
  return id === null ? undefined : project.assets.find((asset) => asset.id === id);
}

/** A clip's own text block overrides the track's style field by field, as it does in the renderer. */
export function effectiveCaptionStyle(track: Track, clip: Clip): CaptionStyle {
  const base = track.caption ?? DEFAULTS;
  if (clip.text === null) return { ...base };
  return { ...base, fontSize: clip.text.fontSize, color: clip.text.color };
}

function active(clip: Clip, at: number): boolean {
  return at >= clip.start && at < clip.start + clip.duration;
}

/* The stage shows the same fade the film will, so review does not promise a harder cut. */
function opacityAt(clip: Clip, at: number): number {
  const local = at - clip.start;
  let opacity = clip.opacity;
  if (clip.fadeIn > 0 && local < clip.fadeIn) opacity *= Math.max(0, local) / clip.fadeIn;
  const tail = clip.duration - local;
  if (clip.fadeOut > 0 && tail < clip.fadeOut) opacity *= Math.max(0, tail) / clip.fadeOut;
  return Math.min(1, Math.max(0, opacity));
}

/**
 * Pure geometry for one frame. `fit` is the largest scale that puts the whole canvas inside the
 * stage, and `x`/`y` are the clip centre as a fraction of the canvas, exactly like the renderer.
 */
export function stageModel(project: Project, at: number, canvas: StageCanvas): StageModel {
  const fit = Math.min(canvas.width / project.width, canvas.height / project.height);
  const layers: StageLayer[] = [];
  const captions: CaptionCue[] = [];

  for (const track of project.tracks) {
    if (track.hidden) continue;
    for (const clip of track.clips) {
      if (!active(clip, at)) continue;
      if (clip.text !== null) {
        captions.push({ clipId: clip.id, text: clip.text.value, style: effectiveCaptionStyle(track, clip) });
        continue;
      }
      if (track.kind !== 'video') continue;
      const asset = assetOf(project, clip.assetId);
      if (asset === undefined || (asset.kind !== 'video' && asset.kind !== 'image')) continue;
      const width = project.width * clip.scale * fit;
      const height = project.height * clip.scale * fit;
      layers.push({
        clipId: clip.id,
        assetId: asset.id,
        kind: asset.kind,
        left: (canvas.width - width) * clip.x,
        top: (canvas.height - height) * clip.y,
        width,
        height,
        rotation: clip.rotation,
        opacity: opacityAt(clip, at),
        volume: clip.volume,
        src: `media/${asset.id}`,
      });
    }
  }
  return { layers, captions };
}
