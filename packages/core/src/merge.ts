import type { Asset, AudioAnalysis, CaptionStyle, Clip, ClipText, ColorSettings, Composition, DataSeries, Font, LayerGroup, Light, Link, Lut, Marker, MotionTrack, Project, Template, Track } from '@xuemint/schema';

export type ConflictKind = 'both-modified' | 'modified-deleted';

/** A field both sides changed. The merge keeps ours and says which field it was. */
export type Conflict = { path: string; kind: ConflictKind; winner: 'ours' | 'theirs' };

export type MergeResult = { project: Project; conflicts: Conflict[] };

type Keyed = { id: string };

/* Documents are JSON, so deep equality is a walk over the same shapes. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, i) => same(item, b[i]));
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) if (!same(left[key], right[key])) return false;
  return true;
}

/* Managed colour merges field by field so a working-space change and an HDR metadata change from two sides both survive. */
function mergeColor(base: ColorSettings, ours: ColorSettings, theirs: ColorSettings, conflicts: Conflict[]): ColorSettings {
  return {
    workingSpace: mergeScalar(base.workingSpace, ours.workingSpace, theirs.workingSpace, 'color/workingSpace', conflicts),
    output: mergeScalar(base.output, ours.output, theirs.output, 'color/output', conflicts),
    float: mergeScalar(base.float, ours.float, theirs.float, 'color/float', conflicts),
    hdr: {
      maxCll: mergeScalar(base.hdr.maxCll, ours.hdr.maxCll, theirs.hdr.maxCll, 'color/hdr/maxCll', conflicts),
      maxFall: mergeScalar(base.hdr.maxFall, ours.hdr.maxFall, theirs.hdr.maxFall, 'color/hdr/maxFall', conflicts),
      masteringDisplay: mergeScalar(base.hdr.masteringDisplay, ours.hdr.masteringDisplay, theirs.hdr.masteringDisplay, 'color/hdr/masteringDisplay', conflicts),
    },
  };
}

/* A field only theirs touched takes their value; both touching it keeps ours and says so. */
function mergeScalar<T>(base: T, ours: T, theirs: T, path: string, conflicts: Conflict[]): T {
  if (same(ours, theirs) || same(theirs, base)) return ours;
  if (same(ours, base)) return theirs;
  conflicts.push({ path, kind: 'both-modified', winner: 'ours' });
  return ours;
}

/**
 * Keyed by `id`: items follow ours' order, theirs' additions come last, and a deletion is a
 * change like any other, so deleting something the other side edited is a conflict ours wins.
 */
function mergeKeyed<T extends Keyed>(
  base: T[],
  ours: T[],
  theirs: T[],
  path: string,
  mergeItem: (baseItem: T, oursItem: T, theirsItem: T, path: string, conflicts: Conflict[]) => T,
  conflicts: Conflict[],
): T[] {
  const before = new Map(base.map((item) => [item.id, item]));
  const other = new Map(theirs.map((item) => [item.id, item]));
  const oursIds = new Set(ours.map((item) => item.id));
  const merged: T[] = [];

  for (const item of ours) {
    const was = before.get(item.id);
    const their = other.get(item.id);
    const itemPath = `${path}/${item.id}`;
    if (was && their) {
      merged.push(mergeItem(was, item, their, itemPath, conflicts));
    } else if (was && !their) {
      /* A deletion on their side wins unless we changed the item, in which case ours stays. */
      if (!same(item, was)) {
        conflicts.push({ path: itemPath, kind: 'modified-deleted', winner: 'ours' });
        merged.push(item);
      }
    } else if (!was && their) {
      if (!same(item, their)) conflicts.push({ path: itemPath, kind: 'both-modified', winner: 'ours' });
      merged.push(item);
    } else {
      merged.push(item);
    }
  }

  for (const item of theirs) {
    if (oursIds.has(item.id)) continue;
    const was = before.get(item.id);
    if (!was) {
      merged.push(item);
    } else if (!same(item, was)) {
      conflicts.push({ path: `${path}/${item.id}`, kind: 'modified-deleted', winner: 'ours' });
    }
  }
  return merged;
}

function mergeOptional<T extends object>(
  target: T,
  keys: readonly (keyof T & string)[],
  base: T,
  ours: T,
  theirs: T,
  path: string,
  conflicts: Conflict[],
): T {
  const record = target as Record<string, unknown>;
  for (const key of keys) {
    const value = mergeScalar(base[key] as unknown, ours[key] as unknown, theirs[key] as unknown, `${path}/${key}`, conflicts);
    if (value === undefined) delete record[key];
    else record[key] = value;
  }
  return target;
}

