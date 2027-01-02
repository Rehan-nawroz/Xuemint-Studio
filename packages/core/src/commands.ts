import {
  KEYFRAME_PROPERTIES,
  XuemintError,
  durationOf,
  newId,
  type Ease,
  type Keyframe,
  type KeyframeProperty,
  type ParticlePreset,
  type Project,
  type ShapeKind,
} from '@xuemint/schema';
import { audioFxOps, carveOps } from './audio-fx.js';
import { solidRectShape } from './interop-import.js';
import {
  adjustmentPlacementOps,
  particlePlacementOps,
  presetOps,
  waveformPlacementOps,
  shapePlacementOps,
  titlePlacementOps,
  type PresetOp,
} from './presets.js';
import { installRegistryEntry } from './registry.js';
import type { ProjectStore } from './store/project-store.js';

/**
 * The control command catalog: stable command ids that agents, tests and the Studio control
 * channel use to inspect and edit a project. Every command either runs a query, undoes/redoes,
 * or expands into ordinary operations applied through the store, so history and validation
 * behave exactly as they do for direct edits.
 */

export type CommandParamType = 'string' | 'number' | 'boolean' | 'object' | 'array' | 'value';

export type CommandParam = {
  name: string;
  type: CommandParamType;
  required?: boolean;
  description: string;
};

export type ControlCommand = {
  id: string;
  label: string;
  description: string;
  /** Operations the command runs; empty for queries and undo/redo. */
  ops: string[];
  params: CommandParam[];
  readOnly: boolean;
  destructive: boolean;
};

type CommandResultContext = {
  before: Project;
  after: Project;
  params: Record<string, unknown>;
  ops: PresetOp[];
};

type CommandSpec = ControlCommand & {
  build?: (project: Project, params: Record<string, unknown>) => PresetOp[];
  result?: (context: CommandResultContext) => unknown;
  query?: (project: Project) => unknown;
  action?: 'undo' | 'redo';
};

function str(params: Record<string, unknown>, name: string, required = true): string | undefined {
  const value = params[name];
  if (value === undefined) {
    if (required) throw new XuemintError('INVALID_ARGS', `Missing required parameter "${name}".`, { param: name });
    return undefined;
  }
  if (typeof value !== 'string') throw new XuemintError('INVALID_ARGS', `Parameter "${name}" must be a string.`, { param: name });
  return value;
}

function num(params: Record<string, unknown>, name: string, required = true): number | undefined {
  const value = params[name];
  if (value === undefined) {
    if (required) throw new XuemintError('INVALID_ARGS', `Missing required parameter "${name}".`, { param: name });
    return undefined;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new XuemintError('INVALID_ARGS', `Parameter "${name}" must be a number.`, { param: name });
  }
  return value;
}

function bool(params: Record<string, unknown>, name: string): boolean | undefined {
  const value = params[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') throw new XuemintError('INVALID_ARGS', `Parameter "${name}" must be a boolean.`, { param: name });
  return value;
}

function obj(params: Record<string, unknown>, name: string, required = true): Record<string, unknown> | undefined {
  const value = params[name];
  if (value === undefined) {
    if (required) throw new XuemintError('INVALID_ARGS', `Missing required parameter "${name}".`, { param: name });
    return undefined;
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new XuemintError('INVALID_ARGS', `Parameter "${name}" must be an object.`, { param: name });
  }
  return value as Record<string, unknown>;
}

function defined(entries: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(entries).filter(([, value]) => value !== undefined));
}

function projectSummary(project: Project): Record<string, unknown> {
  const clips = project.tracks.reduce((total, track) => total + track.clips.length, 0);
  return {
    id: project.id,
    name: project.name,
    width: project.width,
    height: project.height,
    fps: project.fps,
    duration: durationOf(project),
    tracks: project.tracks.length,
    clips,
    revision: project.revision,
  };
}

function projectState(project: Project): Record<string, unknown> {
  return {
    revision: project.revision,
    duration: durationOf(project),
    tracks: project.tracks.map((track) => ({
      id: track.id,
      kind: track.kind,
      name: track.name,
      locked: track.locked,
      hidden: track.hidden,
      muted: track.muted,
      clips: track.clips.map((clip) => ({
        id: clip.id,
        start: clip.start,
        duration: clip.duration,
        ...(clip.assetId === null ? {} : { assetId: clip.assetId }),
        ...(clip.text === null ? {} : { text: clip.text.value }),
        ...(clip.compId === null ? {} : { compId: clip.compId }),
        ...(clip.shape === null ? {} : { shapes: clip.shape.shapes.length }),
        ...(clip.adjustment ? { adjustment: true } : {}),
        ...(clip.nullObject ? { nullObject: true } : {}),
      })),
    })),
  };
}

