import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import {
  CAPTION_PRESETS,
  EFFECT_PRESETS,
  FILTER_PRESETS,
  ALL_TEXT_PRESETS,
  SPEED_RAMP_PRESETS,
  STICKER_PRESETS,
  TEMPLATE_PRESETS,
  TRANSITION_PRESETS,
  VFX_PRESETS,
  audioFxJobOps,
  audioFxOps,
  captionImportOps,
  carveBandOps,
  carveOps,
  createProjectAt,
  describeControlCommand,
  anchor01,
  encodePng,
  exportAaf,
  exportBlenderCamera,
  exportEdl,
  exportFcpxml,
  exportLottie,
  exportOmf,
  exportOtio,
  fetchFigmaFile,
  imageClipOps,
  importAep,
  importFigma,
  importLibraryItem,
  importLottie,
  importPsd,
  importSvg,
  importTimeline,
  importVector,
  installRegistryEntry,
  lintProject,
  lintSummary,
  listControlCommands,
  opNames,
  packDotLottie,
  parseFigmaRef,
  parseLottieBytes,
  readLibrary,
  presetKind,
  presetOps,
  registry,
  registryCategories,
  runControlCommand,
  searchRegistry,
  shapeClipOps,
  shapePlacementOps,
  solidRectShape,
  textClipOps,
  timelineImportOps,
  titlePlacementOps,
  vectorImportOps,
  type Author,
  type CarveClipMeasure,
  type ImportOp,
  type ImportTextDraft,
  type ProjectStore,
  type TimelineImportFormat,
} from '@xuemint/core';
import { vfxRegistry, type PluginHost } from '@xuemint/plugins';
import {
  AUDIO_FX_JOBS,
  AssetOriginSchema,
  CAMERA_DEFAULTS,
  DEFAULT_EXPORT_FORMAT,
  DEFAULT_HIGHLIGHT_COLOR,
  DEFAULT_REVEAL_INTERVAL,
  EXPORT_FORMATS,
  KEYFRAME_PROPERTIES,
  TEXT_EFFECT_DEFAULTS,
  STABILIZE_CROP_DEFAULT,
  STABILIZE_METHODS,
  STABILIZE_METHOD_DEFAULT,
  STABILIZE_ROLLING_SHUTTER_DEFAULT,
  STABILIZE_SMOOTHNESS_DEFAULT,
  SUBJECT_MODES,
  findAudioFxJob,
  LiquifyStrokeSchema,
  WARP_KEYS_MAX,
  WARP_MESH_MAX,
  WARP_MESH_MIN,
  WARP_PINS_MAX,
  WARP_STROKES_MAX,
  WarpMeshKeySchema,
  WarpPinSchema,
  WarpPointSchema,
  WarpSchema,
  regularMeshPoints,
  warpProblem,
  StabilizeSchema,
  SubjectSeedSchema,
  TRACK_KINDS,
  TrackRegionSchema,
  solveStabilize,
  stabilizeProblem,
  type CameraSample,
  type Clip,
  type Stabilize,
  type Warp,
  DEFAULT_SAMPLE_RATE,
  EXR_BIT_DEPTHS,
  EXR_COMPRESSIONS,
  EXPORT_RESIZE_QUALITIES,
  EXPORT_TEMPLATE_IDS,
  FIELD_ORDERS,
  MAX_RENDER_WORKERS,
  PULLDOWN_CADENCES,
  findExportTemplate,
  ColorSettingsUpdateSchema,
  alphaProblem,
  describeColor,
  describePluginVfx,
  describeShutter,
  describeTemplate,
  describeTemplateClip,
  templateOfComp,
  CompressorSchema,
  isNeutralColor,
  isNeutralCompressor,
  isNeutralMultiband,
  isNeutralReverb,
  vfxKey,
  VFX_REGISTRY,
  VFX_CATEGORIES,
  EFFECTCRAFT_BLEND_MODES,
  EFFECTCRAFT_LAYER_STYLES,
  EFFECTCRAFT_ROADMAP,
  effectcraftCoverage,
  missingEffectCraftEffects,
  defaultOutForFormat,
  LOUDNESS_RANGE,
  LRA_RANGE,
  MASTER_GAIN_RANGE,
  SAMPLE_RATES,
  TRUE_PEAK_RANGE,
  AUDIO_FX_PRESETS,
  AUDIO_FX_PROFILES,
  parseBatchRows,
  applyBatchVariables,
  findAudioFxProfile,
  formatTimecode,
  frameClock,
  isDropFrameRate,
  nominalFrameRate,
  rationalFrameRate,
  timecodeToFrames,
  XuemintError,
  parseSrt,
  parseTranscript,
  parseVtt,
  recutRanges,
  cameraMoved,
  compDuration,
  describeLink,
  durationOf,
  findComp,
  formatAxisValue,
  gradeSummary,
  groupMembers,
  groupSpan,
  isNeutralBars,
  isNeutralEq,
  isNeutralEqBands,
  isNeutralMasks,
  isNeutralRoto,
  matteSourceIds,
  newId,
  parentIdsOf,
  resolveParticleLayer,
  type Project,
} from '@xuemint/schema';
import {
  DEFAULT_TARGET_LUFS,
  absoluteLoudnessPlan,
  absoluteOutcome,
  analyzeRhythm,
  audioNormalizationPlan,
  capturePageScreenshot,
  carveClips,
  carveVolumeKeys,
  measureLoudness,
  detectBeats,
  evaluateProjectExpression,
  exportStill,
  filmLength,
  PRESETS,
  prepMedia,
  probeMedia,
  analyzeAudio,
  detectSections,
  distributeRender,
  detectSilences,
  isolateSubject,
  levellerKeyframes,
  levellerPoints,
  faceLandmarkerForClip,
  faceLandmarksForClip,
  isModelPreset,
  renderReverseMarkdown,
  renderStyleMarkdown,
  runBatchRender,
  reversePlan,
  runScript,
  styleSample,
  transcribe,
  stickerPng,
  trackClip,
  type CarveClipInput,
  type NormalizationTrack,
  type PreparedMedia,
  type PresetName,
  type renderProject,
} from '@xuemint/render';
import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import { canvasTools } from './canvas.js';
import { motionTools, type MotionBridge } from './motion.js';

/** `clip.setText` becomes `clip_set_text`: the tool list stays lower_snake_case. */
export function toolName(op: string): string {
  return op
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/\./g, '_')
    .toLowerCase();
}

export type ToolDeps = {
  storeFor(dir: string): Promise<ProjectStore>;
  render: typeof renderProject;
  /** Relative project paths are resolved against this; the stdio entry leaves it at process.cwd(). */
  cwd?: string;
  author?: Author;
  /** A long-lived host already holds the store open; the tool must not close it after each call. */
  keepOpen?: boolean;
  /** When present, enabled plugin actions join the tool surface. */
  pluginHost?: PluginHost;
  /** The Remotion bridge. Left unset, the tools load the real one the first time they run. */
  motion?: MotionBridge;
  /** The Studio mounts this surface and refuses any project outside its root; project_create honours it too. */
  allowDir?: (dir: string) => boolean;
  /** false hides project_create: a chat is scoped to one project and cannot create another. */
  projectCreate?: boolean;
};

export type ToolResult =
  | { ok: true; revision: number; data: unknown }
  | { ok: false; code: string; message: string; details?: Record<string, unknown> };

export type ToolDefinition = {
  name: string;
  title: string;
  description: string;
  inputSchema: z.ZodTypeAny;
  annotations: ToolAnnotations;
  /** Last chance to tidy arguments before validation: a batch that repeats `project` inside its
   * operations is still the batch that was meant. */
  normalizeArgs?: (args: Record<string, unknown>) => Record<string, unknown>;
  run(args: Record<string, unknown>): Promise<ToolResult>;
};

const DEFAULT_AUTHOR: Author = { kind: 'agent', name: 'mcp' };

const seconds = (value: number): string => value.toFixed(2).replace(/\.00$/, '');

/**
 * A compact timeline a caller can read back cheaply: ids, times and in points per track.
 * Write tools carry it next to the full document so a long turn never has to re-read the
 * project just to see where a clip landed.
 */
export function timelineOf(project: Project): string {
  const lines = [
    `${project.name}: ${seconds(durationOf(project))}s at ${project.fps} fps · revision ${project.revision}`,
  ];
  /* The real source lengths travel with every write, so no step works from a remembered number. */
  if (project.assets.length > 0) {
    lines.push(
      `sources: ${project.assets
        .map((asset) => `${asset.id} ${asset.kind} ${asset.duration === null ? 'still' : `${seconds(asset.duration)}s`}`)
        .join(' · ')}`,
    );
  }
  if (project.fonts.length > 0) {
    lines.push(`fonts: ${project.fonts.map((font) => `${font.id} ${font.family}`).join(' · ')}`);
  }
  if (project.luts.length > 0) {
    lines.push(`luts: ${project.luts.map((lut) => `${lut.id} ${lut.name}`).join(' · ')}`);
  }
  /* Compositions travel with their length and clip count, so a comp clip's span can be checked. */
  if (project.compositions.length > 0) {
    lines.push(
      `comps: ${project.compositions
        .map((comp) => {
          const clips = comp.tracks.reduce((total, track) => total + track.clips.length, 0);
          return `${comp.id} "${comp.name}" ${seconds(compDuration(comp))}s ${clips} clip${clips === 1 ? '' : 's'}`;
        })
        .join(' · ')}`,
    );
  }
  /* Templates travel with their exposed property ids, so an instance can be placed or edited. */
  if (project.templates.length > 0) {
    lines.push(`templates: ${project.templates.map(describeTemplate).join(' · ')}`);
  }
  /* The 2.5D camera and its lights travel so a step can check or change them without guessing. */
  if (project.camera.enabled || cameraMoved(project.camera) || project.lights.length > 0) {
    const cam = project.camera;
    const parts = [cam.enabled ? 'on' : 'off'];
    if (cam.x !== 0.5 || cam.y !== 0.5) parts.push(`at ${cam.x},${cam.y}`);
    if (cam.z !== 1) parts.push(`z ${cam.z}`);
    if (cam.rotateX !== 0 || cam.rotateY !== 0 || cam.rotateZ !== 0) parts.push(`tilt ${cam.rotateX}/${cam.rotateY}/${cam.rotateZ}`);
    if (Math.abs(cam.fov - CAMERA_DEFAULTS.fov) > 1e-6) parts.push(`fov ${Number(cam.fov.toFixed(2))}`);
    if (cam.focus !== 1 || cam.aperture !== 0) parts.push(`focus ${cam.focus} aperture ${cam.aperture}`);
    if (cam.keys.length > 0) parts.push(`keys ${cam.keys.length}`);
    lines.push(`camera: ${parts.join(' ')}`);
  }
  if (project.lights.length > 0) {
    lines.push(
      `lights: ${project.lights
        .map((light) => `${light.id} ${light.x},${light.y},${light.z} ${light.color} i${light.intensity} r${light.radius}`)
        .join(' · ')}`,
    );
  }
  /* Managed colour travels when it differs from the neutral sRGB pipeline. */
  if (!isNeutralColor(project.color)) {
    lines.push(`color: ${describeColor(project.color)}`);
  }
  /* Proxy media travels when stills and renders read the low-resolution copies (A44). */
  if (project.proxies) {
    lines.push('proxies: on');
  }
  /* Property links travel with their ids and targets so a step can be checked or removed. */
  const linkTargets = new Map<string, string[]>();
  const trackLinks = new Map<string, string[]>();
  for (const link of project.links) {
    const key = link.target.kind === 'clip' ? `clip:${link.target.clipId}` : `group:${link.target.groupId}`;
    const list = linkTargets.get(key) ?? [];
    list.push(link.target.property);
    linkTargets.set(key, list);
    const source = link.source;
    if (source.kind === 'track') {
      const name = project.motionTracks.find((track) => track.id === source.trackId)?.name ?? source.trackId;
      const tracked = trackLinks.get(key) ?? [];
      tracked.push(`${link.target.property}←${name}.${source.property}`);
      trackLinks.set(key, tracked);
    }
  }
  if (project.links.length > 0) {
    lines.push(`links: ${project.links.map((link) => `${link.id} ${describeLink(link, project)}`).join(' · ')}`);
  }
  /* Stored audio analyses travel with their asset, tempo and envelope size so audio links can be checked. */
  if (project.audio.length > 0) {
    lines.push(
      `audio: ${project.audio
        .map((entry) => {
          const parts = [`${entry.assetId}${entry.bpm === null ? '' : ` bpm ${entry.bpm}`}`, `${entry.beats.length} beats`, `${entry.onsets.length} onsets`];
          if (entry.energy !== null) parts.push(`energy ${entry.energy.values.length}@${entry.energy.hop}s`);
          return parts.join(' ');
        })
        .join(' · ')}`,
    );
  }
  /* Motion tracks travel with their kind, span and sample count so links and apply can be checked. */
  if (project.motionTracks.length > 0) {
    lines.push(
      `motionTracks: ${project.motionTracks
        .map((track) => `${track.id} "${track.name}" ${track.kind} ${track.samples.length} samples ${seconds(track.start)}→${seconds(track.start + track.duration)}`)
        .join(' · ')}`,
    );
  }
  /* Named data series travel with their first values so data-driven links can be checked. */
  if (project.data.length > 0) {
    lines.push(
      `data: ${project.data
        .map((series) => {
          const shown = series.values.slice(0, 8).map((value) => String(Number(value.toFixed(4))));
          const rest = series.values.length - shown.length;
          return `${series.key} [${shown.join(', ')}${rest > 0 ? `, +${rest} more` : ''}]`;
        })
        .join(' · ')}`,
    );
  }
  /* Layer groups travel with their transform, effect and member count so a step can be checked. */
  if (project.groups.length > 0) {
    lines.push(
      `groups: ${project.groups
        .map((group) => {
          const members = groupMembers(project.tracks, group.id).length;
          const span = groupSpan(project.tracks, group.id);
          const notes: string[] = [`${group.id} "${group.name}" ${members} clip${members === 1 ? '' : 's'} ${seconds(span.start)}→${seconds(span.end)}`];
          if (group.collapsed) notes.push('collapsed');
          if (group.x !== 0.5) notes.push(`x ${group.x}`);
          if (group.y !== 0.5) notes.push(`y ${group.y}`);
          if (group.scale !== 1) notes.push(`scale ${group.scale}`);
          if (group.rotation !== 0) notes.push(`rot ${group.rotation}`);
          if (group.opacity !== 1) notes.push(`opacity ${group.opacity}`);
          if (group.motion !== 'none') notes.push(`motion ${group.motion} ${group.motionStrength}`);
          if (group.look !== 'none') notes.push(`look ${group.look} ${group.lookStrength}`);
          if (group.brightness !== 0) notes.push(`bright ${group.brightness}`);
          if (group.contrast !== 0) notes.push(`contrast ${group.contrast}`);
          if (group.saturation !== 0) notes.push(`sat ${group.saturation}`);
          if (group.temperature !== 0) notes.push(`temp ${group.temperature}`);
          if (group.invert !== 0) notes.push(`invert ${group.invert}`);
          if (group.selective !== null) notes.push(`key ${group.selective.target}`);
          if (group.effects.length > 0) notes.push(`vfx ${group.effects.map((e) => `${e.id}:${e.strength}`).join(',')}`);
          const grade = gradeSummary(group.grade);
          if (grade !== '') notes.push(`grade ${grade}`);
          const keys = Object.entries(group.keyframes).filter(([, list]) => (list?.length ?? 0) > 0).map(([name, list]) => `${name}(${list!.length})`);
          if (keys.length > 0) notes.push(`keys ${keys.join(',')}`);
          const groupLinks = linkTargets.get(`group:${group.id}`);
          if (groupLinks !== undefined) notes.push(`link ${groupLinks.join(',')}`);
          const groupTracks = trackLinks.get(`group:${group.id}`);
          if (groupTracks !== undefined) notes.push(`track ${groupTracks.join(',')}`);
          return notes.join(' ');
        })
        .join(' · ')}`,
    );
  }
  /* Marker ids travel too, so a follow-up marker.update or marker.remove never guesses. */
  if (project.markers.length > 0) {
    const shown = project.markers.slice(0, 24).map((marker) => {
      const label = marker.name === '' ? '' : ` "${marker.name}"`;
      const beat = marker.beat === null ? '' : ` beat ${marker.beat}`;
      return `${marker.id} ${seconds(marker.time)}${beat}${label} ${marker.color}`;
    });
    const extra = project.markers.length > 24 ? ` (+${project.markers.length - 24} more)` : '';
    lines.push(`markers: ${shown.join(' · ')}${extra}`);
  }
  const matteSources = matteSourceIds(project.tracks);
  const parentSources = parentIdsOf(project.tracks);
  const childCounts = new Map<string, number>();
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      if (clip.parentId !== null) childCounts.set(clip.parentId, (childCounts.get(clip.parentId) ?? 0) + 1);
    }
  }
  for (const track of project.tracks) {
    const flags = [track.locked ? 'locked' : '', track.hidden ? 'hidden' : '', track.muted ? 'muted' : '']
      .filter((flag) => flag !== '')
      .join(', ');
    const clips = track.clips.map((clip) => {
      const label = clip.text === null ? '' : ` "${clip.text.value.slice(0, 24)}"`;
      /* Non-default looks and fades travel with the line, so a step can be checked, not remembered. */
      const notes: string[] = [];
      if (clip.compId !== null) notes.push(`→ comp ${findComp(project, clip.compId)?.name ?? clip.compId}`);
      if (clip.shape !== null) {
        const kinds = clip.shape.shapes.map((item) => item.kind);
        const operators = clip.shape.shapes.flatMap((item) => item.operators.map((op) => op.kind));
        const shapeKeys = clip.shape.shapes.reduce((total, item) => total + item.keys.length, 0);
        notes.push(
          `shape ${kinds.join('+')}${operators.length > 0 ? ` ops ${operators.join(',')}` : ''}${shapeKeys > 0 ? ` keys ${shapeKeys}` : ''}`,
        );
      }
      if (clip.model !== null) {
        const m = clip.model;
        notes.push(
          `model ${m.yaw}/${m.pitch}/${m.roll}${m.spin !== 0 ? ` spin ${m.spin}` : ''}${m.size !== 0.8 ? ` size ${m.size}` : ''}${m.wireframe ? ' wire' : ''}${m.keys.length > 0 ? ` keys ${m.keys.length}` : ''}`,
        );
      }
      if (clip.particles !== null) {
        notes.push(`particles ${clip.particles.preset} x${resolveParticleLayer(clip.particles).count}`);
      }
      if (clip.waveform !== null) {
        notes.push(`waveform ${clip.waveform.style} x${clip.waveform.bars}`);
      }
      if (clip.stabilize !== null) {
        notes.push(
          `stabilize ${clip.stabilize.method} smooth ${clip.stabilize.smoothness} crop ${clip.stabilize.crop}${clip.stabilize.rollingShutter > 0 ? ` rs ${clip.stabilize.rollingShutter}` : ''}`,
        );
      }
      if (clip.subject !== null) {
        notes.push(`subject ${clip.subject.mode} ${clip.subject.sampleCount} samples ${Math.round(clip.subject.coverage * 100)}%`);
      }
      if (clip.warp !== null) {
        const parts: string[] = [];
        if (clip.warp.pins.length > 0) parts.push(`pins ${clip.warp.pins.length}`);
        if (clip.warp.mesh !== null) parts.push(`mesh ${clip.warp.mesh.cols}x${clip.warp.mesh.rows}`);
        if (clip.warp.liquify.length > 0) parts.push(`liquify ${clip.warp.liquify.length}`);
        if (parts.length > 0) notes.push(`warp ${parts.join(' ')}`);
      }
      if (clip.fadeIn !== 0 || clip.audioFadeIn !== 0) notes.push(`fade↑${seconds(clip.fadeIn)}/${seconds(clip.audioFadeIn)}`);
      if (clip.fadeOut !== 0 || clip.audioFadeOut !== 0) notes.push(`fade↓${seconds(clip.fadeOut)}/${seconds(clip.audioFadeOut)}`);
      if (clip.volume !== 1) notes.push(`vol ${clip.volume}`);
      if (clip.look !== 'none') notes.push(`look ${clip.look} ${clip.lookStrength}`);
      if (clip.motion !== 'none') notes.push(`motion ${clip.motion} ${clip.motionStrength}`);
      if (clip.shutterAngle > 0) notes.push(describeShutter(clip));
      if (clip.z !== 0) notes.push(`z ${clip.z}`);
      if (clip.rotateX !== 0 || clip.rotateY !== 0) notes.push(`tilt ${clip.rotateX}/${clip.rotateY}`);
      if (clip.effects.length > 0) notes.push(`vfx ${clip.effects.map((e) => `${e.id}:${e.strength}`).join(',')}`);
      if (clip.pluginEffects.length > 0) notes.push(`plugin ${clip.pluginEffects.map(describePluginVfx).join('+')}`);
      if (clip.compId !== null) {
        const template = templateOfComp(project, clip.compId);
        if (template !== undefined) notes.push(describeTemplateClip(clip, template));
      }
      if (clip.blend !== 'normal') notes.push(`blend ${clip.blend}`);
      if (clip.transition !== null) notes.push(`arrives ${clip.transition.kind} ${seconds(clip.transition.duration)}`);
      if (clip.matte !== null) notes.push(`matte→${clip.matte.clipId} ${clip.matte.mode}`);
      if (matteSources.has(clip.id)) notes.push('matte layer');
      if (clip.nullObject) notes.push('null object');
      if (clip.parentId !== null) notes.push(`parent→${clip.parentId}`);
      if (clip.groupId !== null) notes.push(`group ${clip.groupId}`);
      const clipLinks = linkTargets.get(`clip:${clip.id}`);
      if (clipLinks !== undefined) notes.push(`link ${clipLinks.join(',')}`);
      const clipTracks = trackLinks.get(`clip:${clip.id}`);
      if (clipTracks !== undefined) notes.push(`track ${clipTracks.join(',')}`);
      if (parentSources.has(clip.id)) notes.push(`parent of ${childCounts.get(clip.id) ?? 0}`);
      if (clip.invert > 0) notes.push(`invert ${clip.invert}`);
      if (clip.selective !== null) {
        const key = clip.selective;
        notes.push(
          `key ${key.target} hue ${key.hue} sat ${key.saturation}${key.region === null ? '' : ` region ${key.region.shape}`}`,
        );
      }
      if (!isNeutralBars(clip.bars)) {
        notes.push(`bars ${clip.bars.top}/${clip.bars.right}/${clip.bars.bottom}/${clip.bars.left} ${clip.bars.color}`);
      }
      if (!isNeutralMasks(clip.masks)) {
        notes.push(`masks ${clip.masks.map((m) => `${m.mode}@${m.x},${m.y},${m.width}x${m.height}`).join(',')}`);
      }
      if (!isNeutralRoto(clip.mask)) {
        notes.push(
          `mask ${clip.mask.map((m) => `${m.shape} ${m.mode}${m.invert ? ' invert' : ''}${m.keyframes.length > 0 ? ` k${m.keyframes.length}` : ''}`).join(', ')}`,
        );
      }
      if (!isNeutralEq(clip.eq)) notes.push(`eq ${clip.eq.low}/${clip.eq.mid}/${clip.eq.high}`);
      if (!isNeutralEqBands(clip.eqBands)) {
        notes.push(`eqBands ${clip.eqBands.map((band) => `${band.kind} ${band.hz}Hz ${band.gain}dB q${band.q}`).join(', ')}`);
      }
      if (clip.pitch !== 0) notes.push(`pitch ${clip.pitch}`);
      if (clip.duck !== null) notes.push(`duck by ${clip.duck.by} ${clip.duck.amount}dB`);
      if (!isNeutralReverb(clip.reverb)) notes.push(`reverb ${clip.reverb!.send}/${clip.reverb!.decay}s`);
      if (!isNeutralCompressor(clip.compressor)) notes.push(`comp ${clip.compressor!.threshold}/${clip.compressor!.ratio}`);
      if (!isNeutralMultiband(clip.multiband)) notes.push(`multiband ${clip.multiband!.lowHz}/${clip.multiband!.highHz} ${clip.multiband!.low.ratio}/${clip.multiband!.mid.ratio}/${clip.multiband!.high.ratio}`);
      if (clip.aboveText) notes.push('above text');
      if (clip.adjustment) notes.push('adjustment');
      const grade = gradeSummary(clip.grade);
      if (grade !== '') notes.push(`grade ${grade}`);
      if (clip.text !== null) {
        if (clip.text.runs.length > 0) notes.push(`runs ${clip.text.runs.length}`);
        if (clip.text.fill === 'gradient') notes.push(`gradient ${clip.text.fillColor2} ${clip.text.fillAngle}`);
        const reveal = clip.text.reveal ?? 'none';
        if (reveal !== 'none') notes.push(`reveal ${reveal} ${clip.text.revealInterval ?? DEFAULT_REVEAL_INTERVAL}`);
        const curve = clip.text.curve ?? 0;
        if (curve !== 0) notes.push(`curve ${curve}`);
        const highlight = clip.text.highlightColor ?? DEFAULT_HIGHLIGHT_COLOR;
        if (highlight.toUpperCase() !== DEFAULT_HIGHLIGHT_COLOR) notes.push(`highlight ${highlight}`);
        const d = TEXT_EFFECT_DEFAULTS;
        if ((clip.text.glow ?? d.glow) !== d.glow) notes.push(`glow ${clip.text.glow} ${clip.text.glowColor} ${clip.text.glowStrength}`);
        if ((clip.text.outline2Width ?? d.outline2Width) !== d.outline2Width) {
          notes.push(`outline2 ${clip.text.outline2Width} ${clip.text.outline2Color}`);
        }
        if ((clip.text.frame ?? d.frame) !== d.frame) {
          notes.push(`frame ${clip.text.frame} ${clip.text.frameColor} ${clip.text.frameWidth}/${clip.text.framePadding}`);
        }
        if ((clip.text.extrude ?? d.extrude) !== d.extrude) {
          notes.push(`extrude ${clip.text.extrude} ${clip.text.extrudeAngle} ${clip.text.extrudeColor}`);
        }
        if ((clip.text.rgbSplit ?? d.rgbSplit) !== d.rgbSplit) notes.push(`rgbSplit ${clip.text.rgbSplit} ${clip.text.rgbAngle}`);
        if ((clip.text.texture ?? d.texture) !== d.texture) notes.push(`texture ${clip.text.texture} ${clip.text.textureStrength}`);
        if ((clip.text.motionBlur ?? d.motionBlur) !== d.motionBlur) {
          notes.push(`motionBlur ${clip.text.motionBlur} ${clip.text.motionBlurAngle}`);
        }
        if ((clip.text.shadowLayers ?? d.shadowLayers) !== d.shadowLayers) {
          notes.push(`shadows ${clip.text.shadowLayers} blur ${clip.text.shadowBlur}`);
        }
        if ((clip.text.textBlend ?? d.textBlend) !== d.textBlend) notes.push(`textBlend ${clip.text.textBlend}`);
        if ((clip.text.easing ?? d.easing) !== d.easing) notes.push(`easing ${clip.text.easing}`);
        if ((clip.text.exitAnimation ?? d.exitAnimation) !== d.exitAnimation) {
          notes.push(`exit ${clip.text.exitAnimation} ${clip.text.exitDuration}`);
        }
        if ((clip.text.animators?.length ?? 0) > 0) notes.push(`animators ${clip.text.animators!.length}`);
        if ((clip.text.fontVariations?.length ?? 0) > 0) {
          notes.push(`var ${clip.text.fontVariations!.map((entry) => `${entry.axis}${formatAxisValue(entry.value)}`).join(',')}`);
        }
      }
      const keyed = KEYFRAME_PROPERTIES.filter((property) => (clip.keyframes[property]?.length ?? 0) > 0).map(
        (property) => `${property}(${clip.keyframes[property]!.length})`,
      );
      if (keyed.length > 0) notes.push(`keys ${keyed.join(',')}`);
      return `${clip.id} ${seconds(clip.start)}→${seconds(clip.start + clip.duration)} in ${seconds(clip.in)}${label}${notes.length === 0 ? '' : ` [${notes.join(' ')}]`}`;
    });
    lines.push(`${track.id} ${track.kind}${flags === '' ? '' : ` [${flags}]`}: ${clips.length === 0 ? '(empty)' : clips.join(' · ')}`);
  }
  return lines.join('\n');
}