const TEXT_OPTIONAL = [
  'fontFamily',
  'fontVariations',
  'bold',
  'italic',
  'underline',
  'letterSpacing',
  'uppercase',
  'outlineColor',
  'outlineWidth',
  'shadow',
  'shadowColor',
  'box',
  'boxColor',
  'boxOpacity',
  'boxPadding',
  'x',
  'y',
  'animation',
  'fill',
  'fillColor2',
  'fillAngle',
  'reveal',
  'revealInterval',
  'highlightColor',
  'curve',
  'path',
  'glow',
  'glowColor',
  'glowStrength',
  'outline2Width',
  'outline2Color',
  'frame',
  'frameColor',
  'frameWidth',
  'framePadding',
  'extrude',
  'extrudeAngle',
  'extrudeColor',
  'rgbSplit',
  'rgbAngle',
  'texture',
  'textureStrength',
  'motionBlur',
  'motionBlurAngle',
  'textBlend',
  'shadowLayers',
  'shadowBlur',
  'easing',
  'exitAnimation',
  'exitDuration',
] as const;

function mergeText(
  base: ClipText | null,
  ours: ClipText | null,
  theirs: ClipText | null,
  path: string,
  conflicts: Conflict[],
): ClipText | null {
  /* Adding or removing the whole block is one change; only a block on both sides is merged field by field. */
  if (!base || !ours || !theirs) return mergeScalar(base, ours, theirs, path, conflicts);
  const merged: ClipText = {
    value: mergeScalar(base.value, ours.value, theirs.value, `${path}/value`, conflicts),
    align: mergeScalar(base.align, ours.align, theirs.align, `${path}/align`, conflicts),
    fontSize: mergeScalar(base.fontSize, ours.fontSize, theirs.fontSize, `${path}/fontSize`, conflicts),
    color: mergeScalar(base.color, ours.color, theirs.color, `${path}/color`, conflicts),
    runs: mergeScalar(base.runs, ours.runs, theirs.runs, `${path}/runs`, conflicts),
  };
  /* Clip animators are optional (undefined inherits the track style), so drop the key when both sides leave it unset. */
  const animators = mergeScalar(base.animators, ours.animators, theirs.animators, `${path}/animators`, conflicts);
  if (animators === undefined) delete merged.animators;
  else merged.animators = animators;
  return mergeOptional(merged, TEXT_OPTIONAL, base, ours, theirs, path, conflicts);
}

