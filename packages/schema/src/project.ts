import { z } from 'zod';
import { COLOR_DEFAULTS, ColorSettingsSchema } from './color.js';
import { compGraphProblem } from './compositions.js';
import { TemplateSchema, TemplateValuesSchema, templateProblem } from './template.js';
import { ProjectVariableSchema, variableTableProblem } from './variables.js';
import { FontAxisSchema, FontVariationsSchema } from './font.js';
import { XuemintError } from './errors.js';
import { ClipKeyframesSchema, KEYFRAME_PROPERTIES, KEYFRAME_RANGES, type KeyframeProperty } from './keyframes.js';
import { BarsSchema, BARS_NONE, isNeutralBars } from './bars.js';
import { ClipMasksSchema, isNeutralMasks } from './masks.js';
import { RotoMasksSchema, isNeutralRoto } from './roto.js';
import { ShapeLayerSchema, shapeItemProblem } from './shape.js';
import { ModelLayerSchema, modelKeyProblem } from './model.js';
import { ParticleLayerSchema, particleSpriteProblem } from './particles.js';
import { WaveformLayerSchema, waveformLayerProblem } from './waveform.js';
import { StabilizeSchema, stabilizeProblem } from './stabilize.js';
import { SubjectSchema, subjectProblem } from './subject.js';
import { WarpSchema, warpProblem } from './warp.js';
import { AudioAnalysisSchema, AudioEqBandSchema, AudioEqSchema, AUDIO_EQ_BANDS_NONE, AUDIO_EQ_NONE, CompressorSchema, DuckSchema, MAX_EQ_BANDS, MultibandSchema, ReverbSchema, audioTableProblem, isNeutralEq } from './audio.js';
import { DataSeriesSchema, dataTableProblem } from './data.js';
import { GradeSchema, isNeutralAdvancedGrade, LutSchema, neutralGrade } from './grade.js';
import { LookSchema } from './looks.js';
import { MarkerSchema } from './markers.js';
import { CAMERA_DEFAULTS, CameraSchema, LightsSchema } from './scene3d.js';
import { MatteSchema, matteProblem } from './matte.js';
import { parentProblem } from './parenting.js';
import { LayerGroupSchema, groupProblem, groupTableProblem } from './groups.js';
import { LinkSchema, linkTableProblem } from './links.js';
import { MotionTrackSchema, trackTableProblem } from './tracking.js';
import { MotionSchema, type Motion } from './motion.js';
import { MotionEdgeSchema, type MotionEdge } from './motion.js';
import { SHUTTER_DEFAULT_PHASE, SHUTTER_DEFAULT_SAMPLES, SHUTTER_MAX_ANGLE, SHUTTER_MAX_SAMPLES, SHUTTER_MIN_SAMPLES } from './shutter.js';
import { BlendSchema, ClipEffectsSchema, MAX_CLIP_EFFECTS, isNeutralEffects, type Blend } from './effects.js';
import { PluginVfxRefSchema } from './vfx-plugin.js';
import { TransitionKindSchema, TransitionSchema, type Transition, type TransitionKind } from './transitions.js';
import { SelectiveSchema } from './selective.js';
import {
  DEFAULT_HIGHLIGHT_COLOR,
  DEFAULT_REVEAL_INTERVAL,
  REVEAL_FADE_SECONDS,
  TEXT_EFFECT_DEFAULTS,
  FillSchema,
  RevealSchema,
  revealCount,
  TextAnimatorsSchema,
  TextBlendSchema,
  TextEasingSchema,
  TextExitSchema,
  TextFrameSchema,
  TextPathSchema,
  TextRunSchema,
  TextTextureSchema,
  runsProblem,
  type Reveal,
  type TextPath,
} from './text.js';

/* The document version this build reads and writes. A bump is a new file format, not an edit. */
export const SCHEMA_VERSION = 4 as const;

/* Older versions this build still reads; the zod defaults and optional fields are the whole migration. */
const PREVIOUS_VERSIONS = new Set([1, 2, 3]);

const COLOR = /^#[0-9A-Fa-f]{6}$/;
const FONT_FAMILY = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[^,]+$/, 'a font family cannot contain a comma');
const FONT_SIZE = z.number().finite().positive().max(400);
const ALIGN = z.enum(['left', 'center', 'right']);

/** The longest text one layer can carry; the panel counts the same limit. */
export const TEXT_MAX = 1500;

/**
 * Every entrance or reveal a text layer can play. The first nine are the classic looks; the rest
 * add directional slides, 3D-ish turns, elastic settles, wipes, per-word typewriter/karaoke timing
 * and the glitch jitter. Values are part of the project file, so never rename one.
 */
export const TEXT_ANIMATIONS = [
  'none',
  'fade',
  'rise',
  'drop',
  'slide',
  'pop',
  'zoom',
  'blur',
  'stamp',
  'slide-left',
  'slide-right',
  'slide-up',
  'slide-down',
  'flip',
  'spin',
  'swing',
  'bounce',
  'elastic',
  'wave',
  'scatter',
  'glitch',
  'flicker',
  'wipe',
  'shutter',
  'focus',
  'typewriter',
  'karaoke',
  'sway',
  'iris',
  'diagonal',
  'blinds',
  'clock',
  'split',
  'curtain',
] as const;

export const TextAnimationSchema = z.enum(TEXT_ANIMATIONS);

/** Animations that mean something per token when `reveal` is words/letters; the line stays still. */
export const TOKEN_REVEAL_ANIMATIONS: ReadonlySet<TextAnimation> = new Set([
  'typewriter',
  'karaoke',
  'wave',
  'bounce',
  'elastic',
  'scatter',
]);

/** Animations whose own tokens carry all the visibility, so the line itself never fades in. */
const TOKEN_ONLY_ANIMATIONS: ReadonlySet<TextAnimation> = new Set(['typewriter', 'karaoke']);

/**
 * Text placement is the ASS anchor point, not the box corner: `x` places the align edge and `y`
 * the vertical middle of the line, so right-aligned captions need `align: 'right'` with `x` at
 * the right edge. Shared by the schema and the op/tool descriptions (B8).
 */
export const TEXT_ANCHOR_X_HINT =
  'Horizontal anchor 0..1 across the canvas (0 = left edge, 1 = right edge), NOT the box corner: it is the ASS anchor point, so with align left the left edge sits at x (\\an4), with align center the middle (\\an5), and with align right the right edge (\\an6). Omit to use the track caption margin.';

export const TEXT_ANCHOR_Y_HINT =
  'Vertical anchor 0..1 down the canvas (0 = top, 1 = bottom), NOT the box corner: it is the ASS anchor point and puts the middle of the line at y (ASS middle row \\an4/5/6). Omit to use the track caption position.';

/**
 * Every look a text layer can override. The track supplies a base and the clip fills only the
 * fields it sets, so a new style can arrive without rewriting every caption already on a track.
 */