const SPECS: CommandSpec[] = [
  {
    id: 'project.status',
    label: 'Project status',
    description: 'Summary of the project: size, frame rate, duration, track and clip counts, revision.',
    ops: [],
    params: [],
    readOnly: true,
    destructive: false,
    query: projectSummary,
  },
  {
    id: 'project.state',
    label: 'Project state',
    description: 'Full timeline state: every track with its clips, starts, durations, text, asset and comp ids.',
    ops: [],
    params: [],
    readOnly: true,
    destructive: false,
    query: projectState,
  },
  {
    id: 'project.undo',
    label: 'Undo',
    description: 'Undo the last batch of operations.',
    ops: [],
    params: [],
    readOnly: false,
    destructive: false,
    action: 'undo',
  },
  {
    id: 'project.redo',
    label: 'Redo',
    description: 'Redo the last undone batch.',
    ops: [],
    params: [],
    readOnly: false,
    destructive: false,
    action: 'redo',
  },
  {
    id: 'project.update',
    label: 'Update project',
    description: 'Change the project name, canvas size, frame rate or background colour.',
    ops: ['project.update'],
    params: [
      { name: 'name', type: 'string', description: 'Project name.' },
      { name: 'width', type: 'number', description: 'Canvas width in pixels.' },
      { name: 'height', type: 'number', description: 'Canvas height in pixels.' },
      { name: 'fps', type: 'number', description: 'Frame rate.' },
      { name: 'background', type: 'string', description: 'Background colour #rrggbb.' },
    ],
    readOnly: false,
    destructive: false,
    build: (_project, params) => [
      {
        op: 'project.update',
        args: defined({
          name: str(params, 'name', false),
          width: num(params, 'width', false),
          height: num(params, 'height', false),
          fps: num(params, 'fps', false),
          background: str(params, 'background', false),
        }),
      },
    ],
  },
  {
    id: 'timeline.clear',
    label: 'Clear timeline',
    description: 'Remove every clip and track, or empty the tracks with keepTracks.',
    ops: ['timeline.clear'],
    params: [{ name: 'keepTracks', type: 'boolean', description: 'Keep the empty tracks.' }],
    readOnly: false,
    destructive: true,
    build: (_project, params) => [{ op: 'timeline.clear', args: defined({ keepTracks: bool(params, 'keepTracks') }) }],
  },
  {
    id: 'track.add',
    label: 'Add track',
    description: 'Add a video, audio or caption track.',
    ops: ['track.add'],
    params: [
      { name: 'kind', type: 'string', required: true, description: 'video, audio or caption.' },
      { name: 'name', type: 'string', description: 'Track name.' },
      { name: 'id', type: 'string', description: 'Track id (generated when omitted).' },
    ],
    readOnly: false,
    destructive: false,
    build: (_project, params) => [
      { op: 'track.add', args: defined({ kind: str(params, 'kind'), name: str(params, 'name', false), id: str(params, 'id', false) }) },
    ],
  },
  {
    id: 'track.update',
    label: 'Update track',
    description: 'Rename a track or change its locked, hidden or muted flags.',
    ops: ['track.update'],
    params: [
      { name: 'trackId', type: 'string', required: true, description: 'The track to change.' },
      { name: 'name', type: 'string', description: 'New name.' },
      { name: 'locked', type: 'boolean', description: 'Lock the track.' },
      { name: 'hidden', type: 'boolean', description: 'Hide the track.' },
      { name: 'muted', type: 'boolean', description: 'Mute the track.' },
    ],
    readOnly: false,
    destructive: false,
    build: (_project, params) => [
      {
        op: 'track.update',
        args: defined({
          trackId: str(params, 'trackId'),
          name: str(params, 'name', false),
          locked: bool(params, 'locked'),
          hidden: bool(params, 'hidden'),
          muted: bool(params, 'muted'),
        }),
      },
    ],
  },
  {
    id: 'track.remove',
    label: 'Remove track',
    description: 'Remove a track; force removes a track that still holds clips.',
    ops: ['track.remove'],
    params: [
      { name: 'trackId', type: 'string', required: true, description: 'The track to remove.' },
      { name: 'force', type: 'boolean', description: 'Remove even when the track has clips.' },
    ],
    readOnly: false,
    destructive: true,
    build: (_project, params) => [
      { op: 'track.remove', args: defined({ trackId: str(params, 'trackId'), force: bool(params, 'force') }) },
    ],
  },
  {
    id: 'clip.add',
    label: 'Add clip',
    description: 'Place a media clip on a track.',
    ops: ['clip.add'],
    params: [
      { name: 'trackId', type: 'string', required: true, description: 'The track to place on.' },
      { name: 'assetId', type: 'string', description: 'The media asset to play.' },
      { name: 'start', type: 'number', required: true, description: 'Start time in seconds.' },
      { name: 'duration', type: 'number', required: true, description: 'Length in seconds.' },
      { name: 'in', type: 'number', description: 'Source in point in seconds.' },
      { name: 'speed', type: 'number', description: 'Playback speed.' },
      { name: 'volume', type: 'number', description: 'Sound level.' },
    ],
    readOnly: false,
    destructive: false,
    build: (_project, params) => [
      {
        op: 'clip.add',
        args: defined({
          trackId: str(params, 'trackId'),
          assetId: str(params, 'assetId', false),
          start: num(params, 'start'),
          duration: num(params, 'duration'),
          in: num(params, 'in', false),
          speed: num(params, 'speed', false),
          volume: num(params, 'volume', false),
        }),
      },
    ],
  },
  {
    id: 'clip.update',
    label: 'Update clip',
    description: 'Change any clip fields through a patch object (look, grade, effects, opacity, keyframes, audio, ...).',
    ops: ['clip.update'],
    params: [
      { name: 'clipId', type: 'string', required: true, description: 'The clip to change.' },
      { name: 'patch', type: 'object', required: true, description: 'Fields to merge into the clip.' },
    ],
    readOnly: false,
    destructive: false,
    build: (_project, params) => [{ op: 'clip.update', args: { clipId: str(params, 'clipId'), ...obj(params, 'patch') } }],
  },
  {
    id: 'clip.move',
    label: 'Move clip',
    description: 'Move a clip to a new start time or another track.',
    ops: ['clip.move'],
    params: [
      { name: 'clipId', type: 'string', required: true, description: 'The clip to move.' },
      { name: 'start', type: 'number', required: true, description: 'New start time in seconds.' },
      { name: 'toTrackId', type: 'string', description: 'Target track id.' },
    ],
    readOnly: false,
    destructive: false,
    build: (_project, params) => [
      { op: 'clip.move', args: defined({ clipId: str(params, 'clipId'), start: num(params, 'start'), toTrackId: str(params, 'toTrackId', false) }) },
    ],
  },
  {
    id: 'clip.trim',
    label: 'Trim clip',
    description: 'Change where a clip starts or how long it runs.',
    ops: ['clip.trim'],
    params: [
      { name: 'clipId', type: 'string', required: true, description: 'The clip to trim.' },
      { name: 'start', type: 'number', description: 'New start time in seconds.' },
      { name: 'duration', type: 'number', description: 'New length in seconds.' },
    ],
    readOnly: false,
    destructive: false,
    build: (_project, params) => [
      { op: 'clip.trim', args: defined({ clipId: str(params, 'clipId'), start: num(params, 'start', false), duration: num(params, 'duration', false) }) },
    ],
  },
  {
    id: 'clip.split',
    label: 'Split clip',
    description: 'Cut a clip in two at a timeline time.',
    ops: ['clip.split'],
    params: [
      { name: 'clipId', type: 'string', required: true, description: 'The clip to cut.' },
      { name: 'at', type: 'number', required: true, description: 'Timeline time in seconds.' },
    ],
    readOnly: false,
    destructive: false,
    build: (_project, params) => [{ op: 'clip.split', args: { clipId: str(params, 'clipId'), at: num(params, 'at') } }],
  },
  {
    id: 'clip.remove',
    label: 'Remove clip',
    description: 'Remove a clip from the timeline.',
    ops: ['clip.remove'],
    params: [{ name: 'clipId', type: 'string', required: true, description: 'The clip to remove.' }],
    readOnly: false,
    destructive: true,
    build: (_project, params) => [{ op: 'clip.remove', args: { clipId: str(params, 'clipId') } }],
  },
  {
    id: 'clip.duplicate',
    label: 'Duplicate clip',
    description: 'Copy a clip after itself or at a given start time.',
    ops: ['clip.duplicate'],
    params: [
      { name: 'clipId', type: 'string', required: true, description: 'The clip to copy.' },
      { name: 'start', type: 'number', description: 'Start time for the copy.' },
    ],
    readOnly: false,
    destructive: false,
    build: (_project, params) => [
      { op: 'clip.duplicate', args: defined({ clipId: str(params, 'clipId'), start: num(params, 'start', false) }) },
    ],
  },
  {
    id: 'clip.setText',
    label: 'Set text',
    description: 'Rewrite a text clip and change its style.',
    ops: ['clip.setText'],
    params: [
      { name: 'clipId', type: 'string', required: true, description: 'The text clip.' },
      { name: 'value', type: 'string', required: true, description: 'The new words.' },
      { name: 'style', type: 'object', description: 'Text style fields (fontFamily, fontSize, color, animation, ...).' },
    ],
    readOnly: false,
    destructive: false,
    build: (_project, params) => [
      { op: 'clip.setText', args: { clipId: str(params, 'clipId'), value: str(params, 'value'), ...(obj(params, 'style', false) ?? {}) } },
    ],
  },
  {
    id: 'text.add',
    label: 'Add text',
    description: 'Place a title at a time on the caption track.',
    ops: ['track.add', 'clip.add', 'clip.setText'],
    params: [
      { name: 'value', type: 'string', required: true, description: 'The words.' },
      { name: 'at', type: 'number', description: 'Start time in seconds (default 0).' },
      { name: 'duration', type: 'number', description: 'Length in seconds (default 3).' },
      { name: 'style', type: 'object', description: 'Text style fields.' },
    ],
    readOnly: false,
    destructive: false,
    build: (project, params) => {
      const placement = titlePlacementOps(project, num(params, 'at', false) ?? 0, num(params, 'duration', false) ?? 3);
      return [
        ...placement.ops,
        { op: 'clip.setText', args: { clipId: placement.clipId, value: str(params, 'value'), ...(obj(params, 'style', false) ?? {}) } },
      ];
    },
  },
  {
    id: 'shape.add',
    label: 'Add shape',
    description: 'Place a vector shape layer on a video track.',
    ops: ['track.add', 'clip.add'],
    params: [
      { name: 'kind', type: 'string', description: 'rect, ellipse, polygon or path (default rect).' },
      { name: 'at', type: 'number', description: 'Start time in seconds (default 0).' },
      { name: 'duration', type: 'number', description: 'Length in seconds (default 3).' },
      { name: 'trackId', type: 'string', description: 'Video track id.' },
    ],
    readOnly: false,
    destructive: false,
    build: (project, params) => {
      const kind = (str(params, 'kind', false) ?? 'rect') as ShapeKind;
      return shapePlacementOps(project, num(params, 'at', false) ?? 0, num(params, 'duration', false) ?? 3, kind, str(params, 'trackId', false)).ops;
    },
  },
  {
    id: 'particles.add',
    label: 'Add particles',
    description: 'Place a particle layer on a video track.',
    ops: ['track.add', 'clip.add'],
    params: [
      { name: 'preset', type: 'string', description: 'dust, sparks, snow, confetti, smoke, trail, crowd, bokeh, light-leak or streak.' },
      { name: 'at', type: 'number', description: 'Start time in seconds (default 0).' },
      { name: 'duration', type: 'number', description: 'Length in seconds (default 4).' },
      { name: 'trackId', type: 'string', description: 'Video track id.' },
    ],
    readOnly: false,
    destructive: false,
    build: (project, params) =>
      particlePlacementOps(
        project,
        num(params, 'at', false) ?? 0,
        (str(params, 'preset', false) ?? 'dust') as ParticlePreset,
        num(params, 'duration', false) ?? 4,
        str(params, 'trackId', false),
      ).ops,
  },
  {
    id: 'waveform.add',
    label: 'Add waveform',
    description: 'Place an audio-reactive waveform layer on a video track.',
    ops: ['track.add', 'clip.add'],
    params: [
      { name: 'sourceClipId', type: 'string', required: true, description: 'Root-film audio clip id whose energy drives the waveform.' },
      { name: 'style', type: 'string', description: 'bars, dots, dashes or line (default bars).' },
      { name: 'at', type: 'number', description: 'Start time in seconds (default 0).' },
      { name: 'duration', type: 'number', description: 'Length in seconds (default 4).' },
      { name: 'trackId', type: 'string', description: 'Video track id.' },
    ],
    readOnly: false,
    destructive: false,
    build: (project, params) => {
      const sourceClipId = str(params, 'sourceClipId')!;
      const style = str(params, 'style', false);
      return waveformPlacementOps(
        project,
        num(params, 'at', false) ?? 0,
        { sourceClipId, ...(style === undefined ? {} : { style: style as 'bars' | 'dots' | 'dashes' | 'line' }) },
        num(params, 'duration', false) ?? 4,
        str(params, 'trackId', false),
      ).ops;
    },
  },
  {
    id: 'adjustment.add',
    label: 'Add adjustment layer',
    description: 'Place an adjustment layer above the video stack.',
    ops: ['track.add', 'clip.add'],
    params: [
      { name: 'at', type: 'number', description: 'Start time in seconds (default 0).' },
      { name: 'duration', type: 'number', description: 'Length in seconds (default 2).' },
      { name: 'name', type: 'string', description: 'Layer name.' },
    ],
    readOnly: false,
    destructive: false,
    build: (project, params) =>
      adjustmentPlacementOps(project, num(params, 'at', false) ?? 0, num(params, 'duration', false) ?? 2, str(params, 'name', false)).ops,
  },
  {
    id: 'null.add',
    label: 'Add null object',
    description: 'Place an invisible null controller on a video track.',
    ops: ['track.add', 'clip.add'],
    params: [
      { name: 'at', type: 'number', description: 'Start time in seconds (default 0).' },
      { name: 'duration', type: 'number', description: 'Length in seconds (default 2).' },
      { name: 'x', type: 'number', description: 'Horizontal position 0..1.' },
      { name: 'y', type: 'number', description: 'Vertical position 0..1.' },
    ],
    readOnly: false,
    destructive: false,
    build: (project, params) => {
      const track = project.tracks.find((candidate) => candidate.kind === 'video' && !candidate.locked);
      const trackId = track?.id ?? newId('trk');
      const clipId = newId('clp');
      return [
        ...(track === undefined ? [{ op: 'track.add', args: { id: trackId, kind: 'video' } }] : []),
        {
          op: 'clip.add',
          args: defined({
            id: clipId,
            trackId,
            start: num(params, 'at', false) ?? 0,
            duration: num(params, 'duration', false) ?? 2,
            nullObject: true,
            x: num(params, 'x', false),
            y: num(params, 'y', false),
          }),
        },
      ];
    },
  },
  {
    id: 'preset.apply',
    label: 'Apply preset',
    description: 'Apply a named creative preset (text-*, vfx-*, trans-*, fx-*, filter-*, caption-*, template-*, ramp-*).',
    ops: ['clip.update', 'clip.add', 'track.update'],
    params: [
      { name: 'preset', type: 'string', required: true, description: 'The preset id.' },
      { name: 'at', type: 'number', description: 'Start time for titles and templates.' },
      { name: 'value', type: 'string', description: 'Words for a text preset.' },
      { name: 'clipId', type: 'string', description: 'Aim a clip-scoped preset at one clip.' },
    ],
    readOnly: false,
    destructive: false,
    build: (project, params) =>
      presetOps(project, {
        preset: str(params, 'preset')!,
        ...(num(params, 'at', false) === undefined ? {} : { at: num(params, 'at', false) }),
        ...(str(params, 'value', false) === undefined ? {} : { value: str(params, 'value', false) }),
        ...(str(params, 'clipId', false) === undefined ? {} : { clipId: str(params, 'clipId', false) }),
      }),
  },
  {
    id: 'registry.install',
    label: 'Install registry block',
    description: 'Install a registry entry (preset or composite block) as editable layers.',
    ops: ['track.add', 'clip.add', 'clip.setText', 'clip.setShape', 'clip.update'],
    params: [
      { name: 'id', type: 'string', required: true, description: 'The registry entry id.' },
      { name: 'at', type: 'number', description: 'Start time in seconds.' },
      { name: 'duration', type: 'number', description: 'Length in seconds.' },
      { name: 'value', type: 'string', description: 'Words for a text-bearing block.' },
      { name: 'clipId', type: 'string', description: 'Aim a clip-scoped preset at one clip.' },
    ],
    readOnly: false,
    destructive: false,
    build: (project, params) =>
      installRegistryEntry(project, str(params, 'id')!, {
        ...(num(params, 'at', false) === undefined ? {} : { at: num(params, 'at', false) }),
        ...(num(params, 'duration', false) === undefined ? {} : { duration: num(params, 'duration', false) }),
        ...(str(params, 'value', false) === undefined ? {} : { value: str(params, 'value', false) }),
        ...(str(params, 'clipId', false) === undefined ? {} : { clipId: str(params, 'clipId', false) }),
      }).ops,
  },
  {
    id: 'audio.fx',
    label: 'Apply audio FX preset',
    description: 'Apply an audio FX chain preset (voice-clean, music-bed, ...) to the audio clips or one clip.',
    ops: ['clip.update'],
    params: [
      { name: 'preset', type: 'string', required: true, description: 'The audio FX preset id.' },
      { name: 'clipId', type: 'string', description: 'Aim the preset at one clip.' },
      { name: 'profile', type: 'string', description: 'voice, music or sfx.' },
    ],
    readOnly: false,
    destructive: false,
    build: (project, params) =>
      audioFxOps(project, str(params, 'preset')!, {
        ...(str(params, 'clipId', false) === undefined ? {} : { clipId: str(params, 'clipId', false) }),
        ...(str(params, 'profile', false) === undefined ? {} : { profile: str(params, 'profile', false) as 'voice' | 'music' | 'sfx' }),
      }).ops,
  },
  {
    id: 'carve',
    label: 'Voiceover carve',
    description: 'Duck the music track(s) under a voice track.',
    ops: ['clip.update'],
    params: [
      { name: 'voiceTrackId', type: 'string', required: true, description: 'The voice track.' },
      { name: 'musicTrackId', type: 'string', description: 'The music track (default every other sound track).' },
      { name: 'amount', type: 'number', description: 'dB drop under the voice.' },
    ],
    readOnly: false,
    destructive: false,
    build: (project, params) =>
      carveOps(project, str(params, 'voiceTrackId')!, {
        ...(str(params, 'musicTrackId', false) === undefined ? {} : { musicTrackId: str(params, 'musicTrackId', false) }),
        ...(num(params, 'amount', false) === undefined ? {} : { amount: num(params, 'amount', false) }),
      }).ops,
  },
  {
    id: 'comp.add',
    label: 'Add composition',
    description: 'Create a reusable composition.',
    ops: ['comp.add'],
    params: [
      { name: 'name', type: 'string', required: true, description: 'Composition name.' },
      { name: 'id', type: 'string', description: 'Composition id.' },
    ],
    readOnly: false,
    destructive: false,
    build: (_project, params) => [
      { op: 'comp.add', args: defined({ name: str(params, 'name'), id: str(params, 'id', false) }) },
    ],
  },
  {
    id: 'comp.remove',
    label: 'Remove composition',
    description: 'Remove a composition.',
    ops: ['comp.remove'],
    params: [
      { name: 'compId', type: 'string', required: true, description: 'The composition id.' },
      { name: 'force', type: 'boolean', description: 'Remove even when clips play it.' },
    ],
    readOnly: false,
    destructive: true,
    build: (_project, params) => [
      { op: 'comp.remove', args: defined({ compId: str(params, 'compId'), force: bool(params, 'force') }) },
    ],
  },
  {
    id: 'marker.add',
    label: 'Add marker',
    description: 'Flag a moment on the timeline with a named marker.',
    ops: ['marker.add'],
    params: [
      { name: 'time', type: 'number', required: true, description: 'Timeline time in seconds.' },
      { name: 'name', type: 'string', description: 'Marker label.' },
      { name: 'color', type: 'string', description: 'Marker colour #rrggbb.' },
    ],
    readOnly: false,
    destructive: false,
    build: (_project, params) => [
      { op: 'marker.add', args: defined({ time: num(params, 'time'), name: str(params, 'name', false), color: str(params, 'color', false) }) },
    ],
  },
  {
    id: 'layer.newSolid',
    label: 'Add solid layer',
    description: 'Place a solid colour layer (a full-frame rectangle shape) on a video track.',
    ops: ['track.add', 'clip.add'],
    params: [
      { name: 'color', type: 'string', description: 'Fill colour #rrggbb (default #000000).' },
      { name: 'at', type: 'number', description: 'Start time in seconds (default 0).' },
      { name: 'duration', type: 'number', description: 'Length in seconds (default 3).' },
      { name: 'trackId', type: 'string', description: 'Video track id.' },
      { name: 'name', type: 'string', description: 'Layer name for a new track.' },
    ],
    readOnly: false,
    destructive: false,
    build: (project, params) => {
      const color = str(params, 'color', false) ?? '#000000';
      if (!/^#[0-9a-fA-F]{6}$/.test(color)) {
        throw new XuemintError('INVALID_ARGS', 'The solid colour must be #rrggbb.', { color });
      }
      const at = num(params, 'at', false) ?? 0;
      const duration = num(params, 'duration', false) ?? 3;
      if (duration <= 0) throw new XuemintError('INVALID_ARGS', 'The solid duration must be positive.', { duration });
      const trackId = str(params, 'trackId', false);
      const existing =
        trackId === undefined
          ? project.tracks.find((track) => track.kind === 'video' && !track.locked)
          : project.tracks.find((track) => track.id === trackId);
      if (trackId !== undefined && existing === undefined) {
        throw new XuemintError('TRACK_NOT_FOUND', `No track ${trackId} in this project.`, { trackId });
      }
      if (existing !== undefined && existing.kind !== 'video') {
        throw new XuemintError('INVALID_ARGS', `Solid layers need a video track; ${existing.id} is ${existing.kind}.`, { trackId: existing.id });
      }
      const targetId = existing?.id ?? newId('trk');
      const clipId = newId('clp');
      const name = str(params, 'name', false);
      const ops: PresetOp[] = [];
      if (existing === undefined) {
        ops.push({ op: 'track.add', args: defined({ id: targetId, kind: 'video', name }) });
      }
      ops.push({
        op: 'clip.add',
        args: { id: clipId, trackId: targetId, assetId: null, start: at, duration, shape: { shapes: [solidRectShape(color)] } },
      });
      return ops;
    },
    result: ({ ops }) => {
      const added = ops.find((entry) => entry.op === 'clip.add');
      const args = added?.args as { id?: string } | undefined;
      return { layer: args?.id ?? null };
    },
  },
  {
    id: 'prop.set',
    label: 'Set property',
    description: 'Set a clip transform property: x, y, scale, rotation, opacity, volume or position ([x, y]).',
    ops: ['clip.update'],
    params: [
      { name: 'clipId', type: 'string', required: true, description: 'The clip to change.' },
      { name: 'property', type: 'string', required: true, description: 'x, y, scale, rotation, opacity, volume or position.' },
      { name: 'value', type: 'value', required: true, description: 'A number, or [x, y] for position.' },
    ],
    readOnly: false,
    destructive: false,
    build: (_project, params) => {
      const clipId = str(params, 'clipId')!;
      const property = str(params, 'property')!;
      const value = params.value;
      if (property === 'position') {
        if (!Array.isArray(value) || value.length !== 2 || !value.every((item) => typeof item === 'number' && Number.isFinite(item))) {
          throw new XuemintError('INVALID_ARGS', 'Position expects [x, y].', { property });
        }
        return [{ op: 'clip.update', args: { clipId, x: value[0], y: value[1] } }];
      }
      if (!['x', 'y', 'scale', 'rotation', 'opacity', 'volume', 'z', 'rotateX', 'rotateY', 'speed'].includes(property)) {
        throw new XuemintError('INVALID_ARGS', `Unsupported property "${property}". Use x, y, scale, rotation, opacity, volume or position.`, { property });
      }
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new XuemintError('INVALID_ARGS', `Property "${property}" expects a number.`, { property });
      }
      return [{ op: 'clip.update', args: { clipId, [property]: value } }];
    },
    result: ({ params }) => {
      const property = str(params, 'property')!;
      const value = params.value;
      const pair = Array.isArray(value) ? (value as number[]) : [];
      return { clipId: str(params, 'clipId')!, property, value: property === 'position' ? [pair[0], pair[1]] : value };
    },
  },
  {
    id: 'keys.easyEase',
    label: 'Easy ease keys',
    description: 'Apply an ease (default ease-in-out) to a clip property\'s keyframes, all or selected by 1-based index.',
    ops: ['clip.update'],
    params: [
      { name: 'clipId', type: 'string', required: true, description: 'The clip with keyframes.' },
      { name: 'property', type: 'string', required: true, description: 'scale, x, y, rotation, opacity, speed, volume, z, rotateX or rotateY.' },
      { name: 'ease', type: 'string', description: 'linear, ease-in, ease-out, ease-in-out (default), back or hold.' },
      { name: 'keys', type: 'array', description: '1-based key indices to ease; omitted eases every key.' },
    ],
    readOnly: false,
    destructive: false,
    build: (project, params) => {
      const clipId = str(params, 'clipId')!;
      const property = str(params, 'property')!;
      if (!(KEYFRAME_PROPERTIES as readonly string[]).includes(property)) {
        throw new XuemintError('INVALID_ARGS', `"${property}" is not a keyframed property.`, { property });
      }
      const ease = str(params, 'ease', false) ?? 'ease-in-out';
      if (!['linear', 'ease-in', 'ease-out', 'ease-in-out', 'back', 'hold'].includes(ease)) {
        throw new XuemintError('INVALID_ARGS', `Unknown ease "${ease}".`, { ease });
      }
      let found: Keyframe[] | undefined;
      for (const track of project.tracks) {
        const clip = track.clips.find((entry) => entry.id === clipId);
        if (clip !== undefined) {
          found = clip.keyframes[property as KeyframeProperty];
          break;
        }
      }
      if (found === undefined || found.length === 0) {
        throw new XuemintError('INVALID_ARGS', `Clip ${clipId} has no ${property} keyframes.`, { clipId, property });
      }
      const keys = found;
      let selected: number[] | undefined;
      if (params.keys !== undefined) {
        if (!Array.isArray(params.keys) || params.keys.length === 0) {
          throw new XuemintError('INVALID_ARGS', 'keys must be a non-empty array of 1-based key indices.', {});
        }
        selected = params.keys.map((raw) => {
          if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > keys.length) {
            throw new XuemintError('INVALID_ARGS', `Key index ${String(raw)} is out of range (the property has ${keys.length} keys).`, {});
          }
          return raw;
        });
      }
      const chosen = new Set(selected ?? keys.map((_, index) => index + 1));
      const easeValue = ease as Ease;
      const updated = keys.map((key, index) => (chosen.has(index + 1) ? { ...key, ease: easeValue } : { ...key }));
      for (const track of project.tracks) {
        const clip = track.clips.find((entry) => entry.id === clipId);
        if (clip !== undefined) {
          return [{ op: 'clip.update', args: { clipId, keyframes: { ...clip.keyframes, [property]: updated } } }];
        }
      }
      return [];
    },
    result: ({ params, before }) => {
      const clipId = str(params, 'clipId')!;
      const property = str(params, 'property')!;
      let count = 0;
      for (const track of before.tracks) {
        const clip = track.clips.find((entry) => entry.id === clipId);
        if (clip !== undefined) count = (clip.keyframes[property as KeyframeProperty] ?? []).length;
      }
      const ease = str(params, 'ease', false) ?? 'ease-in-out';
      return { clipId, property, ease, keys: count };
    },
  },
];