function mergeCaption(
  base: CaptionStyle | null,
  ours: CaptionStyle | null,
  theirs: CaptionStyle | null,
  path: string,
  conflicts: Conflict[],
): CaptionStyle | null {
  /* Adding or removing the whole block is one change; only a block on both sides is merged field by field. */
  if (!base || !ours || !theirs) return mergeScalar(base, ours, theirs, path, conflicts);
  const merged: CaptionStyle = {
    fontFamily: mergeScalar(base.fontFamily, ours.fontFamily, theirs.fontFamily, `${path}/fontFamily`, conflicts),
    fontSize: mergeScalar(base.fontSize, ours.fontSize, theirs.fontSize, `${path}/fontSize`, conflicts),
    color: mergeScalar(base.color, ours.color, theirs.color, `${path}/color`, conflicts),
    outlineColor: mergeScalar(base.outlineColor, ours.outlineColor, theirs.outlineColor, `${path}/outlineColor`, conflicts),
    outlineWidth: mergeScalar(base.outlineWidth, ours.outlineWidth, theirs.outlineWidth, `${path}/outlineWidth`, conflicts),
    shadow: mergeScalar(base.shadow, ours.shadow, theirs.shadow, `${path}/shadow`, conflicts),
    position: mergeScalar(base.position, ours.position, theirs.position, `${path}/position`, conflicts),
    margin: mergeScalar(base.margin, ours.margin, theirs.margin, `${path}/margin`, conflicts),
    animators: mergeScalar(base.animators, ours.animators, theirs.animators, `${path}/animators`, conflicts),
    fontVariations: mergeScalar(base.fontVariations, ours.fontVariations, theirs.fontVariations, `${path}/fontVariations`, conflicts),
    box: mergeScalar(base.box, ours.box, theirs.box, `${path}/box`, conflicts),
    boxColor: mergeScalar(base.boxColor, ours.boxColor, theirs.boxColor, `${path}/boxColor`, conflicts),
    bold: mergeScalar(base.bold, ours.bold, theirs.bold, `${path}/bold`, conflicts),
    italic: mergeScalar(base.italic, ours.italic, theirs.italic, `${path}/italic`, conflicts),
    underline: mergeScalar(base.underline, ours.underline, theirs.underline, `${path}/underline`, conflicts),
    letterSpacing: mergeScalar(base.letterSpacing, ours.letterSpacing, theirs.letterSpacing, `${path}/letterSpacing`, conflicts),
    uppercase: mergeScalar(base.uppercase, ours.uppercase, theirs.uppercase, `${path}/uppercase`, conflicts),
    shadowColor: mergeScalar(base.shadowColor, ours.shadowColor, theirs.shadowColor, `${path}/shadowColor`, conflicts),
    boxOpacity: mergeScalar(base.boxOpacity, ours.boxOpacity, theirs.boxOpacity, `${path}/boxOpacity`, conflicts),
    boxPadding: mergeScalar(base.boxPadding, ours.boxPadding, theirs.boxPadding, `${path}/boxPadding`, conflicts),
    fill: mergeScalar(base.fill, ours.fill, theirs.fill, `${path}/fill`, conflicts),
    fillColor2: mergeScalar(base.fillColor2, ours.fillColor2, theirs.fillColor2, `${path}/fillColor2`, conflicts),
    fillAngle: mergeScalar(base.fillAngle, ours.fillAngle, theirs.fillAngle, `${path}/fillAngle`, conflicts),
    reveal: mergeScalar(base.reveal, ours.reveal, theirs.reveal, `${path}/reveal`, conflicts),
    revealInterval: mergeScalar(base.revealInterval, ours.revealInterval, theirs.revealInterval, `${path}/revealInterval`, conflicts),
    highlightColor: mergeScalar(base.highlightColor, ours.highlightColor, theirs.highlightColor, `${path}/highlightColor`, conflicts),
    curve: mergeScalar(base.curve, ours.curve, theirs.curve, `${path}/curve`, conflicts),
    glow: mergeScalar(base.glow, ours.glow, theirs.glow, `${path}/glow`, conflicts),
    glowColor: mergeScalar(base.glowColor, ours.glowColor, theirs.glowColor, `${path}/glowColor`, conflicts),
    glowStrength: mergeScalar(base.glowStrength, ours.glowStrength, theirs.glowStrength, `${path}/glowStrength`, conflicts),
    outline2Width: mergeScalar(base.outline2Width, ours.outline2Width, theirs.outline2Width, `${path}/outline2Width`, conflicts),
    outline2Color: mergeScalar(base.outline2Color, ours.outline2Color, theirs.outline2Color, `${path}/outline2Color`, conflicts),
    frame: mergeScalar(base.frame, ours.frame, theirs.frame, `${path}/frame`, conflicts),
    frameColor: mergeScalar(base.frameColor, ours.frameColor, theirs.frameColor, `${path}/frameColor`, conflicts),
    frameWidth: mergeScalar(base.frameWidth, ours.frameWidth, theirs.frameWidth, `${path}/frameWidth`, conflicts),
    framePadding: mergeScalar(base.framePadding, ours.framePadding, theirs.framePadding, `${path}/framePadding`, conflicts),
    extrude: mergeScalar(base.extrude, ours.extrude, theirs.extrude, `${path}/extrude`, conflicts),
    extrudeAngle: mergeScalar(base.extrudeAngle, ours.extrudeAngle, theirs.extrudeAngle, `${path}/extrudeAngle`, conflicts),
    extrudeColor: mergeScalar(base.extrudeColor, ours.extrudeColor, theirs.extrudeColor, `${path}/extrudeColor`, conflicts),
    bevel: mergeScalar(base.bevel, ours.bevel, theirs.bevel, `${path}/bevel`, conflicts),
    bevelColor: mergeScalar(base.bevelColor, ours.bevelColor, theirs.bevelColor, `${path}/bevelColor`, conflicts),
    bevelHighlight: mergeScalar(base.bevelHighlight, ours.bevelHighlight, theirs.bevelHighlight, `${path}/bevelHighlight`, conflicts),
    rgbSplit: mergeScalar(base.rgbSplit, ours.rgbSplit, theirs.rgbSplit, `${path}/rgbSplit`, conflicts),
    rgbAngle: mergeScalar(base.rgbAngle, ours.rgbAngle, theirs.rgbAngle, `${path}/rgbAngle`, conflicts),
    texture: mergeScalar(base.texture, ours.texture, theirs.texture, `${path}/texture`, conflicts),
    textureStrength: mergeScalar(base.textureStrength, ours.textureStrength, theirs.textureStrength, `${path}/textureStrength`, conflicts),
    motionBlur: mergeScalar(base.motionBlur, ours.motionBlur, theirs.motionBlur, `${path}/motionBlur`, conflicts),
    motionBlurAngle: mergeScalar(base.motionBlurAngle, ours.motionBlurAngle, theirs.motionBlurAngle, `${path}/motionBlurAngle`, conflicts),
    textBlend: mergeScalar(base.textBlend, ours.textBlend, theirs.textBlend, `${path}/textBlend`, conflicts),
    shadowLayers: mergeScalar(base.shadowLayers, ours.shadowLayers, theirs.shadowLayers, `${path}/shadowLayers`, conflicts),
    shadowBlur: mergeScalar(base.shadowBlur, ours.shadowBlur, theirs.shadowBlur, `${path}/shadowBlur`, conflicts),
    easing: mergeScalar(base.easing, ours.easing, theirs.easing, `${path}/easing`, conflicts),
    exitAnimation: mergeScalar(base.exitAnimation, ours.exitAnimation, theirs.exitAnimation, `${path}/exitAnimation`, conflicts),
    exitDuration: mergeScalar(base.exitDuration, ours.exitDuration, theirs.exitDuration, `${path}/exitDuration`, conflicts),
  };
  return mergeOptional(merged, ['path'], base, ours, theirs, path, conflicts);
}

