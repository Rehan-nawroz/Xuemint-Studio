import { spawn } from 'node:child_process';
import { mkdir, rm } from 'node:fs/promises';
import { dirname, extname } from 'node:path';
import { XuemintError } from '@xuemint/schema';
import { argsForEncoder, resolveEncoder } from './encoder.js';
import { probeMedia, resolveFfmpeg, type MediaProbe } from './ffmpeg.js';

/**
 * Source preparation shared by the MCP `asset_import` tool and the CLI `import` verb: trim a
 * recording and reframe it to another aspect ratio before it ever reaches the timeline.
 * Everything runs through the same ffmpeg the renderer uses.
 */

/** Cut a window out of a recording. `start` defaults to 0; give `duration` or `end`, not both. */
export type PrepTrim = {
  /** First second kept. Defaults to 0. */
  start?: number;
  /** Second to stop at (exclusive). */
  end?: number;
  /** Length of the kept window, in seconds. */
  duration?: number;
};

/** Reshape a picture: cover-scale to a target aspect/size and crop around a focus point. */
export type PrepReframe = {
  /** Target aspect such as `9:16`, `16:9`, `1:1`, `4:5`, `3:4` or `4:3`. */
  aspect?: string;
  /** 0 = left, 0.5 = centre (default), 1 = right. */
  focusX?: number;
  /** 0 = top, 0.5 = centre (default), 1 = bottom. */
  focusY?: number;
  /** Output width in pixels (evened down); paired with the target aspect or the source aspect. */
  width?: number;
  /** Output height in pixels (evened down); paired with the target aspect or the source aspect. */
  height?: number;
};

/** Options for {@link prepMedia}. */
export type PrepMediaOptions = {
  trim?: PrepTrim;
  reframe?: PrepReframe;
  ffmpegPath?: string;
  ffprobePath?: string;
  /** Development override; shipped builds pick a platform H.264 encoder. */
  encoder?: string;
};

/** What the prepared file turned out to be, probed after ffmpeg finishes. */
export type PreparedMedia = MediaProbe & {
  trimmed: boolean;
  reframed: boolean;
};

/** Common aspect ratios, offered in tool descriptions. Any `W:H` pair is accepted. */
export const PREP_ASPECTS = ['9:16', '16:9', '1:1', '4:5', '3:4', '4:3'] as const;

const OUTPUT_EXTENSIONS: Record<MediaProbe['kind'], string[]> = {
  video: ['.mp4', '.mov', '.mkv'],
  audio: ['.m4a', '.aac', '.mp4', '.wav'],
  image: ['.png', '.jpg', '.jpeg', '.webp'],
  model: ['.obj', '.gltf', '.glb'],
  html: [],
};

function runCommand(bin: string, args: string[]): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    const errChunks: string[] = [];
    child.stderr.on('data', (chunk: Buffer) => errChunks.push(chunk.toString('utf8')));
    child.on('error', (error) =>
      reject(new XuemintError('FFMPEG_MISSING', `Could not start ffmpeg at "${bin}".`, { bin, cause: String(error) })),
    );
    child.on('close', (code) => resolve({ code: code ?? 1, stderr: errChunks.join('').trim().slice(-2000) }));
  });
}

function seconds(value: number, label: string, positive: boolean): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || (positive && value <= 0)) {
    throw new XuemintError(
      'INVALID_ARGS',
      `${label} must be a ${positive ? 'positive' : 'non-negative'} number of seconds.`,
    );
  }
  return value;
}

function resolveTrim(trim: PrepTrim | undefined, probe: MediaProbe): { start: number; duration: number } | null {
  if (trim === undefined) return null;
  const hasStart = trim.start !== undefined;
  const hasEnd = trim.end !== undefined;
  const hasDuration = trim.duration !== undefined;
  if (!hasStart && !hasEnd && !hasDuration) return null;
  if (probe.kind === 'image') {
    throw new XuemintError('INVALID_ARGS', 'trim is only for video and audio files; images have no time line.');
  }
  const start = hasStart ? seconds(trim.start!, 'trim.start', false) : 0;
  const end = hasEnd ? seconds(trim.end!, 'trim.end', true) : undefined;
  const duration = hasDuration ? seconds(trim.duration!, 'trim.duration', true) : undefined;
  if (end !== undefined && duration !== undefined) {
    throw new XuemintError('INVALID_ARGS', 'Give either trim.end or trim.duration, not both.');
  }
  if (end !== undefined && end <= start) {
    throw new XuemintError('INVALID_ARGS', `trim.end (${end}s) must be after trim.start (${start}s).`);
  }
  const source = probe.duration;
  if (source !== null && source > 0) {
    if (start >= source) {
      throw new XuemintError('INVALID_ARGS', `trim.start (${start}s) is at or beyond the source length (${source}s).`);
    }
    if (end !== undefined && end > source + 0.1) {
      throw new XuemintError('INVALID_ARGS', `trim.end (${end}s) is beyond the source length (${source}s).`);
    }
  }
  const span = duration ?? (end !== undefined ? end - start : source !== null ? source - start : undefined);
  if (span === undefined || !Number.isFinite(span) || span <= 0) {
    throw new XuemintError('INVALID_ARGS', 'trim does not leave any time to keep.');
  }
  if (source !== null && source > 0 && start + span > source + 0.1) {
    throw new XuemintError(
      'INVALID_ARGS',
      `Trim range ${start}s..${Number((start + span).toFixed(3))}s is beyond the source length (${source}s).`,
    );
  }
  return { start, duration: span };
}