const BY_ID = new Map(SPECS.map((spec) => [spec.id, spec]));

/** Every control command, optionally filtered by words over id, label and description. */
export function listControlCommands(filter: { q?: string; readOnly?: boolean } = {}): ControlCommand[] {
  const tokens = (filter.q ?? '')
    .toLowerCase()
    .split(/[^a-z0-9.]+/)
    .filter((token) => token !== '');
  return SPECS.filter((spec) => {
    if (filter.readOnly !== undefined && spec.readOnly !== filter.readOnly) return false;
    if (tokens.length === 0) return true;
    const haystack = `${spec.id} ${spec.label} ${spec.description}`.toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  }).map(({ build: _build, result: _result, query: _query, action: _action, ...command }) => command);
}

export function findControlCommand(id: string): ControlCommand | undefined {
  const spec = BY_ID.get(id);
  if (spec === undefined) return undefined;
  const { build: _build, result: _result, query: _query, action: _action, ...command } = spec;
  return command;
}

/** The command plus a JSON Schema for its params, for `describe_command`. */
export function describeControlCommand(id: string): { command: ControlCommand; schema: Record<string, unknown> } | undefined {
  const command = findControlCommand(id);
  if (command === undefined) return undefined;
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const param of command.params) {
    properties[param.name] = param.type === 'value' ? { description: param.description } : { type: param.type, description: param.description };
    if (param.required === true) required.push(param.name);
  }
  return {
    command,
    schema: { type: 'object', properties, ...(required.length === 0 ? {} : { required }), additionalProperties: false },
  };
}