function mergeClip(base: Clip, ours: Clip, theirs: Clip, path: string, conflicts: Conflict[]): Clip {
  return {
    id: ours.id,
    assetId: mergeScalar(base.assetId, ours.assetId, theirs.assetId, `${path}/assetId`, conflicts),
    compId: mergeScalar(base.compId, ours.compId, theirs.compId, `${path}/compId`, conflicts),
    templateValues: mergeScalar(base.templateValues, ours.templateValues, theirs.templateValues, `${path}/templateValues`, conflicts),
    start: mergeScalar(base.start, ours.start, theirs.start, `${path}/start`, conflicts),
    duration: mergeScalar(base.duration, ours.duration, theirs.duration, `${path}/duration`, conflicts),
    in: mergeScalar(base.in, ours.in, theirs.in, `${path}/in`, conflicts),
    speed: mergeScalar(base.speed, ours.speed, theirs.speed, `${path}/speed`, conflicts),
    volume: mergeScalar(base.volume, ours.volume, theirs.volume, `${path}/volume`, conflicts),
    text: mergeText(base.text, ours.text, theirs.text, `${path}/text`, conflicts),
    shape: mergeScalar(base.shape, ours.shape, theirs.shape, `${path}/shape`, conflicts),
    model: mergeScalar(base.model, ours.model, theirs.model, `${path}/model`, conflicts),
    particles: mergeScalar(base.particles, ours.particles, theirs.particles, `${path}/particles`, conflicts),
    waveform: mergeScalar(base.waveform, ours.waveform, theirs.waveform, `${path}/waveform`, conflicts),
    stabilize: mergeScalar(base.stabilize, ours.stabilize, theirs.stabilize, `${path}/stabilize`, conflicts),
    subject: mergeScalar(base.subject, ours.subject, theirs.subject, `${path}/subject`, conflicts),
    warp: mergeScalar(base.warp, ours.warp, theirs.warp, `${path}/warp`, conflicts),
    x: mergeScalar(base.x, ours.x, theirs.x, `${path}/x`, conflicts),
    y: mergeScalar(base.y, ours.y, theirs.y, `${path}/y`, conflicts),
    scale: mergeScalar(base.scale, ours.scale, theirs.scale, `${path}/scale`, conflicts),
    rotation: mergeScalar(base.rotation, ours.rotation, theirs.rotation, `${path}/rotation`, conflicts),
    z: mergeScalar(base.z, ours.z, theirs.z, `${path}/z`, conflicts),
    rotateX: mergeScalar(base.rotateX, ours.rotateX, theirs.rotateX, `${path}/rotateX`, conflicts),
    rotateY: mergeScalar(base.rotateY, ours.rotateY, theirs.rotateY, `${path}/rotateY`, conflicts),
    opacity: mergeScalar(base.opacity, ours.opacity, theirs.opacity, `${path}/opacity`, conflicts),
    blend: mergeScalar(base.blend, ours.blend, theirs.blend, `${path}/blend`, conflicts),
    aboveText: mergeScalar(base.aboveText, ours.aboveText, theirs.aboveText, `${path}/aboveText`, conflicts),
    adjustment: mergeScalar(base.adjustment, ours.adjustment, theirs.adjustment, `${path}/adjustment`, conflicts),
    nullObject: mergeScalar(base.nullObject, ours.nullObject, theirs.nullObject, `${path}/nullObject`, conflicts),
    fadeIn: mergeScalar(base.fadeIn, ours.fadeIn, theirs.fadeIn, `${path}/fadeIn`, conflicts),
    fadeOut: mergeScalar(base.fadeOut, ours.fadeOut, theirs.fadeOut, `${path}/fadeOut`, conflicts),
    audioFadeIn: mergeScalar(base.audioFadeIn, ours.audioFadeIn, theirs.audioFadeIn, `${path}/audioFadeIn`, conflicts),
    audioFadeOut: mergeScalar(base.audioFadeOut, ours.audioFadeOut, theirs.audioFadeOut, `${path}/audioFadeOut`, conflicts),
    eq: mergeScalar(base.eq, ours.eq, theirs.eq, `${path}/eq`, conflicts),
    eqBands: mergeScalar(base.eqBands, ours.eqBands, theirs.eqBands, `${path}/eqBands`, conflicts),
    pitch: mergeScalar(base.pitch, ours.pitch, theirs.pitch, `${path}/pitch`, conflicts),
    duck: mergeScalar(base.duck, ours.duck, theirs.duck, `${path}/duck`, conflicts),
    reverb: mergeScalar(base.reverb, ours.reverb, theirs.reverb, `${path}/reverb`, conflicts),
    compressor: mergeScalar(base.compressor, ours.compressor, theirs.compressor, `${path}/compressor`, conflicts),
    multiband: mergeScalar(base.multiband, ours.multiband, theirs.multiband, `${path}/multiband`, conflicts),
    motion: mergeScalar(base.motion, ours.motion, theirs.motion, `${path}/motion`, conflicts),
    motionStrength: mergeScalar(base.motionStrength, ours.motionStrength, theirs.motionStrength, `${path}/motionStrength`, conflicts),
    motionEdge: mergeScalar(base.motionEdge, ours.motionEdge, theirs.motionEdge, `${path}/motionEdge`, conflicts),
    shutterAngle: mergeScalar(base.shutterAngle, ours.shutterAngle, theirs.shutterAngle, `${path}/shutterAngle`, conflicts),
    shutterSamples: mergeScalar(base.shutterSamples, ours.shutterSamples, theirs.shutterSamples, `${path}/shutterSamples`, conflicts),
    shutterPhase: mergeScalar(base.shutterPhase, ours.shutterPhase, theirs.shutterPhase, `${path}/shutterPhase`, conflicts),
    effects: mergeScalar(base.effects, ours.effects, theirs.effects, `${path}/effects`, conflicts),
    pluginEffects: mergeScalar(base.pluginEffects, ours.pluginEffects, theirs.pluginEffects, `${path}/pluginEffects`, conflicts),
    look: mergeScalar(base.look, ours.look, theirs.look, `${path}/look`, conflicts),
    lookStrength: mergeScalar(base.lookStrength, ours.lookStrength, theirs.lookStrength, `${path}/lookStrength`, conflicts),
    brightness: mergeScalar(base.brightness, ours.brightness, theirs.brightness, `${path}/brightness`, conflicts),
    contrast: mergeScalar(base.contrast, ours.contrast, theirs.contrast, `${path}/contrast`, conflicts),
    saturation: mergeScalar(base.saturation, ours.saturation, theirs.saturation, `${path}/saturation`, conflicts),
    temperature: mergeScalar(base.temperature, ours.temperature, theirs.temperature, `${path}/temperature`, conflicts),
    grade: mergeScalar(base.grade, ours.grade, theirs.grade, `${path}/grade`, conflicts),
    invert: mergeScalar(base.invert, ours.invert, theirs.invert, `${path}/invert`, conflicts),
    selective: mergeScalar(base.selective, ours.selective, theirs.selective, `${path}/selective`, conflicts),
    crop: mergeScalar(base.crop, ours.crop, theirs.crop, `${path}/crop`, conflicts),
    bars: mergeScalar(base.bars, ours.bars, theirs.bars, `${path}/bars`, conflicts),
    masks: mergeScalar(base.masks, ours.masks, theirs.masks, `${path}/masks`, conflicts),
    mask: mergeScalar(base.mask, ours.mask, theirs.mask, `${path}/mask`, conflicts),
    matte: mergeScalar(base.matte, ours.matte, theirs.matte, `${path}/matte`, conflicts),
    parentId: mergeScalar(base.parentId, ours.parentId, theirs.parentId, `${path}/parentId`, conflicts),
    groupId: mergeScalar(base.groupId, ours.groupId, theirs.groupId, `${path}/groupId`, conflicts),
    flipH: mergeScalar(base.flipH, ours.flipH, theirs.flipH, `${path}/flipH`, conflicts),
    flipV: mergeScalar(base.flipV, ours.flipV, theirs.flipV, `${path}/flipV`, conflicts),
    transition: mergeScalar(base.transition, ours.transition, theirs.transition, `${path}/transition`, conflicts),
    keyframes: mergeScalar(base.keyframes, ours.keyframes, theirs.keyframes, `${path}/keyframes`, conflicts),
  };
}

