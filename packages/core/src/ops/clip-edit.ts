import {
  ClipSchema,
  ClipTextSchema,
  ClipTextStyleSchema,
  ModelLayerSchema,
  ParticleLayerSchema,
  WaveformLayerSchema,
  particleSpriteProblem,
  waveformLayerProblem,
  ShapeLayerSchema,
  TEXT_ANCHOR_X_HINT,
  TEXT_ANCHOR_Y_HINT,
  TextRunSchema,
  XuemintError,
  childrenOf,
  compOfTrack,
  matteTargetsOf,
  newId,
  remapRuns,
  modelKeyProblem,
  runsProblem,
  shapeItemProblem,
  sliceKeyframes,
  sliceRotoMasks,
  speedSourceSpan,
  type Clip,
  type ClipText,
} from '@xuemint/schema';
import { z } from 'zod';
import {
  assertClipFitsTrack,
  assertDuck,
  assertFades,
  assertTrackEditable,
  clampFades,
  clampTransition,
  findClip,
  findTrack,
  reconcileTransitions,
  assertMatte,
  assertGroup,
  assertLinksValid,
  assertParent,
  containerTracks,
  withTrack,
} from './lookup.js';
import { defineOp } from './registry.js';
import { SnapSchema, snapToMarkerTimes } from './marker.js';

function sorted(clips: Clip[]): Clip[] {
  return [...clips].sort((a, b) => a.start - b.start);
}

export const clipMoveArgs = z
  .object({
    clipId: z.string().min(1).describe('The clip to move.'),
    start: z.number().finite().nonnegative().describe('Where the clip begins on the timeline, in seconds.'),
    snap: SnapSchema.optional().describe('Optional: land the clip start on the nearest timeline marker ("marker") or beat marker ("beat") instead of the raw time.'),
    toTrackId: z.string().min(1).optional().describe('Another track to move the clip onto; omit to keep its track.'),
  })
  .strict();

export type ClipMoveArgs = z.infer<typeof clipMoveArgs>;

/** Move keeps duration and source in point, so the picture does not jump. */
export const clipMove = defineOp<ClipMoveArgs>({
  name: 'clip.move',
  description:
    'Move a clip to a new start time, keeping its duration and its source in point. It may overlap other clips on the same track; the later-starting clip draws on top and sound mixes.',
  schema: clipMoveArgs,
  readOnly: false,
  destructive: false,
  apply(project, args) {
    const { clip, track: source } = findClip(project, args.clipId);
    assertTrackEditable(source);
    const target = args.toTrackId ? findTrack(project, args.toTrackId) : source;
    if (target.id !== source.id) assertTrackEditable(target);
    const start = snapToMarkerTimes(project, args.start, args.snap);
    const moved: Clip = { ...clip, start, transition: start === clip.start && target.id === source.id ? clip.transition : null };
    assertClipFitsTrack(project, target, moved);
    const sourceComp = compOfTrack(project, source.id);
    const targetComp = compOfTrack(project, target.id);
    if ((sourceComp?.id ?? null) !== (targetComp?.id ?? null)) {
      const targets = matteTargetsOf(containerTracks(project, source), clip.id);
      if (clip.matte !== null) {
        throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} has a matte and cannot move between the film and a composition; remove the matte first.`, {
          clipId: clip.id,
        });
      }
      if (targets.length > 0) {
        throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} is used as a matte layer by ${targets.length} clip(s) and cannot move between the film and a composition; remove the matte first.`, {
          clipId: clip.id,
          targets: targets.map((target) => target.id),
        });
      }
      if (clip.groupId !== null) {
        throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} belongs to a layer group and cannot move between the film and a composition; remove it from the group first.`, {
          clipId: clip.id,
          groupId: clip.groupId,
        });
      }
      const linked = project.links.filter(
        (link) =>
          (link.target.kind === 'clip' && link.target.clipId === clip.id) ||
          (link.source.kind === 'clip' && link.source.clipId === clip.id),
      );
      if (linked.length > 0) {
        throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} is used by ${linked.length} link(s) and cannot move between the film and a composition; remove the link first.`, {
          clipId: clip.id,
          links: linked.map((link) => link.id),
        });
      }
      const children = childrenOf(containerTracks(project, source), clip.id);
      if (clip.parentId !== null) {
        throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} has a parent and cannot move between the film and a composition; clear its parent first.`, {
          clipId: clip.id,
        });
      }
      if (children.length > 0) {
        throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} is a parent of ${children.length} clip(s) and cannot move between the film and a composition; clear their parent first.`, {
          clipId: clip.id,
          children: children.map((child) => child.id),
        });
      }
    }
    assertMatte(project, target, moved);
    assertParent(project, target, moved);
    assertGroup(project, target, moved);
    assertDuck(project, target, moved);

    if (target.id === source.id) {
      const clips = sorted(source.clips.map((candidate) => (candidate.id === clip.id ? moved : candidate)));
      const next = withTrack(project, target.id, (track) => reconcileTransitions({ ...track, clips }));
      assertLinksValid(next);
      return next;
    }
    const removed = withTrack(project, source.id, (track) =>
      reconcileTransitions({ ...track, clips: track.clips.filter((candidate) => candidate.id !== clip.id) }),
    );
    const next = withTrack(removed, target.id, (track) =>
      reconcileTransitions({ ...track, clips: sorted([...track.clips, moved]) }),
    );
    assertLinksValid(next);
    return next;
  },
});