function even(value: number): number {
  return Math.max(2, Math.floor(value / 2) * 2);
}

function parseAspect(aspect: string): number {
  const match = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(aspect.trim());
  const top = match ? Number(match[1]) : Number.NaN;
  const bottom = match ? Number(match[2]) : Number.NaN;
  if (!match || !Number.isFinite(top) || !Number.isFinite(bottom) || top <= 0 || bottom <= 0 || top > 1000 || bottom > 1000) {
    throw new XuemintError('INVALID_ARGS', `Aspect "${aspect}" must look like 9:16 (two positive numbers separated by a colon).`);
  }
  return top / bottom;
}

function pixelSize(value: number, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value) || value < 16 || value > 8192) {
    throw new XuemintError('INVALID_ARGS', `${label} must be a whole number of pixels between 16 and 8192.`);
  }
  return value;
}

/**
 * Work out the cover-crop target. With only an aspect, the output keeps the source's longer
 * side so a 1920x1080 source becomes 608x1080 for 9:16 rather than upscaling past the source.
 */
function resolveReframe(
  reframe: PrepReframe | undefined,
  probe: MediaProbe,
): { width: number; height: number; filter: string } | null {
  if (reframe === undefined) return null;
  const hasAspect = reframe.aspect !== undefined;
  const hasWidth = reframe.width !== undefined;
  const hasHeight = reframe.height !== undefined;
  const hasFocus = reframe.focusX !== undefined || reframe.focusY !== undefined;
  if (!hasAspect && !hasWidth && !hasHeight) {
    if (hasFocus) {
      throw new XuemintError('INVALID_ARGS', 'reframe needs aspect, width or height; focus alone changes nothing.');
    }
    return null;
  }
  if (probe.kind === 'audio') {
    throw new XuemintError('INVALID_ARGS', 'reframe is only for video and image files; audio has no picture.');
  }
  const sourceWidth = probe.width ?? 0;
  const sourceHeight = probe.height ?? 0;
  if (sourceWidth <= 0 || sourceHeight <= 0) {
    throw new XuemintError('INVALID_ARGS', 'The source has no readable width and height to reframe.');
  }
  const focusX = reframe.focusX ?? 0.5;
  const focusY = reframe.focusY ?? 0.5;
  for (const [value, label] of [
    [focusX, 'reframe.focusX'],
    [focusY, 'reframe.focusY'],
  ] as const) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
      throw new XuemintError('INVALID_ARGS', `${label} must be between 0 and 1 (0.5 is the centre).`);
    }
  }
  const aspectRatio = hasAspect ? parseAspect(reframe.aspect!) : undefined;
  const givenWidth = hasWidth ? pixelSize(reframe.width!, 'reframe.width') : undefined;
  const givenHeight = hasHeight ? pixelSize(reframe.height!, 'reframe.height') : undefined;
  if (aspectRatio !== undefined && givenWidth !== undefined && givenHeight !== undefined) {
    const ratio = givenWidth / givenHeight;
    if (Math.abs(ratio - aspectRatio) > Math.max(0.02, aspectRatio * 0.03)) {
      throw new XuemintError(
        'INVALID_ARGS',
        `reframe width ${givenWidth} and height ${givenHeight} do not match aspect ${reframe.aspect}.`,
      );
    }
  }
  const natural = sourceWidth / sourceHeight;
  const ratio = aspectRatio ?? (givenWidth !== undefined && givenHeight !== undefined ? givenWidth / givenHeight : natural);
  let width: number;
  let height: number;
  if (givenWidth !== undefined && givenHeight !== undefined) {
    width = givenWidth;
    height = givenHeight;
  } else if (givenWidth !== undefined) {
    width = givenWidth;
    height = Math.round(givenWidth / ratio);
  } else if (givenHeight !== undefined) {
    height = givenHeight;
    width = Math.round(givenHeight * ratio);
  } else {
    const longest = Math.max(sourceWidth, sourceHeight);
    if (ratio >= 1) {
      width = longest;
      height = Math.round(longest / ratio);
    } else {
      height = longest;
      width = Math.round(longest * ratio);
    }
  }
  width = even(width);
  height = even(height);
  if (width < 16 || height < 16) {
    throw new XuemintError('INVALID_ARGS', `Reframe size ${width}x${height} is too small; use at least 16x16 pixels.`);
  }
  if (width > 8192 || height > 8192) {
    throw new XuemintError('INVALID_ARGS', `Reframe size ${width}x${height} is too large; the limit is 8192 pixels per side.`);
  }
  /* Cover-scale so the whole target is filled, then crop around the focus point. */
  const filter =
    `scale=w=${width}:h=${height}:force_original_aspect_ratio=increase,` +
    `crop=w=${width}:h=${height}:x=(iw-ow)*${focusX}:y=(ih-oh)*${focusY},setsar=1`;
  return { width, height, filter };
}