function mergeTrack(base: Track, ours: Track, theirs: Track, path: string, conflicts: Conflict[]): Track {
  return {
    id: ours.id,
    kind: mergeScalar(base.kind, ours.kind, theirs.kind, `${path}/kind`, conflicts),
    clips: mergeKeyed(base.clips, ours.clips, theirs.clips, `${path}/clips`, mergeClip, conflicts),
    name: mergeScalar(base.name, ours.name, theirs.name, `${path}/name`, conflicts),
    locked: mergeScalar(base.locked, ours.locked, theirs.locked, `${path}/locked`, conflicts),
    hidden: mergeScalar(base.hidden, ours.hidden, theirs.hidden, `${path}/hidden`, conflicts),
    muted: mergeScalar(base.muted, ours.muted, theirs.muted, `${path}/muted`, conflicts),
    caption: mergeCaption(base.caption, ours.caption, theirs.caption, `${path}/caption`, conflicts),
  };
}

function mergeComposition(
  base: Composition,
  ours: Composition,
  theirs: Composition,
  path: string,
  conflicts: Conflict[],
): Composition {
  return {
    id: ours.id,
    name: mergeScalar(base.name, ours.name, theirs.name, `${path}/name`, conflicts),
    tracks: mergeKeyed(base.tracks, ours.tracks, theirs.tracks, `${path}/tracks`, mergeTrack, conflicts),
  };
}