const TextStyleBase = z.object({
  fontFamily: FONT_FAMILY.default('Arial'),
  fontSize: FONT_SIZE.default(48),
  color: z.string().regex(COLOR).default('#FFFFFF'),
  bold: z.boolean().default(false),
  italic: z.boolean().default(false),
  underline: z.boolean().default(false),
  letterSpacing: z.number().finite().min(-20).max(100).default(0),
  uppercase: z.boolean().default(false),
  outlineColor: z.string().regex(COLOR).default('#000000'),
  outlineWidth: z.number().finite().min(0).max(20).default(2),
  shadow: z.number().finite().min(0).max(20).default(0),
  shadowColor: z.string().regex(COLOR).default('#000000'),
  box: z.boolean().default(false),
  boxColor: z.string().regex(COLOR).default('#000000'),
  boxOpacity: z.number().finite().min(0).max(1).default(1),
  boxPadding: z.number().finite().min(0).max(100).default(18),
  /**
   * Free placement on the canvas; absent means the track's position and margin decide.
   * `x`/`y` are the ASS anchor point, not the box corner: the align column picks the anchor
   * (\an4 left edge, \an5 centre, \an6 right edge on the middle row), so a right-aligned line
   * needs `align: 'right'` with `x` at the right edge.
   */
  x: z.number().finite().min(0).max(1).default(0.5).describe(TEXT_ANCHOR_X_HINT),
  y: z.number().finite().min(0).max(1).default(0.5).describe(TEXT_ANCHOR_Y_HINT),
  animation: TextAnimationSchema.default('none'),
  /** Flat colour or a linear gradient from `color` to `fillColor2` along `fillAngle`. */
  fill: FillSchema.default('solid'),
  fillColor2: z.string().regex(COLOR).default('#000000'),
  fillAngle: z.number().finite().min(0).max(360).default(180),
  /** Per-word or per-letter entrance timing. */
  reveal: RevealSchema.default('none'),
  revealInterval: z.number().finite().min(0.02).max(5).default(DEFAULT_REVEAL_INTERVAL),
  /** Colour a karaoke token switches to once its turn comes. */
  highlightColor: z.string().regex(COLOR).default(DEFAULT_HIGHLIGHT_COLOR),
  /** Arc angle in degrees: 0 is a straight line, positive arches upward, negative dips into a smile. */
  curve: z.number().finite().min(-180).max(180).default(0),
  /**
   * Arbitrary baseline the text follows: 2..64 anchors in normalized 0..1 canvas space, each with
   * optional cubic `in`/`out` handles (plain points make a polyline). Glyphs are centred by arc
   * length and rotated to the tangent; when set it replaces `curve` and the x/y anchor (scale and
   * rotation still apply). Null clears it and restores `curve`.
   */
  path: TextPathSchema.nullable().optional(),
  /** Soft neon halo around the letters: radius in px, colour, and strength 0..1. */
  glow: z.number().finite().min(0).max(20).default(TEXT_EFFECT_DEFAULTS.glow),
  glowColor: z.string().regex(COLOR).default(TEXT_EFFECT_DEFAULTS.glowColor),
  glowStrength: z.number().finite().min(0).max(1).default(TEXT_EFFECT_DEFAULTS.glowStrength),
  /** A second outline band drawn outside the main outline. */
  outline2Width: z.number().finite().min(0).max(24).default(TEXT_EFFECT_DEFAULTS.outline2Width),
  outline2Color: z.string().regex(COLOR).default(TEXT_EFFECT_DEFAULTS.outline2Color),
  /** Decorative frame around the line's box. */
  frame: TextFrameSchema.default(TEXT_EFFECT_DEFAULTS.frame),
  frameColor: z.string().regex(COLOR).default(TEXT_EFFECT_DEFAULTS.frameColor),
  frameWidth: z.number().finite().min(1).max(20).default(TEXT_EFFECT_DEFAULTS.frameWidth),
  framePadding: z.number().finite().min(0).max(80).default(TEXT_EFFECT_DEFAULTS.framePadding),
  /** 3D extrusion depth in px, direction in degrees and side colour. */
  extrude: z.number().finite().min(0).max(40).default(TEXT_EFFECT_DEFAULTS.extrude),
  extrudeAngle: z.number().finite().min(0).max(360).default(TEXT_EFFECT_DEFAULTS.extrudeAngle),
  extrudeColor: z.string().regex(COLOR).default(TEXT_EFFECT_DEFAULTS.extrudeColor),
  /** Bevel edge width in px with its shadow and highlight colours (0 keeps flat edges). */
  bevel: z.number().finite().min(0).max(20).default(TEXT_EFFECT_DEFAULTS.bevel),
  bevelColor: z.string().regex(COLOR).default(TEXT_EFFECT_DEFAULTS.bevelColor),
  bevelHighlight: z.string().regex(COLOR).default(TEXT_EFFECT_DEFAULTS.bevelHighlight),
  /** Chromatic split: offset distance in px and direction in degrees. */
  rgbSplit: z.number().finite().min(0).max(20).default(TEXT_EFFECT_DEFAULTS.rgbSplit),
  rgbAngle: z.number().finite().min(0).max(360).default(TEXT_EFFECT_DEFAULTS.rgbAngle),
  /** Distress / grain treatment and how strong it is. */
  texture: TextTextureSchema.default(TEXT_EFFECT_DEFAULTS.texture),
  textureStrength: z.number().finite().min(0).max(1).default(TEXT_EFFECT_DEFAULTS.textureStrength),
  /** Directional smear trail: length in px and angle in degrees. */
  motionBlur: z.number().finite().min(0).max(12).default(TEXT_EFFECT_DEFAULTS.motionBlur),
  motionBlurAngle: z.number().finite().min(0).max(360).default(TEXT_EFFECT_DEFAULTS.motionBlurAngle),
  /** Blend mode of the text layer against the picture behind it. */
  textBlend: TextBlendSchema.default(TEXT_EFFECT_DEFAULTS.textBlend),
  /** Extra stacked drop shadows (0..4), each blurred by shadowBlur. */
  shadowLayers: z.number().int().min(0).max(4).default(TEXT_EFFECT_DEFAULTS.shadowLayers),
  shadowBlur: z.number().finite().min(0).max(20).default(TEXT_EFFECT_DEFAULTS.shadowBlur),
  /** Timing curve of the entrance motion. */
  easing: TextEasingSchema.default(TEXT_EFFECT_DEFAULTS.easing),
  /** Motion that plays as the clip ends, and how many seconds it takes. */
  exitAnimation: TextExitSchema.default(TEXT_EFFECT_DEFAULTS.exitAnimation),
  exitDuration: z.number().finite().min(0).max(2).default(TEXT_EFFECT_DEFAULTS.exitDuration),
  /** Composable per-character animators with range selectors (A29); [] clears them. */
  animators: TextAnimatorsSchema.default([]),
  /** Variable-font axis values (A32), e.g. [{ axis: 'wght', value: 700 }]; [] keeps the default instance. */
  fontVariations: FontVariationsSchema.default([]),
});

/** The optional part of a text block; the edit operation validates it against the same shape. */
export const ClipTextStyleSchema = TextStyleBase.partial()
  .extend({ align: ALIGN.optional() })
  .strict();

/** A text block a caption clip draws: the words, where they sit, and how they look. */
export const ClipTextSchema = TextStyleBase.partial()
  .extend({
    value: z.string().max(TEXT_MAX),
    align: ALIGN.default('center'),
    fontSize: FONT_SIZE.default(48),
    color: z.string().regex(COLOR).default('#FFFFFF'),
    /** Mixed-style spans inside `value`; sorted, non-overlapping, validated with `runsProblem`. */
    runs: z.array(TextRunSchema).default([]),
    /** Omitted inherits the track style's animators; [] clears them. */
    animators: TextAnimatorsSchema.optional(),
    /** Omitted inherits the track style's axis values; [] clears them. */
    fontVariations: FontVariationsSchema.optional(),
  })
  .strict();

/** How a caption track draws its clips; a clip's own `text` block overrides it field by field. */
export const CaptionStyleSchema = TextStyleBase.omit({ x: true, y: true, animation: true })
  .extend({
    position: z.enum(['bottom', 'center', 'top']).default('bottom'),
    margin: z.number().finite().min(0).max(500).default(10),
  })
  .strict();

/** Edge crop as a fraction of the source picture; the kept area stays at least 10% wide/tall. */
export const CropSchema = z
  .object({
    left: z.number().finite().min(0).max(0.45).default(0),
    top: z.number().finite().min(0).max(0.45).default(0),
    right: z.number().finite().min(0).max(0.45).default(0),
    bottom: z.number().finite().min(0).max(0.45).default(0),
  })
  .strict()
  .refine((crop) => crop.left + crop.right <= 0.9, { message: 'crop must leave at least 10% of the width' })
  .refine((crop) => crop.top + crop.bottom <= 0.9, { message: 'crop must leave at least 10% of the height' });

export type Crop = z.infer<typeof CropSchema>;

export const CROP_NONE: Crop = { left: 0, top: 0, right: 0, bottom: 0 };

function roundCrop(value: number): number {
  return Math.round(Math.max(0, Math.min(0.45, value)) * 100000) / 100000;
}

/**
 * Crop fractions that make the kept source region match the target aspect ratio, centred on
 * `focusX`/`focusY` (0..1 in source space). With these fractions a clip at scale 1 fills a frame
 * of the target aspect with no letterboxing; the crop stays within the schema's 45% per edge.
 */
export function autoFillCrop(
  sourceWidth: number,
  sourceHeight: number,
  targetWidth: number,
  targetHeight: number,
  focusX = 0.5,
  focusY = 0.5,
): Crop {
  if (!(sourceWidth > 0 && sourceHeight > 0 && targetWidth > 0 && targetHeight > 0)) return { ...CROP_NONE };
  const sourceAspect = sourceWidth / sourceHeight;
  const targetAspect = targetWidth / targetHeight;
  if (Math.abs(sourceAspect - targetAspect) < 1e-9) return { ...CROP_NONE };
  const fx = Math.max(0, Math.min(1, focusX));
  const fy = Math.max(0, Math.min(1, focusY));
  const split = (kept: number, focus: number): [number, number] => {
    const total = Math.min(0.9, Math.max(0, 1 - kept));
    const wanted = Math.max(0, Math.min(total, focus - kept / 2));
    const low = Math.max(0, total - 0.45);
    const high = Math.min(0.45, total);
    const near = Math.max(low, Math.min(high, wanted));
    return [roundCrop(near), roundCrop(total - near)];
  };
  if (sourceAspect > targetAspect) {
    const kept = Math.max(0.1, Math.min(1, targetAspect / sourceAspect));
    const [left, right] = split(kept, fx);
    return { left, top: 0, right, bottom: 0 };
  }
  const kept = Math.max(0.1, Math.min(1, sourceAspect / targetAspect));
  const [top, bottom] = split(kept, fy);
  return { left: 0, top, right: 0, bottom };
}

/** A transition belongs to the incoming clip and runs from its first frame. */
export { TransitionKindSchema, TransitionSchema, type TransitionKind, type Transition };

/**
 * The way a picture clip moves while it plays: the camera the edit pretends to have.
 * Text layers move through their own animation instead, so what the stage shows is what renders.
 */
export { MotionSchema, type Motion };
export { MotionEdgeSchema, type MotionEdge };

/**
 * How a picture clip mixes with the layers under it. `normal` covers the picture as usual;
 * the others combine it with the frame below, so a fire or light-leak shot on black adds to
 * the scene instead of hiding it. `add` is ffmpeg's addition mode.
 */
export { BlendSchema, type Blend };

/**
 * One clip on a track. `start`/`duration` are timeline seconds; `in` is the offset into the
 * source asset, so trimming the head keeps picture and sound in sync. `x`/`y` place the clip
 * centre as a fraction of the canvas and `scale` multiplies the fitted picture, so a project
 * resize needs no per-clip arithmetic.
 */
