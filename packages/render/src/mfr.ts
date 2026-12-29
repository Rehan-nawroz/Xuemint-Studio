import { writeFile } from 'node:fs/promises';
import {
  colorOutputTags,
  exportFormatSpec,
  exportPixFmt,
  isNeutralColor,
  pulldownActive,
  pulldownPattern,
  x265HdrParams,
  type ColorSettings,
  type ExportCrop,
  type ExportFormat,
  type ExportResize,
  type FieldOrder,
  type PulldownCadence,
} from '@xuemint/schema';
import type { EncoderChoice } from './encoder.js';

export type { FieldOrder } from '@xuemint/schema';

/** HLS muxer arguments: 4-second MPEG-TS segments named after the playlist, VOD playlist with every segment listed. */
export function hlsOutputArgs(outPath: string): string[] {
  const final = outPath.endsWith('.part') ? outPath.slice(0, -5) : outPath;
  const base = final.replace(/\.m3u8$/i, '');
  return ['-hls_time', '4', '-hls_playlist_type', 'vod', '-hls_list_size', '0', '-hls_segment_filename', `${base}-seg%03d.ts`];
}
import { AUDIO_BITRATE } from './master.js';

/**
 * Multi-Frame Rendering helpers (A44): split the output span into frame-aligned chunks, map the
 * output pixel format to a lossless FFV1 mezzanine format, and build the audio pass and final
 * mux arguments that join the chunks back into one delivery file.
 */

/** One worker's share of the output: a contiguous run of output frames. */
export type ChunkPlan = {
  index: number;
  /** First output frame (0-based within the rendered span). */
  firstFrame: number;
  frames: number;
  /** Film time where the chunk starts, aligned to the frame grid. */
  start: number;
  /** Chunk length in seconds. */
  duration: number;
};

/**
 * Split `frames` output frames starting at film time `start` into at most `workers` contiguous,
 * frame-aligned chunks. Every chunk is at least one frame long.
 */
export function planChunks(start: number, duration: number, frames: number, fps: number, workers: number): ChunkPlan[] {
  const count = Math.max(1, Math.min(Math.floor(workers), frames));
  const first = Math.ceil(start * fps - 1e-6);
  const chunks: ChunkPlan[] = [];
  for (let i = 0; i < count; i += 1) {
    const from = Math.floor((i * frames) / count);
    const to = Math.floor(((i + 1) * frames) / count);
    if (to <= from) continue;
    chunks.push({
      index: chunks.length,
      firstFrame: from,
      frames: to - from,
      start: (first + from) / fps,
      duration: (to - from) / fps,
    });
  }
  return chunks;
}

/* FFV1-compatible lossless formats that carry the output samples unchanged. */
const MEZZANINE: Record<string, string> = {
  yuv420p: 'yuv420p',
  yuv420p10le: 'yuv420p10le',
  yuv422p10le: 'yuv422p10le',
  yuva444p12le: 'yuva444p12le',
  yuva420p: 'yuva420p',
  rgb24: 'bgr0',
  rgba: 'bgra',
  rgb48be: 'rgb48le',
  rgba64be: 'rgba64le',
};

/** The FFV1 pixel format that holds one output pixel format without losing a sample. */
export function mezzaninePixFmt(pixFmt: string): string {
  return MEZZANINE[pixFmt] ?? pixFmt;
}

/** Write the concat-demuxer list that joins the chunk mezzanines in order. */
export async function writeConcatList(path: string, files: string[]): Promise<void> {
  const lines = files.map((file) => `file '${file.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`);
  await writeFile(path, `${lines.join('\n')}\n`, 'utf8');
}

export type AudioPass = { extension: string; args: string[] };

/** How the audio-only pass encodes the mastered mix so the final mux can copy it. */
export function audioPass(format: ExportFormat, sampleRate: number): AudioPass | null {
  const spec = exportFormatSpec(format);
  if (spec.audio === 'none') return null;
  if (spec.audio === 'aac') {
    return { extension: '.m4a', args: ['-c:a', 'aac', '-b:a', AUDIO_BITRATE, '-ar', String(sampleRate), '-f', 'mp4'] };
  }
  if (spec.audio === 'opus') {
    return { extension: '.webm', args: ['-c:a', 'libopus', '-b:a', '128k', '-ar', '48000', '-f', 'webm'] };
  }
  return { extension: '.mov', args: ['-c:a', 'pcm_s16le', '-ar', String(sampleRate), '-f', 'mov'] };
}