function changed(project: Project): { project: Project; timeline: string } {
  return { project, timeline: timelineOf(project) };
}

const PROJECT = z
  .string()
  .min(1)
  .describe('Project directory: absolute, or relative to the server working directory.');

const BASE_REVISION = z
  .number()
  .int()
  .nonnegative()
  .optional()
  .describe('The revision the caller read. A write built on an older revision is refused, not merged.');

/** A model-facing failure keeps the code and details the operation layer produced. */
export function failure(error: unknown): ToolResult {
  if (error instanceof XuemintError) {
    return { ok: false, code: error.code, message: error.message, details: error.details };
  }
  return { ok: false, code: 'IO_FAILED', message: error instanceof Error ? error.message : String(error) };
}

/**
 * One project at a time: the directory comes in with the call, the store is opened for that call
 * and closed again, so the session holds no state and two calls cannot share a stale document.
 */
export async function withStore<T extends ToolResult>(
  deps: ToolDeps,
  given: string,
  work: (store: ProjectStore) => Promise<T>,
): Promise<ToolResult> {
  let store: ProjectStore | undefined;
  try {
    store = await deps.storeFor(resolve(deps.cwd ?? process.cwd(), given));
    return await work(store);
  } catch (error) {
    return failure(error);
  } finally {
    if (deps.keepOpen !== true) await store?.close();
  }
}

const PROJECT_ONLY = z.object({ project: PROJECT }).strict();

/** An operation schema is a strict object, sometimes wrapped in a refinement; the shape survives either way. */
function objectShape(schema: z.ZodTypeAny): z.ZodRawShape {
  let current: z.ZodTypeAny = schema;
  while (current instanceof z.ZodEffects) current = current.innerType();
  if (!(current instanceof z.ZodObject)) {
    throw new XuemintError('UNKNOWN_OP', 'An operation must describe its arguments as an object.', {});
  }
  return current.shape;
}

function opTool(definition: ReturnType<typeof getDefinition>, deps: ToolDeps): ToolDefinition {
  const fields = objectShape(definition.schema);
  /* `project.replace` already names its document argument `project`; the directory takes that name. */
  const { project: document, ...rest } = fields;
  const shape: z.ZodRawShape = { ...rest, project: PROJECT, baseRevision: BASE_REVISION };
  if (document) shape.document = document.describe('The complete project document that replaces the current one.');
  const schema = z.object(shape).strict();
  const note = document ? ' The document goes in `document`, so `project` stays the directory.' : '';

  return {
    name: toolName(definition.name),
    title: definition.name,
    description: `${definition.description}${note}`,
    inputSchema: schema,
    annotations: {
      title: definition.name,
      readOnlyHint: false,
      /* `project.replace` merges, but it can still delete a track or a clip, so the model is warned. */
      destructiveHint: definition.destructive || definition.name === 'project.replace',
      idempotentHint: false,
      openWorldHint: false,
    },
    async run(args) {
      const parsed = schema.parse(args);
      const { project: given, baseRevision, document: replacement, ...operationArgs } = parsed;
      const opArgs = replacement === undefined ? operationArgs : { ...operationArgs, project: replacement };
      return withStore(deps, given as string, async (store) => {
        const outcome = await store.apply({
          ops: [{ op: definition.name, args: opArgs }],
          baseRevision: baseRevision as number | undefined,
          author: deps.author ?? DEFAULT_AUTHOR,
        });
        return { ok: true, revision: outcome.project.revision, data: changed(outcome.project) };
      });
    },
  };
}

function readTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'project_read',
    title: 'project.read',
    description: 'Read the whole project document without changing it, with the same compact timeline string the write tools return.',
    inputSchema: PROJECT_ONLY,
    annotations: { title: 'project.read', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      const { project: given } = PROJECT_ONLY.parse(args);
      return withStore(deps, given, async (store) => {
        const project = store.read();
        return { ok: true, revision: project.revision, data: { project, timeline: timelineOf(project) } };
      });
    },
  };
}

function undoTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'project_undo',
    title: 'project.undo',
    description: 'Undo the most recent change. The content comes back and the revision still moves forward.',
    inputSchema: PROJECT_ONLY,
    annotations: { title: 'project.undo', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: async (args) => {
      const { project: given } = PROJECT_ONLY.parse(args);
      return withStore(deps, given, async (store) => {
        const outcome = await store.undo();
        return { ok: true, revision: outcome.project.revision, data: changed(outcome.project) };
      });
    },
  };
}

const APPLY = z
  .object({
    /* Optional here because it may ride inside each operation's args; run() hoists it. */
    project: PROJECT.optional(),
    baseRevision: BASE_REVISION,
    ops: z
      .array(z.object({ op: z.string().min(1), args: z.record(z.unknown()).default({}) }))
      .describe('The operations to apply as one revision-checked batch.'),
  })
  .strict();

/** Operation ids are dotted; the tool-style snake_case spelling resolves to the same operation. */
function canonicalOp(name: string): string | undefined {
  if (registry.get(name) !== undefined) return name;
  const dotted = name.replaceAll('_', '.');
  if (registry.get(dotted) !== undefined) return dotted;
  /* `clip_set_text` is what the tool list calls `clip.setText`; a batch may use either. */
  return opNames().find((op) => toolName(op) === name.toLowerCase());
}

/** An operation the model made up is answered with the names it can use instead. */
function unknownOpError(name: string): XuemintError {
  const family = name.split(/[._]/)[0] ?? '';
  const all = opNames();
  const near = all.filter((op) => op.split('.')[0] === family);
  const list = near.length > 0 ? near : all;
  const textNote = /text|title|caption/i.test(name) ? ' Words and their look ride on the text block of clip.add and on clip.setText.' : '';
  return new XuemintError(
    'UNKNOWN_OP',
    `Unknown operation "${name}". Use one of the dotted ids: ${list.join(', ')}.${textNote}`,
    { op: name, operations: all },
  );
}

/** A batch owns `project`, `baseRevision` and the timing fields; an op that repeats them is accepted and cleaned. */
function normalizeOps(ops: Array<{ op: string; args: Record<string, unknown> }>): Array<{ op: string; args: Record<string, unknown> }> {
  return ops.map((entry) => {
    const operation = canonicalOp(entry.op);
    if (operation === undefined) {
      throw unknownOpError(entry.op);
    }
    const args = { ...entry.args };
    /* Batch-level fields the model sometimes repeats inside an operation. */
    for (const stray of ['baseRevision', 'baseChanges', 'revision']) delete args[stray];
    if (operation !== 'project.replace') delete args.project;
    return { op: operation, args };
  });
}

/**
 * Models naturally repeat `project` inside every operation they list. When the call itself is
 * missing it, the repeated one is the directory they meant (a `project.replace` document is an
 * object, never the directory string, so it cannot be mistaken for it).
 */
function hoistBatchFields(args: Record<string, unknown>): Record<string, unknown> {
  let project = typeof args.project === 'string' ? args.project : undefined;
  let baseRevision = typeof args.baseRevision === 'number' ? args.baseRevision : undefined;
  const ops = Array.isArray(args.ops) ? args.ops : [];
  for (const entry of ops) {
    if (typeof entry !== 'object' || entry === null) continue;
    const candidate = entry as { op?: unknown; args?: unknown };
    if (candidate.op === 'project.replace') continue;
    const inner = candidate.args;
    if (typeof inner !== 'object' || inner === null) continue;
    const record = inner as Record<string, unknown>;
    if (project === undefined && typeof record.project === 'string') project = record.project;
    if (baseRevision === undefined && typeof record.baseRevision === 'number') baseRevision = record.baseRevision;
  }
  return { ...args, ...(project === undefined ? {} : { project }), ...(baseRevision === undefined ? {} : { baseRevision }) };
}

function applyTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'project_apply',
    title: 'project.apply',
    description:
      'Apply several editing operations as one revision-checked batch and return the new project. Operation ids are dotted (clip.trim, clip.update); project and baseRevision belong to the call, next to ops, never to an operation\'s args.',
    inputSchema: APPLY,
    annotations: { title: 'project.apply', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    normalizeArgs: hoistBatchFields,
    run: async (args) => {
      const parsed = APPLY.parse(hoistBatchFields(args));
      if (parsed.project === undefined) {
        return failure(
          new XuemintError('INVALID_ARGS', 'missing required argument "project": pass the project directory next to ops.', {}),
        );
      }
      return withStore(deps, parsed.project, async (store) => {
        const outcome = await store.apply({ ops: normalizeOps(parsed.ops), baseRevision: parsed.baseRevision, author: deps.author ?? DEFAULT_AUTHOR });
        return { ok: true, revision: outcome.project.revision, data: changed(outcome.project) };
      });
    },
  };
}

/* The preset list lives in the renderer, so the tool surface cannot drift from it. */
const PRESET_NAMES = Object.keys(PRESETS) as [PresetName, ...PresetName[]];

const RENDER = z
  .object({
    project: PROJECT,
    out: z
      .string()
      .min(1)
      .optional()
      .describe('Where to write the output, relative to the project. A single file for h264, h265, prores, prores4444, dnxhr or webm (.mp4, .mov or .webm), or a folder that will hold frame-000001.png, frame-000002.png, ... for png. Defaults to out/film.mp4, or out/film-frames for png.'),
    format: z
      .enum(EXPORT_FORMATS)
      .optional()
      .describe('Delivery format. h264 (default) is H.264 MP4 with AAC; h265 is H.265/HEVC MP4 with AAC; prores is ProRes 422 HQ MOV with PCM audio; prores4444 is ProRes 4444 MOV with PCM audio (alpha-capable); dnxhr is DNxHR HQ MOV with PCM audio; webm is VP9 + Opus in WebM (alpha-capable); png is a numbered PNG image sequence folder with no audio (alpha-capable). The encoder must exist in the ffmpeg on this machine or the render refuses with ENCODER_MISSING.'),
    alpha: z
      .boolean()
      .optional()
      .describe('Write an alpha channel: the base plate turns transparent and the output uses the format alpha pixel format (prores4444 yuva444p10le, webm yuva420p, png rgba). Defaults to the project transparentBackground when the format can carry alpha; refused with INVALID_ARGS on h264, h265, prores and dnxhr.'),
    preset: z
      .enum(PRESET_NAMES)
      .optional()
      .describe('Target canvas. A project whose aspect differs is padded into the preset, never stretched.'),
    loudness: z
      .number()
      .finite()
      .min(LOUDNESS_RANGE.min)
      .max(LOUDNESS_RANGE.max)
      .optional()
      .describe('Integrated loudness target in LUFS, -70..0. Above -5 is allowed: the master stage limits the peaks and reaches it when the mix is dense enough.'),
    truePeak: z
      .number()
      .finite()
      .min(TRUE_PEAK_RANGE.min)
      .max(TRUE_PEAK_RANGE.max)
      .optional()
      .describe('True-peak ceiling in dBTP, -9..6. Defaults to -1.5 when loudness, loudnessRange or masterGain is set. Above 0 asks for a deliberately clipped master: the mix is hard-clipped at that level, so decoded true peaks sit above 0 dBFS.'),
    masterGain: z
      .number()
      .finite()
      .min(MASTER_GAIN_RANGE.min)
      .max(MASTER_GAIN_RANGE.max)
      .optional()
      .describe('Master gain trim in dB, -40..24, applied on top of the loudness target before the limiter; positive values are above unity.'),
    sampleRate: z
      .union([z.literal(SAMPLE_RATES[0]), z.literal(SAMPLE_RATES[1]), z.literal(SAMPLE_RATES[2])])
      .optional()
      .describe(`Output audio sample rate in Hz: ${SAMPLE_RATES[0]} (44.1 kHz), ${SAMPLE_RATES[1]} (48 kHz, default) or ${SAMPLE_RATES[2]} (96 kHz).`),
    loudnessRange: z
      .number()
      .finite()
      .min(LRA_RANGE.min)
      .max(LRA_RANGE.max)
      .optional()
      .describe('Long-term loudness range (LRA) target in LU, 0..30; the planner shapes dynamics before the gain to reach it (or settles at the closest it can).'),
    compressor: CompressorSchema.nullable()
      .optional()
      .describe('Master-bus compressor on the finished mix before the gain and limiter: {threshold dB -60..0 (-18), ratio 1..20 (4), attack ms 0.01..2000 (20), release ms 1..9000 (250), makeup dB 0..24 (0)}. Null or ratio 1 leaves the mix alone.'),
    range: z
      .object({
        start: z.number().finite().nonnegative(),
        end: z.number().finite().positive(),
      })
      .strict()
      .optional()
      .describe('Render only [start, end) seconds of the film, for a quick preview of one section.'),
    workers: z
      .number()
      .int()
      .min(1)
      .max(MAX_RENDER_WORKERS)
      .optional()
      .describe('Parallel frame workers, 1..8 (Multi-Frame Rendering): the span is split into frame-aligned chunks rendered in parallel and joined into one delivery file. Defaults to 1.'),
    variables: z
      .record(z.unknown())
      .optional()
      .describe('Declared template variable values applied to a copy of the project for this render (project variables are type-checked; template property values and {{key}} text placeholders are filled).'),
    strictVariables: z.boolean().optional().describe('Reject variable keys that are not declared in the project variables.'),
    cache: z
      .boolean()
      .optional()
      .describe('Reuse and fill the render cache under .xuemint/cache/ (default true): an unchanged film with the same options returns the cached output without re-encoding. Pass false to force a fresh render.'),
    gpu: z
      .boolean()
      .optional()
      .describe('Composite flat 2D video/image layers on the GPU through FFmpeg Vulkan filters (hwupload, overlay_vulkan, blend_vulkan) and encode with the hardware encoder; projects with text, effects, grading, masks, transitions, 3D or audio fall back to the CPU graph.'),
    template: z
      .enum(EXPORT_TEMPLATE_IDS)
      .optional()
      .describe('Output module template: a named format with its alpha/EXR defaults (web-h264, web-h265, web-av1, web-webm, web-webm-alpha, web-hls, web-gif, master-prores, master-prores4444, master-prores4444-alpha, master-dnxhr, frames-png, frames-png-alpha, frames-tiff, frames-tiff-alpha, frames-jpeg, frames-targa, frames-exr, frames-exr-half, frames-exr-alpha). Explicit format, alpha, exrCompression and exrBitDepth override the template.'),
    fields: z
      .enum(FIELD_ORDERS)
      .optional()
      .describe('Field rendering: progressive (default), upper (top field first) or lower (bottom field first) writes interlaced output.'),
    pulldown: z
      .enum(PULLDOWN_CADENCES)
      .optional()
      .describe('3:2 pulldown woven with field rendering (needs fields upper or lower): wwssw (FFmpeg pattern 23) or wssww (pattern 32) makes the output run at 5/4 the film frame rate (24 → 30 fps); off leaves the rate alone. Renders with one worker.'),
    crop: z
      .object({
        x: z.number().int().min(0),
        y: z.number().int().min(0),
        width: z.number().int().min(1),
        height: z.number().int().min(1),
      })
      .strict()
      .optional()
      .describe('Output Module ▸ Crop (region of interest): keep only this pixel rectangle of the rendered canvas before resize.'),
    resize: z
      .object({
        width: z.number().int().min(1).max(30000),
        height: z.number().int().min(1).max(30000),
        quality: z.enum(EXPORT_RESIZE_QUALITIES).optional(),
      })
      .strict()
      .optional()
      .describe('Output Module ▸ Resize: scale the (cropped) picture to this pixel size; low quality is bilinear, high (default) bicubic. Width and height must be even for H.264, H.265, AV1, WebM and HLS.'),
    exrCompression: z
      .enum(EXR_COMPRESSIONS)
      .optional()
      .describe('OpenEXR sequence compression: none, rle, zip1 or zip16 (default). Ignored by other formats.'),
    exrBitDepth: z
      .enum(EXR_BIT_DEPTHS)
      .optional()
      .describe('OpenEXR sequence sample depth: float (default, 32-bit) or half (16-bit). Ignored by other formats.'),
  })
  .strict();

function renderTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'project_render',
    title: 'project.render',
    description: `Render the film and report the output path, frame count and duration. format picks the delivery: ${EXPORT_FORMATS.join(', ')} (default ${DEFAULT_EXPORT_FORMAT}); H.264 and H.265 are MP4 with AAC audio, ProRes, ProRes 4444 and DNxHR are MOV with PCM audio, WebM is VP9 with Opus audio, HLS is an .m3u8 playlist with 4-second H.264 MPEG-TS segments and AAC audio, PNG is a numbered frame folder with no audio (loudness mastering does not apply to PNG). template picks a named output module (for example frames-png or master-prores4444-alpha) whose format and alpha/EXR defaults explicit options override. alpha: true writes an alpha channel with a transparent plate on prores4444, webm or png (defaults to the project transparentBackground; refused on formats without alpha). Pass range {start, end} to render only one section. loudness (LUFS, -70..0, above -5 allowed), truePeak (dBTP ceiling -9..6; above 0 clips), loudnessRange (LRA target in LU, 0..30) and masterGain (dB, above 0 boosts) master the sound. sampleRate picks the audio sample rate (${SAMPLE_RATES.join(', ')} Hz; default ${DEFAULT_SAMPLE_RATE}). Managed colour comes from the project's color block: the grade runs in the working space, the output transform converts to the output space (HDR10/HLG write colour tags and libx265 mastering-display/MaxCLL metadata), and float processing writes 16-bit PNG and 10-bit H.265/WebM. fields (progressive/upper/lower) writes interlaced output; pulldown (wwssw/wssww) weaves 3:2 pulldown at 5/4 the film frame rate; crop {x,y,width,height} and resize {width,height,quality} apply the Output Module crop/resize; exrCompression and exrBitDepth tune OpenEXR sequences. workers (1..8) renders frames in parallel (Multi-Frame Rendering); cache (default true) reuses the content-addressed render cache; a project with proxies on renders from its proxy media. Plugin VFX effects on clips resolve from the installed, enabled plugins (see vfx_list).`,
    inputSchema: RENDER,
    annotations: { title: 'project.render', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: async (args) => {
      const parsed = RENDER.parse(args);
      return withStore(deps, parsed.project, async (store) => {
        const template = parsed.template === undefined ? undefined : findExportTemplate(parsed.template);
        const format = parsed.format ?? template?.format ?? DEFAULT_EXPORT_FORMAT;
        const templateDefaults = template !== undefined && format === template.format ? template : undefined;
        const alpha = parsed.alpha ?? templateDefaults?.alpha;
        const exrCompression = parsed.exrCompression ?? templateDefaults?.exrCompression;
        const exrBitDepth = parsed.exrBitDepth ?? templateDefaults?.exrBitDepth;
        const alphaError = alphaProblem(format, alpha);
        if (alphaError !== null) throw new XuemintError('INVALID_ARGS', alphaError, { format, alpha });
        const outPath =
          parsed.out === undefined
            ? join(store.dir, 'out', defaultOutForFormat(format))
            : join(store.dir, parsed.out);
        await mkdir(dirname(outPath), { recursive: true });
        const stored = store.read();
        const project =
          parsed.variables === undefined && (stored.variables?.length ?? 0) === 0
            ? stored
            : applyBatchVariables(stored, parsed.variables ?? {}, { strict: parsed.strictVariables === true }).project;
        const vfxPlugins = deps.pluginHost === undefined ? undefined : vfxRegistry(await deps.pluginHost.vfx());
        const rendered = await deps.render(project, {
          projectDir: store.dir,
          outPath,
          format,
          ...(alpha === undefined ? {} : { alpha }),
          ...(parsed.preset === undefined ? {} : { preset: parsed.preset }),
          ...(parsed.loudness === undefined ? {} : { loudness: parsed.loudness }),
          ...(parsed.truePeak === undefined ? {} : { truePeak: parsed.truePeak }),
          ...(parsed.masterGain === undefined ? {} : { masterGain: parsed.masterGain }),
          ...(parsed.sampleRate === undefined ? {} : { sampleRate: parsed.sampleRate }),
          ...(parsed.loudnessRange === undefined ? {} : { loudnessRange: parsed.loudnessRange }),
          ...(parsed.compressor === undefined ? {} : { compressor: parsed.compressor }),
          ...(parsed.range === undefined ? {} : { range: parsed.range }),
          ...(parsed.workers === undefined ? {} : { workers: parsed.workers }),
          ...(parsed.fields === undefined ? {} : { fields: parsed.fields }),
          ...(parsed.pulldown === undefined ? {} : { pulldown: parsed.pulldown }),
          ...(parsed.crop === undefined ? {} : { crop: parsed.crop }),
          ...(parsed.resize === undefined ? {} : { resize: parsed.resize }),
          ...(exrCompression === undefined ? {} : { exrCompression }),
          ...(exrBitDepth === undefined ? {} : { exrBitDepth }),
          cache: parsed.cache !== false,
          ...(vfxPlugins === undefined ? {} : { vfxPlugins }),
          ...(parsed.gpu === true ? { gpu: true } : {}),
        });
        return {
          ok: true,
          revision: stored.revision,
          data: {
            out: rendered.outPath,
            duration: rendered.duration,
            frames: rendered.frames,
            ...(rendered.cached === true ? { cached: true } : {}),
          },
        };
      });
    },
  };
}