export const ClipSchema = z
  .object({
    id: z.string().min(1),
    assetId: z.string().min(1).nullable().default(null),
    /** A project composition played in place of an asset; `in` is the comp-local offset. */
    compId: z.string().min(1).nullable().default(null),
    /** Exposed template values for a comp clip whose composition has a template (A46); missing keys fall back to the template defaults. */
    templateValues: TemplateValuesSchema,
    start: z.number().finite().nonnegative(),
    duration: z.number().finite().nonnegative(),
    in: z.number().finite().nonnegative().default(0),
    speed: z.number().finite().positive().default(1),
    /** Sound level; above 1 boosts, and `keyframes.volume` can ride it over the clip. */
    volume: z.number().finite().min(0).max(4).default(1),
    /** Three-band tone control on the clip's sound (dB gains and Hz band centres). */
    eq: AudioEqSchema.default(AUDIO_EQ_NONE),
    /** Parametric EQ bands on the clip's sound (peaking, shelves, highpass/lowpass cuts). */
    eqBands: z.array(AudioEqBandSchema).max(MAX_EQ_BANDS).default(AUDIO_EQ_BANDS_NONE),
    /** Pitch shift in semitones, ±12; speed is unchanged. */
    pitch: z.number().finite().min(-12).max(12).default(0),
    /** Duck this clip's sound while another track plays (sidechain compressor). */
    duck: DuckSchema.nullable().default(null),
    /** Reverb send on the clip's sound (A18): a decaying wet tail; null leaves it dry. */
    reverb: ReverbSchema.nullable().default(null),
    /** Per-clip compressor (A18): threshold dB, ratio, attack/release ms, makeup dB; null leaves it alone. */
    compressor: CompressorSchema.nullable().default(null),
    /** Multiband dynamic EQ (A18): low/mid/high bands split at lowHz/highHz, each with its own compressor; null leaves it alone. */
    multiband: MultibandSchema.nullable().default(null),
    text: ClipTextSchema.nullable().default(null),
    /** A vector shape layer: an independent picture drawn from paths, fills, strokes and operators. */
    shape: ShapeLayerSchema.nullable().default(null),
    /** A 3D model layer: a picture clip drawn from an imported .obj/.gltf/.glb asset (assetId). */
    model: ModelLayerSchema.nullable().default(null),
    /** A particle layer: a procedural picture drawn from a seeded particle system (dust, sparks, snow, confetti, smoke, trail, crowd, bokeh, light-leak, streak). */
    particles: ParticleLayerSchema.nullable().default(null),
    /** An audio-reactive waveform layer: a procedural picture drawn from a root audio clip's stored energy envelope. */
    waveform: WaveformLayerSchema.nullable().default(null),
    /** Warp stabilisation (A37): the solved correction path applied to the clip's source picture. */
    stabilize: StabilizeSchema.nullable().default(null),
    /** Automatic subject isolation (A38): settings and stats of the solved roto mask that cuts out the subject. */
    subject: SubjectSchema.nullable().default(null),
    /** Control-point warp (A40): puppet pins, control mesh and liquify strokes applied to the clip's source picture. */
    warp: WarpSchema.nullable().default(null),
    x: z.number().finite().min(0).max(1).default(0.5),
    y: z.number().finite().min(0).max(1).default(0.5),
    scale: z.number().finite().min(0.05).max(10).default(1),
    rotation: z.number().finite().min(-360).max(360).default(0),
    /** Depth in canvas heights: 0 sits on the canvas plane, positive moves toward the viewer, negative away. */
    z: z.number().finite().min(-4).max(0.9).default(0),
    /** Tilt around the layer's horizontal axis, in degrees (positive tips the top away). */
    rotateX: z.number().finite().min(-180).max(180).default(0),
    /** Tilt around the layer's vertical axis, in degrees (positive turns the right edge away). */
    rotateY: z.number().finite().min(-180).max(180).default(0),
    opacity: z.number().finite().min(0).max(1).default(1),
    /** How this layer mixes with the picture under it; non-normal layers fill the canvas. */
    blend: BlendSchema.default('normal'),
    /** Draw this picture layer over the film's text (titles and captions) instead of under it. */
    aboveText: z.boolean().default(false),
    /** An adjustment layer: no media of its own; its grade/effects/selective/invert filter the composite of every layer beneath it for its duration. */
    adjustment: z.boolean().default(false),
    /** A null object: an invisible controller layer with no picture or sound; its transform, keyframes and motion drive every clip that names it as parent. */
    nullObject: z.boolean().default(false),
    fadeIn: z.number().finite().min(0).max(600).default(0),
    fadeOut: z.number().finite().min(0).max(600).default(0),
    /** Sound fades on their own clock: 0 keeps them on the picture's fades. */
    audioFadeIn: z.number().finite().min(0).max(600).default(0),
    audioFadeOut: z.number().finite().min(0).max(600).default(0),
    motion: MotionSchema.default('none'),
    /** How far the motion moves the picture; 1 is the built-in travel. */
    motionStrength: z.number().finite().min(0).max(2).default(1),
    /**
     * What fills the canvas edge a camera move uncovers: none leaves the background showing,
     * mirror reflects the picture back into the gap, tile repeats it and stretch smears the
     * edge pixels out. Built from the clip's own picture before the move is applied.
     */
    motionEdge: MotionEdgeSchema.default('none'),
    /** Shutter-angle motion blur (A48): degrees of a frame the clip's picture is exposed for (0 = off, 180 = half a frame). */
    shutterAngle: z.number().finite().min(0).max(SHUTTER_MAX_ANGLE).default(0),
    /** Sub-frame exposures averaged across the shutter interval (2..16). */
    shutterSamples: z.number().int().min(SHUTTER_MIN_SAMPLES).max(SHUTTER_MAX_SAMPLES).default(SHUTTER_DEFAULT_SAMPLES),
    /** Shutter phase in degrees (-360..360); -90 centres the shutter on the frame, 0 trails it. */
    shutterPhase: z.number().finite().min(-360).max(360).default(SHUTTER_DEFAULT_PHASE),
    /** Ordered stack of per-clip visual effects (glitch, glow, blur, stylize, distort, film). */
    effects: ClipEffectsSchema,
    /** Ordered stack of third-party VFX plug-in effects (A45): [{plugin, effect, strength 0..2, params}], applied after the built-in effects stack. */
    pluginEffects: z.array(PluginVfxRefSchema).max(MAX_CLIP_EFFECTS).default([]),
    look: LookSchema.default('none'),
    lookStrength: z.number().finite().min(0).max(1).default(1),
    brightness: z.number().finite().min(-1).max(1).default(0),
    contrast: z.number().finite().min(-0.9).max(2).default(0),
    saturation: z.number().finite().min(-1).max(2).default(0),
    /** Negative cools the picture, positive warms it. */
    temperature: z.number().finite().min(-1).max(1).default(0),
    /** Full colour grade (exposure, ranges, curves, wheels, HSL, split tone, LUT, effects); runs after the look/sliders above. */
    grade: GradeSchema.default(neutralGrade),
    /** How far the picture mixes toward its negative: 0 is normal, 1 is a full negative. */
    invert: z.number().finite().min(0).max(1).default(0),
    /** Selective colour key: push only pixels near one colour, optionally inside a region. */
    selective: SelectiveSchema.nullable().default(null),
    crop: CropSchema.default({ left: 0, top: 0, right: 0, bottom: 0 }),
    /** Coloured bars over the clip's edges (letterbox / pillarbox framing); drawn above the picture. */
    bars: BarsSchema.default(BARS_NONE),
    /** Rectangular masks over baked-in graphics: blur, paint or pixelate regions of the picture. */
    masks: ClipMasksSchema,
    /** Shape masks (rotoscoping): hide, show, blur or paint rect/ellipse/polygon shapes, with keyframed points. */
    mask: RotoMasksSchema,
    /** Track matte: another picture clip on the same timeline whose alpha or luminance masks this clip. */
    matte: MatteSchema.nullable().default(null),
    /** Parent clip on the same timeline whose transform (position, scale, rotation) this clip inherits; null for none. */
    parentId: z.string().min(1).nullable().default(null),
    /** Layer group on the film timeline this clip belongs to; the group's transform and effect wrap it as one object. */
    groupId: z.string().min(1).nullable().default(null),
    flipH: z.boolean().default(false),
    flipV: z.boolean().default(false),
    transition: TransitionSchema.nullable().default(null),
    /** Per-property keyframe tracks over the clip's own timeline; empty uses the base fields. */
    keyframes: ClipKeyframesSchema,
  })
  .strict()
  .superRefine((clip, ctx) => {
    if (clip.adjustment) {
      const refuse = (path: string, message: string): void => {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
      };
      if (clip.text !== null) refuse('text', 'An adjustment layer has no text; it applies its look to the picture beneath it.');
      if (clip.shape !== null) refuse('shape', 'An adjustment layer has no shape; it applies its look to the picture beneath it.');
      if (clip.model !== null) refuse('model', 'An adjustment layer has no model; it applies its look to the picture beneath it.');
      if (clip.particles !== null) refuse('particles', 'An adjustment layer has no particles; it applies its look to the picture beneath it.');
      if (clip.waveform !== null) refuse('waveform', 'An adjustment layer has no waveform; it applies its look to the picture beneath it.');
      if (clip.stabilize !== null) refuse('stabilize', 'An adjustment layer has no media to stabilise; stabilisation is for picture clips.');
      if (clip.subject !== null) refuse('subject', 'An adjustment layer has no picture to isolate a subject from; subject isolation is for picture clips.');
      if (clip.warp !== null) refuse('warp', 'An adjustment layer has no picture to warp; warp is for picture clips.');
      if (clip.assetId !== null) refuse('assetId', 'An adjustment layer has no media; it applies its look to the layers beneath it.');
      if (clip.compId !== null) refuse('compId', 'An adjustment layer has no composition; it applies its look to the layers beneath it.');
      if (clip.transition !== null) refuse('transition', 'An adjustment layer has no cut; transitions attach to picture clips.');
      if (clip.blend !== 'normal') refuse('blend', 'An adjustment layer edits the composite; blend modes are for picture clips.');
      if (clip.crop.left !== 0 || clip.crop.top !== 0 || clip.crop.right !== 0 || clip.crop.bottom !== 0) {
        refuse('crop', 'An adjustment layer covers the whole canvas; crop is for picture clips.');
      }
      if (!isNeutralBars(clip.bars)) refuse('bars', 'An adjustment layer edits the composite; frame bars are for picture clips.');
      if (!isNeutralMasks(clip.masks)) refuse('masks', 'An adjustment layer edits the composite; rectangular masks are for picture clips.');
      if (!isNeutralRoto(clip.mask)) refuse('mask', 'An adjustment layer edits the composite; shape masks are for picture clips.');
      if (clip.flipH) refuse('flipH', 'An adjustment layer edits the composite; flips are for picture clips.');
      if (clip.flipV) refuse('flipV', 'An adjustment layer edits the composite; flips are for picture clips.');
      if (clip.in !== 0) refuse('in', 'An adjustment layer has no source media; in stays 0.');
      if (clip.speed !== 1) refuse('speed', 'An adjustment layer has no source media; speed stays 1.');
      if (clip.volume !== 1) refuse('volume', 'An adjustment layer has no sound; sound controls are for media clips.');
      if (!isNeutralEq(clip.eq)) refuse('eq', 'An adjustment layer has no sound; sound controls are for media clips.');
      if (clip.pitch !== 0) refuse('pitch', 'An adjustment layer has no sound; sound controls are for media clips.');
      if (clip.duck !== null) refuse('duck', 'An adjustment layer has no sound; sound controls are for media clips.');
      if (clip.reverb !== null) refuse('reverb', 'An adjustment layer has no sound; sound controls are for media clips.');
      if (clip.compressor !== null) refuse('compressor', 'An adjustment layer has no sound; sound controls are for media clips.');
      if (clip.multiband !== null) refuse('multiband', 'An adjustment layer has no sound; sound controls are for media clips.');
      if (clip.x !== 0.5) refuse('x', 'An adjustment layer covers the whole canvas; position, scale and rotation are for picture clips.');
      if (clip.y !== 0.5) refuse('y', 'An adjustment layer covers the whole canvas; position, scale and rotation are for picture clips.');
      if (clip.scale !== 1) refuse('scale', 'An adjustment layer covers the whole canvas; position, scale and rotation are for picture clips.');
      if (clip.rotation !== 0) refuse('rotation', 'An adjustment layer covers the whole canvas; position, scale and rotation are for picture clips.');
      if (clip.opacity !== 1) refuse('opacity', 'An adjustment layer edits the composite; opacity is for picture clips.');
      if (clip.fadeIn !== 0) refuse('fadeIn', 'An adjustment layer has no fade; fades are for media clips.');
      if (clip.fadeOut !== 0) refuse('fadeOut', 'An adjustment layer has no fade; fades are for media clips.');
      if (clip.audioFadeIn !== 0) refuse('audioFadeIn', 'An adjustment layer has no sound; fades are for media clips.');
      if (clip.audioFadeOut !== 0) refuse('audioFadeOut', 'An adjustment layer has no sound; fades are for media clips.');
      if (clip.motion !== 'none') refuse('motion', 'An adjustment layer edits the composite; motion is for picture clips.');
      if (clip.matte !== null) refuse('matte', 'An adjustment layer has no picture of its own; mattes are for picture clips.');
      if (clip.groupId !== null) refuse('groupId', 'An adjustment layer has no transform; it cannot join a layer group.');
    }
    if (clip.nullObject) {
      const refuse = (path: string, message: string): void => {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
      };
      if (clip.adjustment) refuse('nullObject', 'A clip is either an adjustment layer or a null object, not both.');
      if (clip.assetId !== null) refuse('assetId', 'A null object has no media; it is an invisible controller layer.');
      if (clip.compId !== null) refuse('compId', 'A null object has no composition; it is an invisible controller layer.');
      if (clip.text !== null) refuse('text', 'A null object has no text; it is an invisible controller layer.');
      if (clip.shape !== null) refuse('shape', 'A null object has no shape; it is an invisible controller layer.');
      if (clip.model !== null) refuse('model', 'A null object has no model; it is an invisible controller layer.');
      if (clip.particles !== null) refuse('particles', 'A null object has no particles; it is an invisible controller layer.');
      if (clip.waveform !== null) refuse('waveform', 'A null object has no waveform; it is an invisible controller layer.');
      if (clip.stabilize !== null) refuse('stabilize', 'A null object has no picture; stabilisation is for picture clips.');
      if (clip.subject !== null) refuse('subject', 'A null object has no picture; subject isolation is for picture clips.');
      if (clip.warp !== null) refuse('warp', 'A null object has no picture; warp is for picture clips.');
      if (clip.transition !== null) refuse('transition', 'A null object has no cut; transitions attach to picture clips.');
      if (clip.blend !== 'normal') refuse('blend', 'A null object has no picture; blend modes are for picture clips.');
      if (clip.aboveText) refuse('aboveText', 'A null object has no picture; aboveText is for picture clips.');
      if (clip.crop.left !== 0 || clip.crop.top !== 0 || clip.crop.right !== 0 || clip.crop.bottom !== 0) {
        refuse('crop', 'A null object has no picture; crop is for picture clips.');
      }
      if (!isNeutralBars(clip.bars)) refuse('bars', 'A null object has no picture; frame bars are for picture clips.');
      if (!isNeutralMasks(clip.masks)) refuse('masks', 'A null object has no picture; rectangular masks are for picture clips.');
      if (!isNeutralRoto(clip.mask)) refuse('mask', 'A null object has no picture; shape masks are for picture clips.');
      if (clip.flipH) refuse('flipH', 'A null object has no picture; flips are for picture clips.');
      if (clip.flipV) refuse('flipV', 'A null object has no picture; flips are for picture clips.');
      if (clip.in !== 0) refuse('in', 'A null object has no source media; in stays 0.');
      if (clip.speed !== 1) refuse('speed', 'A null object has no source media; speed stays 1.');
      if (clip.volume !== 1) refuse('volume', 'A null object has no sound; sound controls are for media clips.');
      if (!isNeutralEq(clip.eq)) refuse('eq', 'A null object has no sound; sound controls are for media clips.');
      if (clip.pitch !== 0) refuse('pitch', 'A null object has no sound; sound controls are for media clips.');
      if (clip.duck !== null) refuse('duck', 'A null object has no sound; sound controls are for media clips.');
      if (clip.reverb !== null) refuse('reverb', 'A null object has no sound; sound controls are for media clips.');
      if (clip.compressor !== null) refuse('compressor', 'A null object has no sound; sound controls are for media clips.');
      if (clip.multiband !== null) refuse('multiband', 'A null object has no sound; sound controls are for media clips.');
      if (clip.fadeIn !== 0) refuse('fadeIn', 'A null object has no picture or sound; fades are for media clips.');
      if (clip.fadeOut !== 0) refuse('fadeOut', 'A null object has no picture or sound; fades are for media clips.');
      if (clip.audioFadeIn !== 0) refuse('audioFadeIn', 'A null object has no picture or sound; fades are for media clips.');
      if (clip.audioFadeOut !== 0) refuse('audioFadeOut', 'A null object has no picture or sound; fades are for media clips.');
      if (clip.matte !== null) refuse('matte', 'A null object has no picture of its own; mattes are for picture clips.');
      if (!isNeutralEffects(clip.effects)) refuse('effects', 'A null object has no picture; visual effects are for picture clips.');
      if (clip.look !== 'none') refuse('look', 'A null object has no picture; colour grading is for picture clips.');
      if (clip.lookStrength !== 1) refuse('lookStrength', 'A null object has no picture; colour grading is for picture clips.');
      if (clip.brightness !== 0) refuse('brightness', 'A null object has no picture; colour grading is for picture clips.');
      if (clip.contrast !== 0) refuse('contrast', 'A null object has no picture; colour grading is for picture clips.');
      if (clip.saturation !== 0) refuse('saturation', 'A null object has no picture; colour grading is for picture clips.');
      if (clip.temperature !== 0) refuse('temperature', 'A null object has no picture; colour grading is for picture clips.');
      if (!isNeutralAdvancedGrade(clip.grade)) refuse('grade', 'A null object has no picture; colour grading is for picture clips.');
      if (clip.invert !== 0) refuse('invert', 'A null object has no picture; invert is for picture clips.');
      if (clip.selective !== null) refuse('selective', 'A null object has no picture; a colour key is for picture clips.');
      if (clip.motionEdge !== 'none') refuse('motionEdge', 'A null object has no picture; edge fill is for picture clips.');
      if ((clip.keyframes.speed?.length ?? 0) > 0) {
        refuse('keyframes', 'A null object has no source media; speed keyframes are for media clips.');
      }
      if ((clip.keyframes.volume?.length ?? 0) > 0) {
        refuse('keyframes', 'A null object has no sound; volume keyframes are for media clips.');
      }
    }
    if (clip.groupId !== null && clip.text !== null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['groupId'],
        message: 'A layer group holds picture, composition and null object clips; text layers keep their own animation.',
      });
    }
    if (clip.parentId !== null) {
      if (clip.parentId === clip.id) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['parentId'], message: 'A clip cannot be its own parent.' });
      }
      if (clip.text !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['parentId'],
          message: 'A parent is for picture, composition and null layers; text layers keep their own animation.',
        });
      }
      if (clip.adjustment) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['parentId'],
          message: 'An adjustment layer has no transform of its own; parenting is for picture, composition and null layers.',
        });
      }
    }
    if (clip.compId !== null) {
      if (clip.assetId !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['assetId'],
          message: 'A clip plays either an asset or a composition, not both.',
        });
      }
      if (clip.text !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['text'],
          message: 'A composition clip has no text; text layers keep their own style.',
        });
      }
      if (clip.shape !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['shape'],
          message: 'A composition clip has no shape layer; shape layers are their own picture clips.',
        });
      }
      if (clip.model !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['model'],
          message: 'A composition clip has no model layer; model layers are their own picture clips.',
        });
      }
      if (clip.particles !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['particles'],
          message: 'A composition clip has no particle layer; particle layers are their own picture clips.',
        });
      }
      if (clip.waveform !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['waveform'],
          message: 'A composition clip has no waveform layer; waveform layers are their own picture clips.',
        });
      }
      if (clip.stabilize !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['stabilize'],
          message: 'A composition clip has no source media to stabilise; stabilisation is for asset clips.',
        });
      }
      if (clip.subject !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['subject'],
          message: 'A composition clip has no source media to isolate a subject from; subject isolation is for asset clips.',
        });
      }
      if (clip.warp !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['warp'],
          message: 'A composition clip has no source media to warp; warp is for asset clips.',
        });
      }
    }
    if (clip.shape !== null) {
      const refuse = (path: string, message: string): void => {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
      };
      if (clip.assetId !== null) refuse('assetId', 'A shape layer draws its own paths; it has no media asset.');
      if (clip.text !== null) refuse('text', 'A clip is either a text layer or a shape layer, not both.');
      if (clip.particles !== null) refuse('particles', 'A clip is either a shape layer or a particle layer, not both.');
      if (clip.waveform !== null) refuse('waveform', 'A clip is either a shape layer or a waveform layer, not both.');
      if (clip.stabilize !== null) refuse('stabilize', 'A shape layer draws its own paths; it has no source media to stabilise.');
      if (clip.subject !== null) refuse('subject', 'A shape layer draws its own paths; it has no source media to isolate a subject from.');
      if (clip.warp !== null) refuse('warp', 'A shape layer draws its own paths; it has no source media to warp.');
      if (clip.in !== 0) refuse('in', 'A shape layer has no source media; in stays 0.');
      if (clip.speed !== 1) refuse('speed', 'A shape layer has no source media; speed stays 1.');
      if (clip.volume !== 1) refuse('volume', 'A shape layer has no sound; sound controls are for media clips.');
      if (!isNeutralEq(clip.eq)) refuse('eq', 'A shape layer has no sound; sound controls are for media clips.');
      if (clip.pitch !== 0) refuse('pitch', 'A shape layer has no sound; sound controls are for media clips.');
      if (clip.duck !== null) refuse('duck', 'A shape layer has no sound; sound controls are for media clips.');
      if (clip.reverb !== null) refuse('reverb', 'A shape layer has no sound; sound controls are for media clips.');
      if (clip.compressor !== null) refuse('compressor', 'A shape layer has no sound; sound controls are for media clips.');
      if (clip.multiband !== null) refuse('multiband', 'A shape layer has no sound; sound controls are for media clips.');
      if (clip.audioFadeIn !== 0) refuse('audioFadeIn', 'A shape layer has no sound; sound fades are for media clips.');
      if (clip.audioFadeOut !== 0) refuse('audioFadeOut', 'A shape layer has no sound; sound fades are for media clips.');
      clip.shape.shapes.forEach((item, index) => {
        const problem = shapeItemProblem(item, clip.duration);
        if (problem !== null) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['shape', 'shapes', index], message: problem });
        }
      });
    }
    if (clip.model !== null) {
      const refuse = (path: string, message: string): void => {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
      };
      if (clip.assetId === null) refuse('assetId', 'A model layer plays a model asset; set assetId to the imported .obj/.gltf/.glb asset.');
      if (clip.text !== null) refuse('text', 'A clip is either a text layer or a model layer, not both.');
      if (clip.shape !== null) refuse('shape', 'A clip is either a shape layer or a model layer, not both.');
      if (clip.particles !== null) refuse('particles', 'A clip is either a model layer or a particle layer, not both.');
      if (clip.waveform !== null) refuse('waveform', 'A clip is either a model layer or a waveform layer, not both.');
      if (clip.stabilize !== null) refuse('stabilize', 'A model layer draws its own model; it has no source media to stabilise.');
      if (clip.subject !== null) refuse('subject', 'A model layer draws its own model; it has no source media to isolate a subject from.');
      if (clip.warp !== null) refuse('warp', 'A model layer draws its own model; it has no source media to warp.');
      if (clip.in !== 0) refuse('in', 'A model layer has no source media; in stays 0.');
      if (clip.speed !== 1) refuse('speed', 'A model layer has no source media; speed stays 1.');
      if (clip.volume !== 1) refuse('volume', 'A model layer has no sound; sound controls are for media clips.');
      if (!isNeutralEq(clip.eq)) refuse('eq', 'A model layer has no sound; sound controls are for media clips.');
      if (clip.pitch !== 0) refuse('pitch', 'A model layer has no sound; sound controls are for media clips.');
      if (clip.duck !== null) refuse('duck', 'A model layer has no sound; sound controls are for media clips.');
      if (clip.reverb !== null) refuse('reverb', 'A model layer has no sound; sound controls are for media clips.');
      if (clip.compressor !== null) refuse('compressor', 'A model layer has no sound; sound controls are for media clips.');
      if (clip.multiband !== null) refuse('multiband', 'A model layer has no sound; sound controls are for media clips.');
      if (clip.audioFadeIn !== 0) refuse('audioFadeIn', 'A model layer has no sound; sound fades are for media clips.');
      if (clip.audioFadeOut !== 0) refuse('audioFadeOut', 'A model layer has no sound; sound fades are for media clips.');
      const problem = modelKeyProblem(clip.model, clip.duration);
      if (problem !== null) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['model', 'keys'], message: problem });
    }
    if (clip.particles !== null) {
      const refuse = (path: string, message: string): void => {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
      };
      if (clip.assetId !== null) refuse('assetId', 'A particle layer draws its own particles; it has no media asset.');
      if (clip.compId !== null) refuse('compId', 'A particle layer draws its own particles; it has no composition.');
      if (clip.text !== null) refuse('text', 'A clip is either a text layer or a particle layer, not both.');
      if (clip.shape !== null) refuse('shape', 'A clip is either a shape layer or a particle layer, not both.');
      if (clip.model !== null) refuse('model', 'A clip is either a model layer or a particle layer, not both.');
      if (clip.waveform !== null) refuse('waveform', 'A clip is either a waveform layer or a particle layer, not both.');
      if (clip.stabilize !== null) refuse('stabilize', 'A particle layer draws its own particles; it has no source media to stabilise.');
      if (clip.subject !== null) refuse('subject', 'A particle layer draws its own particles; it has no source media to isolate a subject from.');
      if (clip.warp !== null) refuse('warp', 'A particle layer draws its own particles; it has no source media to warp.');
      if (clip.in !== 0) refuse('in', 'A particle layer has no source media; in stays 0.');
      if (clip.speed !== 1) refuse('speed', 'A particle layer has no source media; speed stays 1.');
      if (clip.volume !== 1) refuse('volume', 'A particle layer has no sound; sound controls are for media clips.');
      if (!isNeutralEq(clip.eq)) refuse('eq', 'A particle layer has no sound; sound controls are for media clips.');
      if (clip.pitch !== 0) refuse('pitch', 'A particle layer has no sound; sound controls are for media clips.');
      if (clip.duck !== null) refuse('duck', 'A particle layer has no sound; sound controls are for media clips.');
      if (clip.reverb !== null) refuse('reverb', 'A particle layer has no sound; sound controls are for media clips.');
      if (clip.compressor !== null) refuse('compressor', 'A particle layer has no sound; sound controls are for media clips.');
      if (clip.multiband !== null) refuse('multiband', 'A particle layer has no sound; sound controls are for media clips.');
      if (clip.audioFadeIn !== 0) refuse('audioFadeIn', 'A particle layer has no sound; sound fades are for media clips.');
      if (clip.audioFadeOut !== 0) refuse('audioFadeOut', 'A particle layer has no sound; sound fades are for media clips.');
    }
    if (clip.waveform !== null) {
      const refuse = (path: string, message: string): void => {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
      };
      if (clip.assetId !== null) refuse('assetId', 'A waveform layer draws its own visualizer; it has no media asset.');
      if (clip.compId !== null) refuse('compId', 'A waveform layer draws its own visualizer; it has no composition.');
      if (clip.text !== null) refuse('text', 'A clip is either a text layer or a waveform layer, not both.');
      if (clip.shape !== null) refuse('shape', 'A clip is either a shape layer or a waveform layer, not both.');
      if (clip.model !== null) refuse('model', 'A clip is either a model layer or a waveform layer, not both.');
      if (clip.particles !== null) refuse('particles', 'A clip is either a waveform layer or a particle layer, not both.');
      if (clip.adjustment) refuse('adjustment', 'A clip is either an adjustment layer or a waveform layer, not both.');
      if (clip.nullObject) refuse('nullObject', 'A clip is either a null object or a waveform layer, not both.');
      if (clip.stabilize !== null) refuse('stabilize', 'A waveform layer draws its own visualizer; it has no source media to stabilise.');
      if (clip.subject !== null) refuse('subject', 'A waveform layer draws its own visualizer; it has no source media to isolate a subject from.');
      if (clip.warp !== null) refuse('warp', 'A waveform layer draws its own visualizer; it has no source media to warp.');
      if (clip.in !== 0) refuse('in', 'A waveform layer has no source media; in stays 0.');
      if (clip.speed !== 1) refuse('speed', 'A waveform layer has no source media; speed stays 1.');
      if (clip.volume !== 1) refuse('volume', 'A waveform layer has no sound; sound controls are for media clips.');
      if (!isNeutralEq(clip.eq)) refuse('eq', 'A waveform layer has no sound; sound controls are for media clips.');
      if (clip.pitch !== 0) refuse('pitch', 'A waveform layer has no sound; sound controls are for media clips.');
      if (clip.duck !== null) refuse('duck', 'A waveform layer has no sound; sound controls are for media clips.');
      if (clip.reverb !== null) refuse('reverb', 'A waveform layer has no sound; sound controls are for media clips.');
      if (clip.compressor !== null) refuse('compressor', 'A waveform layer has no sound; sound controls are for media clips.');
      if (clip.multiband !== null) refuse('multiband', 'A waveform layer has no sound; sound controls are for media clips.');
      if (clip.audioFadeIn !== 0) refuse('audioFadeIn', 'A waveform layer has no sound; sound fades are for media clips.');
      if (clip.audioFadeOut !== 0) refuse('audioFadeOut', 'A waveform layer has no sound; sound fades are for media clips.');
    }
    if (clip.text !== null) {
      if (clip.stabilize !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['stabilize'],
          message: 'Stabilisation is for picture clips; text layers keep their own animation.',
        });
      }
      if (clip.subject !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['subject'],
          message: 'Subject isolation is for picture clips; text layers keep their own animation.',
        });
      }
      if (clip.warp !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['warp'],
          message: 'Warp is for picture clips; text layers keep their own animation.',
        });
      }
      const problem = runsProblem(clip.text.value, clip.text.runs);
      if (problem !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['text', 'runs'],
          message: problem,
        });
      }
      if (!isNeutralAdvancedGrade(clip.grade)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['grade'],
          message: 'An advanced grade is for picture clips; text layers keep their own style.',
        });
      }
      if (clip.invert !== 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['invert'],
          message: 'Invert is for picture clips; text layers keep their own style.',
        });
      }
      if (clip.selective !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['selective'],
          message: 'A colour key is for picture clips; text layers keep their own style.',
        });
      }
      if (!isNeutralBars(clip.bars)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['bars'],
          message: 'Frame bars are for picture clips; text layers keep their own style.',
        });
      }
      if (!isNeutralMasks(clip.masks)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['masks'],
          message: 'Masks are for picture clips; text layers keep their own style.',
        });
      }
      if (!isNeutralRoto(clip.mask)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['mask'],
          message: 'Shape masks are for picture clips; text layers keep their own style.',
        });
      }
      if (!isNeutralEffects(clip.effects)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['effects'],
          message: 'Visual effects are for picture clips; text layers keep their own style.',
        });
      }
      if (clip.aboveText) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['aboveText'],
          message: 'Above text is for picture clips; text layers are already text.',
        });
      }
      if (!isNeutralEq(clip.eq)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['eq'],
          message: 'Audio EQ is for sound clips; text layers have no sound.',
        });
      }
      if (clip.pitch !== 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['pitch'],
          message: 'Pitch is for sound clips; text layers have no sound.',
        });
      }
      if (clip.duck !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['duck'],
          message: 'Ducking is for sound clips; text layers have no sound.',
        });
      }
      if (clip.reverb !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['reverb'],
          message: 'Reverb is for sound clips; text layers have no sound.',
        });
      }
      if (clip.compressor !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['compressor'],
          message: 'A compressor is for sound clips; text layers have no sound.',
        });
      }
      if (clip.multiband !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['multiband'],
          message: 'Multiband EQ is for sound clips; text layers have no sound.',
        });
      }
      if (clip.matte !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['matte'],
          message: 'A matte is for picture clips; text layers keep their own style.',
        });
      }
    }
    if (clip.stabilize !== null) {
      if (clip.assetId === null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['stabilize'],
          message: "A stabilised clip needs a media asset; stabilisation measures the clip's source motion.",
        });
      }
      const problem = stabilizeProblem(clip.stabilize, clip.duration);
      if (problem !== null) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['stabilize', 'path'], message: problem });
      }
    }
    if (clip.subject !== null) {
      const subject = clip.subject;
      if (clip.assetId === null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['subject'],
          message: "An isolated subject needs a media asset; subject isolation segments the clip's picture.",
        });
      }
      const problem = subjectProblem(subject, clip.duration);
      if (problem !== null) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['subject'], message: problem });
      }
    }
    if (clip.warp !== null) {
      if (clip.assetId === null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['warp'],
          message: "A warped clip needs a media asset; warp deforms the clip's picture.",
        });
      }
      const problem = warpProblem(clip.warp, clip.duration);
      if (problem !== null) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['warp'], message: problem });
      }
    }
    if (clip.matte !== null && clip.matte.clipId === clip.id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['matte', 'clipId'],
        message: 'A clip cannot use itself as its matte layer.',
      });
    }
    for (const property of KEYFRAME_PROPERTIES) {
      const keys = clip.keyframes[property as KeyframeProperty];
      if (!keys || keys.length === 0) continue;
      if (clip.adjustment) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['keyframes', property],
          message: 'An adjustment layer applies its grade to the layers under it; keyframes are for picture and sound clips.',
        });
        continue;
      }
      if (clip.text !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['keyframes', property],
          message: 'Text layers move through their animation; keyframes are for picture and sound clips.',
        });
        continue;
      }
      if (clip.blend !== 'normal' && (property === 'x' || property === 'y' || property === 'opacity')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['keyframes', property],
          message: `A ${clip.blend} blend layer fills the canvas and has no keyframed ${property}.`,
        });
      }
      const range = KEYFRAME_RANGES[property as KeyframeProperty];
      let previous = Number.NEGATIVE_INFINITY;
      keys.forEach((key, index) => {
        if (index > 0 && key.at <= previous) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['keyframes', property, index, 'at'],
            message: 'Keyframe times must be strictly ascending.',
          });
        }
        if (key.at > clip.duration + 1e-9) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['keyframes', property, index, 'at'],
            message: `Keyframe time ${key.at}s is past the clip's end (${clip.duration}s).`,
          });
        }
        if (key.value < range.min || key.value > range.max) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['keyframes', property, index, 'value'],
            message: `Keyframe value ${key.value} is outside ${range.min}..${range.max} for ${property}.`,
          });
        }
        if (property === 'speed' && key.ease !== 'linear' && key.ease !== 'hold') {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['keyframes', property, index, 'ease'],
            message: 'A speed ramp supports only linear and hold easing (or a custom bezier curve).',
          });
        }
        previous = key.at;
      });
    }
    clip.mask.forEach((shape, shapeIndex) => {
      shape.keyframes.forEach((key, keyIndex) => {
        if (key.at > clip.duration + 1e-9) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['mask', shapeIndex, 'keyframes', keyIndex, 'at'],
            message: `Mask keyframe time ${key.at}s is past the clip's end (${clip.duration}s).`,
          });
        }
      });
    });
  });