export const clipTrimArgs = z
  .object({
    clipId: z.string().min(1).describe('The clip to trim.'),
    start: z
      .number()
      .finite()
      .nonnegative()
      .optional()
      .describe('Where the clip begins on the timeline, in seconds. Moving it later trims the head; the source in point follows automatically.'),
    duration: z
      .number()
      .finite()
      .nonnegative()
      .optional()
      .describe('How long the clip runs, in seconds. Shortening it trims the tail. Omit to keep the tail where it is.'),
    snap: SnapSchema.optional().describe(
      'Optional: snap the trimmed edges to markers — the new start ("marker") or beat marker ("beat"), and the tail end when duration is given.',
    ),
  })
  .strict()
  .refine((args) => args.start !== undefined || args.duration !== undefined, {
    message: 'pass start, duration, or both',
  });

export type ClipTrimArgs = z.infer<typeof clipTrimArgs>;

/**
 * Trimming the head by delta moves `start` later and `in` deeper into the source by the same
 * amount, which is what keeps picture and sound in sync. A negative delta extends the head,
 * which only works while there is material left before `in`.
 */
export const clipTrim = defineOp<ClipTrimArgs>({
  name: 'clip.trim',
  description:
    'Change where a clip starts on the timeline or how long it runs, keeping sound in sync. It may overlap other clips on the same track.',
  schema: clipTrimArgs,
  readOnly: false,
  destructive: false,
  apply(project, args) {
    const { clip, track } = findClip(project, args.clipId);
    assertTrackEditable(track);
    const start = args.start === undefined ? clip.start : snapToMarkerTimes(project, args.start, args.snap);
    const delta = start - clip.start;
    /* With a speed ramp the head consumes the area under the curve, not speed * time. */
    const inPoint = clip.in + speedSourceSpan(clip.speed, clip.keyframes.speed, 0, delta);
    const duration =
      args.duration === undefined
        ? clip.duration - delta
        : args.snap === undefined
          ? args.duration
          : snapToMarkerTimes(project, start + args.duration, args.snap) - start;

    if (duration <= 0) {
      throw new XuemintError('INVALID_DURATION', `Trim would leave clip ${clip.id} ${duration}s long; a clip must stay longer than 0 s.`, {
        clipId: clip.id,
        duration,
      });
    }
    if (inPoint < 0) {
      throw new XuemintError('INVALID_DURATION', `Trim would start clip ${clip.id} ${Math.abs(inPoint)}s before its source begins; there is no material there.`, {
        clipId: clip.id,
        in: inPoint,
      });
    }

    /* Keyframes ride on the clip's own clock, so a trim rebases the kept window to 0. */
    const keyframes =
      delta === 0 && duration === clip.duration ? clip.keyframes : sliceKeyframes(clip.keyframes, delta, delta + duration);
    const mask = delta === 0 && duration === clip.duration ? clip.mask : sliceRotoMasks(clip.mask, delta, delta + duration);
    const clipped = clampFades({ ...clip, start, duration, in: inPoint, keyframes, mask }, duration);
    const trimmed = start === clip.start ? clampTransition(clipped, duration) : { ...clipped, transition: null };
    if (trimmed.compId !== null) assertClipFitsTrack(project, track, trimmed);
    return withTrack(project, track.id, (candidate) =>
      reconcileTransitions({
        ...candidate,
        clips: sorted(candidate.clips.map((other) => (other.id === clip.id ? trimmed : other))),
      }),
    );
  },
});