const STILL = z
  .object({
    project: PROJECT,
    at: z
      .number()
      .finite()
      .nonnegative()
      .describe('Seconds from the start of the film; 0 is the first frame. Past the end uses the last frame.'),
    width: z
      .number()
      .int()
      .min(160)
      .max(3840)
      .optional()
      .describe('Still width in pixels, 160..3840. Defaults to the project canvas width; height keeps the aspect.'),
    out: z
      .string()
      .min(1)
      .max(300)
      .optional()
      .describe('Where to write the png, project-relative and inside the project directory. Defaults to out/still-<at>s.png.'),
    cache: z
      .boolean()
      .optional()
      .describe('Reuse and fill the still cache under .xuemint/cache/stills/ (default true): an unchanged film at the same time returns the cached PNG. Pass false to force a fresh still.'),
    pathtrace: z.boolean().optional().describe('Render the 3D scene with the CPU path tracer (soft shadows, intersecting layers, indirect light) instead of the raster graph.'),
    samples: z.number().int().min(1).max(64).optional().describe('Path-tracing samples per pixel when pathtrace is on (defaults to the camera pathSamples, 8).'),
  })
  .strict();

function vfxListTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'vfx_list',
    title: 'vfx.list',
    description:
      'List the visual-effect registry: built-in VFX effects (`builtin`: id, display name, category, description, tags, the shared strength parameter and EffectCraft mapping), their categories (`categories`), the EffectCraft reference catalogue coverage (`coverage`: 308 effects in 21 categories, how many Xuemint covers and how many are missing), the prioritised missing-effect roadmap (`roadmap`), the EffectCraft layer styles (`layerStyles`) and blend modes (`blendModes`), the full list of missing EffectCraft effects (`missing`), and the visual-effect plug-in contributions of the installed, enabled plugins (`vfx`, A45: key plugin/effect, title, category, kind ffmpeg fragment or sandboxed JS pixel kernel, parameters with defaults and ranges). Apply a built-in effect with clip_update effects [{id, strength 0..2}] or a plug-in effect with pluginEffects [{plugin, effect, strength 0..2, params}]; the renderer refuses a missing plugin or invalid parameters with INVALID_ARGS.',
    inputSchema: z.object({}).strict(),
    annotations: { title: 'vfx.list', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async () => {
      const vfx = deps.pluginHost === undefined ? [] : await deps.pluginHost.vfx();
      return {
        ok: true,
        revision: 0,
        data: {
          vfx: vfx.map((contribution) => ({
            key: vfxKey(contribution.pluginId, contribution.id),
            plugin: contribution.pluginId,
            pluginName: contribution.pluginName,
            pluginVersion: contribution.pluginVersion,
            id: contribution.id,
            title: contribution.title,
            description: contribution.description,
            category: contribution.category,
            kind: contribution.kind,
            params: contribution.params,
          })),
          builtin: VFX_REGISTRY,
          categories: VFX_CATEGORIES,
          coverage: effectcraftCoverage(),
          roadmap: EFFECTCRAFT_ROADMAP,
          layerStyles: EFFECTCRAFT_LAYER_STYLES,
          blendModes: EFFECTCRAFT_BLEND_MODES,
          missing: missingEffectCraftEffects(),
        },
      };
    },
  };
}

/** The same containment rule as motion staging: a caller cannot aim the output outside the project. */
function insideProject(root: string, given: string, label: string): string {
  const target = resolve(root, given);
  if (target !== root && !target.startsWith(root + sep)) {
    throw new XuemintError('INVALID_ARGS', `${label} "${given}" must stay inside the project directory.`, { [label]: given });
  }
  return target;
}

function projectRelative(root: string, target: string): string {
  return relative(root, target).split(sep).join('/');
}

async function locateProjectMedia(path: string, docDir: string, root: string): Promise<string | null> {
  if (path === '') return null;
  const candidates = isAbsolute(path) ? [path] : [resolve(docDir, path), resolve(root, path)];
  for (const candidate of candidates) {
    try {
      const info = await stat(candidate);
      if (!info.isFile()) continue;
      const target = resolve(candidate);
      if (target === root || target.startsWith(root + sep)) return target;
      return null;
    } catch {
      continue;
    }
  }
  return null;
}

type StillRequest = {
  project: string;
  at: number;
  width?: number;
  out?: string;
  cache?: boolean;
  pathtrace?: boolean;
  samples?: number;
};

async function renderStillResult(deps: ToolDeps, parsed: StillRequest): Promise<ToolResult> {
  return withStore(deps, parsed.project, async (store) => {
        const root = resolve(store.dir);
        const project = store.read();
        const requested = parsed.out ?? `out/still-${Number(parsed.at.toFixed(2))}s.png`;
        const outPath = insideProject(root, requested, 'out');
        if (!outPath.toLowerCase().endsWith('.png')) {
          throw new XuemintError('INVALID_ARGS', `The still out "${requested}" must end with .png.`, { out: requested });
        }
        const vfxPlugins = deps.pluginHost === undefined ? undefined : vfxRegistry(await deps.pluginHost.vfx());
        const still = await exportStill(project, {
          projectDir: store.dir,
          outPath,
          at: parsed.at,
          ...(parsed.width === undefined ? {} : { width: parsed.width }),
          cache: parsed.cache !== false,
          ...(vfxPlugins === undefined ? {} : { vfxPlugins }),
          ...(parsed.pathtrace === true ? { pathtrace: true } : {}),
          ...(parsed.samples === undefined ? {} : { samples: parsed.samples }),
        });
        const data = await readFile(outPath);
        if (
          data.length < 24 ||
          data.readUInt32BE(0) !== 0x89504e47 ||
          data.readUInt32BE(4) !== 0x0d0a1a0a ||
          data.toString('ascii', 12, 16) !== 'IHDR'
        ) {
          throw new XuemintError('RENDER_FAILED', 'The still was written but is not a PNG file.', { out: outPath });
        }
        const film = filmLength(project, project.fps);
        const frame = Math.min(Math.max(0, film.frames - 1), Math.max(0, Math.ceil(parsed.at * project.fps - 1e-6)));
        return {
          ok: true,
          revision: project.revision,
          data: {
            out: outPath,
            file: projectRelative(root, outPath),
            at: parsed.at,
            time: Number((frame / project.fps).toFixed(3)),
            width: data.readUInt32BE(16),
            height: data.readUInt32BE(20),
            bytes: data.length,
            ...(still.cached === true ? { cached: true } : {}),
          },
        };
      });
}

function stillTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'project_still',
    title: 'project.still',
    description:
      'Render one frame of the timeline to a PNG without rendering the film — the fast way to check text fit, contrast, a grade, a transition or an effect at a moment. `at` is seconds from the film start (0 = first frame; past the end uses the last frame). `width` resizes the still (160..3840 px; defaults to the canvas width). `out` is a project-relative .png path that must stay inside the project directory (defaults to out/still-<at>s.png). Returns the written path, frame time and actual pixel size. Use film_inspect on a rendered mp4 to check motion or sound.',
    inputSchema: STILL,
    annotations: { title: 'project.still', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (args) => renderStillResult(deps, STILL.parse(args)),
  };
}

const BEATS = z
  .object({
    project: PROJECT,
    asset: z
      .string()
      .min(1)
      .max(120)
      .optional()
      .describe('An audio or video asset id from the project (`ast_...`). Give either `asset` or `file`.'),
    file: z
      .string()
      .min(1)
      .max(300)
      .optional()
      .describe('A project-relative audio/video file (for example assets/track.m4a) that must stay inside the project directory. Give either `asset` or `file`.'),
    start: z.number().finite().nonnegative().optional().describe('Window start in seconds on the source clock. Defaults to 0.'),
    end: z.number().finite().positive().optional().describe('Window end in seconds on the source clock. Defaults to the end of the audio.'),
    store: z
      .boolean()
      .optional()
      .describe('Also save the analysis (beats, onsets and a normalised energy envelope) on the project so audio-driven links can read it; needs `asset`. The revision moves forward when stored.'),
  })
  .strict();

function beatsTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'audio_beats',
    title: 'audio.beats',
    description:
      'Detect the tempo, beat grid and onsets of an audio asset or a project file, so cuts, captions, flashes and zooms can snap to the beat instead of guessed times. Pass `asset` (an asset id) or `file` (project-relative, inside the project directory). `start`/`end` limit the analysis to a source-clock window; times come back on the source clock so a clip placed at `in` snaps by adding `in`. Times are rounded to milliseconds. Read-only unless `store: true` (needs `asset`): then it also saves the analysis and a normalised energy envelope on the project for audio-driven links (source kind "audio") and the revision moves forward.',
    inputSchema: BEATS,
    annotations: { title: 'audio.beats', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      const parsed = BEATS.parse(args);
      return withStore(deps, parsed.project, async (store) => {
        if ((parsed.asset === undefined) === (parsed.file === undefined)) {
          throw new XuemintError('INVALID_ARGS', 'Give exactly one of `asset` or `file` to analyse.', {});
        }
        const root = resolve(store.dir);
        const project = store.read();
        let target: string;
        if (parsed.asset !== undefined) {
          const asset = project.assets.find((entry) => entry.id === parsed.asset);
          if (asset === undefined) {
            throw new XuemintError('ASSET_NOT_FOUND', `No asset is registered as ${parsed.asset}.`, { asset: parsed.asset });
          }
          target = insideProject(root, asset.path, 'asset');
        } else {
          target = insideProject(root, parsed.file as string, 'file');
        }
        if (parsed.store === true && parsed.asset === undefined) {
          throw new XuemintError('INVALID_ARGS', 'store: true needs `asset` (the analysis is saved per asset).', {});
        }
        const report = await detectBeats({
          file: target,
          ...(parsed.start === undefined ? {} : { start: parsed.start }),
          ...(parsed.end === undefined ? {} : { end: parsed.end }),
          ...(parsed.store === true ? { energy: true } : {}),
        });
        const base = {
          source: projectRelative(root, target),
          asset: parsed.asset ?? null,
          start: report.start,
          end: report.end,
          duration: report.duration,
          bpm: report.bpm,
          beatInterval: report.beatInterval,
          beats: report.beats,
          onsets: report.onsets,
        };
        if (parsed.store !== true) {
          return { ok: true, revision: project.revision, data: base };
        }
        const outcome = await store.apply({
          ops: [
            {
              op: 'audio.analyze',
              args: {
                assetId: parsed.asset,
                bpm: report.bpm,
                beatInterval: report.beatInterval,
                beats: report.beats,
                onsets: report.onsets,
                energy: report.energy ?? null,
              },
            },
          ],
          author: deps.author ?? DEFAULT_AUTHOR,
        });
        return {
          ok: true,
          revision: outcome.project.revision,
          data: {
            ...base,
            stored: true,
            energy: report.energy === undefined ? null : { start: report.energy.start, hop: report.energy.hop, samples: report.energy.values.length },
            project: outcome.project,
            timeline: timelineOf(outcome.project),
          },
        };
      });
    },
  };
}

const EXPRESSION = z
  .object({
    project: PROJECT,
    expression: z
      .string()
      .min(1)
      .max(8000)
      .describe('A JavaScript expression, for example `time * 2`, `wiggle(2, 0.05)`, `[1, 2] + 10` or `thisComp.layer("clp_1").x + 0.1`.'),
    time: z.number().finite().default(0).describe('Film time in seconds the expression evaluates at.'),
    value: z
      .union([z.number().finite(), z.array(z.number().finite()).min(1).max(4)])
      .optional()
      .describe('The property value the expression sees as `value` (defaults to the clip property when `clipId`/`property` are given).'),
    clipId: z.string().min(1).max(120).optional().describe('Clip exposed as `thisLayer` and used for the default `value`.'),
    property: z.string().min(1).max(40).optional().describe('Property name exposed as `thisProperty` and used for the default `value`.'),
    seed: z.number().int().min(0).max(9999).optional().describe('Seed for wiggle/noise/random (default 1).'),
  })
  .strict();

function expressionTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'expression_eval',
    title: 'expression.eval',
    description:
      'Evaluate a JavaScript expression against the project at a film time. Operators are array-aware (`[1, 2] + 10`), the last statement is the result, and the sandbox exposes `time`, `value`, `frameRate`, `thisComp` (with `layer(nameOrIndex)`), `thisLayer` (transform, width/height, `sourceRectAtTime`, `toComp`/`fromComp`, `text`, `effect`), `thisProperty`, property methods (`valueAtTime`, `velocityAtTime`, `speedAtTime`, `key`, `nearestKey`, `wiggle`, `temporalWiggle`, `smooth`, `loopOut`/`loopIn`, `loopOutDuration`/`loopInDuration`), interpolation (`linear`, `ease`, `easeIn`, `easeOut`, `bezier`), vector maths (`add`, `sub`, `mul`, `div`, `clamp`, `dot`, `cross`, `length`, `normalize`, `lookAt`), `seedRandom`, `random`, `gaussRandom`, `noise`, time helpers (`timeToFrames`, `framesToTime`, `timeToTimecode`, `timeToFeetAndFrames`, `timeToCurrentFormat`, `posterizeTime`), colour helpers (`rgbToHsl`, `hslToRgb`, `hexToRgb`) and `Math`. Read-only; returns the number or vector the expression produces.',
    inputSchema: EXPRESSION,
    annotations: { title: 'expression.eval', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      const parsed = EXPRESSION.parse(args);
      return withStore(deps, parsed.project, async (store) => {
        const project = store.read();
        const result = evaluateProjectExpression(project, parsed.expression, {
          time: parsed.time,
          ...(parsed.value === undefined ? {} : { value: parsed.value }),
          ...(parsed.clipId === undefined ? {} : { clipId: parsed.clipId }),
          ...(parsed.property === undefined ? {} : { property: parsed.property }),
          ...(parsed.seed === undefined ? {} : { seed: parsed.seed }),
        });
        return { ok: true, revision: project.revision, data: { expression: parsed.expression, time: parsed.time, result } };
      });
    },
  };
}

const SCRIPT = z
  .object({
    project: PROJECT,
    code: z
      .string()
      .min(1)
      .max(200000)
      .describe('A script body. It sees `app.project` (layers, comps, properties); `layer.property("x").setValue(0.5)` records a clip.update operation. Return a JSON value to report it.'),
    apply: z
      .boolean()
      .default(true)
      .describe('Apply the recorded clip.update operations through the store (default true); false only returns them.'),
  })
  .strict();

async function runScriptResult(deps: ToolDeps, parsed: { project: string; code: string; apply: boolean }): Promise<ToolResult> {
  return withStore(deps, parsed.project, async (store) => {
    const project = store.read();
    const outcome = runScript(parsed.code, project);
    if (!parsed.apply || outcome.ops.length === 0) {
      return {
        ok: true,
        revision: project.revision,
        data: { result: outcome.result, ops: outcome.ops, messages: outcome.messages, applied: false },
      };
    }
    const applied = await store.apply({ ops: outcome.ops, author: deps.author ?? DEFAULT_AUTHOR });
    return {
      ok: true,
      revision: applied.project.revision,
      data: {
        result: outcome.result,
        ops: outcome.ops,
        messages: outcome.messages,
        applied: true,
        project: applied.project,
        timeline: timelineOf(applied.project),
      },
    };
  });
}

const SCRIPT_DESCRIPTION =
  'Run a script against the project. The sandbox exposes `app.project` (name, width, height, fps, duration, layers, comps, activeComp, layer(nameOrIndex)), layer objects (`name`, `index`, `start`, `duration`, `inPoint`, `outPoint`, `property(name)` with `value`/`setValue(v)`, `setProperty(name, v)`), `alert`/`write` for messages and `app.version`. Property names: position ([x, y]), x, y, scale, rotation, opacity, volume, start, duration, inPoint/in. Every setValue becomes a `clip.update` operation applied through the store when `apply` is true.';

function scriptTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'script_run',
    title: 'script.run',
    description: SCRIPT_DESCRIPTION,
    inputSchema: SCRIPT,
    annotations: { title: 'script.run', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: async (args) => runScriptResult(deps, SCRIPT.parse(args)),
  };
}

const LIST_COMMANDS = z
  .object({
    filter: z.string().max(200).optional().describe('Only commands whose id, label or description contain this text (case-insensitive).'),
    readOnly: z.boolean().optional().describe('Only list read-only commands.'),
  })
  .strict();

function listCommandsTool(): ToolDefinition {
  return {
    name: 'list_commands',
    title: 'list.commands',
    description:
      'List the stable control command catalog: id, label, description, ops, params, readOnly and destructive. The catalog now includes EffectCraft-style ids `layer.newSolid`, `prop.set` and `keys.easyEase` alongside project/track/clip/text/shape/audio/preset/registry commands. Narrow with `filter` (words over id, label and description) or `readOnly`; inspect one with describe_command and run it with execute_command.',
    inputSchema: LIST_COMMANDS,
    annotations: { title: 'list.commands', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      const parsed = LIST_COMMANDS.parse(args);
      const commands = listControlCommands({
        ...(parsed.filter === undefined || parsed.filter === '' ? {} : { q: parsed.filter }),
        ...(parsed.readOnly === undefined ? {} : { readOnly: parsed.readOnly }),
      });
      return { ok: true, revision: 0, data: { count: commands.length, commands } };
    },
  };
}

const DESCRIBE_COMMAND = z
  .object({
    command: z.string().min(1).max(80).describe('Control command id, e.g. clip.add, layer.newSolid, prop.set or keys.easyEase.'),
  })
  .strict();

function describeCommandTool(): ToolDefinition {
  return {
    name: 'describe_command',
    title: 'describe.command',
    description: 'Describe one control command in full: id, label, description, ops, params and a JSON Schema of its parameters (properties, required, additionalProperties).',
    inputSchema: DESCRIBE_COMMAND,
    annotations: { title: 'describe.command', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      try {
        const parsed = DESCRIBE_COMMAND.parse(args);
        const described = describeControlCommand(parsed.command);
        if (described === undefined) {
          throw new XuemintError('INVALID_ARGS', `No control command "${parsed.command}". List them with list_commands.`, { id: parsed.command });
        }
        return { ok: true, revision: 0, data: described };
      } catch (error) {
        return failure(error);
      }
    },
  };
}

const EXECUTE_COMMAND = z
  .object({
    project: PROJECT,
    command: z.string().min(1).max(80).describe('Control command id, e.g. layer.newSolid, prop.set, keys.easyEase, clip.add or project.state.'),
    params: z.record(z.string(), z.unknown()).optional().describe('Command parameters matching the schema describe_command returns.'),
  })
  .strict();

function executeCommandTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'execute_command',
    title: 'execute.command',
    description:
      'Run one control command against a project as one undoable batch. Examples: layer.newSolid {color:"#3366ff", at:0, duration:3} returns {layer:id}; prop.set {clipId, property:"position", value:[0.5, 0.5]}; keys.easyEase {clipId, property:"x"}; clip.add {trackId, start, duration}; project.state returns the timeline. Read the result or the timeline from the reply; list_commands and describe_command show ids and parameter schemas.',
    inputSchema: EXECUTE_COMMAND,
    annotations: { title: 'execute.command', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: async (args) => {
      try {
        const parsed = EXECUTE_COMMAND.parse(args);
        return await withStore(deps, parsed.project, async (store) => {
          const outcome = await runControlCommand(store, parsed.command, parsed.params ?? {}, deps.author ?? DEFAULT_AUTHOR);
          return {
            ok: true,
            revision: outcome.project.revision,
            data: { ...changed(outcome.project), command: outcome.command, result: outcome.result, ops: outcome.ops },
          };
        });
      } catch (error) {
        return failure(error);
      }
    },
  };
}

const RUN_SCRIPT = SCRIPT;

function runScriptAliasTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'run_script',
    title: 'run.script',
    description: `${SCRIPT_DESCRIPTION} EffectCraft tool name for script_run.`,
    inputSchema: RUN_SCRIPT,
    annotations: { title: 'run.script', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: async (args) => {
      try {
        return await runScriptResult(deps, RUN_SCRIPT.parse(args));
      } catch (error) {
        return failure(error);
      }
    },
  };
}

const GET_STATE = z.object({ project: PROJECT }).strict();

function getStateTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'get_state',
    title: 'get.state',
    description: 'Where things stand: the project timeline state (revision, duration, every track with its clips) plus what this build offers (`app`: name, command count). Cheap; call it to re-orient after edits. The Studio control channel get_state also reports the version.',
    inputSchema: GET_STATE,
    annotations: { title: 'get.state', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      try {
        const parsed = GET_STATE.parse(args);
        return await withStore(deps, parsed.project, async (store) => {
          const outcome = await runControlCommand(store, 'project.state', {}, deps.author ?? DEFAULT_AUTHOR);
          return {
            ok: true,
            revision: outcome.project.revision,
            data: { state: outcome.result, app: { name: 'xuemint-studio', commands: listControlCommands().length } },
          };
        });
      } catch (error) {
        return failure(error);
      }
    },
  };
}

const RENDER_FRAME = z
  .object({
    project: PROJECT,
    at: z.number().finite().nonnegative().default(0).describe('Seconds from the start of the film (default 0; past the end uses the last frame).'),
    width: z.number().int().min(160).max(3840).optional().describe('Frame width in pixels, 160..3840 (defaults to the canvas width).'),
    out: z.string().min(1).max(300).optional().describe('Project-relative .png path inside the project directory (defaults to out/still-<at>s.png).'),
  })
  .strict();

function renderFrameTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'render_frame',
    title: 'render.frame',
    description: 'Render one frame of the timeline to a PNG at `at` seconds (default 0), resized to `width` (160..3840 px) and written to the project-relative `out` path (default out/still-<at>s.png). The EffectCraft tool name for project_still; returns the written path, frame time and actual pixel size.',
    inputSchema: RENDER_FRAME,
    annotations: { title: 'render.frame', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      try {
        const parsed = RENDER_FRAME.parse(args);
        return await renderStillResult(deps, { ...parsed, cache: true });
      } catch (error) {
        return failure(error);
      }
    },
  };
}

const SCREENSHOT = z
  .object({
    project: PROJECT,
    url: z.string().min(1).max(500).describe('http/https page URL to open, for example the Studio URL printed at launch or a share page.'),
    out: z.string().min(1).max(300).optional().describe('Project-relative .png path inside the project directory (defaults to out/screenshot-<timestamp>.png).'),
    width: z.number().int().min(320).max(3840).optional().describe('Viewport width in pixels (default 1440).'),
    height: z.number().int().min(240).max(2160).optional().describe('Viewport height in pixels (default 900).'),
    waitMs: z.number().int().min(0).max(10000).optional().describe('Milliseconds to wait after the page loads before capturing (default 500).'),
  })
  .strict();

function screenshotTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'screenshot',
    title: 'screenshot',
    description: 'Capture a page screenshot with headless Chrome/Edge over the DevTools protocol (the Studio UI, a share page or any http/https URL) and write a PNG inside the project directory. `url` is the page to open, `out` defaults to out/screenshot-<timestamp>.png, `width`/`height` set the viewport (default 1440x900) and `waitMs` waits after load before capturing. Returns the written path and actual pixel size.',
    inputSchema: SCREENSHOT,
    annotations: { title: 'screenshot', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    run: async (args) => {
      try {
        const parsed = SCREENSHOT.parse(args);
        if (!/^https?:\/\//i.test(parsed.url)) {
          throw new XuemintError('INVALID_ARGS', 'screenshot url must be an http:// or https:// URL.', { url: parsed.url });
        }
        return await withStore(deps, parsed.project, async (store) => {
        const root = resolve(store.dir);
        const project = store.read();
        const requested = parsed.out ?? `out/screenshot-${Date.now()}.png`;
        const outPath = insideProject(root, requested, 'out');
        if (!outPath.toLowerCase().endsWith('.png')) {
          throw new XuemintError('INVALID_ARGS', `The screenshot out "${requested}" must end with .png.`, { out: requested });
        }
        await capturePageScreenshot({
          url: parsed.url,
          outPath,
          width: parsed.width ?? 1440,
          height: parsed.height ?? 900,
          waitMs: parsed.waitMs ?? 500,
        });
        const data = await readFile(outPath);
        if (data.length < 24 || data.readUInt32BE(0) !== 0x89504e47 || data.readUInt32BE(4) !== 0x0d0a1a0a) {
          throw new XuemintError('RENDER_FAILED', 'The screenshot was written but is not a PNG file.', { out: outPath });
        }
        return {
          ok: true,
          revision: project.revision,
          data: {
            out: outPath,
            file: projectRelative(root, outPath),
            width: data.readUInt32BE(16),
            height: data.readUInt32BE(20),
            bytes: data.length,
          },
        };
        });
      } catch (error) {
        return failure(error);
      }
    },
  };
}