/** A track holds clips of one kind; layering follows track order, later tracks on top. */
export const TrackSchema = z
  .object({
    id: z.string().min(1),
    kind: z.enum(['video', 'audio', 'caption']),
    clips: z.array(ClipSchema).default([]),
    name: z.string().max(100).default(''),
    locked: z.boolean().default(false),
    hidden: z.boolean().default(false),
    muted: z.boolean().default(false),
    caption: CaptionStyleSchema.nullable().default(null),
  })
  .strict()
  .superRefine((track, ctx) => {
    if (track.kind === 'video') return;
    track.clips.forEach((clip, index) => {
      if (clip.compId !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['clips', index, 'compId'],
          message: `Clip ${clip.id} is a composition and can only sit on a video track, not a ${track.kind} track.`,
        });
      }
      if (clip.matte !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['clips', index, 'matte'],
          message: `Clip ${clip.id} has a matte and can only sit on a video track, not a ${track.kind} track.`,
        });
      }
      if (clip.nullObject) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['clips', index, 'nullObject'],
          message: `Clip ${clip.id} is a null object and can only sit on a video track, not a ${track.kind} track.`,
        });
      }
      if (clip.parentId !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['clips', index, 'parentId'],
          message: `Clip ${clip.id} has a parent and can only sit on a video track, not a ${track.kind} track.`,
        });
      }
      if (clip.groupId !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['clips', index, 'groupId'],
          message: `Clip ${clip.id} belongs to a layer group and can only sit on a video track, not a ${track.kind} track.`,
        });
      }
      if (clip.shape !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['clips', index, 'shape'],
          message: `Clip ${clip.id} is a shape layer and can only sit on a video track, not a ${track.kind} track.`,
        });
      }
      if (clip.model !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['clips', index, 'model'],
          message: `Clip ${clip.id} is a model layer and can only sit on a video track, not a ${track.kind} track.`,
        });
      }
      if (clip.particles !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['clips', index, 'particles'],
          message: `Clip ${clip.id} is a particle layer and can only sit on a video track, not a ${track.kind} track.`,
        });
      }
      if (clip.waveform !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['clips', index, 'waveform'],
          message: `Clip ${clip.id} is a waveform layer and can only sit on a video track, not a ${track.kind} track.`,
        });
      }
    });
  });

