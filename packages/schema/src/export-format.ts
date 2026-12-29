/**
 * Output export format for a render: the default H.264 MP4, or professional delivery formats
 * (H.265 MP4, ProRes MOV, ProRes 4444 MOV, DNxHR MOV, WebM VP9) and a PNG image sequence. The
 * schema holds the ids, defaults, validation, alpha capability and encoder candidates so the
 * renderer, Studio route, Export panel, CLI and MCP tool all agree.
 */

/** Delivery formats a render accepts. */
export const EXPORT_FORMATS = ['h264', 'h265', 'av1', 'prores', 'prores4444', 'dnxhr', 'webm', 'hls', 'gif', 'png', 'exr', 'tiff', 'targa', 'jpeg'] as const;

export type ExportFormat = (typeof EXPORT_FORMATS)[number];

/** H.264 MP4 is the default: the everyday, everywhere-playable delivery. */
export const DEFAULT_EXPORT_FORMAT: ExportFormat = 'h264';

export type ExportAudioCodec = 'aac' | 'pcm_s16le' | 'opus' | 'none';

export type ExportMuxer = 'mp4' | 'mov' | 'webm' | 'hls' | 'gif' | 'image2';

export type EncoderCandidates = {
  /** Fallback list for platforms with no entry of their own. */
  default: string[];
  darwin?: string[];
  win32?: string[];
  linux?: string[];
};

export type ExportFormatSpec = {
  id: ExportFormat;
  /** Short technical codec name used in messages. */
  label: string;
  /** Human summary for tools and docs. */
  summary: string;
  /** File extension for single-file outputs; empty for image sequences. */
  extension: string;
  /** Frame file extension for image sequences (`.png`, `.exr`, ...); empty for single-file formats. */
  frameExtension: string;
  /** True when the output is a directory of numbered frames. */
  sequence: boolean;
  audio: ExportAudioCodec;
  muxer: ExportMuxer;
  pixFmt: string;
  /** True when the format can carry an alpha channel (ProRes 4444, WebM VP9, PNG). */
  alpha: boolean;
  /** Pixel format used when alpha is on; null when the format has no alpha channel. */
  alphaPixFmt: string | null;
  /** Extra codec arguments used when alpha is on (profile, alt-ref). */
  alphaArgs: string[];
  encoders: EncoderCandidates;
};

const H264_ENCODERS: EncoderCandidates = {
  default: [],
  darwin: ['h264_videotoolbox', 'libopenh264'],
  win32: ['h264_nvenc', 'h264_qsv', 'h264_amf', 'h264_mf', 'libopenh264'],
  linux: ['h264_nvenc', 'h264_qsv', 'libopenh264'],
};

const H265_ENCODERS: EncoderCandidates = {
  default: ['libx265'],
  darwin: ['hevc_videotoolbox', 'libx265'],
  win32: ['hevc_nvenc', 'hevc_qsv', 'hevc_amf', 'hevc_mf', 'libx265'],
  linux: ['hevc_nvenc', 'hevc_qsv', 'libx265'],
};

/** True when an encoder name is a GPU-backed hardware encoder (NVENC, QSV, AMF, Media Foundation, VideoToolbox). */
export function isHardwareEncoder(name: string): boolean {
  return /_(nvenc|qsv|amf|mf|videotoolbox|vaapi)$/.test(name);
}

const AV1_ENCODERS: EncoderCandidates = {
  default: ['libsvtav1', 'libaom-av1'],
  darwin: ['libsvtav1', 'libaom-av1'],
  win32: ['av1_nvenc', 'av1_qsv', 'av1_amf', 'libsvtav1', 'libaom-av1'],
  linux: ['av1_nvenc', 'av1_qsv', 'libsvtav1', 'libaom-av1'],
};