export const clipSplitArgs = z
  .object({ clipId: z.string().min(1).describe('The clip to cut.'), at: z.number().finite().describe('The timeline time, in seconds, to cut at. It must sit strictly inside the clip.') })
  .strict();

export type ClipSplitArgs = z.infer<typeof clipSplitArgs>;

/**
 * Splitting cuts at a timeline time strictly inside the clip. Both halves stay inside the
 * original slot, so they cannot overlap anything the clip did not already overlap.
 */
export const clipSplit = defineOp<ClipSplitArgs>({
  name: 'clip.split',
  description: 'Cut a clip in two at a timeline time strictly inside it.',
  schema: clipSplitArgs,
  readOnly: false,
  destructive: false,
  apply(project, args) {
    const { clip, track } = findClip(project, args.clipId);
    assertTrackEditable(track);
    const matteTargets = matteTargetsOf(containerTracks(project, track), clip.id);
    if (matteTargets.length > 0) {
      throw new XuemintError(
        'INVALID_ARGS',
        `Clip ${clip.id} is used as a matte layer by ${matteTargets.length} clip(s); remove the matte before splitting it.`,
        { clipId: clip.id, targets: matteTargets.map((target) => target.id) },
      );
    }
    const end = clip.start + clip.duration;
    if (!(args.at > clip.start && args.at < end)) {
      throw new XuemintError('SPLIT_OUTSIDE_CLIP', `Split point ${args.at}s must sit strictly inside clip ${clip.id} [${clip.start}, ${end})s.`, {
        clipId: clip.id,
        at: args.at,
        start: clip.start,
        end,
      });
    }
    const head = args.at - clip.start;
    const tail = clip.duration - head;
    /* Fades stay anchored to the clip's own edges: the new seam is a clean cut, and a black
       screen only comes back when someone fades that seam on purpose. Keyframes are sliced at
       the seam so both halves keep the motion they already had. */
    const first = clampTransition(
      clampFades(
        {
          ...clip,
          duration: head,
          fadeOut: 0,
          audioFadeOut: 0,
          keyframes: sliceKeyframes(clip.keyframes, 0, head),
          mask: sliceRotoMasks(clip.mask, 0, head),
        },
        head,
      ),
      head,
    );
    const second = clampFades(
      {
        ...clip,
        id: newId('clp'),
        start: args.at,
        in: clip.in + speedSourceSpan(clip.speed, clip.keyframes.speed, 0, head),
        duration: tail,
        fadeIn: 0,
        audioFadeIn: 0,
        transition: null,
        keyframes: sliceKeyframes(clip.keyframes, head, clip.duration),
        mask: sliceRotoMasks(clip.mask, head, clip.duration),
      },
      tail,
    );
    const clips = sorted(track.clips.flatMap((candidate) => (candidate.id === clip.id ? [first, second] : [candidate])));
    return withTrack(project, track.id, (candidate) => reconcileTransitions({ ...candidate, clips }));
  },
});

