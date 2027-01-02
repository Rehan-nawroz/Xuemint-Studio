/** Every failure in Xuemint carries one of these, so adapters switch on a stable code. */
export type XuemintErrorCode =
  | 'UNSUPPORTED_SCHEMA'
  | 'INVALID_PROJECT'
  | 'INVALID_BOARD'
  | 'UNKNOWN_OP'
  | 'INVALID_ARGS'
  | 'TRANSITION_NEEDS_CUT'
  | 'STALE_REVISION'
  | 'EMPTY_BATCH'
  | 'TRACK_NOT_FOUND'
  | 'CLIP_NOT_FOUND'
  | 'COMP_NOT_FOUND'
  | 'GROUP_NOT_FOUND'
  | 'LINK_NOT_FOUND'
  | 'AUDIO_NOT_FOUND'
  | 'DATA_NOT_FOUND'
  | 'COMP_IN_USE'
  | 'TEMPLATE_NOT_FOUND'
  | 'TEMPLATE_IN_USE'
  | 'MARKER_NOT_FOUND'
  | 'LIGHT_NOT_FOUND'
  | 'ASSET_NOT_FOUND'
  | 'INVALID_DURATION'
  | 'OVERLAP'
  | 'SPLIT_OUTSIDE_CLIP'
  | 'NOT_TEXT_CLIP'
  | 'NOT_SHAPE_CLIP'
  | 'NOT_MODEL_CLIP'
  | 'NOT_PARTICLE_CLIP'
  | 'NOT_WAVEFORM_CLIP'
  | 'MODEL_UNREADABLE'
  | 'TRACK_NOT_EMPTY'
  | 'TRACK_LOCKED'
  | 'ASSET_IN_USE'
  | 'PROJECT_LOCKED'
  | 'NOTHING_TO_UNDO'
  | 'NOTHING_TO_REDO'
  | 'ASSET_UNREADABLE'
  | 'FFMPEG_MISSING'
  | 'ENCODER_MISSING'
  | 'GPU_UNAVAILABLE'
  | 'CHROME_MISSING'
  | 'EXPRESSION_ERROR'
  | 'SCRIPT_ERROR'
  | 'TRANSCRIBE_FAILED'
  | 'RENDER_FAILED'
  | 'FORBIDDEN_HOST'
  | 'UNAUTHORIZED'
  | 'PROJECT_NOT_FOUND'
  | 'COVER_UNAVAILABLE'
  | 'RANGE_NOT_SATISFIABLE'
  | 'JOB_NOT_FOUND'
  | 'SHARE_NOT_FOUND'
  | 'TURN_IN_PROGRESS'
  | 'APPROVAL_NOT_FOUND'
  | 'PROVIDER_MISSING'
  | 'PROVIDER_ERROR'
  | 'PLUGIN_NOT_FOUND'
  | 'PLUGIN_INVALID'
  | 'PLUGIN_DISABLED'
  | 'PLUGIN_PERMISSION_REQUIRED'
  | 'PLUGIN_INPUT_INVALID'
  | 'PLUGIN_CONFIRMATION_REQUIRED'
  | 'PLUGIN_ACTION_FAILED'
  | 'PLUGIN_LIMIT'
  | 'PLUGIN_REMOTE'
  | 'PLUGIN_CONFLICT'
  | 'IO_FAILED';

/** The one error type the core throws; `details` carries what a caller needs to react. */
export class XuemintError extends Error {
  readonly code: XuemintErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(code: XuemintErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'XuemintError';
    this.code = code;
    this.details = details;
  }
}
