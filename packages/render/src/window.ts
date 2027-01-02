import { resolveTextStyle, shutterBlurPlan, sliceKeyframes, sliceRotoMasks, speedSourceSpan, textExitFadeSeconds, textTimingSpan, touchingBefore, type Clip, type Project, type Track } from '@xuemint/schema';

/**
 * Windowed compilation: compile only the part of a film a still or range render asks for, so
 * ffmpeg seeks every clip's input to the requested time instead of decoding and compositing the
 * whole film from frame 0. Clips are sliced at the window head (source in-point advanced, keyframes
 * rebased), clips outside the window are dropped, and the graph clock starts at 0. A short preroll
 * epss transitions, fades and captions that are already in flight at the window head exact.
 */

export type WindowSpec = { start: number; duration: number };

export type WindowPlan = {
  project: Project;
  /* Film time (seconds) that the compiled graph's t=0 corresponds to. */
  graphStart: number;
  /* Length of the compiled graph, including any preroll before the requested start. */
  graphDuration: number;
  /* Film time where the requested window ends. */
  windowEnd: number;
};

/** Extra per-clip timing the graph needs after a head slice (non-enumerable on the clip). */
export type ClipWindowInfo = { head: number; originalDuration: number };

const WINDOW_INFO = Symbol('xuemint.window');

export function clipWindowInfo(clip: Clip): ClipWindowInfo | null {
  const info = (clip as unknown as Record<symbol, ClipWindowInfo | undefined>)[WINDOW_INFO];
  return info ?? null;
}

function attachWindowInfo(clip: Clip, info: ClipWindowInfo): Clip {
  Object.defineProperty(clip, WINDOW_INFO, { value: info, enumerable: false, configurable: false });
  return clip;
}

/** The clip's own duration before a head slice; transition lengths are judged on it. */
export function clipFullDuration(clip: Clip): number {
  return clipWindowInfo(clip)?.originalDuration ?? clip.duration;
}

/* A sidechain compressor needs its envelope history to be ducked at the very first frame. */
function duckPreroll(clip: Clip): number {
  const duck = clip.duck;
  if (duck === null || duck.amount <= 0) return 0;
  return Math.max(0.5, (duck.attack + duck.release) / 1000 + 0.25);
}

/**
 * Earliest film time the graph must start at so nothing in flight at the requested start is cut:
 * text animations already running, transitions already started, fades already begun and ducking
 * envelopes already active.
 */
function rawGraphStart(project: Project, start: number, end: number, fps: number): number {
  const eps = 1e-9;
  let raw = start;
  for (const track of project.tracks) {
    if (track.hidden) continue;
    const pictures = track.clips.filter(
      (clip) =>
        clip.text === null &&
        (clip.assetId !== null || clip.compId !== null || clip.shape !== null || clip.model !== null || clip.particles !== null || clip.waveform !== null),
    );
    for (const clip of track.clips) {
      if (clip.text !== null) {
        if (clip.start < start - eps && clip.start + clip.duration > start + eps) {
          /* A text clip only needs its own clock when an entrance, reveal or fade is in flight at
             the window head; a static stretch (or the exit phase, timed from the clip end) slices. */
          const span = textTimingSpan(track, clip);
          const rel = start - clip.start;
          if (rel < span.entrance - eps) raw = Math.min(raw, Math.max(0, clip.start));
          else if (rel > clip.duration - span.exit + eps) raw = Math.min(raw, Math.max(0, clip.start + clip.duration - span.exit));
        }
        continue;
      }
      if (clip.assetId === null && clip.compId === null && clip.shape === null && clip.model === null && clip.particles === null && clip.waveform === null) continue;
      const clipEnd = clip.start + clip.duration;
      const previous = touchingBefore(pictures, clip);
      if (previous !== null && clip.transition !== null) {
        const duration = Math.min(clip.transition.duration, clip.duration, previous.duration);
        if (clip.start <= start + eps && clip.start + duration > start + eps) {
          /* The transition is at or past its first frame: include the outgoing clip's last frame. */
          raw = Math.min(raw, Math.max(0, clip.start - 1 / fps));
        }
      }
      const crossing = clip.start < start - eps && clipEnd > start + eps;
      if (crossing) {
        const audioFadeIn = clip.audioFadeIn > 0 ? clip.audioFadeIn : clip.fadeIn;
        const audioFadeOut = clip.audioFadeOut > 0 ? clip.audioFadeOut : clip.fadeOut;
        if (clip.fadeIn > 0 && clip.start + clip.fadeIn > start + eps) raw = Math.min(raw, Math.max(0, clip.start));
        if (audioFadeIn > 0 && clip.start + audioFadeIn > start + eps) raw = Math.min(raw, Math.max(0, clip.start));
        if (clip.fadeOut > 0 && clipEnd - clip.fadeOut < start - eps) {
          raw = Math.min(raw, Math.max(0, clipEnd - clip.fadeOut));
        }
        if (audioFadeOut > 0 && clipEnd - audioFadeOut < start - eps) {
          raw = Math.min(raw, Math.max(0, clipEnd - audioFadeOut));
        }
      }
      if (clip.duck !== null && clip.duck.amount > 0 && clipEnd > start + eps && clip.start < end - eps) {
        raw = Math.min(raw, Math.max(0, start - duckPreroll(clip)));
      }
      /* A48 shutter blur samples the clip before the window head: keep the pre-roll in the slice
         so the keyframes and motion extrapolate across it. */
      if (crossing && clip.shutterAngle > 0) {
        const blur = shutterBlurPlan(clip.shutterAngle, clip.shutterSamples, clip.shutterPhase, fps);
        if (blur !== null) raw = Math.min(raw, Math.max(0, start - blur.preSec));
      }
    }
  }
  return raw;
}