const PROFILE_SPECS: Record<ExportFormat, ExportFormatSpec> = {
  h264: {
    id: 'h264',
    label: 'H.264',
    summary: 'H.264 in MP4 with AAC audio; the default, played everywhere.',
    extension: '.mp4',
    frameExtension: '',
    sequence: false,
    audio: 'aac',
    muxer: 'mp4',
    pixFmt: 'yuv420p',
    alpha: false,
    alphaPixFmt: null,
    alphaArgs: [],
    encoders: H264_ENCODERS,
  },
  h265: {
    id: 'h265',
    label: 'H.265',
    summary: 'H.265/HEVC in MP4 with AAC audio; smaller files of the same quality.',
    extension: '.mp4',
    frameExtension: '',
    sequence: false,
    audio: 'aac',
    muxer: 'mp4',
    pixFmt: 'yuv420p',
    alpha: false,
    alphaPixFmt: null,
    alphaArgs: [],
    encoders: H265_ENCODERS,
  },
  av1: {
    id: 'av1',
    label: 'AV1',
    summary: 'AV1 in MP4 with AAC audio (SVT-AV1, libaom or a hardware AV1 encoder); the smallest files.',
    extension: '.mp4',
    frameExtension: '',
    sequence: false,
    audio: 'aac',
    muxer: 'mp4',
    pixFmt: 'yuv420p',
    alpha: false,
    alphaPixFmt: null,
    alphaArgs: [],
    encoders: AV1_ENCODERS,
  },
  prores: {
    id: 'prores',
    label: 'ProRes',
    summary: 'ProRes 422 HQ in MOV with 16-bit PCM audio.',
    extension: '.mov',
    frameExtension: '',
    sequence: false,
    audio: 'pcm_s16le',
    muxer: 'mov',
    pixFmt: 'yuv422p10le',
    alpha: false,
    alphaPixFmt: null,
    alphaArgs: [],
    encoders: { default: ['prores_ks', 'prores_aw', 'prores'] },
  },
  prores4444: {
    id: 'prores4444',
    label: 'ProRes 4444',
    summary: 'ProRes 4444 in MOV with 16-bit PCM audio; carries an alpha channel when alpha is on.',
    extension: '.mov',
    frameExtension: '',
    sequence: false,
    audio: 'pcm_s16le',
    muxer: 'mov',
    pixFmt: 'yuv444p10le',
    alpha: true,
    alphaPixFmt: 'yuva444p10le',
    alphaArgs: ['-profile:v', '4'],
    encoders: { default: ['prores_ks'] },
  },
  dnxhr: {
    id: 'dnxhr',
    label: 'DNxHR',
    summary: 'DNxHR HQ in MOV with 16-bit PCM audio.',
    extension: '.mov',
    frameExtension: '',
    sequence: false,
    audio: 'pcm_s16le',
    muxer: 'mov',
    pixFmt: 'yuv422p',
    alpha: false,
    alphaPixFmt: null,
    alphaArgs: [],
    encoders: { default: ['dnxhd'] },
  },
  webm: {
    id: 'webm',
    label: 'WebM VP9',
    summary: 'WebM with VP9 and Opus audio; carries an alpha channel (yuva420p) when alpha is on.',
    extension: '.webm',
    frameExtension: '',
    sequence: false,
    audio: 'opus',
    muxer: 'webm',
    pixFmt: 'yuv420p',
    alpha: true,
    alphaPixFmt: 'yuva420p',
    alphaArgs: ['-auto-alt-ref', '0'],
    encoders: { default: ['libvpx-vp9'] },
  },
  hls: {
    id: 'hls',
    label: 'HLS',
    summary: 'HLS adaptive streaming playlist (.m3u8) with 4-second H.264 MPEG-TS segments and AAC audio, ready for web and mobile players.',
    extension: '.m3u8',
    frameExtension: '',
    sequence: false,
    audio: 'aac',
    muxer: 'hls',
    pixFmt: 'yuv420p',
    alpha: false,
    alphaPixFmt: null,
    alphaArgs: [],
    encoders: H264_ENCODERS,
  },
  gif: {
    id: 'gif',
    label: 'GIF',
    summary: 'Animated GIF (looping, 256 colours), no audio; best for short clips and previews.',
    extension: '.gif',
    frameExtension: '',
    sequence: false,
    audio: 'none',
    muxer: 'gif',
    pixFmt: 'rgb8',
    alpha: false,
    alphaPixFmt: null,
    alphaArgs: [],
    encoders: { default: ['gif'] },
  },
  png: {
    id: 'png',
    label: 'PNG',
    summary: 'PNG image sequence in a folder (frame-000001.png, frame-000002.png, ...), no audio; RGBA when alpha is on.',
    extension: '',
    frameExtension: '.png',
    sequence: true,
    audio: 'none',
    muxer: 'image2',
    pixFmt: 'rgb24',
    alpha: true,
    alphaPixFmt: 'rgba',
    alphaArgs: [],
    encoders: { default: ['png'] },
  },
  exr: {
    id: 'exr',
    label: 'EXR',
    summary: '32-bit float OpenEXR image sequence in a folder (frame-000001.exr, ...), no audio; linear float RGBA when alpha is on.',
    extension: '',
    frameExtension: '.exr',
    sequence: true,
    audio: 'none',
    muxer: 'image2',
    pixFmt: 'gbrpf32le',
    alpha: true,
    alphaPixFmt: 'gbrapf32le',
    alphaArgs: [],
    encoders: { default: ['exr'] },
  },
  tiff: {
    id: 'tiff',
    label: 'TIFF',
    summary: 'TIFF image sequence in a folder (frame-000001.tif, ...), no audio; RGBA when alpha is on, 16-bit when float.',
    extension: '',
    frameExtension: '.tif',
    sequence: true,
    audio: 'none',
    muxer: 'image2',
    pixFmt: 'rgb24',
    alpha: true,
    alphaPixFmt: 'rgba',
    alphaArgs: [],
    encoders: { default: ['tiff'] },
  },
  targa: {
    id: 'targa',
    label: 'Targa',
    summary: 'Targa (TGA) image sequence in a folder (frame-000001.tga, ...), no audio; BGRA when alpha is on.',
    extension: '',
    frameExtension: '.tga',
    sequence: true,
    audio: 'none',
    muxer: 'image2',
    pixFmt: 'bgr24',
    alpha: true,
    alphaPixFmt: 'bgra',
    alphaArgs: [],
    encoders: { default: ['targa'] },
  },
  jpeg: {
    id: 'jpeg',
    label: 'JPEG',
    summary: 'JPEG image sequence in a folder (frame-000001.jpg, ...), no audio; small files for review.',
    extension: '',
    frameExtension: '.jpg',
    sequence: true,
    audio: 'none',
    muxer: 'image2',
    pixFmt: 'yuvj420p',
    alpha: false,
    alphaPixFmt: null,
    alphaArgs: [],
    encoders: { default: ['mjpeg'] },
  },
};