const TIMELINE_IMPORT_ACTIONS: Record<string, TimelineImportFormat> = {
  'fcpxml-import': 'fcpxml',
  'otio-import': 'otio',
  'edl-import': 'edl',
  'aaf-import': 'aaf',
  'omf-import': 'omf',
};

const INTEROP = z
  .object({
    project: PROJECT,
    action: z
      .enum([
        'lottie',
        'lottie-export',
        'svg',
        'psd',
        'pdf',
        'ai',
        'eps',
        'aep',
        'figma',
        'fcpxml',
        'otio',
        'edl',
        'aaf',
        'omf',
        'fcpxml-import',
        'otio-import',
        'edl-import',
        'aaf-import',
        'omf-import',
        'blender',
      ])
      .describe(
        'lottie/svg/psd/pdf/ai/eps/aep/figma import a file as editable shape, text and image layers; fcpxml-import/otio-import/edl-import/aaf-import/omf-import import a timeline as tracks and clips, importing referenced media into the project; lottie-export exports the timeline as Lottie JSON or a dotLottie archive; fcpxml/otio/edl/aaf/omf export the timeline; blender exports a Blender camera script.',
      ),
    file: z.string().min(1).max(300).optional().describe('Project-relative input file for lottie/svg/psd/pdf/ai/eps/aep/figma and the timeline imports (for example assets/logo.svg, animations/intro.lottie or exports/timeline.fcpxml).'),
    ref: z.string().min(1).max(500).optional().describe('Figma file URL or key for figma import instead of a local JSON file.'),
    token: z.string().min(1).max(300).optional().describe('Figma access token for figma import (defaults to the FIGMA_TOKEN environment variable).'),
    page: z.number().int().min(0).max(500).optional().describe('Zero-based page index for pdf/ai/eps import (default 0).'),
    comp: z.string().min(1).max(200).optional().describe('Composition name for aep import (defaults to the first composition).'),
    name: z.string().min(1).max(120).optional().describe('Camera object name for blender export, or document name for lottie-export.'),
    lights: z.boolean().optional().describe('Include project lights in the blender export.'),
    at: z.number().finite().nonnegative().default(0).describe('Timeline start for imported layers and timeline clips (default 0).'),
    fps: z.number().finite().positive().max(240).optional().describe('Frame rate for edl-import timecode conversion and as the AAF/OMF fallback rate (defaults to the project fps).'),
    duration: z.number().finite().positive().optional().describe('Clip duration for imported layers (defaults to the Lottie length or 3 s).'),
    track: z.string().min(1).max(120).optional().describe('Video track id for imported shape layers (defaults to the first free video track).'),
    out: z.string().min(1).max(300).optional().describe('Project-relative output file for lottie-export/fcpxml/otio/edl/aaf/omf/blender; a .lottie name writes a dotLottie archive, other names write Lottie JSON. Omit to return the text or base64.'),
  })
  .strict();

function interopTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'interop',
    title: 'interop',
    description:
      'Interchange with other editors: `lottie` imports a Lottie JSON or dotLottie (`.lottie`) animation (shape layers with gradients, trim paths and path keyframes, solids, text with font family and alignment) as editable shape and text clips; `lottie-export` exports the timeline as a Lottie 5.12 document or dotLottie archive (shape layers, text layers with fonts, embedded still images, null objects with parenting, transforms and keyframes; unsupported features are listed in `warnings`); `svg` imports rect, circle, ellipse, polygon, polyline and path elements as a shape clip; `psd` imports Photoshop pixel, solid and text layers; `pdf`, `ai` and `eps` import vector shapes, text and images; `aep` imports text and shape layers from a composition; `figma` imports Figma frames, shapes and text from a local JSON export or the Figma API (`ref` + `token`); `fcpxml`, `otio` and `edl` export the root timeline as FCPXML 1.9, OpenTimelineIO JSON or CMX3600 EDL; `aaf` and `omf` export AAF Edit Protocol or OMF 2.0 audio/video interchange files; `blender` exports a Blender Python camera animation script. Exports are returned as text (or base64 for aaf/omf) or written to `out`.',
    inputSchema: INTEROP,
    annotations: { title: 'interop', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: async (args) => {
      const parsed = INTEROP.parse(args);
      return withStore(deps, parsed.project, async (store) => {
        const project = store.read();
        const root = resolve(store.dir);
        const author = deps.author ?? DEFAULT_AUTHOR;
        if (parsed.action === 'lottie' || parsed.action === 'svg') {
          if (parsed.file === undefined) throw new XuemintError('INVALID_ARGS', `interop ${parsed.action} needs \`file\`.`, {});
          const target = insideProject(root, parsed.file, 'file');
          if (parsed.action === 'lottie') {
            const bytes = await readFile(target);
            let data: unknown;
            try {
              data = parseLottieBytes(new Uint8Array(bytes));
            } catch (error) {
              const message = error instanceof Error ? error.message : '';
              throw new XuemintError('INVALID_ARGS', message.startsWith('dotLottie') ? message : 'The Lottie file is not valid JSON.', {});
            }
            const imported = importLottie(data);
            const duration = parsed.duration ?? Math.max(0.1, imported.duration);
            const ops: Array<{ op: string; args: unknown }> = [];
            let shapeClipId: string | null = null;
            if (imported.shapes.length > 0) {
              const placement = shapePlacementOps(project, parsed.at, duration, imported.shapes[0]!.kind, parsed.track);
              ops.push(...placement.ops);
              ops.push({ op: 'clip.setShape', args: { clipId: placement.clipId, shape: { shapes: imported.shapes } } });
              shapeClipId = placement.clipId;
            }
            const textClipIds: string[] = [];
            for (const draft of imported.texts.slice(0, 8)) {
              const placement = titlePlacementOps(project, parsed.at, duration);
              ops.push(...placement.ops);
              ops.push({
                op: 'clip.setText',
                args: {
                  clipId: placement.clipId,
                  value: draft.value,
                  fontSize: draft.fontSize,
                  color: draft.color,
                  x: draft.x,
                  y: draft.y,
                  ...(draft.fontFamily === undefined ? {} : { fontFamily: draft.fontFamily }),
                  ...(draft.align === undefined ? {} : { align: draft.align }),
                },
              });
              textClipIds.push(placement.clipId);
            }
            if (ops.length === 0) {
              throw new XuemintError('INVALID_ARGS', 'The Lottie file has no shape or text layers to import.', { skipped: imported.skipped });
            }
            const applied = await store.apply({ ops, author });
            return {
              ok: true,
              revision: applied.project.revision,
              data: {
                width: imported.width,
                height: imported.height,
                fps: imported.fps,
                duration,
                shapes: imported.shapes.length,
                texts: imported.texts.length,
                skipped: imported.skipped,
                shapeClipId,
                textClipIds,
                project: applied.project,
                timeline: timelineOf(applied.project),
              },
            };
          }
          const text = await readFile(target, 'utf8');
          const imported = importSvg(text);
          if (imported.shapes.length === 0) {
            throw new XuemintError('INVALID_ARGS', 'The SVG file has no rect, circle, ellipse, polygon, polyline or path shapes to import.', {});
          }
          const duration = parsed.duration ?? 3;
          const placement = shapePlacementOps(project, parsed.at, duration, imported.shapes[0]!.kind, parsed.track);
          const applied = await store.apply({
            ops: [...placement.ops, { op: 'clip.setShape', args: { clipId: placement.clipId, shape: { shapes: imported.shapes } } }],
            author,
          });
          return {
            ok: true,
            revision: applied.project.revision,
            data: {
              width: imported.width,
              height: imported.height,
              viewBox: imported.viewBox,
              shapes: imported.shapes.length,
              clipId: placement.clipId,
              project: applied.project,
              timeline: timelineOf(applied.project),
            },
          };
        }
        if (parsed.action === 'psd' || parsed.action === 'pdf' || parsed.action === 'ai' || parsed.action === 'eps' || parsed.action === 'aep' || parsed.action === 'figma') {
          const duration = parsed.duration ?? 3;
          const ops: ImportOp[] = [];
          const textClipIds: string[] = [];
          const shapeClipIds: string[] = [];
          const imageClipIds: string[] = [];
          const workDir = await mkdtemp(join(tmpdir(), 'xuemint-interop-'));
          let report: Record<string, unknown>;
          try {
            const pendingImages: Array<{ assetId: string; name: string }> = [];
            const importImage = async (name: string, bytes: Uint8Array, extension: string): Promise<void> => {
              const file = join(workDir, `image-${pendingImages.length}.${extension}`);
              await writeFile(file, bytes);
              const asset = await store.importAsset(file, author);
              pendingImages.push({ assetId: asset.id, name });
            };
            if (parsed.action === 'psd') {
              if (parsed.file === undefined) throw new XuemintError('INVALID_ARGS', 'interop psd needs `file`.', {});
              const bytes = await readFile(insideProject(root, parsed.file, 'file'));
              const imported = importPsd(new Uint8Array(bytes));
              for (const layer of imported.layers) {
                if (layer.kind === 'text' && layer.text !== undefined) {
                  const placed = textClipOps(
                    {
                      value: layer.text.value,
                      fontSize: layer.text.fontSize ?? 48,
                      color: layer.text.color ?? '#FFFFFF',
                      x: anchor01(layer.x + layer.width / 2),
                      y: anchor01(layer.y + layer.height / 2),
                    },
                    { at: parsed.at, duration, name: layer.name },
                  );
                  ops.push(...placed.ops);
                  textClipIds.push(placed.clipId);
                } else if (layer.kind === 'solid' && layer.solidColor !== undefined) {
                  const placed = shapeClipOps([solidRectShape(layer.solidColor, layer.x, layer.y, layer.width, layer.height)], { at: parsed.at, duration, name: layer.name });
                  ops.push(...placed.ops);
                  shapeClipIds.push(placed.clipId);
                } else if (layer.kind === 'pixel' && layer.pixels !== undefined) {
                  await importImage(layer.name, encodePng(layer.pixels.width, layer.pixels.height, layer.pixels.rgba), 'png');
                }
              }
              report = { width: imported.width, height: imported.height, depth: imported.depth, mode: imported.mode, layers: imported.layers.length, skipped: imported.skipped };
            } else if (parsed.action === 'pdf' || parsed.action === 'ai' || parsed.action === 'eps') {
              if (parsed.file === undefined) throw new XuemintError('INVALID_ARGS', `interop ${parsed.action} needs \`file\`.`, {});
              const bytes = await readFile(insideProject(root, parsed.file, 'file'));
              const imported = importVector(new Uint8Array(bytes), parsed.page === undefined ? {} : { page: parsed.page });
              const texts: ImportTextDraft[] = imported.texts.map((t) => ({ value: t.value, fontSize: t.fontSize, color: t.color, x: anchor01(t.x), y: anchor01(t.y) }));
              const plan = vectorImportOps(project, { shapes: imported.shapes, texts }, { at: parsed.at, duration, track: parsed.track });
              ops.push(...plan.ops);
              if (plan.shapeClipId !== null) shapeClipIds.push(plan.shapeClipId);
              textClipIds.push(...plan.textClipIds);
              for (const image of imported.images.slice(0, 8)) {
                if (image.format === 'jpeg' && image.jpeg !== undefined) await importImage(image.name, image.jpeg, 'jpg');
                else if (image.rgba !== undefined) await importImage(image.name, encodePng(image.pixelWidth, image.pixelHeight, image.rgba), 'png');
              }
              report = { width: imported.width, height: imported.height, pages: imported.pages, shapes: imported.shapes.length, texts: imported.texts.length, images: imported.images.length, skipped: imported.skipped };
            } else if (parsed.action === 'aep') {
              if (parsed.file === undefined) throw new XuemintError('INVALID_ARGS', 'interop aep needs `file`.', {});
              const bytes = await readFile(insideProject(root, parsed.file, 'file'));
              const imported = importAep(new Uint8Array(bytes));
              const comp = parsed.comp === undefined ? imported.compositions[0] : imported.compositions.find((c) => c.name === parsed.comp);
              if (comp === undefined) {
                throw new XuemintError('INVALID_ARGS', parsed.comp === undefined ? 'The AEP file has no compositions.' : `No composition named "${parsed.comp}" in the AEP file.`, {
                  compositions: imported.compositions.map((c) => c.name),
                });
              }
              const compDuration = parsed.duration ?? Math.max(0.1, Math.min(comp.duration, 30));
              for (const layer of comp.layers) {
                if (!layer.visible) continue;
                if (layer.kind === 'text' && layer.text !== undefined) {
                  const placed = textClipOps(
                    {
                      value: layer.text.value,
                      fontSize: layer.text.fontSize ?? 48,
                      color: layer.text.color ?? '#FFFFFF',
                      x: anchor01(layer.x + layer.width / 2),
                      y: anchor01(layer.y + layer.height / 2),
                    },
                    { at: parsed.at, duration: compDuration, name: layer.name },
                  );
                  ops.push(...placed.ops);
                  textClipIds.push(placed.clipId);
                } else if (layer.kind === 'shape' || layer.kind === 'solid') {
                  const placed = shapeClipOps([solidRectShape('#FFFFFF', layer.x, layer.y, layer.width, layer.height)], { at: parsed.at, duration: compDuration, name: layer.name });
                  ops.push(...placed.ops);
                  shapeClipIds.push(placed.clipId);
                }
              }
              report = {
                depth: imported.depth,
                composition: comp.name,
                width: comp.width,
                height: comp.height,
                fps: comp.fps,
                layers: comp.layers.length,
                compositions: imported.compositions.map((c) => c.name),
                footage: imported.footage.length,
              };
            } else {
              let data: unknown;
              if (parsed.file !== undefined) {
                const text = await readFile(insideProject(root, parsed.file, 'file'), 'utf8');
                try {
                  data = JSON.parse(text) as unknown;
                } catch {
                  throw new XuemintError('INVALID_ARGS', 'The Figma file is not valid JSON.', {});
                }
              } else if (parsed.ref !== undefined) {
                data = await fetchFigmaFile(parseFigmaRef(parsed.ref), parsed.token ?? process.env.FIGMA_TOKEN ?? '');
              } else {
                throw new XuemintError('INVALID_ARGS', 'interop figma needs `file` or `ref`.', {});
              }
              const imported = importFigma(data);
              const texts: ImportTextDraft[] = imported.texts.map((t) => ({ value: t.value, fontSize: t.fontSize, color: t.color, x: anchor01(t.x), y: anchor01(t.y) }));
              const plan = vectorImportOps(project, { shapes: imported.shapes, texts }, { at: parsed.at, duration, track: parsed.track });
              ops.push(...plan.ops);
              if (plan.shapeClipId !== null) shapeClipIds.push(plan.shapeClipId);
              textClipIds.push(...plan.textClipIds);
              report = { width: imported.width, height: imported.height, shapes: imported.shapes.length, texts: imported.texts.length, images: imported.images.length, skipped: imported.skipped };
            }
            for (const image of pendingImages) {
              const placed = imageClipOps(image.assetId, { at: parsed.at, duration, name: image.name });
              ops.push(...placed.ops);
              imageClipIds.push(placed.clipId);
            }
          } finally {
            await rm(workDir, { recursive: true, force: true });
          }
          if (ops.length === 0) {
            throw new XuemintError('INVALID_ARGS', `The ${parsed.action.toUpperCase()} file has no layers to import.`, { ...report });
          }
          const applied = await store.apply({ ops, author });
          return {
            ok: true,
            revision: applied.project.revision,
            data: { ...report, shapeClipIds, textClipIds, imageClipIds, project: applied.project, timeline: timelineOf(applied.project) },
          };
        }
        const timelineFormat = TIMELINE_IMPORT_ACTIONS[parsed.action];
        if (timelineFormat !== undefined) {
          if (parsed.file === undefined) throw new XuemintError('INVALID_ARGS', `interop ${parsed.action} needs \`file\`.`, {});
          const target = insideProject(root, parsed.file, 'file');
          const bytes = await readFile(target);
          const fps = parsed.fps ?? project.fps;
          let imported: ReturnType<typeof importTimeline>;
          try {
            imported = importTimeline(new Uint8Array(bytes), timelineFormat, { fps });
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            throw new XuemintError('INVALID_ARGS', message, {});
          }
          const resolved = new Map<string, string | null>();
          const resolveAsset = async (mediaPath: string): Promise<string | null> => {
            if (resolved.has(mediaPath)) return resolved.get(mediaPath) ?? null;
            const candidate = await locateProjectMedia(mediaPath, dirname(target), root);
            let id: string | null = null;
            if (candidate !== null) {
              try {
                id = (await store.importAsset(candidate, author)).id;
              } catch {
                id = null;
              }
            }
            resolved.set(mediaPath, id);
            return id;
          };
          const plan = await timelineImportOps(imported, { at: parsed.at, resolveAsset });
          const warnings = [...imported.warnings, ...plan.warnings];
          if (plan.ops.length === 0) {
            throw new XuemintError('INVALID_ARGS', `The ${timelineFormat.toUpperCase()} file has no clips with available media to import.`, {
              missing: plan.missing,
              warnings,
            });
          }
          const applied = await store.apply({ ops: plan.ops, author });
          return {
            ok: true,
            revision: applied.project.revision,
            data: {
              format: imported.format,
              name: imported.name,
              width: imported.width,
              height: imported.height,
              fps: imported.fps,
              tracks: plan.trackIds.length,
              clips: plan.clipIds.length,
              trackIds: plan.trackIds,
              clipIds: plan.clipIds,
              missing: plan.missing,
              warnings,
              project: applied.project,
              timeline: timelineOf(applied.project),
            },
          };
        }
        if (parsed.action === 'lottie-export') {
          const exported = exportLottie(project, {
            projectDir: root,
            ...(parsed.name === undefined ? {} : { name: parsed.name }),
          });
          if (parsed.out === undefined) {
            return {
              ok: true,
              revision: project.revision,
              data: { format: 'lottie', text: exported.text, layers: exported.layers, warnings: exported.warnings },
            };
          }
          const target = insideProject(root, parsed.out, 'out');
          await mkdir(dirname(target), { recursive: true });
          const dotLottie = parsed.out.toLowerCase().endsWith('.lottie');
          const payload = dotLottie ? packDotLottie(exported.json, parsed.name ?? project.name) : exported.text;
          await writeFile(target, payload);
          return {
            ok: true,
            revision: project.revision,
            data: {
              format: dotLottie ? 'dotlottie' : 'lottie',
              out: projectRelative(root, target),
              layers: exported.layers,
              warnings: exported.warnings,
              bytes: Buffer.byteLength(payload),
            },
          };
        }
        if (parsed.action === 'aaf' || parsed.action === 'omf') {
          const bytes = parsed.action === 'aaf' ? exportAaf(project) : exportOmf(project);
          if (parsed.out === undefined) {
            return { ok: true, revision: project.revision, data: { format: parsed.action, bytes: bytes.length, base64: Buffer.from(bytes).toString('base64') } };
          }
          const target = insideProject(root, parsed.out, 'out');
          await mkdir(dirname(target), { recursive: true });
          await writeFile(target, bytes);
          return { ok: true, revision: project.revision, data: { format: parsed.action, out: projectRelative(root, target), bytes: bytes.length } };
        }
        if (parsed.action === 'blender') {
          const script = exportBlenderCamera(project, {
            ...(parsed.name === undefined ? {} : { name: parsed.name }),
            ...(parsed.lights === true ? { includeLights: true } : {}),
          });
          if (parsed.out === undefined) return { ok: true, revision: project.revision, data: { format: 'blender', text: script } };
          const target = insideProject(root, parsed.out, 'out');
          await mkdir(dirname(target), { recursive: true });
          await writeFile(target, script, 'utf8');
          return { ok: true, revision: project.revision, data: { format: 'blender', out: projectRelative(root, target), bytes: Buffer.byteLength(script) } };
        }
        const text = parsed.action === 'fcpxml' ? exportFcpxml(project) : parsed.action === 'otio' ? exportOtio(project) : exportEdl(project);
        if (parsed.out === undefined) {
          return { ok: true, revision: project.revision, data: { format: parsed.action, text } };
        }
        const target = insideProject(root, parsed.out, 'out');
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, text, 'utf8');
        return { ok: true, revision: project.revision, data: { format: parsed.action, out: projectRelative(root, target), bytes: Buffer.byteLength(text) } };
      });
    },
  };
}

const LANDMARKS = z
  .object({
    project: PROJECT,
    clipId: z.string().min(1).max(120).describe('The picture clip whose frame to analyse.'),
    model: z.string().min(1).max(300).optional().describe('Project-relative ONNX face-landmark model (for example .xuemint/models/face-mesh.onnx).'),
    preset: z
      .string()
      .min(1)
      .max(300)
      .optional()
      .describe('Model preset id (`face-landmarker` or `face-mesh`) or project-relative ONNX mesh path; runs the BlazeFace detector plus face-mesh pipeline (BM8).'),
    detector: z
      .string()
      .min(1)
      .max(300)
      .optional()
      .describe('Face-detector preset id (`face-detector`) or project-relative ONNX path for the pipeline (default face-detector).'),
    detect: z.boolean().optional().describe('Run the detector + face-mesh pipeline on the model (or the default face-landmarker preset when model is omitted).'),
    refine: z.boolean().optional().describe('Re-crop from the first mesh and run it a second time (default true in the pipeline).'),
    at: z.number().finite().nonnegative().default(0).describe('Clip-local time in seconds (default 0).'),
    width: z.number().int().min(64).max(1920).optional().describe('Decode width in pixels (default 320; height follows the project aspect).'),
    inputSize: z.number().int().min(32).max(1024).optional().describe('Square model input size when the graph leaves it dynamic (default 192).'),
    crop: z
      .object({
        x: z.number().finite().min(0).max(1),
        y: z.number().finite().min(0).max(1),
        width: z.number().finite().positive().max(1),
        height: z.number().finite().positive().max(1),
      })
      .strict()
      .optional()
      .describe('Square face crop in frame fractions to feed the model; defaults to the whole frame.'),
  })
  .strict();

function landmarksTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'landmarks',
    title: 'landmarks',
    description:
      'Detect face landmarks on one frame of a picture clip with a learned ONNX model (BM8): the frame (or a square crop of it) is resized to the model input, run through the pure-TypeScript ONNX engine and returned as landmark points in crop fractions (x, y and optional z). Use the face-mesh preset model (MediaPipe Face Mesh, 468 points) or any ONNX landmark model with an N x 2/3 output. With `preset` (face-landmarker/face-mesh or a mesh path) or `detect: true`, runs the full MediaPipe Face Landmarker pipeline — BlazeFace face detection, the eye-levelled 1.5x ROI, 478-point (or 468-point) mesh and named regions (face outline, eyebrows, eyes, pupils, nose, mouth, irises) in frame pixels.',
    inputSchema: LANDMARKS,
    annotations: { title: 'landmarks', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      const parsed = LANDMARKS.parse(args);
      return withStore(deps, parsed.project, async (store) => {
        const root = resolve(store.dir);
        const project = store.read();
        const pipeline = parsed.detect === true || parsed.preset !== undefined;
        if (pipeline) {
          const meshRef =
            parsed.preset !== undefined
              ? isModelPreset(parsed.preset)
                ? parsed.preset
                : insideProject(root, parsed.preset, 'model')
              : parsed.model === undefined
                ? undefined
                : insideProject(root, parsed.model, 'model');
          const detectorRef =
            parsed.detector === undefined ? undefined : isModelPreset(parsed.detector) ? parsed.detector : insideProject(root, parsed.detector, 'detector');
          const result = await faceLandmarkerForClip(project, root, {
            clipId: parsed.clipId,
            at: parsed.at,
            ...(meshRef === undefined ? {} : { mesh: meshRef }),
            ...(detectorRef === undefined ? {} : { detector: detectorRef }),
            ...(parsed.refine === undefined ? {} : { refine: parsed.refine }),
            ...(parsed.width === undefined ? {} : { width: parsed.width }),
          });
          return { ok: true, revision: project.revision, data: result };
        }
        if (parsed.model === undefined) {
          throw new XuemintError('INVALID_ARGS', 'landmarks needs model, preset or detect.', {});
        }
        const result = await faceLandmarksForClip(project, root, {
          clipId: parsed.clipId,
          model: {
            path: insideProject(root, parsed.model, 'model'),
            ...(parsed.inputSize === undefined ? {} : { inputSize: parsed.inputSize }),
            ...(parsed.crop === undefined ? {} : { crop: parsed.crop }),
          },
          at: parsed.at,
          ...(parsed.width === undefined ? {} : { width: parsed.width }),
        });
        return { ok: true, revision: project.revision, data: result };
      });
    },
  };
}