export const clipSetTextArgs = z
  .object({
    clipId: z.string().min(1),
    value: z.string().max(1500),
    /**
     * Mixed-style spans inside `value` ({start, end, bold?, italic?, underline?, fontFamily?,
     * fontSize?, color?}); sorted, non-overlapping, end <= value.length. Omit to keep the existing
     * runs shifted to the new words.
     */
    runs: z.array(TextRunSchema).optional(),
    ...ClipTextStyleSchema.shape,
    /** Clear one axis of free placement without touching the rest of the look. */
    x: z.number().finite().min(0).max(1).nullable().optional().describe(`${TEXT_ANCHOR_X_HINT} Null clears it.`),
    y: z.number().finite().min(0).max(1).nullable().optional().describe(`${TEXT_ANCHOR_Y_HINT} Null clears it.`),
    /** Drop every style override and return the layer to its untracked defaults. */
    resetStyle: z.boolean().optional(),
  })
  .strict();

export type ClipSetTextArgs = z.infer<typeof clipSetTextArgs>;

export const clipSetText = defineOp<ClipSetTextArgs>({
  name: 'clip.setText',
  description:
    'Rewrite the words of a text clip and change its look, placement, animation (34 entrance motions incl. directional slides, flip, spin, bounce, glitch, wipe, typewriter, karaoke, wave, and mask reveals iris/diagonal/blinds/clock/split/curtain), inline style runs, gradient fill, word/letter reveal timing, karaoke highlight colour (highlightColor), curved arc text (curve, degrees -180..180) or an arbitrary text path (path: 2..64 normalized 0..1 anchors {x,y,in?,out?} with optional cubic handles; null clears it) and text effects: glow/glowColor/glowStrength, outline2Width/outline2Color (double outline), frame solid|dashed|double + frameColor/frameWidth/framePadding, 3D extrude/extrudeAngle/extrudeColor, stage rgbSplit/rgbAngle, grain texture/textureStrength, motionBlur/motionBlurAngle, textBlend (screen, multiply, overlay, soft-light, hard-light, difference, exclusion, lighten, darken, color-dodge), shadowLayers/shadowBlur, entrance easing (linear|ease-in|ease-out|ease-in-out|back), exitAnimation/exitDuration (fade, blur, drop, rise, zoom-out, slide-left, slide-right, glitch, flicker, spin) and composable animators (animators: [{property opacity|scale|rotation|x|y|blur|tracking, from, to, selector {type range|chars|words|lines, start, end, offset, advanced}}], up to 16; [] clears them), and variable-font axis values (fontVariations: [{axis, value}], up to 8, one per axis tag; [] clears them). x and y are the ASS anchor point, not the box corner: align left/center/right anchors the left edge/middle/right edge at x (\\an4/5/6) and y puts the vertical middle of the line there.',
  schema: clipSetTextArgs,
  readOnly: false,
  destructive: false,
  apply(project, args) {
    const { clip, track } = findClip(project, args.clipId);
    assertTrackEditable(track);
    if (!clip.text) {
      throw new XuemintError('NOT_TEXT_CLIP', `Clip ${clip.id} has no text block; only text clips can be edited.`, {
        clipId: clip.id,
      });
    }

    let merged: ClipText;
    if (args.resetStyle === true) {
      merged = { value: args.value, align: 'center', fontSize: 48, color: '#FFFFFF', runs: args.runs ?? [], animators: [], fontVariations: [] };
    } else {
      merged = { ...clip.text, value: args.value };
      if (args.runs !== undefined) merged.runs = args.runs;
      else if (args.value !== clip.text.value) merged.runs = remapRuns(clip.text.value, clip.text.runs, args.value);
      if (args.align !== undefined) merged.align = args.align;
      if (args.fontFamily !== undefined) merged.fontFamily = args.fontFamily;
      if (args.fontSize !== undefined) merged.fontSize = args.fontSize;
      if (args.color !== undefined) merged.color = args.color;
      if (args.bold !== undefined) merged.bold = args.bold;
      if (args.italic !== undefined) merged.italic = args.italic;
      if (args.underline !== undefined) merged.underline = args.underline;
      if (args.uppercase !== undefined) merged.uppercase = args.uppercase;
      if (args.letterSpacing !== undefined) merged.letterSpacing = args.letterSpacing;
      if (args.outlineColor !== undefined) merged.outlineColor = args.outlineColor;
      if (args.outlineWidth !== undefined) merged.outlineWidth = args.outlineWidth;
      if (args.shadow !== undefined) merged.shadow = args.shadow;
      if (args.shadowColor !== undefined) merged.shadowColor = args.shadowColor;
      if (args.box !== undefined) merged.box = args.box;
      if (args.boxColor !== undefined) merged.boxColor = args.boxColor;
      if (args.boxOpacity !== undefined) merged.boxOpacity = args.boxOpacity;
      if (args.animation !== undefined) merged.animation = args.animation;
      if (args.fill !== undefined) merged.fill = args.fill;
      if (args.fillColor2 !== undefined) merged.fillColor2 = args.fillColor2;
      if (args.fillAngle !== undefined) merged.fillAngle = args.fillAngle;
      if (args.reveal !== undefined) merged.reveal = args.reveal;
      if (args.revealInterval !== undefined) merged.revealInterval = args.revealInterval;
      if (args.highlightColor !== undefined) merged.highlightColor = args.highlightColor;
      if (args.curve !== undefined) merged.curve = args.curve;
      if (args.path !== undefined) merged.path = args.path;
      if (args.glow !== undefined) merged.glow = args.glow;
      if (args.glowColor !== undefined) merged.glowColor = args.glowColor;
      if (args.glowStrength !== undefined) merged.glowStrength = args.glowStrength;
      if (args.outline2Width !== undefined) merged.outline2Width = args.outline2Width;
      if (args.outline2Color !== undefined) merged.outline2Color = args.outline2Color;
      if (args.frame !== undefined) merged.frame = args.frame;
      if (args.frameColor !== undefined) merged.frameColor = args.frameColor;
      if (args.frameWidth !== undefined) merged.frameWidth = args.frameWidth;
      if (args.framePadding !== undefined) merged.framePadding = args.framePadding;
      if (args.extrude !== undefined) merged.extrude = args.extrude;
      if (args.extrudeAngle !== undefined) merged.extrudeAngle = args.extrudeAngle;
      if (args.extrudeColor !== undefined) merged.extrudeColor = args.extrudeColor;
      if (args.rgbSplit !== undefined) merged.rgbSplit = args.rgbSplit;
      if (args.rgbAngle !== undefined) merged.rgbAngle = args.rgbAngle;
      if (args.texture !== undefined) merged.texture = args.texture;
      if (args.textureStrength !== undefined) merged.textureStrength = args.textureStrength;
      if (args.motionBlur !== undefined) merged.motionBlur = args.motionBlur;
      if (args.motionBlurAngle !== undefined) merged.motionBlurAngle = args.motionBlurAngle;
      if (args.textBlend !== undefined) merged.textBlend = args.textBlend;
      if (args.shadowLayers !== undefined) merged.shadowLayers = args.shadowLayers;
      if (args.shadowBlur !== undefined) merged.shadowBlur = args.shadowBlur;
      if (args.easing !== undefined) merged.easing = args.easing;
      if (args.exitAnimation !== undefined) merged.exitAnimation = args.exitAnimation;
      if (args.exitDuration !== undefined) merged.exitDuration = args.exitDuration;
      if (args.animators !== undefined) merged.animators = args.animators;
      if (args.fontVariations !== undefined) merged.fontVariations = args.fontVariations;
      if (args.x === null) delete merged.x;
      else if (args.x !== undefined) merged.x = args.x;
      if (args.y === null) delete merged.y;
      else if (args.y !== undefined) merged.y = args.y;
    }

    const parsed = ClipTextSchema.safeParse(merged);
    if (!parsed.success) {
      throw new XuemintError('INVALID_ARGS', `Invalid text block: ${parsed.error.issues.map((i) => i.message).join('; ')}`, {
        clipId: clip.id,
        issues: parsed.error.issues,
      });
    }
    const problem = runsProblem(parsed.data.value, parsed.data.runs);
    if (problem !== null) {
      throw new XuemintError('INVALID_ARGS', `Invalid text block: ${problem}`, {
        clipId: clip.id,
        runs: parsed.data.runs,
      });
    }
    return withTrack(project, track.id, (candidate) => ({
      ...candidate,
      clips: candidate.clips.map((other) => (other.id === clip.id ? { ...other, text: parsed.data } : other)),
    }));
  },
});