/** Every supported format's delivery details, keyed by id. */
export const EXPORT_FORMAT_SPECS: Record<ExportFormat, ExportFormatSpec> = PROFILE_SPECS;

/** True when `value` is one of the formats a render accepts. */
export function isExportFormat(value: unknown): value is ExportFormat {
  return typeof value === 'string' && (EXPORT_FORMATS as readonly string[]).includes(value);
}

/** A plain-language problem with an export format, or null when it can be rendered. */
export function exportFormatProblem(value: unknown): string | null {
  if (value === undefined) return null;
  if (!isExportFormat(value)) {
    return `Format must be one of: ${EXPORT_FORMATS.join(', ')}.`;
  }
  return null;
}

/** The format to render as: the requested one, or H.264 when none was named. */
export function resolveExportFormat(value: ExportFormat | undefined): ExportFormat {
  return value !== undefined && isExportFormat(value) ? value : DEFAULT_EXPORT_FORMAT;
}

/** The delivery details for a format. */
export function exportFormatSpec(format: ExportFormat): ExportFormatSpec {
  return EXPORT_FORMAT_SPECS[format];
}

/** True when the format can carry an alpha channel (ProRes 4444, WebM VP9, PNG). */
export function formatHasAlpha(format: ExportFormat): boolean {
  return EXPORT_FORMAT_SPECS[format].alpha;
}