const REVERSE_PLAN = z
  .object({
    project: PROJECT,
    file: z.string().min(1).max(300).describe('Reference video path, relative to the project directory (for example assets/reference.mp4) or absolute.'),
    fps: z.number().finite().min(1).max(60).optional().describe('Cut-detection sampling rate in fps (default 15).'),
    threshold: z.number().finite().min(1).max(255).optional().describe('Cut-detection mean grey difference threshold (default 22).'),
    colors: z.number().int().min(1).max(16).optional().describe('Number of palette colours to return (default 6).'),
    write: z.boolean().optional().describe('Write the plan as REVERSE.md in the project directory.'),
  })
  .strict();

function reversePlanTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'reverse_plan',
    title: 'reverse.plan',
    description:
      'Analyse a reference video into a rebuild plan: probe (canvas, fps, duration, frames, audio, codec, VFR/HDR flags), detected cuts, shot list, look statistics (luma, contrast, saturation, black-and-white share, warmth), dominant palette colours, audio tempo/beats/onsets and the `xuemint new` settings a rebuild should start from. Pass `write: true` to save the plan as REVERSE.md in the project directory.',
    inputSchema: REVERSE_PLAN,
    annotations: { title: 'reverse.plan', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      const parsed = REVERSE_PLAN.parse(args);
      return withStore(deps, parsed.project, async (store) => {
        const root = resolve(store.dir);
        const target = resolve(root, parsed.file);
        const plan = await reversePlan(target, {
          ...(parsed.fps === undefined ? {} : { fps: parsed.fps }),
          ...(parsed.threshold === undefined ? {} : { threshold: parsed.threshold }),
          ...(parsed.colors === undefined ? {} : { paletteColors: parsed.colors }),
        });
        const markdown = renderReverseMarkdown(plan);
        if (parsed.write === true) await writeFile(resolve(root, 'REVERSE.md'), markdown, 'utf8');
        return {
          ok: true,
          revision: store.read().revision,
          data: { ...plan, markdown, ...(parsed.write === true ? { written: 'REVERSE.md' } : {}) },
        };
      });
    },
  };
}

const STYLE_SAMPLE = z
  .object({
    project: PROJECT,
    file: z.string().min(1).max(300).describe('Reference video path, relative to the project directory (for example assets/reference.mp4) or absolute.'),
    fps: z.number().finite().min(1).max(60).optional().describe('Cut-detection sampling rate in fps (default 15).'),
    threshold: z.number().finite().min(1).max(255).optional().describe('Cut-detection mean grey difference threshold (default 22).'),
    colors: z.number().int().min(1).max(16).optional().describe('Number of palette colours to return (default 6).'),
    write: z.boolean().optional().describe('Write the style sheet as STYLE.md in the project directory.'),
  })
  .strict();

function styleSampleTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'style_sample',
    title: 'style.sample',
    description:
      'Sample the style of a reference video for a new episode: pacing (shot count, average/shortest/longest shot, cuts per minute, cut times), look statistics, dominant palette, audio tempo and how many cuts land on beats, plus suggested registry entry ids and notes. Pass `write: true` to save the style sheet as STYLE.md in the project directory.',
    inputSchema: STYLE_SAMPLE,
    annotations: { title: 'style.sample', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      const parsed = STYLE_SAMPLE.parse(args);
      return withStore(deps, parsed.project, async (store) => {
        const root = resolve(store.dir);
        const target = resolve(root, parsed.file);
        const sheet = await styleSample(target, {
          ...(parsed.fps === undefined ? {} : { fps: parsed.fps }),
          ...(parsed.threshold === undefined ? {} : { threshold: parsed.threshold }),
          ...(parsed.colors === undefined ? {} : { paletteColors: parsed.colors }),
        });
        if (parsed.write === true) await writeFile(resolve(root, 'STYLE.md'), sheet.markdown, 'utf8');
        return {
          ok: true,
          revision: store.read().revision,
          data: { ...sheet, ...(parsed.write === true ? { written: 'STYLE.md' } : {}) },
        };
      });
    },
  };
}

const CAPTIONS = z
  .object({
    project: PROJECT,
    action: z
      .enum(['import', 'transcribe'])
      .describe('import reads an SRT, WebVTT or transcript JSON file into caption clips; transcribe runs local speech-to-text on an audio or video file.'),
    file: z.string().min(1).max(300).describe('Caption file (import) or audio/video file (transcribe), relative to the project directory or absolute.'),
    at: z.number().finite().nonnegative().default(0).describe('Seconds on the timeline added to every cue time (default 0).'),
    trackId: z.string().min(1).max(120).optional().describe('Caption track to fill; defaults to the first unlocked caption track, creating one when absent.'),
    replace: z.boolean().optional().describe('Remove the track\'s existing text clips before adding the new cues.'),
    style: z.string().min(1).max(80).optional().describe('Caption preset id (caption-*) applied to the track.'),
    maxChars: z.number().int().min(8).max(200).optional().describe('Split cues longer than this many characters (default 42).'),
    maxDuration: z.number().finite().min(0.5).max(60).optional().describe('Split cues longer than this many seconds (default 4).'),
    language: z.string().min(1).max(20).optional().describe('Language code for transcribe, or auto (default).'),
    model: z.string().min(1).max(300).optional().describe('Model name for whisper/whisper-cli, or the path to a whisper.cpp ggml model for ffmpeg/whisper-cli.'),
    engine: z.enum(['auto', 'ffmpeg', 'whisper', 'whisper-cli', 'command']).optional().describe('Transcription engine (default auto: command, ffmpeg whisper with a model, whisper-cli, whisper).'),
    command: z.string().min(1).max(300).optional().describe('External transcription program for the command engine.'),
    commandArgs: z.array(z.string().max(300)).max(32).optional().describe('Arguments for the command engine; {input}, {output}, {language} and {model} are replaced.'),
    out: z.string().min(1).max(300).optional().describe('Project-relative sidecar file to write the transcript to (SRT or VTT).'),
    format: z.enum(['srt', 'vtt']).optional().describe('Sidecar format for out (defaults to the extension).'),
  })
  .strict();

function captionsTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'captions',
    title: 'captions',
    description:
      'Auto-captions: `import` reads an SRT, WebVTT or transcript JSON file (whisper segments, transcription timestamps, word timings or a cue list) and places the cues as text clips on a caption track; `transcribe` runs local speech-to-text on an audio or video file (ffmpeg whisper filter with a whisper.cpp model, whisper, whisper-cli, or an external command) and places the cues, optionally writing an SRT/VTT sidecar with `out`. Long cues split at `maxChars`/`maxDuration`; `replace` clears the track first; `style` applies a caption-* preset to the track.',
    inputSchema: CAPTIONS,
    annotations: { title: 'captions', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: async (args) => {
      const parsed = CAPTIONS.parse(args);
      return withStore(deps, parsed.project, async (store) => {
        const root = resolve(store.dir);
        const file = resolve(root, parsed.file);
        const project = store.read();
        const options = {
          at: parsed.at,
          ...(parsed.trackId === undefined ? {} : { trackId: parsed.trackId }),
          ...(parsed.replace === undefined ? {} : { replace: parsed.replace }),
          ...(parsed.style === undefined ? {} : { style: parsed.style }),
          ...(parsed.maxChars === undefined ? {} : { maxChars: parsed.maxChars }),
          ...(parsed.maxDuration === undefined ? {} : { maxDuration: parsed.maxDuration }),
        };
        if (parsed.action === 'import') {
          const text = await readFile(file, 'utf8');
          const extension = file.slice(file.lastIndexOf('.')).toLowerCase();
          const trimmed = text.trim();
          const cues =
            extension === '.json' || trimmed.startsWith('{') || trimmed.startsWith('[')
              ? parseTranscript(JSON.parse(trimmed) as unknown)
              : extension === '.vtt' || trimmed.startsWith('WEBVTT')
                ? parseVtt(trimmed)
                : parseSrt(trimmed);
          const imported = captionImportOps(project, cues, options);
          const applied = await store.apply({ ops: imported.ops, author: deps.author ?? DEFAULT_AUTHOR });
          return {
            ok: true,
            revision: applied.project.revision,
            data: {
              action: 'import',
              trackId: imported.trackId,
              cues: imported.cues.length,
              clipIds: imported.clipIds,
              project: applied.project,
              timeline: timelineOf(applied.project),
            },
          };
        }
        const transcript = await transcribe({
          file,
          ...(parsed.language === undefined ? {} : { language: parsed.language }),
          ...(parsed.model === undefined ? {} : { model: parsed.model }),
          ...(parsed.engine === undefined ? {} : { engine: parsed.engine }),
          ...(parsed.command === undefined ? {} : { command: parsed.command }),
          ...(parsed.commandArgs === undefined ? {} : { commandArgs: parsed.commandArgs }),
        });
        const imported = captionImportOps(project, transcript.cues, options);
        const applied = await store.apply({ ops: imported.ops, author: deps.author ?? DEFAULT_AUTHOR });
        let written: string | undefined;
        if (parsed.out !== undefined) {
          const target = resolve(root, parsed.out);
          const format = parsed.format ?? (target.toLowerCase().endsWith('.vtt') ? 'vtt' : 'srt');
          await writeFile(target, format === 'vtt' ? transcript.vtt : transcript.srt, 'utf8');
          written = parsed.out;
        }
        return {
          ok: true,
          revision: applied.project.revision,
          data: {
            action: 'transcribe',
            engine: transcript.engine,
            language: transcript.language,
            trackId: imported.trackId,
            cues: imported.cues.length,
            clipIds: imported.clipIds,
            ...(written === undefined ? {} : { written }),
            project: applied.project,
            timeline: timelineOf(applied.project),
          },
        };
      });
    },
  };
}

const RECUT = z
  .object({
    project: PROJECT,
    clipId: z.string().min(1).max(120).describe('The media clip to recut.'),
    minPause: z.number().finite().min(0.05).max(30).optional().describe('Shortest silence to remove, in seconds (default 0.6).'),
    padding: z.number().finite().min(0).max(2).optional().describe('Seconds of air kept on both sides of each cut (default 0.08).'),
    noiseDb: z.number().finite().min(-80).max(0).optional().describe('Silence threshold in dB (default -35).'),
    ripple: z.boolean().optional().describe('Shift clips starting at or after the clip end earlier by the removed time (default true).'),
    dryRun: z.boolean().optional().describe('Report the kept ranges without changing the project.'),
    baseRevision: BASE_REVISION,
  })
  .strict();

function recutTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'recut',
    title: 'recut',
    description:
      'Remove long pauses from a media clip: detects silences in its source audio with ffmpeg silencedetect, keeps the stretches between them with padding, and replaces the clip with the kept pieces joined end to end (clip.recut), shifting later clips earlier by the removed time. Returns the kept ranges, removed seconds and piece ids; dryRun reports without changing the project.',
    inputSchema: RECUT,
    annotations: { title: 'recut', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: async (args) => {
      const parsed = RECUT.parse(args);
      return withStore(deps, parsed.project, async (store) => {
        const project = store.read();
        const track = project.tracks.find((candidate) => candidate.clips.some((clip) => clip.id === parsed.clipId));
        const clip = track?.clips.find((candidate) => candidate.id === parsed.clipId);
        if (track === undefined || clip === undefined) {
          throw new XuemintError('CLIP_NOT_FOUND', `No clip ${parsed.clipId} in this project.`, { clipId: parsed.clipId });
        }
        if (clip.assetId === null) {
          throw new XuemintError('INVALID_ARGS', `Clip ${parsed.clipId} plays no media asset; recut needs a clip with sound.`, { clipId: parsed.clipId });
        }
        const asset = project.assets.find((candidate) => candidate.id === clip.assetId);
        if (asset === undefined) {
          throw new XuemintError('ASSET_NOT_FOUND', `Clip ${parsed.clipId} points at missing asset ${clip.assetId}.`, { clipId: parsed.clipId, assetId: clip.assetId });
        }
        const minPause = parsed.minPause ?? 0.6;
        const padding = parsed.padding ?? 0.08;
        const speed = clip.speed;
        const sourceStart = clip.in;
        const sourceEnd = clip.in + clip.duration * speed;
        const silences = await detectSilences(resolve(store.dir, asset.path), {
          minPause,
          noiseDb: parsed.noiseDb ?? -35,
          start: sourceStart,
          end: sourceEnd,
        });
        const local = silences.map((span) => ({ start: (span.start - sourceStart) / speed, end: (span.end - sourceStart) / speed }));
        const ranges = recutRanges(local, clip.duration, { minPause, padding });
        const kept = ranges.reduce((total, range) => total + (range.end - range.start), 0);
        const removed = Math.max(0, clip.duration - kept);
        const pauses = local.filter((span) => span.end - span.start >= minPause).length;
        if (removed <= 1e-3 || parsed.dryRun === true) {
          return {
            ok: true,
            revision: project.revision,
            data: { clipId: parsed.clipId, removed: Math.round(removed * 1000) / 1000, kept: Math.round(kept * 1000) / 1000, ranges, pauses, applied: false },
          };
        }
        const applied = await store.apply({
          ops: [{ op: 'clip.recut', args: { clipId: parsed.clipId, ranges, ripple: parsed.ripple !== false } }],
          ...(parsed.baseRevision === undefined ? {} : { baseRevision: parsed.baseRevision }),
          author: deps.author ?? DEFAULT_AUTHOR,
        });
        const after = applied.project.tracks.find((candidate) => candidate.id === track.id);
        const pieces = (after?.clips ?? [])
          .filter((candidate) => candidate.start >= clip.start - 1e-6 && candidate.start < clip.start + kept - 1e-6)
          .map((candidate) => candidate.id);
        return {
          ok: true,
          revision: applied.project.revision,
          data: {
            clipId: parsed.clipId,
            removed: Math.round(removed * 1000) / 1000,
            kept: Math.round(kept * 1000) / 1000,
            ranges,
            pauses,
            pieces,
            applied: true,
            project: applied.project,
            timeline: timelineOf(applied.project),
          },
        };
      });
    },
  };
}

const AUDIO_FX = z
  .object({
    project: PROJECT,
    action: z.enum(['list', 'apply']).describe('list prints the audio FX presets and profiles; apply expands a preset onto the project clips.'),
    preset: z.string().min(1).max(80).optional().describe('Preset id for apply (from list), for example voice-clean or music-bed.'),
    clipId: z.string().min(1).max(120).optional().describe('Aim the preset at one clip instead of every clip on the audio tracks.'),
    profile: z.enum(['voice', 'music', 'sfx']).optional().describe('Profile defaults layered under the preset.'),
    baseRevision: BASE_REVISION,
  })
  .strict();

function audioFxTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'audio_fx',
    title: 'audio.fx',
    description:
      'Audio FX chain presets, profiles and jobs: `list` returns the presets (voice-clean, voice-broadcast, voice-warm, voice-phone, voice-radio, rumble-cut, boom-tame, harsh-tame, music-bed, music-cinematic, music-lofi, sfx-punch, loud, quiet, megaphone, lofi-tape, pa-system, intercom, chipmunk, giant, monster, room-tight, room-natural, hall, slap-echo, dub-throw), profiles (voice, music, sfx) and jobs (tame-boominess, reduce-mud, reduce-boxiness, add-clarity, soften-harshness); `apply` expands a preset (optionally over a profile) into clip sound settings — three-band EQ, parametric eqBands, compressor, reverb send, volume, pitch and fades — on every clip of the audio tracks, or on clipId; a job id adds its peaking band to the clips\' eqBands instead.',
    inputSchema: AUDIO_FX,
    annotations: { title: 'audio.fx', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: async (args) => {
      const parsed = AUDIO_FX.parse(args);
      if (parsed.action === 'list') {
        return {
          ok: true,
          revision: 0,
          data: { presets: AUDIO_FX_PRESETS, profiles: Object.values(AUDIO_FX_PROFILES), jobs: AUDIO_FX_JOBS },
        };
      }
      if (parsed.preset === undefined) {
        return failure(new XuemintError('INVALID_ARGS', 'audio_fx apply needs `preset`.', {}));
      }
      if (parsed.profile !== undefined && findAudioFxProfile(parsed.profile) === undefined) {
        return failure(new XuemintError('INVALID_ARGS', `No audio FX profile "${parsed.profile}".`, {}));
      }
      const job = findAudioFxJob(parsed.preset);
      if (job !== undefined) {
        if (parsed.profile !== undefined) {
          return failure(new XuemintError('INVALID_ARGS', '`profile` applies to presets, not jobs.', {}));
        }
        return withStore(deps, parsed.project, async (store) => {
          const project = store.read();
          const applied = audioFxJobOps(project, job.id, {
            ...(parsed.clipId === undefined ? {} : { clipId: parsed.clipId }),
          });
          const outcome = await store.apply({
            ops: applied.ops,
            ...(parsed.baseRevision === undefined ? {} : { baseRevision: parsed.baseRevision }),
            author: deps.author ?? DEFAULT_AUTHOR,
          });
          return {
            ok: true,
            revision: outcome.project.revision,
            data: { job: job.id, clipIds: applied.clipIds, ops: applied.ops.length, project: outcome.project, timeline: timelineOf(outcome.project) },
          };
        });
      }
      return withStore(deps, parsed.project, async (store) => {
        const project = store.read();
        const applied = audioFxOps(project, parsed.preset!, {
          ...(parsed.clipId === undefined ? {} : { clipId: parsed.clipId }),
          ...(parsed.profile === undefined ? {} : { profile: parsed.profile }),
        });
        const outcome = await store.apply({
          ops: applied.ops,
          ...(parsed.baseRevision === undefined ? {} : { baseRevision: parsed.baseRevision }),
          author: deps.author ?? DEFAULT_AUTHOR,
        });
        return {
          ok: true,
          revision: outcome.project.revision,
          data: { preset: applied.preset, profile: parsed.profile ?? null, clipIds: applied.clipIds, ops: applied.ops.length, project: outcome.project, timeline: timelineOf(outcome.project) },
        };
      });
    },
  };
}

const CARVE = z
  .object({
    project: PROJECT,
    voiceTrackId: z.string().min(1).max(120).describe('The voice track whose sound triggers the duck.'),
    musicTrackId: z.string().min(1).max(120).optional().describe('The music track to duck; defaults to every other sound track.'),
    amount: z.number().finite().min(0).max(24).optional().describe('dB drop under the voice (default 12).'),
    attack: z.number().finite().min(1).max(2000).optional().describe('Attack in ms (default 15).'),
    release: z.number().finite().min(10).max(5000).optional().describe('Release in ms (default 250).'),
    threshold: z.number().finite().min(-60).max(0).optional().describe('Voice threshold in dB (default -30).'),
    strength: z.number().finite().min(0).max(1).optional().describe('Measured band-dip carve, 0..1 (default when given: 0.25): analyses the voice and bed audio, writes peaking eqBands to dip and the duck envelope as volume keyframes instead of sidechain ducking.'),
    baseRevision: BASE_REVISION,
  })
  .strict();

function carveTargets(project: Project, voiceTrackId: string, musicTrackId: string | undefined) {
  if (musicTrackId !== undefined) {
    const music = project.tracks.find((track) => track.id === musicTrackId);
    if (music === undefined) throw new XuemintError('TRACK_NOT_FOUND', `No track ${musicTrackId} in this project.`, { trackId: musicTrackId });
    if (music.id === voiceTrackId) {
      throw new XuemintError('INVALID_ARGS', `Track ${voiceTrackId} cannot be carved under itself; pick the music track.`, { trackId: voiceTrackId });
    }
    if (music.kind === 'caption') {
      throw new XuemintError('INVALID_ARGS', `Track ${music.id} is a caption track; carve ducks sound tracks.`, { trackId: music.id });
    }
    return [music];
  }
  const audioTracks = project.tracks.filter((track) => track.id !== voiceTrackId && track.kind === 'audio' && !track.locked);
  return audioTracks.length > 0 ? audioTracks : project.tracks.filter((track) => track.id !== voiceTrackId && track.kind === 'video' && !track.locked);
}

function carveTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'carve',
    title: 'carve',
    description:
      'Voiceover carve: make room for the voice track under the music. Without `strength`, duck the music track (or every other sound track) under the voice track with sidechain ducking, setting `duck` on each target clip with the voice track as trigger. With `strength` (0..1), measure the voice and bed audio: dip the bands the voice occupies (peaking eqBands on each bed clip) and write the level envelope as volume keyframes.',
    inputSchema: CARVE,
    annotations: { title: 'carve', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      const parsed = CARVE.parse(args);
      return withStore(deps, parsed.project, async (store) => {
        const project = store.read();
        if (parsed.strength !== undefined) {
          const voice = project.tracks.find((track) => track.id === parsed.voiceTrackId);
          if (voice === undefined) throw new XuemintError('TRACK_NOT_FOUND', `No track ${parsed.voiceTrackId} in this project.`, { trackId: parsed.voiceTrackId });
          if (voice.kind === 'caption') {
            throw new XuemintError('INVALID_ARGS', `Track ${parsed.voiceTrackId} is a caption track; carve needs the voice track with sound.`, { trackId: parsed.voiceTrackId });
          }
          const fileOf = (clip: { assetId: string | null }): string | null => {
            if (clip.assetId === null) return null;
            const asset = project.assets.find((candidate) => candidate.id === clip.assetId);
            return asset === undefined || asset.kind === 'image' ? null : resolve(store.dir, asset.path);
          };
          const voiceClips: CarveClipInput[] = voice.clips.flatMap((clip) => {
            const file = fileOf(clip);
            return file === null ? [] : [{ id: clip.id, file, start: clip.start, duration: clip.duration, in: clip.in, speed: clip.speed }];
          });
          if (voiceClips.length === 0) {
            throw new XuemintError('INVALID_ARGS', `Voice track ${parsed.voiceTrackId} plays no media with sound to measure.`, { trackId: parsed.voiceTrackId });
          }
          const bedClips: CarveClipInput[] = carveTargets(project, parsed.voiceTrackId, parsed.musicTrackId).flatMap((track) =>
            track.clips.flatMap((clip) => {
              const file = fileOf(clip);
              return file === null ? [] : [{ id: clip.id, file, start: clip.start, duration: clip.duration, in: clip.in, speed: clip.speed }];
            }),
          );
          const reports = await carveClips(voiceClips, bedClips, parsed.strength);
          const measures: CarveClipMeasure[] = reports.map((report) => ({
            clipId: report.clipId,
            bands: report.bands,
            volumeKeys: carveVolumeKeys(report.duck, report.duration),
          }));
          if (measures.length === 0) {
            throw new XuemintError('INVALID_ARGS', 'No music clips overlap the voice track; nothing to carve.', { voiceTrackId: parsed.voiceTrackId });
          }
          const carved = carveBandOps(project, measures);
          const outcome = await store.apply({
            ops: carved.ops,
            ...(parsed.baseRevision === undefined ? {} : { baseRevision: parsed.baseRevision }),
            author: deps.author ?? DEFAULT_AUTHOR,
          });
          return {
            ok: true,
            revision: outcome.project.revision,
            data: {
              mode: 'band-dip',
              voiceTrackId: parsed.voiceTrackId,
              clipIds: carved.clipIds,
              strength: parsed.strength,
              bands: measures.reduce((count, measure) => count + measure.bands.length, 0),
              summary: reports[0]?.summary ?? '',
              project: outcome.project,
              timeline: timelineOf(outcome.project),
            },
          };
        }
        const carved = carveOps(project, parsed.voiceTrackId, {
          ...(parsed.musicTrackId === undefined ? {} : { musicTrackId: parsed.musicTrackId }),
          ...(parsed.amount === undefined ? {} : { amount: parsed.amount }),
          ...(parsed.attack === undefined ? {} : { attack: parsed.attack }),
          ...(parsed.release === undefined ? {} : { release: parsed.release }),
          ...(parsed.threshold === undefined ? {} : { threshold: parsed.threshold }),
        });
        const outcome = await store.apply({
          ops: carved.ops,
          ...(parsed.baseRevision === undefined ? {} : { baseRevision: parsed.baseRevision }),
          author: deps.author ?? DEFAULT_AUTHOR,
        });
        return {
          ok: true,
          revision: outcome.project.revision,
          data: { voiceTrackId: carved.voiceTrackId, clipIds: carved.clipIds, duck: carved.duck, project: outcome.project, timeline: timelineOf(outcome.project) },
        };
      });
    },
  };
}

const LEVELLER = z
  .object({
    project: PROJECT,
    clipId: z.string().min(1).max(120).describe('The media clip to level.'),
    strength: z.number().finite().min(0).max(1).optional().describe('0 = leave it alone, 1 = as even as this can make it (default 0.5).'),
    dryRun: z.boolean().optional().describe('Return the volume keyframes without changing the project.'),
    baseRevision: BASE_REVISION,
  })
  .strict();

function levellerTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'leveller',
    title: 'leveller',
    description:
      'Even out a clip\'s levels: measures windowed RMS over the clip\'s source audio, lifts quiet passages toward the 80th percentile of speaking windows and holds loud ones down (attack/release smoothed, 12 dB cap), and writes the result as volume keyframes on the clip. Returns the keyframe count and a summary; dryRun returns the keyframes without applying.',
    inputSchema: LEVELLER,
    annotations: { title: 'leveller', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: async (args) => {
      const parsed = LEVELLER.parse(args);
      return withStore(deps, parsed.project, async (store) => {
        const project = store.read();
        const clip = project.tracks.flatMap((track) => track.clips).find((candidate) => candidate.id === parsed.clipId);
        if (clip === undefined) throw new XuemintError('CLIP_NOT_FOUND', `No clip ${parsed.clipId} in this project.`, { clipId: parsed.clipId });
        if (clip.assetId === null) {
          throw new XuemintError('INVALID_ARGS', `Clip ${parsed.clipId} plays no media asset; leveller needs a clip with sound.`, { clipId: parsed.clipId });
        }
        const asset = project.assets.find((candidate) => candidate.id === clip.assetId);
        if (asset === undefined) {
          throw new XuemintError('ASSET_NOT_FOUND', `Clip ${parsed.clipId} points at missing asset ${clip.assetId}.`, { clipId: parsed.clipId, assetId: clip.assetId });
        }
        const report = await levellerPoints(resolve(store.dir, asset.path), {
          ...(parsed.strength === undefined ? {} : { strength: parsed.strength }),
          start: clip.in,
          end: clip.in + clip.duration * clip.speed,
        });
        const keys = levellerKeyframes(report.points, clip.duration);
        if (keys.length === 0 || parsed.dryRun === true) {
          return {
            ok: true,
            revision: project.revision,
            data: { clipId: parsed.clipId, applied: false, points: keys.length, summary: report.summary, keyframes: keys },
          };
        }
        const outcome = await store.apply({
          ops: [{ op: 'clip.update', args: { clipId: parsed.clipId, keyframes: { ...clip.keyframes, volume: keys } } }],
          ...(parsed.baseRevision === undefined ? {} : { baseRevision: parsed.baseRevision }),
          author: deps.author ?? DEFAULT_AUTHOR,
        });
        return {
          ok: true,
          revision: outcome.project.revision,
          data: { clipId: parsed.clipId, applied: true, points: keys.length, summary: report.summary, project: outcome.project, timeline: timelineOf(outcome.project) },
        };
      });
    },
  };
}

const AUDIO_SECTIONS = z
  .object({
    project: PROJECT,
    file: z.string().min(1).max(300).describe('Audio or video file, relative to the project directory or absolute.'),
    minSeconds: z.number().finite().min(1).max(120).optional().describe('Shortest section in seconds (default 4).'),
    snap: z.boolean().optional().describe('Snap section boundaries to the nearest beat (default true).'),
    analyze: z.boolean().optional().describe('Also return tempo, beats, onsets and loudness (audio-analyze).'),
  })
  .strict();

function audioSectionsTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'audio_sections',
    title: 'audio.sections',
    description:
      'Detect musical sections in an audio or video file: band and chroma features, self-similarity and Foote checkerboard novelty, boundaries snapped to beats, sections that sound alike sharing a letter. With analyze: true also returns tempo, beats, onsets and loudness (peak, RMS, crest).',
    inputSchema: AUDIO_SECTIONS,
    annotations: { title: 'audio.sections', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      try {
        const parsed = AUDIO_SECTIONS.parse(args);
        return withStore(deps, parsed.project, async (store) => {
          const file = resolve(resolve(store.dir), parsed.file);
          const options = {
            ...(parsed.minSeconds === undefined ? {} : { minSeconds: parsed.minSeconds }),
            ...(parsed.snap === undefined ? {} : { snap: parsed.snap }),
          };
          if (parsed.analyze === true) {
            const report = await analyzeAudio(file, options);
            return { ok: true, revision: store.read().revision, data: report };
          }
          const report = await detectSections(file, options);
          return { ok: true, revision: store.read().revision, data: report };
        });
      } catch (error) {
        return failure(error);
      }
    },
  };
}

const AUDIO_RHYTHM = z
  .object({
    project: PROJECT,
    file: z.string().min(1).max(300).describe('Audio or video file, relative to the project directory or absolute.'),
    start: z.number().finite().min(0).optional().describe('Window start on the source clock, in seconds (default 0).'),
    end: z.number().finite().min(0).optional().describe('Window end on the source clock, in seconds (default end of file).'),
  })
  .strict();

function audioRhythmTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'audio_rhythm',
    title: 'audio.rhythm',
    description:
      'Analyse the rhythm of an audio or video file: beats with a confidence (log-band spectral flux, autocorrelation tempo with a log-normal prior, Ellis dynamic-programming beat placement), downbeats with a meter (3 or 4 beats per bar) from low-end hits and harmonic change, and a tempo value plus a curve over ±4 s windows.',
    inputSchema: AUDIO_RHYTHM,
    annotations: { title: 'audio.rhythm', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      try {
        const parsed = AUDIO_RHYTHM.parse(args);
        return withStore(deps, parsed.project, async (store) => {
          const file = resolve(resolve(store.dir), parsed.file);
          if (parsed.start !== undefined && parsed.end !== undefined && parsed.end <= parsed.start) {
            throw new XuemintError('INVALID_ARGS', 'end must be greater than start.', { start: parsed.start, end: parsed.end });
          }
          const report = await analyzeRhythm(file, {
            ...(parsed.start === undefined ? {} : { start: parsed.start }),
            ...(parsed.end === undefined ? {} : { end: parsed.end }),
          });
          return { ok: true, revision: store.read().revision, data: report };
        });
      } catch (error) {
        return failure(error);
      }
    },
  };
}

const NORMALIZE_AUDIO = z
  .object({
    project: PROJECT,
    clipId: z.string().min(1).max(120).describe('The media clip to normalize.'),
    lufs: z.number().finite().max(-0.1).optional().describe('Target integrated loudness in LUFS (negative, default -16).'),
    referenceClipId: z.string().min(1).max(120).optional().describe("Match this clip's played loudness instead of an absolute target."),
    tolerance: z.number().finite().min(0).max(20).optional().describe('LU within which the clip counts as already matching (default 0.5).'),
    dryRun: z.boolean().optional().describe('Return the plan without writing the volume.'),
    baseRevision: BASE_REVISION,
  })
  .strict();

function normalizeAudioTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'normalize_audio',
    title: 'normalize.audio',
    description:
      "Measure a clip's played window with FFmpeg EBU R128 (integrated LUFS and true peak) and write the volume that brings it to an absolute LUFS target (default -16) or matches another clip's loudness. The gain is capped by the +12 dB authoring ceiling and a -1.5 dBFS true-peak ceiling; the plan names which limit stopped it. Returns the plan, outcome (matched, held or change) and whether the volume was written; dryRun returns the plan only.",
    inputSchema: NORMALIZE_AUDIO,
    annotations: { title: 'normalize.audio', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: async (args) => {
      try {
        const parsed = NORMALIZE_AUDIO.parse(args);
        return withStore(deps, parsed.project, async (store) => {
          const project = store.read();
          const clip = project.tracks.flatMap((track) => track.clips).find((candidate) => candidate.id === parsed.clipId);
          if (clip === undefined) throw new XuemintError('CLIP_NOT_FOUND', `No clip ${parsed.clipId} in this project.`, { clipId: parsed.clipId });
          if (clip.assetId === null) {
            throw new XuemintError('INVALID_ARGS', `Clip ${parsed.clipId} plays no media asset; normalize_audio needs a clip with sound.`, { clipId: parsed.clipId });
          }
          const asset = project.assets.find((candidate) => candidate.id === clip.assetId);
          if (asset === undefined) {
            throw new XuemintError('ASSET_NOT_FOUND', `Clip ${parsed.clipId} points at missing asset ${clip.assetId}.`, { clipId: parsed.clipId, assetId: clip.assetId });
          }
          if (parsed.lufs !== undefined && parsed.referenceClipId !== undefined) {
            throw new XuemintError('INVALID_ARGS', 'Pass `lufs` or `referenceClipId`, not both.', {});
          }
          const target: NormalizationTrack = {
            id: clip.id,
            volume: clip.volume,
            ...(await measureLoudness(resolve(store.dir, asset.path), { start: clip.in, end: clip.in + clip.duration * clip.speed })),
          };
          const tolerance = parsed.tolerance ?? 0.5;
          let plan: ReturnType<typeof absoluteLoudnessPlan> | ReturnType<typeof audioNormalizationPlan>;
          let mode: 'absolute' | 'reference';
          let outcome: string;
          if (parsed.referenceClipId !== undefined) {
            if (parsed.referenceClipId === parsed.clipId) {
              throw new XuemintError('INVALID_ARGS', 'Reference and target must be different clips.', { clipId: parsed.clipId });
            }
            const refClip = project.tracks.flatMap((track) => track.clips).find((candidate) => candidate.id === parsed.referenceClipId);
            if (refClip === undefined) throw new XuemintError('CLIP_NOT_FOUND', `No clip ${parsed.referenceClipId} in this project.`, { clipId: parsed.referenceClipId });
            if (refClip.assetId === null) {
              throw new XuemintError('INVALID_ARGS', `Clip ${parsed.referenceClipId} plays no media asset; normalize_audio needs a reference with sound.`, { clipId: parsed.referenceClipId });
            }
            const refAsset = project.assets.find((candidate) => candidate.id === refClip.assetId);
            if (refAsset === undefined) {
              throw new XuemintError('ASSET_NOT_FOUND', `Clip ${parsed.referenceClipId} points at missing asset ${refClip.assetId}.`, { clipId: parsed.referenceClipId, assetId: refClip.assetId });
            }
            const reference: NormalizationTrack = {
              id: refClip.id,
              volume: refClip.volume,
              ...(await measureLoudness(resolve(store.dir, refAsset.path), { start: refClip.in, end: refClip.in + refClip.duration * refClip.speed })),
            };
            const refPlan = audioNormalizationPlan(reference, target);
            plan = refPlan;
            mode = 'reference';
            outcome = Math.abs(refPlan.changeDb) > tolerance ? 'change' : Math.abs(refPlan.projectedLufs - refPlan.referenceLufs) <= tolerance ? 'matched' : 'held';
          } else {
            const absPlan = absoluteLoudnessPlan(target, parsed.lufs ?? DEFAULT_TARGET_LUFS);
            plan = absPlan;
            mode = 'absolute';
            outcome = absoluteOutcome(absPlan, tolerance);
          }
          const volume = Math.min(4, Math.max(0, Math.round(plan.volume * 10000) / 10000));
          if (parsed.dryRun === true || outcome === 'matched') {
            return {
              ok: true,
              revision: project.revision,
              data: { mode, clipId: parsed.clipId, ...plan, volume, applied: false, outcome, tolerance },
            };
          }
          const result = await store.apply({
            ops: [{ op: 'clip.update', args: { clipId: parsed.clipId, volume } }],
            ...(parsed.baseRevision === undefined ? {} : { baseRevision: parsed.baseRevision }),
            author: deps.author ?? DEFAULT_AUTHOR,
          });
          return {
            ok: true,
            revision: result.project.revision,
            data: { mode, clipId: parsed.clipId, ...plan, volume, applied: true, outcome, tolerance, project: result.project, timeline: timelineOf(result.project) },
          };
        });
      } catch (error) {
        return failure(error);
      }
    },
  };
}

const BATCH_RENDER = z
  .object({
    project: PROJECT,
    rows: z
      .array(z.record(z.union([z.string().max(400), z.number().finite(), z.boolean()])))
      .min(1)
      .max(500)
      .optional()
      .describe('Row objects of variable values; row keys set template property values on template clips and fill {{key}} placeholders in text clips.'),
    rowsFile: z.string().min(1).max(300).optional().describe('Project-relative JSON file of rows (an array or {rows}); used when rows is omitted.'),
    out: z.string().min(1).max(300).describe('Output path template with {index} and {key} placeholders, relative to the project directory (for example renders/{name}.mp4).'),
    format: z.enum(EXPORT_FORMATS).optional().describe('Delivery format (default h264).'),
    preset: z.string().min(1).max(60).optional().describe('Canvas preset name (1080p, vertical-1080, landscape-4k, ...).'),
    workers: z.number().int().min(1).max(8).optional().describe('Parallel frame workers per render.'),
    concurrency: z.number().int().min(1).max(8).optional().describe('Rows rendered at once (default 1).'),
    failFast: z.boolean().optional().describe('Stop scheduling new rows after the first failure.'),
    resume: z.boolean().optional().describe('Skip rows already completed in an existing manifest whose output exists.'),
    strictVariables: z.boolean().optional().describe('Reject row keys that are not declared in the project variables.'),
    manifest: z.string().min(1).max(300).optional().describe('Project-relative manifest path (default manifest.json beside the first output).'),
  })
  .strict();

function batchRenderTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'batch_render',
    title: 'batch.render',
    description:
      'Personalisation / batch render: render one output per row of a rows file. Row keys matching template property ids set those values on every clip playing the template composition, and {{key}} tokens in text clips are replaced with the row value. Output paths come from the `out` template with {index} and {key} placeholders. Returns the manifest with each row status, output path, timings and error; resume skips completed rows.',
    inputSchema: BATCH_RENDER,
    annotations: { title: 'batch.render', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: async (args) => {
      const parsed = BATCH_RENDER.parse(args);
      return withStore(deps, parsed.project, async (store) => {
        const root = resolve(store.dir);
        let rows: Record<string, unknown>[] | undefined = parsed.rows;
        let rowsPath: string | undefined;
        if (rows === undefined) {
          if (parsed.rowsFile === undefined) {
            throw new XuemintError('INVALID_ARGS', 'batch_render needs `rows` or `rowsFile`.', {});
          }
          rowsPath = resolve(root, parsed.rowsFile);
          rows = parseBatchRows(await readFile(rowsPath, 'utf8'), rowsPath);
        }
        const manifest = await runBatchRender({
          project: store.read(),
          projectDir: root,
          rows,
          outputTemplate: parsed.out,
          baseDir: root,
          ...(rowsPath === undefined ? {} : { rowsPath }),
          ...(parsed.format === undefined ? {} : { format: parsed.format }),
          ...(parsed.preset === undefined ? {} : { preset: parsed.preset as Parameters<typeof runBatchRender>[0]['preset'] }),
          ...(parsed.workers === undefined ? {} : { workers: parsed.workers }),
          ...(parsed.concurrency === undefined ? {} : { concurrency: parsed.concurrency }),
          ...(parsed.failFast === undefined ? {} : { failFast: parsed.failFast }),
          ...(parsed.resume === undefined ? {} : { resume: parsed.resume }),
          ...(parsed.strictVariables === undefined ? {} : { strictVariables: parsed.strictVariables }),
          ...(parsed.manifest === undefined ? {} : { manifestPath: resolve(root, parsed.manifest) }),
        });
        return { ok: true, revision: store.read().revision, data: manifest };
      });
    },
  };
}

const RENDER_DISTRIBUTE = z
  .object({
    project: PROJECT,
    out: z.string().min(1).max(300).describe('Output file, relative to the project directory (for example out.mp4).'),
    queue: z.string().min(1).max(300).describe('Shared job queue directory, relative to the project directory or absolute.'),
    chunks: z.number().int().min(1).max(64).optional().describe('Number of range chunks to split the film into (default 4).'),
    format: z.enum(EXPORT_FORMATS).optional().describe('Delivery format (h264, h265, av1, prores, prores4444, dnxhr, webm, hls, gif, png, exr, tiff, targa or jpeg).'),
    preset: z.string().min(1).max(60).optional().describe('Canvas preset name.'),
    workers: z.number().int().min(1).max(8).optional().describe('Parallel frame workers per chunk.'),
    local: z.boolean().optional().describe('Run a worker in this process to render the chunks locally.'),
    timeoutSeconds: z.number().finite().min(1).max(3600).optional().describe('How long to wait for worker results (default 600).'),
  })
  .strict();

function renderDistributeTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'render_distribute',
    title: 'render.distribute',
    description:
      'Distributed render over a shared job queue: split the film into range chunks, write one job file per chunk into the queue directory, wait for workers (other machines running `xuemint worker --queue <dir>`, or a local worker with `local: true`) to render them, then join the chunks into the output file with FFmpeg concat. Returns the chunk results and manifest path.',
    inputSchema: RENDER_DISTRIBUTE,
    annotations: { title: 'render.distribute', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: async (args) => {
      const parsed = RENDER_DISTRIBUTE.parse(args);
      return withStore(deps, parsed.project, async (store) => {
        const root = resolve(store.dir);
        const result = await distributeRender({
          projectDir: root,
          outPath: resolve(root, parsed.out),
          queueDir: resolve(root, parsed.queue),
          ...(parsed.chunks === undefined ? {} : { chunks: parsed.chunks }),
          ...(parsed.format === undefined ? {} : { format: parsed.format }),
          ...(parsed.preset === undefined ? {} : { preset: parsed.preset as Parameters<typeof distributeRender>[0]['preset'] }),
          ...(parsed.workers === undefined ? {} : { workers: parsed.workers }),
          ...(parsed.local === undefined ? {} : { local: parsed.local }),
          ...(parsed.timeoutSeconds === undefined ? {} : { timeoutMs: parsed.timeoutSeconds * 1000 }),
        });
        return { ok: true, revision: store.read().revision, data: result };
      });
    },
  };
}

const TRACK = z
  .object({
    project: PROJECT,
    baseRevision: BASE_REVISION,
    clipId: z.string().min(1).max(120).describe('The picture clip whose media to track (a video or image asset).'),
    kind: z
      .enum(TRACK_KINDS)
      .default('point')
      .describe('Tracking kind: point (translation only), planar (translation, scale and rotation), face (skin-tone box, then planar) or camera (whole frame, relative shift).'),
    region: TrackRegionSchema.optional().describe(
      'Region to track in canvas fractions {x, y, width, height}. Defaults to the centre box for point/planar, the detected face for face and the whole frame for camera.',
    ),
    start: z.number().finite().nonnegative().optional().describe('Source-clock window start in seconds. Defaults to the clip in point.'),
    end: z.number().finite().positive().optional().describe('Source-clock window end in seconds. Defaults to the clip out point.'),
    fps: z.number().finite().min(1).max(60).optional().describe('Analysis frame rate (default 10).'),
    name: z.string().min(1).max(80).optional().describe('Display name for the stored track.'),
    store: z
      .boolean()
      .default(true)
      .describe('Save the track on the project (motionTrack.add) so track links and motionTrack.apply can read it; false only returns the samples.'),
    apply: z
      .enum(['position', 'x', 'y', 'scale', 'rotation'])
      .nullable()
      .optional()
      .describe('Also bake the track into the clip keyframes with motionTrack.apply (needs store: true).'),
  })
  .strict();

function trackTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'track',
    title: 'track',
    description:
      'Track a picture clip\'s media into a motion track: kind point (translation), planar (translation, scale and rotation), face (skin-tone box detected on a colour frame, then planar) or camera (whole frame, x/y relative to the first sample). Pass region {x, y, width, height} in canvas fractions to choose what to follow; point/planar default to the centre box, face detects the largest skin blob and camera uses the whole frame. start/end limit the source-clock window (default the clip\'s in..out). With store: true (default) the track is saved on the project (motionTrack.add) and a track link source can drive any clip or group property from its x, y, scale or rotation; apply also bakes it into the clip keyframes (motionTrack.apply). Returns the samples, the stored track, the project and the timeline.',
    inputSchema: TRACK,
    annotations: { title: 'track', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: async (args) => {
      const parsed = TRACK.parse(args);
      return withStore(deps, parsed.project, async (store) => {
        if (!parsed.store && parsed.apply !== undefined && parsed.apply !== null) {
          throw new XuemintError('INVALID_ARGS', 'apply needs store: true so the track exists to apply.', {});
        }
        const root = resolve(store.dir);
        const project = store.read();
        const result = await trackClip(project, root, {
          clipId: parsed.clipId,
          kind: parsed.kind,
          ...(parsed.region === undefined ? {} : { region: parsed.region }),
          ...(parsed.start === undefined ? {} : { start: parsed.start }),
          ...(parsed.end === undefined ? {} : { end: parsed.end }),
          ...(parsed.fps === undefined ? {} : { fps: parsed.fps }),
        });
        const base = {
          clipId: parsed.clipId,
          kind: result.kind,
          assetId: result.assetId,
          start: result.start,
          duration: result.duration,
          region: result.region,
          sampleCount: result.samples.length,
          samples: result.samples,
        };
        if (!parsed.store) {
          return { ok: true, revision: project.revision, data: { ...base, stored: false, track: null, applied: null } };
        }
        const id = newId('mtr');
        const ops: { op: string; args: Record<string, unknown> }[] = [
          {
            op: 'motionTrack.add',
            args: {
              id,
              ...(parsed.name === undefined ? {} : { name: parsed.name }),
              kind: result.kind,
              assetId: result.assetId,
              start: result.start,
              duration: result.duration,
              region: result.region,
              samples: result.samples,
            },
          },
        ];
        if (parsed.apply !== undefined && parsed.apply !== null) {
          ops.push({ op: 'motionTrack.apply', args: { trackId: id, clipId: parsed.clipId, property: parsed.apply } });
        }
        const outcome = await store.apply({
          ops,
          baseRevision: parsed.baseRevision,
          author: deps.author ?? DEFAULT_AUTHOR,
        });
        const track = outcome.project.motionTracks.find((candidate) => candidate.id === id) ?? null;
        return {
          ok: true,
          revision: outcome.project.revision,
          data: {
            ...base,
            stored: true,
            track,
            applied: parsed.apply ?? null,
            project: outcome.project,
            timeline: timelineOf(outcome.project),
          },
        };
      });
    },
  };
}


const STABILIZE = z
  .object({
    project: PROJECT,
    baseRevision: BASE_REVISION,
    clipId: z.string().min(1).max(120).describe('The picture clip to stabilise (a video or image asset).'),
    smoothness: z
      .number()
      .finite()
      .min(0)
      .max(1)
      .optional()
      .describe('Smoothing strength 0..1 (default 0.5; 0 = no smoothing, 1 = 2.5 s window).'),
    crop: z
      .number()
      .finite()
      .min(0)
      .max(0.45)
      .optional()
      .describe('Crop-zoom 0..0.45 (default 0.05): the picture zooms by 1 / (1 - 2 * crop) to cover the edges.'),
    method: z
      .enum(STABILIZE_METHODS)
      .optional()
      .describe('position (translation only) or similarity (translation, rotation and scale).'),
    rollingShutter: z
      .number()
      .finite()
      .min(0)
      .max(1)
      .optional()
      .describe('Rolling-shutter correction 0..1 (default 0; 1 = 50 ms readout shear).'),
    store: z
      .boolean()
      .default(true)
      .describe('Save the solved stabilisation on the clip (stabilize.set); false only returns the path.'),
  })
  .strict();

function stabilizeTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'stabilize',
    title: 'stabilize',
    description:
      'Warp-stabilise a picture clip: measure its whole-frame camera path with the tracker, smooth it (smoothness 0..1), compute the inverse correction with crop-zoom edge cover (crop 0..0.45), position-only or similarity motion (method) and an optional rolling-shutter shear (rollingShutter 0..1), and store the correction path on the clip (stabilize.set). The renderer warps the clip\'s source frames through the path and the Stage previews it; stabilize.remove clears it. Returns the solved path, the stored stabilisation, the project and the timeline.',
    inputSchema: STABILIZE,
    annotations: { title: 'stabilize', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: async (args) => {
      const parsed = STABILIZE.parse(args);
      return withStore(deps, parsed.project, async (store) => {
        const root = resolve(store.dir);
        const project = store.read();
        const tracks = [...project.tracks, ...project.compositions.flatMap((comp) => comp.tracks)];
        let clip: Clip | undefined;
        for (const track of tracks) {
          const found = track.clips.find((candidate) => candidate.id === parsed.clipId);
          if (found !== undefined) {
            clip = found;
            break;
          }
        }
        if (clip === undefined) {
          throw new XuemintError('CLIP_NOT_FOUND', `No clip ${parsed.clipId} in this project.`, { clipId: parsed.clipId });
        }
        if (
          clip.adjustment ||
          clip.nullObject ||
          clip.text !== null ||
          clip.shape !== null ||
          clip.model !== null ||
          clip.particles !== null ||
          clip.waveform !== null ||
          clip.compId !== null ||
          clip.assetId === null
        ) {
          throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} has no source media to stabilise; stabilisation is for asset picture clips.`, {
            clipId: clip.id,
          });
        }
        const asset = project.assets.find((candidate) => candidate.id === clip.assetId);
        if (asset === undefined) {
          throw new XuemintError('ASSET_NOT_FOUND', `No asset ${clip.assetId} in this project.`, { assetId: clip.assetId });
        }
        if (asset.kind !== 'video' && asset.kind !== 'image') {
          throw new XuemintError('INVALID_ARGS', `Asset ${asset.id} is not picture media; stabilisation reads video or image assets.`, {
            assetId: asset.id,
          });
        }
        const speed = clip.speed > 0 ? clip.speed : 1;
        const tracked = await trackClip(project, root, { clipId: parsed.clipId, kind: 'camera' });
        const camera: CameraSample[] = [];
        for (const sample of tracked.samples) {
          const at = (sample.at - clip.in) / speed;
          if (at < -1e-6 || at > clip.duration + 1e-6) continue;
          camera.push({
            at: Math.min(clip.duration, Math.max(0, at)),
            x: sample.x,
            y: sample.y,
            scale: sample.scale,
            rotation: sample.rotation,
          });
        }
        if (camera.length === 0) camera.push({ at: 0, x: 0, y: 0, scale: 1, rotation: 0 });
        const smoothness = parsed.smoothness ?? STABILIZE_SMOOTHNESS_DEFAULT;
        const crop = parsed.crop ?? STABILIZE_CROP_DEFAULT;
        const method = parsed.method ?? STABILIZE_METHOD_DEFAULT;
        const rollingShutter = parsed.rollingShutter ?? STABILIZE_ROLLING_SHUTTER_DEFAULT;
        const path = solveStabilize(camera, { smoothness, crop, method, rollingShutter, aspect: project.width / project.height });
        const parsedStabilize = StabilizeSchema.safeParse({ smoothness, crop, method, rollingShutter, path });
        if (!parsedStabilize.success) {
          throw new XuemintError('INVALID_ARGS', `Invalid stabilisation: ${parsedStabilize.error.issues.map((issue) => issue.message).join('; ')}`, {
            clipId: parsed.clipId,
            issues: parsedStabilize.error.issues,
          });
        }
        const stabilize: Stabilize = parsedStabilize.data;
        const problem = stabilizeProblem(stabilize, clip.duration);
        if (problem !== null) throw new XuemintError('INVALID_ARGS', problem, { clipId: parsed.clipId });
        const base = {
          clipId: parsed.clipId,
          smoothness: stabilize.smoothness,
          crop: stabilize.crop,
          method: stabilize.method,
          rollingShutter: stabilize.rollingShutter,
          sampleCount: stabilize.path.length,
          path: stabilize.path,
        };
        if (!parsed.store) {
          return { ok: true, revision: project.revision, data: { ...base, stored: false, stabilize: null } };
        }
        const outcome = await store.apply({
          ops: [
            {
              op: 'stabilize.set',
              args: { clipId: parsed.clipId, smoothness, crop, method, rollingShutter, path: stabilize.path },
            },
          ],
          baseRevision: parsed.baseRevision,
          author: deps.author ?? DEFAULT_AUTHOR,
        });
        const storedClip = [...outcome.project.tracks, ...outcome.project.compositions.flatMap((comp) => comp.tracks)]
          .flatMap((track) => track.clips)
          .find((candidate) => candidate.id === parsed.clipId);
        return {
          ok: true,
          revision: outcome.project.revision,
          data: {
            ...base,
            stored: true,
            stabilize: storedClip?.stabilize ?? stabilize,
            project: outcome.project,
            timeline: timelineOf(outcome.project),
          },
        };
      });
    },
  };
}

const SUBJECT = z
  .object({
    project: z.string().min(1).describe('Project directory name.'),
    baseRevision: z.number().int().nonnegative().optional().describe('Revision the edit is based on; refuses a stale edit.'),
    clipId: z.string().min(1).describe('The picture clip to isolate a subject on.'),
    seed: SubjectSeedSchema.nullable()
      .optional()
      .describe('Seed point inside the subject (clip-box fractions); omit or null to pick the largest foreground region.'),
    tolerance: z.number().finite().min(0).max(1).optional().describe('Foreground threshold 0..1 (default 0.15).'),
    feather: z.number().finite().min(0).max(0.5).optional().describe('Edge softness of the subject mask 0..0.5 (default 0.02).'),
    edgeSnap: z.number().finite().min(0).max(1).optional().describe('Edge-snap strength 0..1 (default 0.5).'),
    mode: z.enum(SUBJECT_MODES).optional().describe("'show' keeps only the subject (cutout), 'hide' removes the subject and keeps the background."),
    points: z.number().int().min(3).max(64).optional().describe('Vertices in the solved polygon outline (default 24).'),
    refine: z.boolean().optional().describe('Refine each frame mask with an s-t min-cut (graph cut) before tracing the outline.'),
    helper: z
      .object({
        command: z.string().min(1).max(300).describe('Executable of an external matte helper (model sidecar).'),
        args: z.array(z.string().max(300)).max(16).optional().describe('Arguments passed to the helper.'),
      })
      .strict()
      .optional()
      .describe('Run an external matte helper per frame instead of the built-in segmenter; the helper reads one JSON request line on stdin and writes one JSON response line on stdout.'),
    model: z
      .object({
        path: z.string().min(1).max(300).describe('Project-relative ONNX segmentation model (for example .xuemint/models/u2netp.onnx).'),
        inputSize: z.number().int().min(32).max(1024).optional().describe('Square model input size when the graph leaves it dynamic (default 320).'),
        threshold: z.number().finite().min(0).max(1).optional().describe('Mask threshold 0..1 (default 0.5).'),
        mean: z.tuple([z.number(), z.number(), z.number()]).optional().describe('Per-channel input mean (default ImageNet 0.485, 0.456, 0.406).'),
        std: z.tuple([z.number(), z.number(), z.number()]).optional().describe('Per-channel input std (default ImageNet 0.229, 0.224, 0.225).'),
      })
      .strict()
      .optional()
      .describe('Run a learned ONNX segmentation model per frame instead of the built-in segmenter (BM8); the model file must live inside the project directory.'),
    sam: z
      .object({
        encoder: z.string().min(1).max(300).optional().describe('MobileSAM encoder preset id (default mobile-sam-encoder) or project-relative ONNX path.'),
        decoder: z.string().min(1).max(300).optional().describe('MobileSAM decoder preset id (default mobile-sam-decoder) or project-relative ONNX path.'),
        points: z
          .array(
            z
              .object({
                x: z.number().finite().min(0).max(1),
                y: z.number().finite().min(0).max(1),
                foreground: z.boolean().optional(),
              })
              .strict(),
          )
          .max(64)
          .optional()
          .describe('Prompt points in clip-box fractions; defaults to seed as one foreground point.'),
        box: z
          .tuple([z.number().finite().min(0).max(1), z.number().finite().min(0).max(1), z.number().finite().min(0).max(1), z.number().finite().min(0).max(1)])
          .optional()
          .describe('Prompt box in clip-box fractions: x0, y0, x1, y1.'),
        threshold: z.number().finite().optional().describe('Mask logit threshold (default 0).'),
        everyFrame: z.boolean().optional().describe('Run MobileSAM on every sampled frame instead of the first frame only (slow).'),
      })
      .strict()
      .optional()
      .describe('MobileSAM promptable segmentation (BM8): the prompt mask seeds the first frame and the built-in segmenter follows it through the clip.'),
    store: z.boolean().default(true).describe('Save the solved isolation on the clip (subject.set); false only returns the outline.'),
  })
  .strict();

function subjectTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'subject',
    title: 'subject',
    description:
      'Isolate a picture clip\'s subject automatically (Roto Brush equivalent): segment the clip\'s frames from the background (seed point or largest region, tolerance, edge snap), trace and resample the outline, and store the isolation on the clip (subject.set). mode show keeps only the subject (cutout), mode hide removes it; the cutout drives matte compositing and the subject-reveal transition. Returns the solved subject, outline mask, samples, the project and the timeline; subject.remove clears it.',
    inputSchema: SUBJECT,
    annotations: { title: 'subject', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: async (args) => {
      const parsed = SUBJECT.parse(args);
      return withStore(deps, parsed.project, async (store) => {
        const root = resolve(store.dir);
        const project = store.read();
        if (parsed.sam?.box !== undefined) {
          const [x0, y0, x1, y1] = parsed.sam.box;
          if (x1 <= x0 || y1 <= y0) throw new XuemintError('INVALID_ARGS', 'The sam.box prompt must satisfy x0 < x1 and y0 < y1.', { box: parsed.sam.box });
        }
        const sam =
          parsed.sam === undefined
            ? undefined
            : {
                ...(parsed.sam.encoder === undefined ? {} : { encoder: isModelPreset(parsed.sam.encoder) ? parsed.sam.encoder : insideProject(root, parsed.sam.encoder, 'sam.encoder') }),
                ...(parsed.sam.decoder === undefined ? {} : { decoder: isModelPreset(parsed.sam.decoder) ? parsed.sam.decoder : insideProject(root, parsed.sam.decoder, 'sam.decoder') }),
                ...(parsed.sam.points === undefined ? {} : { points: parsed.sam.points }),
                ...(parsed.sam.box === undefined ? {} : { box: parsed.sam.box }),
                ...(parsed.sam.threshold === undefined ? {} : { threshold: parsed.sam.threshold }),
                ...(parsed.sam.everyFrame === undefined ? {} : { everyFrame: parsed.sam.everyFrame }),
              };
        const solved = await isolateSubject(project, root, {
          clipId: parsed.clipId,
          seed: parsed.seed ?? null,
          tolerance: parsed.tolerance,
          feather: parsed.feather,
          edgeSnap: parsed.edgeSnap,
          mode: parsed.mode,
          points: parsed.points,
          ...(parsed.refine === undefined ? {} : { refine: parsed.refine }),
          ...(parsed.helper === undefined ? {} : { helper: parsed.helper }),
          ...(parsed.model === undefined ? {} : { model: { ...parsed.model, path: insideProject(root, parsed.model.path, 'model') } }),
          ...(sam === undefined ? {} : { sam }),
        });
        const base = {
          clipId: parsed.clipId,
          subject: solved.subject,
          mask: solved.mask,
          samples: solved.samples,
        };
        if (!parsed.store) {
          return { ok: true, revision: project.revision, data: { ...base, stored: false } };
        }
        const outcome = await store.apply({
          ops: [
            {
              op: 'subject.set',
              args: {
                clipId: parsed.clipId,
                seed: solved.subject.seed,
                tolerance: solved.subject.tolerance,
                feather: solved.subject.feather,
                edgeSnap: solved.subject.edgeSnap,
                mode: solved.subject.mode,
                coverage: solved.subject.coverage,
                maskId: solved.subject.maskId,
                path: solved.subject.path,
              },
            },
          ],
          baseRevision: parsed.baseRevision,
          author: deps.author ?? DEFAULT_AUTHOR,
        });
        const storedClip = [...outcome.project.tracks, ...outcome.project.compositions.flatMap((comp) => comp.tracks)]
          .flatMap((track) => track.clips)
          .find((candidate) => candidate.id === parsed.clipId);
        return {
          ok: true,
          revision: outcome.project.revision,
          data: {
            ...base,
            subject: storedClip?.subject ?? solved.subject,
            stored: true,
            project: outcome.project,
            timeline: timelineOf(outcome.project),
          },
        };
      });
    },
  };
}

const WARP_MESH = z
  .object({
    cols: z.number().int().min(WARP_MESH_MIN).max(WARP_MESH_MAX).describe('Grid columns 2..8.'),
    rows: z.number().int().min(WARP_MESH_MIN).max(WARP_MESH_MAX).describe('Grid rows 2..8.'),
    points: z
      .array(WarpPointSchema)
      .min(WARP_MESH_MIN * WARP_MESH_MIN)
      .max(WARP_MESH_MAX * WARP_MESH_MAX)
      .optional()
      .describe('Rest grid points in row-major order (cols × rows); omit for a regular grid.'),
    keyframes: z
      .array(WarpMeshKeySchema)
      .max(WARP_KEYS_MAX)
      .default([])
      .describe('Moved grid points on the clip-local clock: [{at, points}].'),
  })
  .strict();

const WARP = z
  .object({
    project: z.string().min(1).describe('Project directory name.'),
    baseRevision: z.number().int().nonnegative().optional().describe('Revision the edit is based on; refuses a stale edit.'),
    clipId: z.string().min(1).describe('The picture clip to warp.'),
    pins: z
      .array(WarpPinSchema)
      .max(WARP_PINS_MAX)
      .optional()
      .describe('Puppet pins: [{x, y, keyframes: [{at, x, y}]}] — rest position plus keyframed moved positions (empty keyframes anchor the pin).'),
    mesh: WARP_MESH.nullable()
      .optional()
      .describe('Control mesh: {cols, rows, points?, keyframes: [{at, points}]} — a cols×rows grid of rest points with keyframed moved points.'),
    liquify: z
      .array(LiquifyStrokeSchema)
      .max(WARP_STROKES_MAX)
      .optional()
      .describe('Liquify strokes: [{mode push|pinch|bulge|twirl, x, y, radius, strength, dx, dy, keyframes}] — local pushes, pinches, bulges and twirls.'),
    store: z.boolean().default(true).describe('Save the warp on the clip (warp.set); false only returns it.'),
  })
  .strict();

function warpTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'warp',
    title: 'warp',
    description:
      'Warp a picture clip with control points: puppet pins [{x, y, keyframes: [{at, x, y}]}] (moving-least-squares similarity), a control mesh {cols, rows, points?, keyframes: [{at, points}]} (triangular grid warp) and liquify strokes [{mode push|pinch|bulge|twirl, x, y, radius, strength, dx, dy, keyframes}] — all keyframed on the clip-local clock. Stores the warp on the clip (warp.set); the renderer bakes the deformation into the clip\'s source frames and the Stage previews it; warp.remove clears it. Returns the stored warp, the project and the timeline.',
    inputSchema: WARP,
    annotations: { title: 'warp', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: async (args) => {
      const parsed = WARP.parse(args);
      return withStore(deps, parsed.project, async (store) => {
        const project = store.read();
        const tracks = [...project.tracks, ...project.compositions.flatMap((comp) => comp.tracks)];
        let clip: Clip | undefined;
        for (const track of tracks) {
          const found = track.clips.find((candidate) => candidate.id === parsed.clipId);
          if (found !== undefined) {
            clip = found;
            break;
          }
        }
        if (clip === undefined) {
          throw new XuemintError('CLIP_NOT_FOUND', `No clip ${parsed.clipId} in this project.`, { clipId: parsed.clipId });
        }
        if (
          clip.adjustment ||
          clip.nullObject ||
          clip.text !== null ||
          clip.shape !== null ||
          clip.model !== null ||
          clip.particles !== null ||
          clip.waveform !== null ||
          clip.compId !== null ||
          clip.assetId === null
        ) {
          throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} has no source media to warp; warp is for asset picture clips.`, {
            clipId: clip.id,
          });
        }
        const asset = project.assets.find((candidate) => candidate.id === clip.assetId);
        if (asset === undefined) {
          throw new XuemintError('ASSET_NOT_FOUND', `No asset ${clip.assetId} in this project.`, { assetId: clip.assetId });
        }
        if (asset.kind !== 'video' && asset.kind !== 'image') {
          throw new XuemintError('INVALID_ARGS', `Asset ${asset.id} is not picture media; warp deforms video or image assets.`, {
            assetId: asset.id,
          });
        }
        const parsedWarp = WarpSchema.safeParse({
          pins: parsed.pins ?? [],
          mesh:
            parsed.mesh === null || parsed.mesh === undefined
              ? null
              : {
                  cols: parsed.mesh.cols,
                  rows: parsed.mesh.rows,
                  points: parsed.mesh.points ?? regularMeshPoints(parsed.mesh.cols, parsed.mesh.rows),
                  keyframes: parsed.mesh.keyframes,
                },
          liquify: parsed.liquify ?? [],
        });
        if (!parsedWarp.success) {
          throw new XuemintError('INVALID_ARGS', `Invalid warp: ${parsedWarp.error.issues.map((issue) => issue.message).join('; ')}`, {
            clipId: parsed.clipId,
            issues: parsedWarp.error.issues,
          });
        }
        const warp: Warp = parsedWarp.data;
        const problem = warpProblem(warp, clip.duration);
        if (problem !== null) throw new XuemintError('INVALID_ARGS', problem, { clipId: parsed.clipId });
        if (!parsed.store) {
          return { ok: true, revision: project.revision, data: { clipId: parsed.clipId, warp, stored: false } };
        }
        const outcome = await store.apply({
          ops: [
            {
              op: 'warp.set',
              args: { clipId: parsed.clipId, pins: warp.pins, mesh: warp.mesh, liquify: warp.liquify },
            },
          ],
          baseRevision: parsed.baseRevision,
          author: deps.author ?? DEFAULT_AUTHOR,
        });
        const storedClip = [...outcome.project.tracks, ...outcome.project.compositions.flatMap((comp) => comp.tracks)]
          .flatMap((track) => track.clips)
          .find((candidate) => candidate.id === parsed.clipId);
        return {
          ok: true,
          revision: outcome.project.revision,
          data: {
            clipId: parsed.clipId,
            warp: storedClip?.warp ?? warp,
            stored: true,
            project: outcome.project,
            timeline: timelineOf(outcome.project),
          },
        };
      });
    },
  };
}

function getDefinition(name: string) {
  const definition = registry.get(name);
  if (definition === undefined) {
    throw new XuemintError('UNKNOWN_OP', `No operation is registered as ${name}.`, { op: name });
  }
  return definition;
}

/* The creative catalog, shared with the panel: the tool cannot offer an id the panel lacks. */
const PRESET_IDS = [
  ...ALL_TEXT_PRESETS,
  ...STICKER_PRESETS,
  ...EFFECT_PRESETS,
  ...VFX_PRESETS,
  ...TRANSITION_PRESETS,
  ...FILTER_PRESETS,
  ...CAPTION_PRESETS,
  ...TEMPLATE_PRESETS,
  ...SPEED_RAMP_PRESETS,
].map((preset) => preset.id) as [string, ...string[]];

const PRESET_APPLY = z
  .object({
    project: PROJECT.optional(),
    baseRevision: BASE_REVISION,
    preset: z.enum(PRESET_IDS).describe('The named preset to apply.'),
    at: z
      .number()
      .finite()
      .nonnegative()
      .optional()
      .describe('Where a title, sticker or template starts, in seconds. Defaults to 0.'),
    value: z.string().max(1500).optional().describe('The words a text preset carries. Defaults to the preset\'s sample words, or its name.'),
    clipId: z.string().min(1).optional().describe('Aim a grade, effect or speed ramp at one clip. Omit for every picture clip.'),
  })
  .strict();

/**
 * One named creative preset in one call: text looks, stickers, picture effects, grades,
 * caption looks, speed ramps and whole-film templates. The same catalogue the panel browses, so the film
 * gets the exact look the interface would have produced.
 */
function presetTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'preset_apply',
    title: 'preset.apply',
    description:
      'Apply one named creative preset. text-* (212 looks across titles, kinetic, cinematic, neon, retro, social, minimal, subtitles, lower thirds, outros, glow, outline, shadow, extrude, chroma, texture, mask, blend and motion — the effect looks carry glow halos, double outlines, frames, 3D extrude, RGB split, textures, shadow stacks, masks, blend modes, easing and exits) dresses a title (pass at and value); sticker-* places drawn art (pass at); fx-* (104 camera motions across motion, cinematic, zoom, pan, whip, shake, beat, tilt, drift and social) moves the picture; filter-* grades it; caption-* styles the caption track; template-* dresses the whole film at at. vfx-* (72 visual FX across glitch, light, blur, stylize, distort, film) sets clip effects; trans-* (53 transitions across fades, slides, wipes, zoom, energy, matte) sets arrival transition; ramp-* (4 speed ramps: ramp-fast-in, ramp-slow-mo, ramp-freeze, ramp-whip — bezier speed keys scaled to the clip duration) sets the clip speed ramp; grades, motions, VFX and ramps land on clipId when given, otherwise every picture clip.',
    inputSchema: PRESET_APPLY,
    annotations: { title: 'preset.apply', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: async (args) => {
      const parsed = PRESET_APPLY.parse(args);
      if (parsed.project === undefined) {
        return failure(
          new XuemintError('INVALID_ARGS', 'missing required argument "project": pass the project directory.', {}),
        );
      }
      return withStore(deps, parsed.project, async (store) => {
        const author = deps.author ?? DEFAULT_AUTHOR;
        const kind = presetKind(parsed.preset);
        if (kind === 'sticker') {
          /* The art is drawn on demand and imported like any other image asset. The import bumps
             the revision, so the caller's base revision is checked against the project before
             the import and the clip ops then apply on the post-import revision. */
          const before = store.read();
          if (parsed.baseRevision !== undefined && parsed.baseRevision !== before.revision) {
            throw new XuemintError(
              'STALE_REVISION',
              `This batch was built on revision ${parsed.baseRevision}, but the project is at revision ${before.revision}. Read the project again and re-apply.`,
              { baseRevision: parsed.baseRevision, currentRevision: before.revision },
            );
          }
          const png = stickerPng(parsed.preset);
          if (png === null) throw new XuemintError('INVALID_ARGS', `No sticker named ${parsed.preset}.`, {});
          const assets = join(store.dir, 'assets');
          await mkdir(assets, { recursive: true });
          const temporary = join(assets, `sticker-${parsed.preset}-${randomUUID()}.png`);
          await writeFile(temporary, png, { flag: 'wx', mode: 0o600 });
          let asset;
          try {
            asset = await store.importAsset(temporary, { kind: 'user', name: parsed.preset.replace(/^sticker-/, '') } as Author);
          } finally {
            await rm(temporary, { force: true });
          }
          const project = store.read();
          const track = project.tracks.find((candidate) => candidate.kind === 'video' && !candidate.locked);
          const trackId = track?.id ?? newId('trk');
          const ops = [
            ...(track === undefined ? [{ op: 'track.add', args: { id: trackId, kind: 'video' } }] : []),
            {
              op: 'clip.add',
              args: {
                trackId,
                assetId: asset.id,
                start: parsed.at ?? 0,
                /* A sticker is a still: it sits for three seconds like a title, whatever the probe says. */
                duration: 3,
                scale: 0.35,
              },
            },
          ];
          const outcome = await store.apply({ ops, baseRevision: project.revision, author });
          return { ok: true, revision: outcome.project.revision, data: changed(outcome.project) };
        }
        const project = store.read();
        const ops = presetOps(project, {
          preset: parsed.preset,
          ...(parsed.at === undefined ? {} : { at: parsed.at }),
          ...(parsed.value === undefined ? {} : { value: parsed.value }),
          ...(parsed.clipId === undefined ? {} : { clipId: parsed.clipId }),
        });
        if (ops.length === 0) {
          return failure(
            new XuemintError('INVALID_ARGS', `Preset ${parsed.preset} found no clip to dress.`, { preset: parsed.preset }),
          );
        }
        const outcome = await store.apply({ ops, baseRevision: parsed.baseRevision, author });
        return { ok: true, revision: outcome.project.revision, data: changed(outcome.project) };
      });
    },
  };
}

const FONT_IMPORT = z
  .object({
    project: PROJECT,
    file: z.string().min(1).describe('Path to a .ttf or .otf font file; absolute, or relative to the server working directory.'),
  })
  .strict();

function fontImportTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'font_import',
    title: 'font.import',
    description:
      'Bundle a .ttf or .otf font file into the project so titles and captions can use its family even where it is not installed. Returns the font record, including the variation axes (fvar) of a variable font; set them on text with fontVariations.',
    inputSchema: FONT_IMPORT,
    annotations: { title: 'font.import', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      const parsed = FONT_IMPORT.parse(args);
      return withStore(deps, parsed.project, async (store) => {
        const font = await store.importFont(resolve(deps.cwd ?? process.cwd(), parsed.file), deps.author ?? DEFAULT_AUTHOR);
        const project = store.read();
        return { ok: true, revision: project.revision, data: { ...changed(project), font } };
      });
    },
  };
}

const LUT_IMPORT = z
  .object({
    project: PROJECT,
    file: z.string().min(1).describe('Path to a .cube 3D LUT file; absolute, or relative to the server working directory.'),
    name: z.string().min(1).max(80).optional().describe('Display name for the LUT; defaults to the file name without its extension.'),
  })
  .strict();

function lutImportTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'lut_import',
    title: 'lut.import',
    description:
      'Import a .cube 3D LUT file into the project so picture clips can grade through it (clip_update grade {lut: {id, intensity}}). Returns the LUT record.',
    inputSchema: LUT_IMPORT,
    annotations: { title: 'lut.import', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      const parsed = LUT_IMPORT.parse(args);
      return withStore(deps, parsed.project, async (store) => {
        const lut = await store.importLut(
          resolve(deps.cwd ?? process.cwd(), parsed.file),
          deps.author ?? DEFAULT_AUTHOR,
          parsed.name,
        );
        const project = store.read();
        return { ok: true, revision: project.revision, data: { ...changed(project), lut } };
      });
    },
  };
}