export const clipSetShapeArgs = z
  .object({
    clipId: z.string().min(1).describe('The shape clip to change.'),
    shape: ShapeLayerSchema.describe(
      'The whole shape layer: {shapes: [...]} (1..16 shapes, bottom to top), each with geometry (rect/ellipse center+size, polygon points, path nodes), fill (solid or linear/radial gradient), stroke, operators (trim, repeater, round, offset, wiggle, merge) and path keys.',
    ),
  })
  .strict();

export type ClipSetShapeArgs = z.infer<typeof clipSetShapeArgs>;

/** Replace the vector shape layer of a shape clip; timing, transform, keyframes and links stay. */
export const clipSetShape = defineOp<ClipSetShapeArgs>({
  name: 'clip.setShape',
  description:
    'Replace the vector shape layer of a shape clip: up to 16 shapes (rect, ellipse, polygon, bezier path) with fills (solid or linear/radial gradient), strokes and path operators (trim paths, repeater, round corners, offset path, wiggle path, boolean merge) plus path keyframes. The clip keeps its timing, transform, keyframes and links.',
  schema: clipSetShapeArgs,
  readOnly: false,
  destructive: false,
  expose: false,
  apply(project, args) {
    const { clip, track } = findClip(project, args.clipId);
    assertTrackEditable(track);
    if (clip.shape === null) {
      throw new XuemintError('NOT_SHAPE_CLIP', `Clip ${clip.id} has no shape layer; only shape clips can be edited.`, {
        clipId: clip.id,
      });
    }
    const parsed = ShapeLayerSchema.safeParse(args.shape);
    if (!parsed.success) {
      throw new XuemintError('INVALID_ARGS', `Invalid shape layer: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`, {
        clipId: clip.id,
        issues: parsed.error.issues,
      });
    }
    for (const [index, item] of parsed.data.shapes.entries()) {
      const problem = shapeItemProblem(item, clip.duration);
      if (problem !== null) {
        throw new XuemintError('INVALID_ARGS', `Invalid shape layer: ${problem}`, { clipId: clip.id, index });
      }
    }
    return withTrack(project, track.id, (candidate) => ({
      ...candidate,
      clips: candidate.clips.map((other) => (other.id === clip.id ? { ...other, shape: parsed.data } : other)),
    }));
  },
});