/** A reusable mini-timeline: its own tracks and clips, played as a clip on a video track. */
export const CompositionSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().max(100).default(''),
    tracks: z.array(TrackSchema).default([]),
  })
  .strict();

/** Where an asset came from, so a project carries its own provenance. */
export const AssetOriginSchema = z.enum(['local', 'library', 'url', 'stock', 'cloud', 'generated', 'browser']);

export type AssetOrigin = z.infer<typeof AssetOriginSchema>;

/** A media file imported into the project, addressed by id and stored under `assets/`. */
export const AssetSchema = z
  .object({
    id: z.string().min(1),
    kind: z.enum(['video', 'audio', 'image', 'model', 'html']),
    path: z.string().min(1),
    duration: z.number().finite().nonnegative().nullable(),
    width: z.number().int().positive().nullable(),
    height: z.number().int().positive().nullable(),
    /** Source frame rate when the probe reported one; stills and older imports may omit it. */
    fps: z.number().finite().positive().max(1000).nullable().optional(),
    hasAudio: z.boolean().default(false),
    /** Optional provenance written by the import pipeline; older assets simply omit it. */
    origin: AssetOriginSchema.optional(),
    sourceUrl: z.string().max(2048).optional(),
    license: z.string().max(200).optional(),
    credit: z.string().max(500).optional(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  })
  .strict();

/** A font file bundled with the project, stored under `fonts/<id>.<ext>`. */
export const FontSchema = z
  .object({
    id: z.string().min(1),
    family: FONT_FAMILY,
    path: z.string().min(1),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    /** Variation axes read from the font's `fvar` table (A32); empty for a static font. */
    axes: z.array(FontAxisSchema).default([]),
  })
  .strict();

export type Font = z.infer<typeof FontSchema>;

/** The whole film: canvas, tracks, assets, fonts, and the revision the next write must build on. */
export const ProjectSchema = z
  .object({
    schemaVersion: z.literal(SCHEMA_VERSION),
    id: z.string().min(1),
    name: z.string(),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    fps: z.number().finite().positive().max(240),
    background: z.string().regex(COLOR),
    /** True when the canvas has no background colour: the Stage shows a checkerboard, stills are RGBA PNGs and alpha-capable renders carry a transparent plate (A42). */
    transparentBackground: z.boolean().default(false),
    /** True when stills and renders read low-resolution proxy copies of video assets under .xuemint/proxies/ (A44). */
    proxies: z.boolean().default(false),
    /** Managed colour: working space, delivery output space, 32-bit float processing and HDR metadata (A43). */
    color: ColorSettingsSchema.default(COLOR_DEFAULTS),
    tracks: z.array(TrackSchema).default([]),
    assets: z.array(AssetSchema).default([]),
    fonts: z.array(FontSchema).default([]),
    luts: z.array(LutSchema).default([]),
    /** Flagged moments on the timeline: hand-placed cues and markers derived from beat detection. */
    markers: z.array(MarkerSchema).default([]),
    /** Reusable nested compositions, each played as a clip through `compId`. */
    compositions: z.array(CompositionSchema).default([]),
    /** Reusable templates: a composition plus the clip properties it exposes as editable controls (A46). */
    templates: z.array(TemplateSchema).default([]),
    /** Declared template variables: the inputs batch rows and cloud renders accept, with kinds, defaults and validation (A46, HyperFrames variables). */
    variables: z.array(ProjectVariableSchema).optional(),
    /** Virtual 2.5D camera: position, tilt, field of view, focus and keyframed moves (A33). */
    camera: CameraSchema.default(CAMERA_DEFAULTS),
    /** Point lights that shade 3D layers (A33); at most four. */
    lights: LightsSchema.default([]),
    /** Selectable layer groups: shared transform, collapse state and group-level effect for their member clips. */
    groups: z.array(LayerGroupSchema).default([]),
    /** Declarative property links and generators driving clip and group properties. */
    links: z.array(LinkSchema).default([]),
    /** Stored beat, onset and energy analyses of assets, read by audio-driven links. */
    audio: z.array(AudioAnalysisSchema).default([]),
    /** Named numeric series read by data-driven links (A30). */
    data: z.array(DataSeriesSchema).default([]),
    /** Motion tracks measured from media: point, planar, face and camera paths (A36). */
    motionTracks: z.array(MotionTrackSchema).default([]),
    revision: z.number().int().nonnegative(),
    updatedAt: z.string().min(1),
  })
  .strict()
  .superRefine((project, ctx) => {
    const problem = compGraphProblem(project);
    if (problem !== null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['compositions'], message: problem });
    }
    const templateIssue = templateProblem(project);
    if (templateIssue !== null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['templates'], message: templateIssue });
    }
    const variableIssue = variableTableProblem(project.variables ?? []);
    if (variableIssue !== null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['variables'], message: variableIssue });
    }
    const groupIssue = groupTableProblem(project.groups);
    if (groupIssue !== null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['groups'], message: groupIssue });
    }
    const linkIssue = linkTableProblem(project);
    if (linkIssue !== null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['links'], message: linkIssue });
    }
    const audioIssue = audioTableProblem(project);
    if (audioIssue !== null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['audio'], message: audioIssue });
    }
    const dataIssue = dataTableProblem(project);
    if (dataIssue !== null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['data'], message: dataIssue });
    }
    const trackIssue = trackTableProblem(project);
    if (trackIssue !== null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['motionTracks'], message: trackIssue });
    }
    /* Root tracks keep their historical tolerance for repeated ids; a composition's tracks and
       clips share one namespace with the film so findTrack/findClip resolve every id cleanly. */
    const trackIds = new Set(project.tracks.map((track) => track.id));
    const clipIds = new Set(project.tracks.flatMap((track) => track.clips.map((clip) => clip.id)));
    for (const track of project.tracks) {
      for (const clip of track.clips) {
        if (clip.particles !== null) {
          const spriteProblem = particleSpriteProblem(clip.particles, project.assets);
          if (spriteProblem !== null) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['tracks'], message: spriteProblem });
          }
        }
        if (clip.waveform !== null) {
          const waveformProblem = waveformLayerProblem(project, clip.waveform);
          if (waveformProblem !== null) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['tracks'], message: waveformProblem });
          }
        }
        const problem = matteProblem(project.tracks, clip);
        if (problem !== null) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['tracks'], message: problem });
        }
        const parentIssue = parentProblem(project.tracks, clip);
        if (parentIssue !== null) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['tracks'], message: parentIssue });
        }
        const memberIssue = groupProblem(project, clip, track.kind);
        if (memberIssue !== null) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['tracks'], message: memberIssue });
        }
      }
    }
    for (const comp of project.compositions) {
      for (const track of comp.tracks) {
        for (const clip of track.clips) {
          const problem = matteProblem(comp.tracks, clip);
          if (problem !== null) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['compositions'], message: problem });
          }
          const parentIssue = parentProblem(comp.tracks, clip);
          if (parentIssue !== null) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['compositions'], message: parentIssue });
          }
          if (clip.groupId !== null) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['compositions'],
              message: `Clip ${clip.id} is inside a composition; layer groups hold clips on the film timeline (group the comp clip instead).`,
            });
          }
          if (clip.waveform !== null) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['compositions'],
              message: `Clip ${clip.id} is a waveform layer inside a composition; waveform layers read root-film audio and sit on the film timeline.`,
            });
          }
        }
      }
      for (const track of comp.tracks) {
        if (trackIds.has(track.id)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['compositions'],
            message: `Track id ${track.id} is used more than once; track ids are unique across the film and its compositions.`,
          });
        }
        trackIds.add(track.id);
        for (const clip of track.clips) {
          if (clipIds.has(clip.id)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['compositions'],
              message: `Clip id ${clip.id} is used more than once; clip ids are unique across the film and its compositions.`,
            });
          }
          clipIds.add(clip.id);
        }
      }
    }
  });