/**
 * A text clip sliced at a static point of its clock: the entrance and reveal are timed from the
 * clip start, so they are cleared; the exit and fade-out are timed from the clip end and stay.
 * A karaoke line with a word/letter reveal settles on the highlight colour, so the slice takes it.
 */
function staticTextSlice(clip: Clip, track: Track, head: number): Clip {
  const text = clip.text!;
  const style = resolveTextStyle(track, clip);
  const karaokeReveal = style.animation === 'karaoke' && style.reveal !== 'none';
  const runs = karaokeReveal ? text.runs.map(({ color: _color, ...run }) => run) : text.runs;
  return {
    ...clip,
    start: 0,
    duration: clip.duration - head,
    fadeIn: 0,
    audioFadeIn: 0,
    fadeOut: textExitFadeSeconds(style.animation, clip.fadeOut),
    text: {
      ...text,
      animation: 'none',
      reveal: 'none',
      ...(karaokeReveal ? { color: style.highlightColor, runs } : {}),
    },
  };
}

/**
 * Build the project view for the requested window. `start`/`duration` describe the output span;
 * `fps` aligns the graph clock (and any preroll) to the film's frame grid so every output frame is
 * the same frame a full render produces.
 */
export function windowProject(project: Project, start: number, duration: number, fps: number): WindowPlan {
  const windowEnd = start + duration;
  const raw = rawGraphStart(project, start, windowEnd, fps);
  const graphStart = Math.max(0, Math.floor(raw * fps + 1e-6) / fps);
  /* xfade needs both sides of a transition to run for its full duration even when the window ends
     inside it, so let the graph carry a tail past the output end when a transition is in flight.
     Output is always cut back to the requested duration by the caller. */
  let tail = 0;
  const eps = 1e-9;
  for (const track of project.tracks) {
    if (track.hidden) continue;
    const pictures = track.clips.filter(
      (clip) =>
        clip.text === null &&
        (clip.assetId !== null || clip.compId !== null || clip.shape !== null || clip.model !== null || clip.particles !== null || clip.waveform !== null),
    );
    for (const clip of track.clips) {
      if (clip.text !== null || clip.transition === null || clip.start >= windowEnd - eps) continue;
      const previous = touchingBefore(pictures, clip);
      if (previous === null) continue;
      const span = Math.min(clip.transition.duration, clip.duration, previous.duration);
      const transitionEnd = clip.start + span;
      if (transitionEnd > windowEnd - eps) tail = Math.max(tail, transitionEnd - windowEnd + 2 / fps);
    }
  }
  const graphDuration = windowEnd - graphStart + tail;
  const kinds = new Map(project.assets.map((asset) => [asset.id, asset.kind]));

  const tracks: Track[] = project.tracks.map((track) => {
    if (track.hidden) return { ...track, clips: [] };
    const clips: Clip[] = [];
    for (const clip of track.clips) {
      const clipEnd = clip.start + clip.duration;
      if (clipEnd <= graphStart + eps) continue;
      if (clip.start >= windowEnd - eps) continue;
      if (clip.text !== null) {
        /* Captions that start at or after the graph start keep their own clock. One already
           running at the graph start is in its static stretch (the preroll above guarantees the
           entrance is done and the exit has not begun), so it is sliced and its entrance and
           reveal are suppressed; the exit and fade-out stay, timed from the clip end. */
        if (clip.start >= graphStart - eps) {
          clips.push({ ...clip, start: Math.max(0, clip.start - graphStart) });
          continue;
        }
        const head = graphStart - clip.start;
        clips.push(attachWindowInfo(staticTextSlice(clip, track, head), { head, originalDuration: clip.duration }));
        continue;
      }
      const head = Math.max(0, graphStart - clip.start);
      if (head <= eps) {
        const shifted = { ...clip, start: clip.start - graphStart };
        clips.push(attachWindowInfo(shifted, { head: 0, originalDuration: clip.duration }));
        continue;
      }
      if (clip.adjustment) {
        /* An adjustment layer has no source media: its head slice only shortens its window and
           keeps its look; the window info keeps the VFX stack's phase on the clip's own clock. */
        const slicedAdjustment: Clip = { ...clip, start: 0, duration: clip.duration - head };
        clips.push(attachWindowInfo(slicedAdjustment, { head, originalDuration: clip.duration }));
        continue;
      }
      const kind = clip.assetId === null ? undefined : kinds.get(clip.assetId);
      const consumed = speedSourceSpan(clip.speed, clip.keyframes.speed, 0, head);
      const sourceIn = kind === 'image' ? clip.in : clip.in + consumed;
      const sliced: Clip = {
        ...clip,
        start: 0,
        duration: clip.duration - head,
        in: sourceIn,
        keyframes: sliceKeyframes(clip.keyframes, head, clip.duration),
        mask: sliceRotoMasks(clip.mask, head, clip.duration),
        /* Any fade still in flight at the requested start made the preroll eps the clip whole. */
        fadeIn: 0,
        audioFadeIn: 0,
        transition: null,
      };
      clips.push(attachWindowInfo(sliced, { head, originalDuration: clip.duration }));
    }
    return { ...track, clips };
  });

  return { project: { ...project, tracks }, graphStart, graphDuration, windowEnd };
}
