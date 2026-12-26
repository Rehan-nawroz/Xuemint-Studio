/**
 * Output export format for a render: the default H.264 MP4, or professional delivery formats
 * (H.265 MP4, ProRes MOV, DNxHR MOV) and a PNG image sequence. The schema holds the ids,
 * defaults, validation and encoder candidates so the renderer, Studio route, Export panel,
 * CLI and MCP tool all agree.
 */

/** Delivery formats a render accepts. */
export const EXPORT_FORMATS = ['h264', 'h265', 'prores', 'dnxhr', 'png'] as const;

export type ExportFormat = (typeof EXPORT_FORMATS)[number];

/** H.264 MP4 is the default: the everyday, everywhere-playable delivery. */
export const DEFAULT_EXPORT_FORMAT: ExportFormat = 'h264';

export type ExportAudioCodec = 'aac' | 'pcm_s16le' | 'none';

export type ExportMuxer = 'mp4' | 'mov' | 'image2';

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
  /** True when the output is a directory of numbered frames. */
  sequence: boolean;
  audio: ExportAudioCodec;
  muxer: ExportMuxer;
  pixFmt: string;
  encoders: EncoderCandidates;
};

const H264_ENCODERS: EncoderCandidates = {
  default: [],
  darwin: ['h264_videotoolbox', 'libopenh264'],
  win32: ['h264_mf', 'libopenh264'],
  linux: ['libopenh264'],
};

const H265_ENCODERS: EncoderCandidates = {
  default: ['libx265'],
  darwin: ['hevc_videotoolbox', 'libx265'],
  win32: ['hevc_mf', 'hevc_nvenc', 'hevc_amf', 'hevc_qsv', 'libx265'],
  linux: ['libx265', 'hevc_nvenc', 'hevc_qsv'],
};

const PROFILE_SPECS: Record<ExportFormat, ExportFormatSpec> = {
  h264: {
    id: 'h264',
    label: 'H.264',
    summary: 'H.264 in MP4 with AAC audio; the default, played everywhere.',
    extension: '.mp4',
    sequence: false,
    audio: 'aac',
    muxer: 'mp4',
    pixFmt: 'yuv420p',
    encoders: H264_ENCODERS,
  },
  h265: {
    id: 'h265',
    label: 'H.265',
    summary: 'H.265/HEVC in MP4 with AAC audio; smaller files of the same quality.',
    extension: '.mp4',
    sequence: false,
    audio: 'aac',
    muxer: 'mp4',
    pixFmt: 'yuv420p',
    encoders: H265_ENCODERS,
  },
  prores: {
    id: 'prores',
    label: 'ProRes',
    summary: 'ProRes 422 HQ in MOV with 16-bit PCM audio.',
    extension: '.mov',
    sequence: false,
    audio: 'pcm_s16le',
    muxer: 'mov',
    pixFmt: 'yuv422p10le',
    encoders: { default: ['prores_ks', 'prores_aw', 'prores'] },
  },
  dnxhr: {
    id: 'dnxhr',
    label: 'DNxHR',
    summary: 'DNxHR HQ in MOV with 16-bit PCM audio.',
    extension: '.mov',
    sequence: false,
    audio: 'pcm_s16le',
    muxer: 'mov',
    pixFmt: 'yuv422p',
    encoders: { default: ['dnxhd'] },
  },
  png: {
    id: 'png',
    label: 'PNG',
    summary: 'PNG image sequence in a folder (frame-000001.png, frame-000002.png, ...), no audio.',
    extension: '',
    sequence: true,
    audio: 'none',
    muxer: 'image2',
    pixFmt: 'rgb24',
    encoders: { default: ['png'] },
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