export type CaptionStyle = z.infer<typeof CaptionStyleSchema>;
export type ClipText = z.infer<typeof ClipTextSchema>;
export type Clip = z.infer<typeof ClipSchema>;
export type Track = z.infer<typeof TrackSchema>;
export type Composition = z.infer<typeof CompositionSchema>;
export type Asset = z.infer<typeof AssetSchema>;
export type Project = z.infer<typeof ProjectSchema>;
export type TextAnimation = z.infer<typeof TextAnimationSchema>;

/** A text layer's look after the track base and the clip's overrides are folded together. */
export type ResolvedTextStyle = CaptionStyle & {
  x: number | null;
  y: number | null;
  animation: TextAnimation;
  path: TextPath | null;
};

/**
 * How long the entrance takes. A fade has a short in-place beat; the moving looks share a
 * slightly longer beat so the travel reads, and an explicit fade-in always wins.
 */
export function textEntranceSeconds(animation: TextAnimation, fadeIn: number): number {
  if (fadeIn > 0) return fadeIn;
  if (animation === 'none' || TOKEN_ONLY_ANIMATIONS.has(animation)) return 0;
  return animation === 'fade' ? 0.35 : 0.45;
}

/**
 * Opacity ramp for an entrance. Moving looks fade as they arrive unless told otherwise; a
 * typewriter or karaoke line gets its visibility from the tokens, and a bounced/waved/scattered
 * reveal animates each token itself, so neither fades the whole line.
 */