const CREATE_PROJECT = z
  .object({
    project: z
      .string()
      .min(1)
      .describe('Directory for the new project: absolute, or relative to the server working directory. It must not already hold a project.json.'),
    name: z.string().trim().min(1).max(100).optional().describe('Display name; defaults to the directory name.'),
    width: z.number().int().positive().max(16384).optional().describe('Canvas width in pixels; defaults to 1920.'),
    height: z.number().int().positive().max(16384).optional().describe('Canvas height in pixels; defaults to 1080.'),
    fps: z.number().finite().positive().max(240).optional().describe('Frame rate; defaults to 30.'),
    background: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional().describe('Six-digit hex canvas colour behind every clip; defaults to #000000 (black).'),
    transparentBackground: z.boolean().optional().describe('True when the canvas has no background colour: the Stage shows a checkerboard, stills are RGBA PNGs and alpha-capable renders carry a transparent plate. Defaults to false.'),
    proxies: z.boolean().optional().describe('True when stills and renders read low-resolution proxy copies of the video assets (generated under .xuemint/proxies/). Defaults to false.'),
    color: ColorSettingsUpdateSchema.optional().describe('Managed colour: workingSpace (srgb, rec709, rec2020, p3, acescg), output (srgb, rec709, rec2020, p3, hdr10, hlg), float (32-bit float processing) and hdr { maxCll, maxFall, masteringDisplay }. Defaults to the neutral sRGB pipeline.'),
  })
  .strict();

/**
 * The start of the workflow: a new empty project on disk at revision 0, with one empty video
 * and one empty audio track so `asset_import` and `clip_add` can follow straight away.
 */
function projectCreateTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'project_create',
    title: 'project.create',
    description:
      'Create a new empty project directory and write its first document (revision 0, one empty video and one empty audio track). Pass the directory as project; refuses a directory that already holds a project.json. Follow with asset_import, then track_add or clip_add.',
    inputSchema: CREATE_PROJECT,
    annotations: { title: 'project.create', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: async (args) => {
      try {
        const parsed = CREATE_PROJECT.parse(args);
        const target = resolve(deps.cwd ?? process.cwd(), parsed.project);
        if (deps.allowDir !== undefined && !deps.allowDir(target)) {
          throw new XuemintError('FORBIDDEN_HOST', "That project is outside this server's root.", { path: target });
        }
        const project = await createProjectAt(target, {
          ...(parsed.name === undefined ? {} : { name: parsed.name }),
          ...(parsed.width === undefined ? {} : { width: parsed.width }),
          ...(parsed.height === undefined ? {} : { height: parsed.height }),
          ...(parsed.fps === undefined ? {} : { fps: parsed.fps }),
          ...(parsed.background === undefined ? {} : { background: parsed.background }),
          ...(parsed.transparentBackground === undefined ? {} : { transparentBackground: parsed.transparentBackground }),
          ...(parsed.proxies === undefined ? {} : { proxies: parsed.proxies }),
          ...(parsed.color === undefined ? {} : { color: parsed.color }),
          starterTracks: true,
        });
        return { ok: true, revision: project.revision, data: changed(project) };
      } catch (error) {
        return failure(error);
      }
    },
  };
}

const ASSET_TRIM = z
  .object({
    start: z.number().min(0).optional().describe('First second to keep. Defaults to 0.'),
    end: z.number().positive().optional().describe('Second to stop at. Give end or duration, not both.'),
    duration: z.number().positive().optional().describe('Length of the kept window in seconds.'),
  })
  .strict();

const ASSET_REFRAME = z
  .object({
    aspect: z.string().min(3).max(12).optional().describe('Target aspect ratio such as 9:16, 16:9, 1:1, 4:5, 3:4 or 4:3. Without width/height the longer source side is kept.'),
    focusX: z.number().min(0).max(1).optional().describe('Horizontal crop focus: 0 = left, 0.5 = centre (default), 1 = right.'),
    focusY: z.number().min(0).max(1).optional().describe('Vertical crop focus: 0 = top, 0.5 = centre (default), 1 = bottom.'),
    width: z.number().int().min(16).max(8192).optional().describe('Output width in pixels (evened down).'),
    height: z.number().int().min(16).max(8192).optional().describe('Output height in pixels (evened down).'),
  })
  .strict();

const ASSET_IMPORT = z
  .object({
    project: PROJECT,
    file: z.string().min(1).describe('Path to a video, audio, image or 3D model (.obj, .gltf, .glb) file; absolute, or relative to the server working directory.'),
    origin: AssetOriginSchema.optional().describe('Where the file came from, recorded as provenance. Defaults to local.'),
    sourceUrl: z.string().max(2048).optional().describe('Original URL when the file was downloaded.'),
    license: z.string().max(200).optional().describe('License of the file.'),
    credit: z.string().max(500).optional().describe('Credit line for the file.'),
    trim: ASSET_TRIM.optional().describe('Cut a window out of a video or audio file before importing (video/audio only).'),
    reframe: ASSET_REFRAME.optional().describe('Cover-scale and crop a video or image to another aspect ratio or size around a focus point before importing.'),
  })
  .strict();

const PREP_EXTENSION: Record<PreparedMedia['kind'], string> = { video: '.mp4', audio: '.m4a', image: '.png', model: '.obj', html: '.html' };

function assetImportTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'asset_import',
    title: 'asset.import',
    description:
      'Import a video, audio, image or 3D model (.obj, .gltf, .glb) file into the project and return the asset record (id, kind, duration, width, height, hasAudio, path). A model asset is placed as a model clip (clip_add with model: {yaw, pitch, roll, spin, size, color, ambient, wireframe, keys}). Optional trim {start?, end?, duration?} cuts a video/audio window and reframe {aspect?, focusX?, focusY?, width?, height?} crop-scales a video/image (cover fit, long source side kept when only aspect is given) into a derived file first, so the project only stores the prepared cut. The same bytes import once (sha256 dedupe). Importing does not place anything: add a clip with clip_add or project_apply.',
    inputSchema: ASSET_IMPORT,
    annotations: { title: 'asset.import', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      const parsed = ASSET_IMPORT.parse(args);
      return withStore(deps, parsed.project, async (store) => {
        const meta = {
          ...(parsed.origin === undefined ? {} : { origin: parsed.origin }),
          ...(parsed.sourceUrl === undefined ? {} : { sourceUrl: parsed.sourceUrl }),
          ...(parsed.license === undefined ? {} : { license: parsed.license }),
          ...(parsed.credit === undefined ? {} : { credit: parsed.credit }),
        };
        const source = resolve(deps.cwd ?? process.cwd(), parsed.file);
        let file = source;
        let workDir: string | undefined;
        let prepared: PreparedMedia | undefined;
        try {
          if (parsed.trim !== undefined || parsed.reframe !== undefined) {
            try {
              await stat(source);
            } catch (error) {
              throw new XuemintError('IO_FAILED', `Could not read "${source}".`, { path: source, cause: String(error) });
            }
            const probe = await probeMedia(source);
            workDir = await mkdtemp(join(tmpdir(), 'xuemint-import-'));
            const derived = join(workDir, `prepared${PREP_EXTENSION[probe.kind]}`);
            prepared = await prepMedia(source, derived, {
              ...(parsed.trim === undefined ? {} : { trim: parsed.trim }),
              ...(parsed.reframe === undefined ? {} : { reframe: parsed.reframe }),
            });
            file = derived;
          }
          const asset = await store.importAsset(file, deps.author ?? DEFAULT_AUTHOR, meta);
          const project = store.read();
          const info = prepared === undefined
            ? {}
            : {
                prepared: {
                  trimmed: prepared.trimmed,
                  reframed: prepared.reframed,
                  width: prepared.width,
                  height: prepared.height,
                  duration: prepared.duration,
                },
              };
          return { ok: true, revision: project.revision, data: { ...changed(project), asset, ...info } };
        } finally {
          if (workDir !== undefined) await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
        }
      });
    },
  };
}

const LIBRARY_LIST = z
  .object({
    q: z.string().max(100).optional().describe('Words to match in the item name, description, tags or category.'),
    kind: z.enum(['image', 'video', 'audio']).optional().describe('Only stills, clips or sounds.'),
    tag: z.string().max(40).optional().describe('Only items carrying this tag (whoosh, impact, riser, foley, ambience, drums, music, loop, bpm, ...).'),
    category: z.string().max(40).optional().describe('Only items in this family: whoosh, impact, riser, foley, ambience, drums, music, tone, still or clip.'),
    bpm: z.number().finite().min(20).max(400).optional().describe('Only items at this tempo in BPM.'),
    bpmMin: z.number().finite().min(20).max(400).optional().describe('Only items at or above this tempo in BPM.'),
    bpmMax: z.number().finite().min(20).max(400).optional().describe('Only items at or below this tempo in BPM.'),
    orientation: z.enum(['landscape', 'portrait', 'square', 'none']).optional(),
  })
  .strict();

function libraryListTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'library_list',
    title: 'library.list',
    description:
      'Search the free library of stills, clips, SFX and music beds by words, kind, tag, category or BPM. Each item carries id, name, kind, duration, tags, bpm, category, loop and description; preview it at api/library/<id>/file. Import one into the project with library_import.',
    inputSchema: LIBRARY_LIST,
    annotations: { title: 'library.list', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      try {
        const parsed = LIBRARY_LIST.parse(args);
        const items = await readLibrary(parsed);
        return { ok: true, revision: 0, data: { items } };
      } catch (error) {
        return failure(error);
      }
    },
  };
}

const LIBRARY_IMPORT = z
  .object({ project: PROJECT, id: z.string().min(1).max(80).describe('The library item id from library_list.') })
  .strict();

function libraryImportTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'library_import',
    title: 'library.import',
    description:
      'Import one free-library item (a still, clip, SFX or music bed from library_list) into the project as an asset and return the asset record (id, kind, duration, path). Importing does not place anything: add a clip with clip_add or project_apply.',
    inputSchema: LIBRARY_IMPORT,
    annotations: { title: 'library.import', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      const parsed = LIBRARY_IMPORT.parse(args);
      return withStore(deps, parsed.project, async (store) => {
        const asset = await importLibraryItem(store, parsed.id);
        const project = store.read();
        return { ok: true, revision: project.revision, data: { ...changed(project), asset } };
      });
    },
  };
}

const REGISTRY_LIST = z
  .object({
    q: z.string().max(200).optional().describe('Words to match against ids, names, descriptions, tags and categories (all words must match).'),
    kind: z.enum(['block', 'component']).optional().describe('Narrow to blocks (self-contained scenes and title cards) or components (effects, transitions, grades, captions, ramps).'),
    tag: z.string().min(1).max(60).optional().describe('Only entries carrying this tag.'),
    category: z.string().min(1).max(60).optional().describe('Only entries in this category.'),
  })
  .strict();

function registryListTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'registry_list',
    title: 'registry.list',
    description:
      'Search the installable block registry: curated text looks, VFX, transitions, camera moves, grades, caption styles, templates, speed ramps and hand-built multi-layer blocks (lower-third, title-card, end-card, chapter-card, quote-card, stat-card, countdown, progress-bar, subscribe-bug, social-handle, watermark, letterbox-bars, color-wash, film-grain-overlay, vignette-overlay). Each entry carries id, name, kind, category, description and tags. Install one with registry_install.',
    inputSchema: REGISTRY_LIST,
    annotations: { title: 'registry.list', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      try {
        const parsed = REGISTRY_LIST.parse(args);
        const entries = searchRegistry(parsed.q ?? '', {
          ...(parsed.kind === undefined ? {} : { kind: parsed.kind }),
          ...(parsed.tag === undefined ? {} : { tag: parsed.tag }),
          ...(parsed.category === undefined ? {} : { category: parsed.category }),
        });
        return { ok: true, revision: 0, data: { count: entries.length, categories: registryCategories(), entries } };
      } catch (error) {
        return failure(error);
      }
    },
  };
}

const REGISTRY_INSTALL = z
  .object({
    project: PROJECT,
    id: z.string().min(1).max(80).describe('The registry entry id from registry_list.'),
    at: z.number().finite().nonnegative().optional().describe('Seconds on the timeline where the block starts (default 0).'),
    duration: z.number().finite().positive().max(3600).optional().describe('Length of the installed block in seconds (default 3 for composite blocks).'),
    value: z.string().max(500).optional().describe('Words a text-bearing block carries.'),
    clipId: z.string().min(1).optional().describe('Aim a clip-scoped preset (vfx, transition, effect, filter, ramp) at one clip instead of every picture clip.'),
    baseRevision: BASE_REVISION,
  })
  .strict();

function registryInstallTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'registry_install',
    title: 'registry.install',
    description:
      'Install one registry entry (from registry_list) into the project as ordinary editable layers: a preset expands through the creative catalogues, a composite block builds its shape and text layers on the timeline. Returns the entry id, operation count, the created track/clip ids when the block made layers, and the updated project.',
    inputSchema: REGISTRY_INSTALL,
    annotations: { title: 'registry.install', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: async (args) => {
      const parsed = REGISTRY_INSTALL.parse(args);
      return withStore(deps, parsed.project, async (store) => {
        const author = deps.author ?? DEFAULT_AUTHOR;
        const project = store.read();
        const install = installRegistryEntry(project, parsed.id, {
          ...(parsed.at === undefined ? {} : { at: parsed.at }),
          ...(parsed.duration === undefined ? {} : { duration: parsed.duration }),
          ...(parsed.value === undefined ? {} : { value: parsed.value }),
          ...(parsed.clipId === undefined ? {} : { clipId: parsed.clipId }),
        });
        const outcome = await store.apply({
          ops: install.ops,
          ...(parsed.baseRevision === undefined ? {} : { baseRevision: parsed.baseRevision }),
          author,
        });
        return {
          ok: true,
          revision: outcome.project.revision,
          data: {
            ...changed(outcome.project),
            entry: install.entry,
            ops: install.ops.length,
            ...(install.trackId === undefined ? {} : { trackId: install.trackId }),
            ...(install.clipId === undefined ? {} : { clipId: install.clipId }),
            ...(install.start === undefined ? {} : { start: install.start }),
          },
        };
      });
    },
  };
}

const CONTROL = z
  .object({
    action: z
      .enum(['list', 'describe', 'execute', 'state'])
      .describe('list the command catalog, describe one command, execute one command against a project, or read the project state.'),
    project: PROJECT.optional().describe('Project directory (required for execute and state).'),
    command: z.string().min(1).max(80).optional().describe('Control command id (required for describe and execute).'),
    params: z.record(z.string(), z.unknown()).optional().describe('Command parameters for execute, matching the schema describe returns.'),
    q: z.string().max(200).optional().describe('Words to filter list results over id, label and description.'),
    readOnly: z.boolean().optional().describe('Only list read-only commands.'),
  })
  .strict();

function controlTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'control',
    title: 'control',
    description:
      'The scriptable control channel: list the stable control command catalog (project.status/state/undo/redo/update, timeline.clear, track.add/update/remove, clip.add/update/move/trim/split/remove/duplicate/setText, text.add, shape.add, particles.add, adjustment.add, null.add, preset.apply, registry.install, audio.fx, carve, comp.add/remove, marker.add), describe one command with its JSON Schema, execute one command against a project as one undoable batch, or read the editor state (revision, tracks, clips, selection, markers, history).',
    inputSchema: CONTROL,
    annotations: { title: 'control', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: async (args) => {
      try {
        const parsed = CONTROL.parse(args);
        if (parsed.action === 'list') {
          const commands = listControlCommands({
            ...(parsed.q === undefined ? {} : { q: parsed.q }),
            ...(parsed.readOnly === undefined ? {} : { readOnly: parsed.readOnly }),
          });
          return { ok: true, revision: 0, data: { count: commands.length, commands } };
        }
        if (parsed.action === 'describe') {
          if (parsed.command === undefined) throw new XuemintError('INVALID_ARGS', 'control describe needs a command id.', {});
          const described = describeControlCommand(parsed.command);
          if (described === undefined) {
            throw new XuemintError('INVALID_ARGS', `No control command "${parsed.command}". List them with control list.`, { id: parsed.command });
          }
          return { ok: true, revision: 0, data: described };
        }
        if (parsed.project === undefined) {
          throw new XuemintError('INVALID_ARGS', `control ${parsed.action} needs a project directory.`, {});
        }
        if (parsed.action === 'state') {
          return await withStore(deps, parsed.project, async (store) => {
            const outcome = await runControlCommand(store, 'project.state', {}, deps.author ?? DEFAULT_AUTHOR);
            return { ok: true, revision: outcome.project.revision, data: { state: outcome.result } };
          });
        }
        if (parsed.command === undefined) throw new XuemintError('INVALID_ARGS', 'control execute needs a command id.', {});
        const commandId = parsed.command;
        const commandParams = parsed.params ?? {};
        return await withStore(deps, parsed.project, async (store) => {
          const outcome = await runControlCommand(store, commandId, commandParams, deps.author ?? DEFAULT_AUTHOR);
          return {
            ok: true,
            revision: outcome.project.revision,
            data: { ...changed(outcome.project), command: outcome.command, result: outcome.result, ops: outcome.ops },
          };
        });
      } catch (error) {
        return failure(error);
      }
    },
  };
}

const PROJECT_LINT = z
  .object({
    project: PROJECT,
    includeInfo: z.boolean().optional().describe('Include info findings such as empty tracks and unused assets (default true).'),
    minContrast: z.number().finite().min(1).max(21).optional().describe('Minimum contrast ratio for normal-size text (default 4.5); large text uses 3.'),
    strict: z.boolean().optional().describe('Treat warnings as failures in the passed flag.'),
  })
  .strict();

function projectLintTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'project_lint',
    title: 'project.lint',
    description:
      'Lint a project document without rendering: dangling asset/composition/matte/parent/group references, missing asset files, clips whose asset kind does not fit their track (silent audio-track clips, audio-only video-track clips), text overflow past the frame, WCAG contrast of text against the background, text fonts not bundled in the project (info), shapes drawn outside the canvas, overlapping captions, fade/transition/keyframe/volume/speed sanity, empty tracks and compositions, unused assets. Returns counts, a passed flag, a ready flag (no errors = ready to render) and the list of findings with rule ids, severities, clip/track/asset ids and hints.',
    inputSchema: PROJECT_LINT,
    annotations: { title: 'project.lint', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      const parsed = PROJECT_LINT.parse(args);
      return withStore(deps, parsed.project, async (store) => {
        const project = store.read();
        const report = lintProject(project, {
          root: store.dir,
          ...(parsed.includeInfo === undefined ? {} : { includeInfo: parsed.includeInfo }),
          ...(parsed.minContrast === undefined ? {} : { minContrast: parsed.minContrast }),
        });
        const passed = report.errors === 0 && (parsed.strict !== true || report.warnings === 0);
        return {
          ok: true,
          revision: project.revision,
          data: { ...lintSummary(report), passed, strict: parsed.strict === true, ready: report.errors === 0, issues: report.issues },
        };
      });
    },
  };
}

const TIMECODE = z
  .object({
    action: z.enum(['format', 'parse']).describe('format seconds as SMPTE timecode, or parse a timecode into frames and seconds.'),
    value: z
      .union([z.number().finite().nonnegative(), z.string().min(1).max(32)])
      .describe('Seconds for format, or a timecode like "00:01:00:02" / "00;01;00;02" for parse.'),
    fps: z.number().finite().positive().max(1000).describe('Frame rate; NTSC rates (23.976, 29.97, 59.94) map to their exact n/1001 fraction.'),
    dropFrame: z.boolean().optional().describe('Use drop-frame timecode (default on for 29.97/59.94).'),
  })
  .strict();

function timecodeTool(): ToolDefinition {
  return {
    name: 'timecode',
    title: 'timecode',
    description:
      'Format seconds as SMPTE timecode or parse a timecode back to frames and seconds, with exact rational frame rates (24000/1001, 30000/1001, 60000/1001), drop-frame labels for 29.97/59.94 and the integer frame clock.',
    inputSchema: TIMECODE,
    annotations: { title: 'timecode', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      try {
        const parsed = TIMECODE.parse(args);
        const rate = rationalFrameRate(parsed.fps);
        if (parsed.action === 'parse') {
          if (typeof parsed.value !== 'string') throw new XuemintError('INVALID_ARGS', 'timecode parse needs a timecode string.', {});
          const frames = timecodeToFrames(parsed.value, parsed.fps);
          return {
            ok: true,
            revision: 0,
            data: {
              mode: 'parse',
              timecode: parsed.value,
              fps: parsed.fps,
              frames,
              seconds: frames / parsed.fps,
              dropFrame: parsed.value.includes(';') && isDropFrameRate(parsed.fps),
              nominalFps: nominalFrameRate(parsed.fps),
              rate,
            },
          };
        }
        if (typeof parsed.value !== 'number') throw new XuemintError('INVALID_ARGS', 'timecode format needs seconds as a number.', {});
        const frames = frameClock(parsed.value, parsed.fps);
        const label = formatTimecode(parsed.value, parsed.fps, parsed.dropFrame === undefined ? {} : { dropFrame: parsed.dropFrame });
        return {
          ok: true,
          revision: 0,
          data: {
            mode: 'format',
            seconds: parsed.value,
            fps: parsed.fps,
            frames,
            timecode: label,
            dropFrame: parsed.dropFrame ?? isDropFrameRate(parsed.fps),
            nominalFps: nominalFrameRate(parsed.fps),
            rate,
          },
        };
      } catch (error) {
        return failure(error);
      }
    },
  };
}

function assetListTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'asset_list',
    title: 'asset.list',
    description: 'List the media assets imported into the project with their ids, kinds, paths, durations, dimensions and provenance.',
    inputSchema: PROJECT_ONLY,
    annotations: { title: 'asset.list', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      const { project: given } = PROJECT_ONLY.parse(args);
      return withStore(deps, given, async (store) => {
        const project = store.read();
        return { ok: true, revision: project.revision, data: { assets: project.assets } };
      });
    },
  };
}

/**
 * Marker operations stay reachable through `project_apply` batches (a batch accepts any
 * registered operation), so the beat workflow costs no extra tool slots and the tool list
 * keeps its size. Composition operations (`comp.add`, `comp.update`, `comp.remove`) are marked
 * `expose: false` and stay batch-only for the same reason.
 */
export const BATCH_ONLY_OPS: ReadonlySet<string> = new Set(['marker.add', 'marker.update', 'marker.remove', 'marker.clear', 'marker.fromBeats']);

/** One editing tool per registered operation, then the batch, presets, project and plugin tools. */
export async function buildTools(deps: ToolDeps): Promise<ToolDefinition[]> {
  const editing = opNames()
    .filter((name) => !BATCH_ONLY_OPS.has(name) && getDefinition(name).expose !== false)
    .map((name) => opTool(getDefinition(name), deps));
  const tools = [
    ...editing,
    ...(deps.projectCreate === false ? [] : [projectCreateTool(deps)]),
    assetImportTool(deps),
    assetListTool(deps),
    libraryListTool(deps),
    libraryImportTool(deps),
    registryListTool(deps),
    registryInstallTool(deps),
    controlTool(deps),
    listCommandsTool(),
    describeCommandTool(),
    executeCommandTool(deps),
    getStateTool(deps),
    renderFrameTool(deps),
    screenshotTool(deps),
    projectLintTool(deps),
    timecodeTool(),
    applyTool(deps),
    presetTool(deps),
    fontImportTool(deps),
    lutImportTool(deps),
    readTool(deps),
    undoTool(deps),
    renderTool(deps),
    stillTool(deps),
    vfxListTool(deps),
    beatsTool(deps),
    expressionTool(deps),
    scriptTool(deps),
    runScriptAliasTool(deps),
    interopTool(deps),
    reversePlanTool(deps),
    styleSampleTool(deps),
    captionsTool(deps),
    recutTool(deps),
    audioFxTool(deps),
    carveTool(deps),
    levellerTool(deps),
    audioSectionsTool(deps),
    audioRhythmTool(deps),
    normalizeAudioTool(deps),
    batchRenderTool(deps),
    renderDistributeTool(deps),
    trackTool(deps),
    stabilizeTool(deps),
    subjectTool(deps),
    landmarksTool(deps),
    warpTool(deps),
    ...canvasTools(deps),
    ...motionTools(deps),
  ];
  if (deps.pluginHost !== undefined) {
    const { pluginTools } = await import('./plugins.js');
    tools.push(...(await pluginTools(deps.pluginHost, deps, new Set(tools.map((tool) => tool.name)))));
  }
  return tools;
}