/** Expand a command into the operations it runs (empty for queries and undo/redo). */
export function controlCommandOps(project: Project, id: string, params: Record<string, unknown> = {}): PresetOp[] {
  const spec = BY_ID.get(id);
  if (spec === undefined) {
    throw new XuemintError('INVALID_ARGS', `No control command "${id}". List them with control list.`, { id });
  }
  if (spec.build === undefined) return [];
  return spec.build(project, params);
}

export type ControlCommandOutcome = {
  command: string;
  result: unknown;
  project: Project;
  ops: number;
};

/**
 * Run one control command against a project store: queries return their data, undo/redo run the
 * store history, and editing commands apply their operations as one batch.
 */
export async function runControlCommand(
  store: ProjectStore,
  id: string,
  params: Record<string, unknown> = {},
  author: { kind: 'user' | 'agent' | 'chat'; name: string } = { kind: 'agent', name: 'control' },
): Promise<ControlCommandOutcome> {
  const spec = BY_ID.get(id);
  if (spec === undefined) {
    throw new XuemintError('INVALID_ARGS', `No control command "${id}". List them with control list.`, { id });
  }
  if (spec.query !== undefined) {
    const project = store.read();
    return { command: id, result: spec.query(project), project, ops: 0 };
  }
  if (spec.action === 'undo') {
    const outcome = await store.undo();
    return { command: id, result: { undone: true }, project: outcome.project, ops: 0 };
  }
  if (spec.action === 'redo') {
    const outcome = await store.redo();
    return { command: id, result: { redone: true }, project: outcome.project, ops: 0 };
  }
  const before = store.read();
  const ops = controlCommandOps(before, id, params);
  if (ops.length === 0) {
    return { command: id, result: { applied: 0 }, project: before, ops: 0 };
  }
  const outcome = await store.apply({ ops, author });
  const result = spec.result === undefined ? { applied: ops.length } : spec.result({ before, after: outcome.project, params, ops });
  return { command: id, result, project: outcome.project, ops: ops.length };
}