export function textEntranceFadeSeconds(animation: TextAnimation, fadeIn: number, reveal: Reveal = 'none'): number {
  if (fadeIn > 0) return fadeIn;
  if (animation === 'none' || TOKEN_ONLY_ANIMATIONS.has(animation)) return 0;
  if (reveal !== 'none' && TOKEN_REVEAL_ANIMATIONS.has(animation)) return 0;
  return animation === 'fade' ? 0.35 : 0.4;
}

/** A fade-out default belongs to the fade look; the other looks leave when fade-out says so. */
export function textExitFadeSeconds(animation: TextAnimation, fadeOut: number): number {
  if (fadeOut > 0) return fadeOut;
  return animation === 'fade' ? 0.35 : 0;
}

/** Longest per-token animation after a token's reveal delay (the `\t` spans in the ASS renderer). */
const TOKEN_ANIMATION_SECONDS: Partial<Record<TextAnimation, number>> = {
  wave: 0.54,
  bounce: 0.43,
  elastic: 0.58,
  scatter: 0.48,
  typewriter: 0.01,
  karaoke: 0.01,
};

export type TextTimingSpan = {
  /** Seconds from the clip start until the entrance and reveal have settled. */
  entrance: number;
  /** Seconds before the clip end where the exit animation or fade-out begins. */
  exit: number;
};