function mergeTemplate(base: Template, ours: Template, theirs: Template, path: string, conflicts: Conflict[]): Template {
  return {
    id: ours.id,
    name: mergeScalar(base.name, ours.name, theirs.name, `${path}/name`, conflicts),
    compId: mergeScalar(base.compId, ours.compId, theirs.compId, `${path}/compId`, conflicts),
    properties: mergeScalar(base.properties, ours.properties, theirs.properties, `${path}/properties`, conflicts),
  };
}

function mergeGroup(base: LayerGroup, ours: LayerGroup, theirs: LayerGroup, path: string, conflicts: Conflict[]): LayerGroup {
  return {
    id: ours.id,
    name: mergeScalar(base.name, ours.name, theirs.name, `${path}/name`, conflicts),
    collapsed: mergeScalar(base.collapsed, ours.collapsed, theirs.collapsed, `${path}/collapsed`, conflicts),
    x: mergeScalar(base.x, ours.x, theirs.x, `${path}/x`, conflicts),
    y: mergeScalar(base.y, ours.y, theirs.y, `${path}/y`, conflicts),
    scale: mergeScalar(base.scale, ours.scale, theirs.scale, `${path}/scale`, conflicts),
    rotation: mergeScalar(base.rotation, ours.rotation, theirs.rotation, `${path}/rotation`, conflicts),
    opacity: mergeScalar(base.opacity, ours.opacity, theirs.opacity, `${path}/opacity`, conflicts),
    motion: mergeScalar(base.motion, ours.motion, theirs.motion, `${path}/motion`, conflicts),
    motionStrength: mergeScalar(base.motionStrength, ours.motionStrength, theirs.motionStrength, `${path}/motionStrength`, conflicts),
    effects: mergeScalar(base.effects, ours.effects, theirs.effects, `${path}/effects`, conflicts),
    look: mergeScalar(base.look, ours.look, theirs.look, `${path}/look`, conflicts),
    lookStrength: mergeScalar(base.lookStrength, ours.lookStrength, theirs.lookStrength, `${path}/lookStrength`, conflicts),
    brightness: mergeScalar(base.brightness, ours.brightness, theirs.brightness, `${path}/brightness`, conflicts),
    contrast: mergeScalar(base.contrast, ours.contrast, theirs.contrast, `${path}/contrast`, conflicts),
    saturation: mergeScalar(base.saturation, ours.saturation, theirs.saturation, `${path}/saturation`, conflicts),
    temperature: mergeScalar(base.temperature, ours.temperature, theirs.temperature, `${path}/temperature`, conflicts),
    grade: mergeScalar(base.grade, ours.grade, theirs.grade, `${path}/grade`, conflicts),
    invert: mergeScalar(base.invert, ours.invert, theirs.invert, `${path}/invert`, conflicts),
    selective: mergeScalar(base.selective, ours.selective, theirs.selective, `${path}/selective`, conflicts),
    keyframes: mergeScalar(base.keyframes, ours.keyframes, theirs.keyframes, `${path}/keyframes`, conflicts),
  };
}

function mergeAudio(base: AudioAnalysis, ours: AudioAnalysis, theirs: AudioAnalysis, path: string, conflicts: Conflict[]): AudioAnalysis {
  return {
    assetId: ours.assetId,
    bpm: mergeScalar(base.bpm, ours.bpm, theirs.bpm, `${path}/bpm`, conflicts),
    beatInterval: mergeScalar(base.beatInterval, ours.beatInterval, theirs.beatInterval, `${path}/beatInterval`, conflicts),
    beats: mergeScalar(base.beats, ours.beats, theirs.beats, `${path}/beats`, conflicts),
    onsets: mergeScalar(base.onsets, ours.onsets, theirs.onsets, `${path}/onsets`, conflicts),
    energy: mergeScalar(base.energy, ours.energy, theirs.energy, `${path}/energy`, conflicts),
  };
}