export const clipSetModelArgs = z
  .object({
    clipId: z.string().min(1).describe('The model clip to change.'),
    model: ModelLayerSchema.describe(
      'The whole model layer: {yaw, pitch, roll (degrees), spin (degrees per second), size (fit height as a fraction of the canvas height), color (#rrggbb), ambient (0..1), wireframe, keys [{at, yaw?, pitch?, roll?, ease}]}.',
    ),
  })
  .strict();

export type ClipSetModelArgs = z.infer<typeof clipSetModelArgs>;

/** Replace the 3D model layer settings of a model clip; asset, timing, transform, keyframes and links stay. */
export const clipSetModel = defineOp<ClipSetModelArgs>({
  name: 'clip.setModel',
  description:
    'Replace the 3D model layer settings of a model clip: yaw, pitch, roll (degrees), spin (degrees per second), size (fit height as a fraction of the canvas height), color (#rrggbb), ambient (0..1), wireframe and rotation keyframes (at, yaw?, pitch?, roll?, ease). The clip keeps its asset, timing, transform, keyframes and links.',
  schema: clipSetModelArgs,
  readOnly: false,
  destructive: false,
  expose: false,
  apply(project, args) {
    const { clip, track } = findClip(project, args.clipId);
    assertTrackEditable(track);
    if (clip.model === null) {
      throw new XuemintError('NOT_MODEL_CLIP', `Clip ${clip.id} has no model layer; only model clips can be edited.`, {
        clipId: clip.id,
      });
    }
    const parsed = ModelLayerSchema.safeParse(args.model);
    if (!parsed.success) {
      throw new XuemintError('INVALID_ARGS', `Invalid model layer: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`, {
        clipId: clip.id,
        issues: parsed.error.issues,
      });
    }
    const problem = modelKeyProblem(parsed.data, clip.duration);
    if (problem !== null) {
      throw new XuemintError('INVALID_ARGS', `Invalid model layer: ${problem}`, { clipId: clip.id });
    }
    return withTrack(project, track.id, (candidate) => ({
      ...candidate,
      clips: candidate.clips.map((other) => (other.id === clip.id ? { ...other, model: parsed.data } : other)),
    }));
  },
});