/**
 * How long a text clip's entrance/reveal and exit/fade take. A windowed render uses it to tell a
 * text clip that is static at the window head (safe to slice) from one whose animation is in
 * flight (the graph must start at the clip's own clock).
 */
export function textTimingSpan(
  track: Pick<Track, 'caption'> & { kind?: Track['kind'] },
  clip: Pick<Clip, 'text' | 'fadeIn' | 'fadeOut'>,
): TextTimingSpan {
  const style = resolveTextStyle(track, clip);
  const animation = style.animation;
  const reveal = style.reveal;
  const tokenAnimation = reveal !== 'none' && TOKEN_REVEAL_ANIMATIONS.has(animation) ? animation : null;
  let revealEnd = 0;
  if (reveal !== 'none' && clip.text !== null) {
    const count = revealCount(clip.text.value, reveal);
    const lastDelay = Math.max(0, count - 1) * style.revealInterval;
    const tokenSeconds = tokenAnimation === null ? REVEAL_FADE_SECONDS : (TOKEN_ANIMATION_SECONDS[tokenAnimation] ?? REVEAL_FADE_SECONDS);
    revealEnd = lastDelay + tokenSeconds;
  }
  const entrance =
    tokenAnimation !== null
      ? Math.max(clip.fadeIn, revealEnd)
      : Math.max(
          animation === 'karaoke' && reveal === 'none' && clip.fadeIn === 0 ? 0.45 : textEntranceSeconds(animation, clip.fadeIn),
          revealEnd,
          clip.fadeIn,
        );
  const exitFade = textExitFadeSeconds(animation, clip.fadeOut);
  const exitAnimation = style.exitAnimation !== 'none' && style.exitDuration > 0 ? style.exitDuration : 0;
  return { entrance, exit: Math.max(exitFade, exitAnimation) };
}

const CAPTION_DEFAULTS = CaptionStyleSchema.parse({});
/* A text clip over footage is a title and sits centred; only a caption track draws at a row. */
const TITLE_DEFAULTS = CaptionStyleSchema.parse({ position: 'center' });

/** The look a text clip falls back to: its track's own style, or the default for its kind. */
export function baseStyleFor(track: Pick<Track, 'caption'> & { kind?: Track['kind'] }): CaptionStyle {
  if (track.caption !== null) return track.caption;
  return track.kind === 'video' ? TITLE_DEFAULTS : CAPTION_DEFAULTS;
}

/** Fold one text clip over its track base; the preview and the renderer both read this. */
export function resolveTextStyle(
  track: Pick<Track, 'caption'> & { kind?: Track['kind'] },
  clip: Pick<Clip, 'text'>,
): ResolvedTextStyle {
  const base = baseStyleFor(track);
  const text = clip.text;
  if (text === null) return { ...base, x: null, y: null, animation: 'none', path: base.path ?? null };
  return {
    ...base,
    fontFamily: text.fontFamily ?? base.fontFamily,
    fontSize: text.fontSize,
    color: text.color,
    bold: text.bold ?? base.bold,
    italic: text.italic ?? base.italic,
    underline: text.underline ?? base.underline,
    letterSpacing: text.letterSpacing ?? base.letterSpacing,
    uppercase: text.uppercase ?? base.uppercase,
    outlineColor: text.outlineColor ?? base.outlineColor,
    outlineWidth: text.outlineWidth ?? base.outlineWidth,
    shadow: text.shadow ?? base.shadow,
    shadowColor: text.shadowColor ?? base.shadowColor,
    box: text.box ?? base.box,
    boxColor: text.boxColor ?? base.boxColor,
    boxOpacity: text.boxOpacity ?? base.boxOpacity,
    boxPadding: text.boxPadding ?? base.boxPadding,
    x: text.x ?? null,
    y: text.y ?? null,
    animation: text.animation ?? 'none',
    fill: text.fill ?? base.fill,
    fillColor2: text.fillColor2 ?? base.fillColor2,
    fillAngle: text.fillAngle ?? base.fillAngle,
    reveal: text.reveal ?? base.reveal,
    revealInterval: text.revealInterval ?? base.revealInterval,
    highlightColor: text.highlightColor ?? base.highlightColor,
    curve: text.curve ?? base.curve,
    /* A null clip path actively clears a track-level path; undefined inherits the track base. */
    path: text.path !== undefined ? text.path : base.path ?? null,
    glow: text.glow ?? base.glow,
    glowColor: text.glowColor ?? base.glowColor,
    glowStrength: text.glowStrength ?? base.glowStrength,
    outline2Width: text.outline2Width ?? base.outline2Width,
    outline2Color: text.outline2Color ?? base.outline2Color,
    frame: text.frame ?? base.frame,
    frameColor: text.frameColor ?? base.frameColor,
    frameWidth: text.frameWidth ?? base.frameWidth,
    framePadding: text.framePadding ?? base.framePadding,
    extrude: text.extrude ?? base.extrude,
    extrudeAngle: text.extrudeAngle ?? base.extrudeAngle,
    extrudeColor: text.extrudeColor ?? base.extrudeColor,
    bevel: text.bevel ?? base.bevel,
    bevelColor: text.bevelColor ?? base.bevelColor,
    bevelHighlight: text.bevelHighlight ?? base.bevelHighlight,
    rgbSplit: text.rgbSplit ?? base.rgbSplit,
    rgbAngle: text.rgbAngle ?? base.rgbAngle,
    texture: text.texture ?? base.texture,
    textureStrength: text.textureStrength ?? base.textureStrength,
    motionBlur: text.motionBlur ?? base.motionBlur,
    motionBlurAngle: text.motionBlurAngle ?? base.motionBlurAngle,
    textBlend: text.textBlend ?? base.textBlend,
    shadowLayers: text.shadowLayers ?? base.shadowLayers,
    shadowBlur: text.shadowBlur ?? base.shadowBlur,
    easing: text.easing ?? base.easing,
    exitAnimation: text.exitAnimation ?? base.exitAnimation,
    exitDuration: text.exitDuration ?? base.exitDuration,
    animators: text.animators ?? base.animators,
    fontVariations: text.fontVariations ?? base.fontVariations,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Bring an older document forward. Only the version stamp changes: the schema's defaults and
 * optional fields fill every new field, so no per-field migration code can drift from the schema.
 */
export function migrateProject(value: unknown): unknown {
  if (!isRecord(value) || !PREVIOUS_VERSIONS.has(value.schemaVersion as number)) return value;
  return { ...value, schemaVersion: SCHEMA_VERSION };
}

/**
 * Read a project document from anything. A known older version is migrated first; a version
 * this build does not know is its own error, because the fix is a newer app, not a corrected
 * file.
 */
export function parseProject(value: unknown): Project {
  const candidate = migrateProject(value);
  if (isRecord(candidate) && 'schemaVersion' in candidate && candidate.schemaVersion !== SCHEMA_VERSION) {
    throw new XuemintError(
      'UNSUPPORTED_SCHEMA',
      `Unsupported project schema version ${JSON.stringify(candidate.schemaVersion)}; this build reads version ${SCHEMA_VERSION}.`,
      { schemaVersion: candidate.schemaVersion },
    );
  }
  const parsed = ProjectSchema.safeParse(candidate);
  if (!parsed.success) {
    const summary = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || '(root)'} ${issue.message}`)
      .join('; ');
    throw new XuemintError('INVALID_PROJECT', `Invalid project document: ${summary}`, {
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}

/** Write the document a person or an agent can read: two-space JSON with new fields explicit. */
export function serializeProject(project: Project): string {
  return `${JSON.stringify(project, null, 2)}\n`;
}

/** The film ends where its furthest clip ends; an empty film is zero seconds long. */
export function durationOf(project: Project): number {
  let end = 0;
  for (const track of project.tracks) {
    for (const clip of track.clips) end = Math.max(end, clip.start + clip.duration);
  }
  return end;
}