/**
 * FFmpeg output arguments for field rendering: interlaced coding (`ildct+ilme`) with the chosen
 * field order. `-field_order` replaces the decode-only `-top` option that FFmpeg 9 no longer
 * accepts on encoders; libx264 ignores it, so bottom-first also passes x264's own `bff=1`.
 */
export function fieldArgs(fields: FieldOrder | undefined, encoder?: string): string[] {
  if (fields === undefined || fields === 'progressive') return [];
  const order = fields === 'upper' ? 'tt' : 'bb';
  return [
    '-flags',
    '+ildct+ilme',
    '-field_order',
    order,
    ...(encoder === 'libx264' && fields === 'lower' ? ['-x264-params', 'bff=1'] : []),
  ];
}

export type OutputStageOptions = {
  crop?: ExportCrop;
  resize?: ExportResize;
  pulldown?: PulldownCadence;
  fields?: FieldOrder;
};

/**
 * The filter chain appended after the compiled picture: 3:2 pulldown weaving (FFmpeg telecine,
 * which raises the frame rate to 5/4 of the film rate), then the output crop and resize.
 */
export function exportOutputFilters(options: OutputStageOptions): string[] {
  const filters: string[] = [];
  const cadence = options.pulldown;
  if (cadence !== undefined && pulldownActive(cadence, options.fields)) {
    filters.push(`telecine=pattern=${pulldownPattern(cadence)}:first_field=${options.fields === 'lower' ? 'bottom' : 'top'}`);
  }
  if (options.crop !== undefined) {
    const { x, y, width, height } = options.crop;
    filters.push(`crop=${width}:${height}:${x}:${y}`);
  }
  if (options.resize !== undefined) {
    const flags = options.resize.quality === 'low' ? 'bilinear' : 'bicubic';
    filters.push(`scale=${options.resize.width}:${options.resize.height}:flags=${flags}`);
  }
  return filters;
}

export type MuxInput = {
  listPath: string;
  audioPath: string | null;
  outPath: string;
  codec: EncoderChoice;
  format: ExportFormat;
  alpha: boolean;
  float: boolean;
  color: ColorSettings;
  duration: number;
  fps: number;
  fields?: FieldOrder;
};

/** The final ffmpeg pass: concatenate the chunk mezzanines, mux the audio and encode the delivery. */
export function muxArgs(input: MuxInput): string[] {
  const spec = exportFormatSpec(input.format);
  const x265 = input.format === 'h265' && input.codec.encoder === 'libx265' ? x265HdrParams(input.color) : null;
  return [
    '-hide_banner',
    '-loglevel',
    'error',
    '-nostats',
    '-progress',
    'pipe:1',
    '-y',
    '-f',
    'concat',
    '-safe',
    '0',
    '-i',
    input.listPath,
    ...(input.audioPath === null ? [] : ['-i', input.audioPath]),
    '-map',
    '0:v:0',
    ...(input.audioPath === null ? [] : ['-map', '1:a:0']),
    '-c:v',
    input.codec.encoder,
    '-pix_fmt',
    exportPixFmt(input.format, input.alpha, input.float),
    ...input.codec.args,
    ...(input.format === 'h265' ? ['-tag:v', 'hvc1'] : []),
    ...(input.format === 'av1' ? ['-tag:v', 'av01'] : []),
    ...(x265 === null ? [] : ['-x265-params', x265]),
    ...(isNeutralColor(input.color) ? [] : colorOutputTags(input.color)),
    ...(input.audioPath === null ? [] : ['-c:a', 'copy']),
    '-t',
    String(Number(input.duration.toFixed(6))),
    '-r',
    String(Number(input.fps.toFixed(6))),
    ...(spec.muxer === 'mp4' || spec.muxer === 'mov' ? ['-movflags', '+faststart'] : []),
    ...(spec.muxer === 'hls' ? hlsOutputArgs(input.outPath) : []),
    ...fieldArgs(input.fields, input.codec.encoder),
    '-f',
    spec.muxer,
    input.outPath,
  ];
}