export const clipSetParticlesArgs = z
  .object({
    clipId: z.string().min(1).describe('The particle clip to change.'),
    particles: ParticleLayerSchema.describe(
      'The whole particle layer: {preset: "dust"|"sparks"|"snow"|"confetti"|"smoke"|"trail"|"crowd"|"bokeh"|"light-leak"|"streak", count?, seed?, emitter? {x,y,width,height}, direction? (degrees, -90 up, 90 down), spread?, speed?, gravity?, wind?, turbulence?, lifetime?, size?, sizeVariance?, color?, color2?, opacity?, shape?, sprite? (project image asset id), blend?, fade?, trail?, loop?}. Omitted fields fall back to the preset.',
    ),
  })
  .strict();

export type ClipSetParticlesArgs = z.infer<typeof clipSetParticlesArgs>;

/** Replace the particle layer settings of a particle clip; timing, transform, keyframes and links stay. */
export const clipSetParticles = defineOp<ClipSetParticlesArgs>({
  name: 'clip.setParticles',
  description:
    'Replace the particle layer settings of a particle clip: preset (dust, sparks, snow, confetti, smoke, trail, crowd, bokeh, light-leak, streak), count, seed, emitter, direction, spread, speed, gravity, wind, turbulence, lifetime, size, sizeVariance, color, color2, opacity, shape, sprite (project image asset id; draws that artwork), blend, fade, trail and loop. The clip keeps its timing, transform, keyframes and links.',
  schema: clipSetParticlesArgs,
  readOnly: false,
  destructive: false,
  expose: false,
  apply(project, args) {
    const { clip, track } = findClip(project, args.clipId);
    assertTrackEditable(track);
    if (clip.particles === null) {
      throw new XuemintError('NOT_PARTICLE_CLIP', `Clip ${clip.id} has no particle layer; only particle clips can be edited.`, {
        clipId: clip.id,
      });
    }
    const parsed = ParticleLayerSchema.safeParse(args.particles);
    if (!parsed.success) {
      throw new XuemintError('INVALID_ARGS', `Invalid particle layer: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`, {
        clipId: clip.id,
        issues: parsed.error.issues,
      });
    }
    const spriteProblem = particleSpriteProblem(parsed.data, project.assets);
    if (spriteProblem !== null) {
      throw new XuemintError('INVALID_ARGS', spriteProblem, { clipId: clip.id, sprite: parsed.data.sprite });
    }
    return withTrack(project, track.id, (candidate) => ({
      ...candidate,
      clips: candidate.clips.map((other) => (other.id === clip.id ? { ...other, particles: parsed.data } : other)),
    }));
  },
});

