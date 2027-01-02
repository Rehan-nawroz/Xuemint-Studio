import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { rasterizeWaveformLayer, type Project, type WaveformLayer } from '@xuemint/schema';
import { artFingerprint, artFrameRange, openArtCache, pruneArtCache, removeDir, writeArtCacheMeta } from './art-cache.js';
import { encodePng } from './sticker-art.js';
import { clipWindowInfo, windowProject } from './window.js';

/**
 * Audio-reactive waveform layers (BP8) are rasterised in pure Node: a numbered RGBA PNG sequence
 * at the project frame rate, driven by the source root-film clip's stored energy envelope. The
 * renderer feeds the sequence to ffmpeg as an ordinary picture input, so the whole clip pipeline
 * applies to a waveform layer unchanged.
 */
export type WaveformFile = {
  /** Image-sequence pattern (`frame-%06d.png`). */
  file: string;
  animated: boolean;
  width: number;
  height: number;
  duration: number;
  /** Clip frame index of sequence frame 1. */
  firstFrame: number;
};

export type PreparedWaveforms = {
  files: Record<string, WaveformFile>;
  cleanup(): Promise<void>;
};

export type PrepareWaveformsOptions = {
  projectDir: string;
  fps: number;
  /** Render window: only clips in the window are prepared and only the frames the graph reads. */
  window?: { start: number; duration: number };
};

/** One frame of a waveform layer as an RGBA PNG at the given canvas size. */
export function waveformPng(project: Project, layer: WaveformLayer, at: number, width: number, height: number): Buffer {
  const raster = rasterizeWaveformLayer(project, layer, at, width, height);
  return encodePng(width, height, Buffer.from(raster.data.buffer, raster.data.byteOffset, raster.data.byteLength));
}

function sourceState(project: Project, layer: WaveformLayer): { timing: unknown; energy: unknown } {
  for (const track of project.tracks) {
    const clip = track.clips.find((candidate) => candidate.id === layer.sourceClipId);
    if (clip === undefined) continue;
    const assetId = clip.assetId;
    const analysis = assetId === null ? undefined : project.audio.find((candidate) => candidate.assetId === assetId);
    return {
      timing: { start: clip.start, duration: clip.duration, in: clip.in, speed: clip.speed },
      energy: analysis?.energy ?? null,
    };
  }
  return { timing: null, energy: null };
}

/**
 * Rasterise the waveform clips the graph reads under `<project>/.xuemint/waveforms/<clipId>/`;
 * the returned map is what `compile` reads for `waveformFiles`. Frames are cached by input
 * fingerprint (including the source clip timing and energy envelope) and clip frame range.
 */
export async function prepareWaveforms(project: Project, opts: PrepareWaveformsOptions): Promise<PreparedWaveforms> {
  const files: Record<string, WaveformFile> = {};
  const created: string[] = [];
  const width = project.width;
  const height = project.height;
  const plan = opts.window === undefined ? null : windowProject(project, opts.window.start, opts.window.duration, opts.fps);
  const windows = new Map<string, { head: number; start: number; duration: number }>();
  if (plan !== null) {
    for (const track of plan.project.tracks) {
      for (const clip of track.clips) {
        windows.set(clip.id, { head: clipWindowInfo(clip)?.head ?? 0, start: clip.start, duration: clip.duration });
      }
    }
  }
  const rootTracks = new Set(project.tracks.map((track) => track.id));
  for (const track of project.tracks) {
    const windowed = plan !== null && rootTracks.has(track.id);
    for (const clip of track.clips) {
      if (clip.waveform === null) continue;
      if (windowed && !windows.has(clip.id)) continue;
      const info = windowed ? windows.get(clip.id)! : null;
      const head = info?.head ?? 0;
      const span = info === null ? clip.duration : Math.min(info.duration, Math.max(0, plan!.graphDuration - info.start));
      const totalFrames = Math.max(1, Math.ceil(clip.duration * opts.fps - 1e-9));
      const dir = join(opts.projectDir, '.xuemint', 'waveforms', clip.id);
      const state = sourceState(project, clip.waveform);
      const fingerprint = artFingerprint({
        waveform: clip.waveform,
        width,
        height,
        fps: opts.fps,
        source: state.timing,
        energy: state.energy,
      });
      const range = artFrameRange(head, span, opts.fps, totalFrames);
      const cache = await openArtCache(dir, fingerprint, range);
      if (!cache.hit) {
        for (let frame = cache.firstFrame; frame <= cache.lastFrame; frame += 1) {
          const file = join(dir, `frame-${String(frame - cache.firstFrame + 1).padStart(6, '0')}.png`);
          await writeFile(file, waveformPng(project, clip.waveform, clip.start + frame / opts.fps, width, height));
        }
        await writeArtCacheMeta(dir, fingerprint, cache.firstFrame, cache.lastFrame);
        created.push(dir);
      }
      files[clip.id] = { file: join(dir, 'frame-%06d.png'), animated: true, width, height, duration: clip.duration, firstFrame: cache.firstFrame };
    }
  }
  await pruneArtCache(join(opts.projectDir, '.xuemint', 'waveforms'), 2000);
  return {
    files,
    cleanup: async () => {
      for (const dir of created) await removeDir(dir);
    },
  };
}