type KeyedAudio = AudioAnalysis & { id: string };
const keyedAudio = (list: AudioAnalysis[]): KeyedAudio[] => list.map((entry) => ({ ...entry, id: entry.assetId }));
const unkeyAudio = (list: KeyedAudio[]): AudioAnalysis[] => list.map(({ id: _id, ...rest }) => rest);

function mergeData(base: DataSeries, ours: DataSeries, theirs: DataSeries, path: string, conflicts: Conflict[]): DataSeries {
  return {
    key: ours.key,
    values: mergeScalar(base.values, ours.values, theirs.values, `${path}/values`, conflicts),
  };
}

type KeyedData = DataSeries & { id: string };
const keyedData = (list: DataSeries[]): KeyedData[] => list.map((series) => ({ ...series, id: series.key }));
const unkeyData = (list: KeyedData[]): DataSeries[] => list.map(({ id: _id, ...rest }) => rest);

function mergeLink(base: Link, ours: Link, theirs: Link, path: string, conflicts: Conflict[]): Link {
  return {
    id: ours.id,
    target: mergeScalar(base.target, ours.target, theirs.target, `${path}/target`, conflicts),
    source: mergeScalar(base.source, ours.source, theirs.source, `${path}/source`, conflicts),
    map: mergeScalar(base.map, ours.map, theirs.map, `${path}/map`, conflicts),
    enabled: mergeScalar(base.enabled, ours.enabled, theirs.enabled, `${path}/enabled`, conflicts),
  };
}

function mergeAsset(base: Asset, ours: Asset, theirs: Asset, path: string, conflicts: Conflict[]): Asset {
  return {
    id: ours.id,
    kind: mergeScalar(base.kind, ours.kind, theirs.kind, `${path}/kind`, conflicts),
    path: mergeScalar(base.path, ours.path, theirs.path, `${path}/path`, conflicts),
    duration: mergeScalar(base.duration, ours.duration, theirs.duration, `${path}/duration`, conflicts),
    width: mergeScalar(base.width, ours.width, theirs.width, `${path}/width`, conflicts),
    height: mergeScalar(base.height, ours.height, theirs.height, `${path}/height`, conflicts),
    fps: mergeScalar(base.fps, ours.fps, theirs.fps, `${path}/fps`, conflicts),
    hasAudio: mergeScalar(base.hasAudio, ours.hasAudio, theirs.hasAudio, `${path}/hasAudio`, conflicts),
  };
}

function mergeFont(base: Font, ours: Font, theirs: Font, path: string, conflicts: Conflict[]): Font {
  return {
    id: ours.id,
    family: mergeScalar(base.family, ours.family, theirs.family, `${path}/family`, conflicts),
    path: mergeScalar(base.path, ours.path, theirs.path, `${path}/path`, conflicts),
    sha256: mergeScalar(base.sha256, ours.sha256, theirs.sha256, `${path}/sha256`, conflicts),
    axes: mergeScalar(base.axes, ours.axes, theirs.axes, `${path}/axes`, conflicts),
  };
}

function mergeLut(base: Lut, ours: Lut, theirs: Lut, path: string, conflicts: Conflict[]): Lut {
  return {
    id: ours.id,
    name: mergeScalar(base.name, ours.name, theirs.name, `${path}/name`, conflicts),
    path: mergeScalar(base.path, ours.path, theirs.path, `${path}/path`, conflicts),
    size: mergeScalar(base.size, ours.size, theirs.size, `${path}/size`, conflicts),
    sha256: mergeScalar(base.sha256, ours.sha256, theirs.sha256, `${path}/sha256`, conflicts),
  };
}

function mergeLight(base: Light, ours: Light, theirs: Light, path: string, conflicts: Conflict[]): Light {
  return {
    id: ours.id,
    x: mergeScalar(base.x, ours.x, theirs.x, `${path}/x`, conflicts),
    y: mergeScalar(base.y, ours.y, theirs.y, `${path}/y`, conflicts),
    z: mergeScalar(base.z, ours.z, theirs.z, `${path}/z`, conflicts),
    color: mergeScalar(base.color, ours.color, theirs.color, `${path}/color`, conflicts),
    intensity: mergeScalar(base.intensity, ours.intensity, theirs.intensity, `${path}/intensity`, conflicts),
    radius: mergeScalar(base.radius, ours.radius, theirs.radius, `${path}/radius`, conflicts),
    shadows: mergeScalar(base.shadows, ours.shadows, theirs.shadows, `${path}/shadows`, conflicts),
  };
}