export const clipSetWaveformArgs = z
  .object({
    clipId: z.string().min(1).describe('The waveform clip to change.'),
    waveform: WaveformLayerSchema.describe(
      'The whole waveform layer: {sourceClipId, style?: "bars"|"dots"|"dashes"|"line", bars?, gap?, height?, minHeight?, slant?, variation?, pulse?, seed?, centerGap?, color?, color2?, opacity?, blend?, glow?}.',
    ),
  })
  .strict();

export type ClipSetWaveformArgs = z.infer<typeof clipSetWaveformArgs>;

/** Replace the waveform layer settings of a waveform clip; timing, transform, keyframes and links stay. */
export const clipSetWaveform = defineOp<ClipSetWaveformArgs>({
  name: 'clip.setWaveform',
  description:
    'Replace the waveform layer settings of a waveform clip: sourceClipId (root-film audio clip), style (bars, dots, dashes, line), bars, gap, height, minHeight, slant, variation, pulse, seed, centerGap, color, color2, opacity, blend and glow. The clip keeps its timing, transform, keyframes and links.',
  schema: clipSetWaveformArgs,
  readOnly: false,
  destructive: false,
  expose: false,
  apply(project, args) {
    const { clip, track } = findClip(project, args.clipId);
    assertTrackEditable(track);
    if (clip.waveform === null) {
      throw new XuemintError('NOT_WAVEFORM_CLIP', `Clip ${clip.id} has no waveform layer; only waveform clips can be edited.`, {
        clipId: clip.id,
      });
    }
    const parsed = WaveformLayerSchema.safeParse(args.waveform);
    if (!parsed.success) {
      throw new XuemintError('INVALID_ARGS', `Invalid waveform layer: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`, {
        clipId: clip.id,
        issues: parsed.error.issues,
      });
    }
    const waveformProblem = waveformLayerProblem(project, parsed.data);
    if (waveformProblem !== null) {
      throw new XuemintError('INVALID_ARGS', waveformProblem, { clipId: clip.id, sourceClipId: parsed.data.sourceClipId });
    }
    return withTrack(project, track.id, (candidate) => ({
      ...candidate,
      clips: candidate.clips.map((other) => (other.id === clip.id ? { ...other, waveform: parsed.data } : other)),
    }));
  },
});

export const clipDuplicateArgs = z
  .object({ clipId: z.string().min(1), start: z.number().finite().nonnegative().optional() })
  .strict();

export type ClipDuplicateArgs = z.infer<typeof clipDuplicateArgs>;

/** A copy keeps every field, including placement and fades, and lands after the clip by default. */
export const clipDuplicate = defineOp<ClipDuplicateArgs>({
  name: 'clip.duplicate',
  description:
    'Copy a clip with every one of its fields and place the copy after it, or at a start time you give. The copy may overlap other clips on the same track.',
  schema: clipDuplicateArgs,
  readOnly: false,
  destructive: false,
  apply(project, args) {
    const { clip, track } = findClip(project, args.clipId);
    assertTrackEditable(track);
    const start = args.start ?? clip.start + clip.duration;
    const parsed = ClipSchema.safeParse({ ...clip, id: newId('clp'), start });
    if (!parsed.success) {
      throw new XuemintError('INVALID_ARGS', `Invalid clip copy: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`, {
        clipId: clip.id,
        issues: parsed.error.issues,
      });
    }
    assertClipFitsTrack(project, track, parsed.data);
    assertMatte(project, track, parsed.data);
    assertParent(project, track, parsed.data);
    assertGroup(project, track, parsed.data);
    assertFades(parsed.data);
    return withTrack(project, track.id, (candidate) =>
      reconcileTransitions({
        ...candidate,
        clips: sorted([...candidate.clips, parsed.data]),
      }),
    );
  },
});