/** A plain-language problem with an alpha request for a format, or null when it is valid. */
export function alphaProblem(format: ExportFormat, alpha: unknown): string | null {
  if (alpha === undefined) return null;
  if (typeof alpha !== 'boolean') return 'Alpha must be true or false.';
  if (alpha && !formatHasAlpha(format)) {
    const capable = EXPORT_FORMATS.filter((id) => EXPORT_FORMAT_SPECS[id].alpha);
    return `Format ${format} has no alpha channel; use ${capable.join(', ')}.`;
  }
  return null;
}

/**
 * Whether a render writes an alpha channel: the explicit `alpha` flag when given, otherwise the
 * project's transparent background when the format can carry alpha.
 */
export function resolveAlpha(format: ExportFormat, alpha: boolean | undefined, transparentBackground: boolean): boolean {
  if (alpha !== undefined) return alpha && formatHasAlpha(format);
  return transparentBackground && formatHasAlpha(format);
}

/**
 * The pixel format a render writes: the alpha pixel format when alpha is on, else the format's
 * own. With `float` (32-bit float processing or an HDR output) PNG goes 16-bit (`rgb48be` /
 * `rgba64be`), H.265 and WebM go 10-bit (`yuv420p10le`); WebM alpha stays `yuva420p` because
 * libvpx-vp9 does not support 10-bit alpha.
 */
export function exportPixFmt(format: ExportFormat, alpha = false, float = false): string {
  const spec = EXPORT_FORMAT_SPECS[format];
  if (float) {
    if (format === 'png') return alpha ? 'rgba64be' : 'rgb48be';
    if (format === 'tiff') return alpha ? 'rgba64le' : 'rgb48le';
    if (format === 'h265' || format === 'av1') return 'yuv420p10le';
    if (format === 'webm' && !alpha) return 'yuv420p10le';
  }
  return alpha && spec.alphaPixFmt !== null ? spec.alphaPixFmt : spec.pixFmt;
}

/** Extra codec arguments for alpha (ProRes 4444 profile, VP9 alt-ref off); empty when alpha is off. */
export function exportCodecArgs(format: ExportFormat, alpha = false): string[] {
  return alpha ? [...EXPORT_FORMAT_SPECS[format].alphaArgs] : [];
}

/** Encoder names worth trying for a format on a platform, best first. */
export function encodersForFormat(format: ExportFormat, platform: string): string[] {
  const candidates = EXPORT_FORMAT_SPECS[format].encoders;
  const forPlatform = platform === 'darwin' || platform === 'win32' || platform === 'linux' ? candidates[platform] : undefined;
  return forPlatform ?? candidates.default;
}

/** Default output stem for a format: `film-frames` for PNG sequences, otherwise `film<ext>`. */
export function defaultOutForFormat(format: ExportFormat): string {
  const spec = EXPORT_FORMAT_SPECS[format];
  return spec.sequence ? 'film-frames' : `film${spec.extension}`;
}

/** Most parallel frame workers a render accepts (Multi-Frame Rendering, A44). */
export const MAX_RENDER_WORKERS = 8;

/** Validate the render workers option: a whole number from 1 to MAX_RENDER_WORKERS. */
export function renderWorkersProblem(workers: unknown): string | null {
  if (workers === undefined) return null;
  if (typeof workers !== 'number' || !Number.isInteger(workers) || workers < 1 || workers > MAX_RENDER_WORKERS) {
    return `Render workers must be a whole number from 1 to ${MAX_RENDER_WORKERS}.`;
  }
  return null;
}