/**
 * Trim and/or reframe a source file into a derived file before importing it into a project.
 *
 * @param input Absolute path of the source video, audio or image file.
 * @param output Absolute path of the file to write; the extension picks the container.
 * @param options Trim window and/or reframe spec, plus optional binary overrides.
 * @returns The probe of the derived file plus whether trim and reframe were applied.
 * @throws XuemintError `INVALID_ARGS` for bad ranges, aspects, sizes or unsupported combinations;
 *   `FFMPEG_MISSING` when ffmpeg is absent; `RENDER_FAILED` when ffmpeg cannot write the file.
 */
export async function prepMedia(input: string, output: string, options: PrepMediaOptions = {}): Promise<PreparedMedia> {
  const probe = await probeMedia(input, options.ffprobePath === undefined ? {} : { ffprobePath: options.ffprobePath });
  if (probe.kind === 'model') {
    throw new XuemintError('INVALID_ARGS', 'A 3D model file cannot be trimmed or reframed; import it as is.');
  }
  if (probe.kind === 'html') {
    throw new XuemintError('INVALID_ARGS', 'An HTML layer is captured at render time and cannot be trimmed or reframed; import it as is.');
  }
  const trim = resolveTrim(options.trim, probe);
  const reframe = resolveReframe(options.reframe, probe);
  if (trim === null && reframe === null) {
    throw new XuemintError('INVALID_ARGS', 'prepMedia needs trim or reframe; nothing was asked to change.');
  }
  const extension = extname(output).toLowerCase();
  const allowed = OUTPUT_EXTENSIONS[probe.kind];
  if (!allowed.includes(extension)) {
    throw new XuemintError('INVALID_ARGS', `Output "${output}" must end with ${allowed.join(', ')} for a ${probe.kind} file.`);
  }
  const env: Record<string, string | undefined> = { ...process.env };
  if (options.ffmpegPath !== undefined) env.XUEMINT_FFMPEG = options.ffmpegPath;
  if (options.ffprobePath !== undefined) env.XUEMINT_FFPROBE = options.ffprobePath;
  const paths = await resolveFfmpeg(env);

  const args = ['-hide_banner', '-loglevel', 'error', '-nostats', '-y'];
  if (trim !== null && trim.start > 0) args.push('-ss', trim.start.toFixed(3));
  args.push('-i', input);
  if (trim !== null) args.push('-t', trim.duration.toFixed(3));

  if (probe.kind === 'video') {
    if (reframe !== null) args.push('-vf', `${reframe.filter},format=yuv420p`);
    const codec =
      options.encoder === undefined
        ? await resolveEncoder(paths.ffmpeg)
        : { encoder: options.encoder, args: argsForEncoder(options.encoder) };
    args.push('-c:v', codec.encoder, '-pix_fmt', 'yuv420p', ...codec.args);
    if (probe.hasAudio) args.push('-c:a', 'aac', '-b:a', '192k', '-ar', '48000');
    else args.push('-an');
    if (extension === '.mp4' || extension === '.mov') args.push('-movflags', '+faststart');
  } else if (probe.kind === 'audio') {
    args.push('-vn');
    if (extension === '.wav') args.push('-c:a', 'pcm_s16le');
    else args.push('-c:a', 'aac', '-b:a', '192k', '-ar', '48000');
    if (extension === '.m4a' || extension === '.mp4') args.push('-movflags', '+faststart');
  } else {
    /* Only reframe can reach a still image: trim already refused one. */
    args.push('-vf', reframe!.filter, '-frames:v', '1');
  }
  args.push(output);

  await mkdir(dirname(output), { recursive: true });
  const run = await runCommand(paths.ffmpeg, args);
  if (run.code !== 0) {
    await rm(output, { force: true }).catch(() => undefined);
    throw new XuemintError('RENDER_FAILED', 'ffmpeg could not prepare the media file.', {
      exitCode: run.code,
      stderr: run.stderr,
      input,
      output,
    });
  }
  const result = await probeMedia(output, { ffprobePath: paths.ffprobe });
  return { ...result, trimmed: trim !== null, reframed: reframe !== null };
}