function mergeMotionTrack(base: MotionTrack, ours: MotionTrack, theirs: MotionTrack, path: string, conflicts: Conflict[]): MotionTrack {
  return {
    id: ours.id,
    name: mergeScalar(base.name, ours.name, theirs.name, `${path}/name`, conflicts),
    kind: mergeScalar(base.kind, ours.kind, theirs.kind, `${path}/kind`, conflicts),
    assetId: mergeScalar(base.assetId, ours.assetId, theirs.assetId, `${path}/assetId`, conflicts),
    start: mergeScalar(base.start, ours.start, theirs.start, `${path}/start`, conflicts),
    duration: mergeScalar(base.duration, ours.duration, theirs.duration, `${path}/duration`, conflicts),
    region: mergeScalar(base.region, ours.region, theirs.region, `${path}/region`, conflicts),
    samples: mergeScalar(base.samples, ours.samples, theirs.samples, `${path}/samples`, conflicts),
  };
}

function mergeMarker(base: Marker, ours: Marker, theirs: Marker, path: string, conflicts: Conflict[]): Marker {
  return {
    id: ours.id,
    time: mergeScalar(base.time, ours.time, theirs.time, `${path}/time`, conflicts),
    name: mergeScalar(base.name, ours.name, theirs.name, `${path}/name`, conflicts),
    color: mergeScalar(base.color, ours.color, theirs.color, `${path}/color`, conflicts),
    beat: mergeScalar(base.beat, ours.beat, theirs.beat, `${path}/beat`, conflicts),
  };
}

/**
 * Three-way merge of whole documents: `base` is what the incoming write was built on, `ours` is
 * the project as it stands, `theirs` is the incoming document. Nobody loses silently: every
 * field both sides changed is reported, and ours stays.
 */
export function mergeProjects(base: Project, ours: Project, theirs: Project): MergeResult {
  const conflicts: Conflict[] = [];
  const project: Project = {
    schemaVersion: ours.schemaVersion,
    id: ours.id,
    name: mergeScalar(base.name, ours.name, theirs.name, 'name', conflicts),
    width: mergeScalar(base.width, ours.width, theirs.width, 'width', conflicts),
    height: mergeScalar(base.height, ours.height, theirs.height, 'height', conflicts),
    fps: mergeScalar(base.fps, ours.fps, theirs.fps, 'fps', conflicts),
    background: mergeScalar(base.background, ours.background, theirs.background, 'background', conflicts),
    transparentBackground: mergeScalar(base.transparentBackground, ours.transparentBackground, theirs.transparentBackground, 'transparentBackground', conflicts),
    proxies: mergeScalar(base.proxies, ours.proxies, theirs.proxies, 'proxies', conflicts),
    color: mergeColor(base.color, ours.color, theirs.color, conflicts),
    tracks: mergeKeyed(base.tracks, ours.tracks, theirs.tracks, 'tracks', mergeTrack, conflicts),
    assets: mergeKeyed(base.assets, ours.assets, theirs.assets, 'assets', mergeAsset, conflicts),
    fonts: mergeKeyed(base.fonts, ours.fonts, theirs.fonts, 'fonts', mergeFont, conflicts),
    luts: mergeKeyed(base.luts, ours.luts, theirs.luts, 'luts', mergeLut, conflicts),
    markers: mergeKeyed(base.markers, ours.markers, theirs.markers, 'markers', mergeMarker, conflicts),
    compositions: mergeKeyed(base.compositions, ours.compositions, theirs.compositions, 'compositions', mergeComposition, conflicts),
    templates: mergeKeyed(base.templates, ours.templates, theirs.templates, 'templates', mergeTemplate, conflicts),
    camera: mergeScalar(base.camera, ours.camera, theirs.camera, 'camera', conflicts),
    lights: mergeKeyed(base.lights, ours.lights, theirs.lights, 'lights', mergeLight, conflicts),
    groups: mergeKeyed(base.groups, ours.groups, theirs.groups, 'groups', mergeGroup, conflicts),
    links: mergeKeyed(base.links, ours.links, theirs.links, 'links', mergeLink, conflicts),
    audio: unkeyAudio(
      mergeKeyed(keyedAudio(base.audio), keyedAudio(ours.audio), keyedAudio(theirs.audio), 'audio', (b, o, t, path, conflicts) => ({
        ...mergeAudio(b, o, t, path, conflicts),
        id: o.assetId,
      }), conflicts),
    ),
    data: unkeyData(
      mergeKeyed(keyedData(base.data), keyedData(ours.data), keyedData(theirs.data), 'data', (b, o, t, path, conflicts) => ({
        ...mergeData(b, o, t, path, conflicts),
        id: o.key,
      }), conflicts),
    ),
    motionTracks: mergeKeyed(base.motionTracks, ours.motionTracks, theirs.motionTracks, 'motionTracks', mergeMotionTrack, conflicts),
    revision: ours.revision,
    updatedAt: ours.updatedAt,
  };
  return { project, conflicts };
}
