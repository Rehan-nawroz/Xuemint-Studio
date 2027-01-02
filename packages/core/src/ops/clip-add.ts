import {
  AudioEqSchema,
  CompressorSchema,
  MultibandSchema,
  ReverbSchema,
  BarsSchema,
  BlendSchema,
  ClipEffectsSchema,
  ClipMasksSchema,
  MAX_CLIP_EFFECTS,
  PluginVfxRefSchema,
  ClipKeyframesSchema,
  ClipSchema,
  ClipTextSchema,
  CropSchema,
  DuckSchema,
  GradePatchSchema,
  LookSchema,
  MatteSchema,
  ModelLayerSchema,
  ParticleLayerSchema,
  WaveformLayerSchema,
  particleSpriteProblem,
  waveformLayerProblem,
  XuemintError,
  MotionSchema,
  MotionEdgeSchema,
  SHUTTER_DEFAULT_PHASE,
  SHUTTER_DEFAULT_SAMPLES,
  SHUTTER_MAX_ANGLE,
  SHUTTER_MAX_SAMPLES,
  SHUTTER_MIN_SAMPLES,
  RotoMasksSchema,
  SelectiveSchema,
  ShapeLayerSchema,
  TemplateValuesSchema,
  TEXT_ANCHOR_X_HINT,
  TEXT_ANCHOR_Y_HINT,
  TransitionSchema,
  clipTemplateValuesProblem,
  mergeGrade,
  newId,
  neutralGrade,
  runsProblem,
  type ClipText,
} from '@xuemint/schema';
import { z } from 'zod';
import { assertClipFitsTrack, assertClipIdFree, assertDuck, assertFades, assertGroup, assertMatte, assertParent, assertTrackEditable, findTrack, reconcileTransitions, withTrack } from './lookup.js';
import { SnapSchema, snapToMarkerTimes } from './marker.js';
import { defineOp } from './registry.js';

/* A text block may arrive with only words; the look fields fall back to the document defaults.
   x/y document the ASS anchor (not the box corner) so tool schemas carry the same note. */
const TextBlockArgs = ClipTextSchema.extend({
  value: z.string(),
  x: ClipTextSchema.shape.x.describe(TEXT_ANCHOR_X_HINT),
  y: ClipTextSchema.shape.y.describe(TEXT_ANCHOR_Y_HINT),
}).strict();

export const clipAddArgs = z
  .object({
    id: z.string().min(1).optional(),
    trackId: z.string().min(1).describe('The track the clip lands on.'),
    assetId: z.string().min(1).nullable().optional().describe('The media to play; omit for a text-only title or a composition clip.'),
    compId: z
      .string()
      .min(1)
      .nullable()
      .optional()
      .describe(
        'Play a project composition instead of an asset: the comp id from comp.add. A comp clip sits on a video track, carries the usual picture fields (grade, effects, motion, keyframes, transitions, masks, blend, opacity, aboveText) and uses in as the comp-local offset; duration must fit inside the comp length. Cannot be combined with assetId, text or adjustment.',
      ),
    start: z.number().finite().nonnegative().describe('Where the clip begins on the timeline, in seconds.'),
    snap: SnapSchema.optional().describe('Optional: land the clip start on the nearest timeline marker ("marker") or beat marker ("beat") instead of the raw time.'),
    duration: z.number().finite().positive().describe('How long the clip runs, in seconds.'),
    in: z.number().finite().nonnegative().optional().describe('Where in the source media the clip starts, in seconds. Defaults to 0.'),
    speed: z.number().finite().positive().max(100).optional(),
    volume: z.number().finite().min(0).max(4).optional().describe('Sound level; 1 is the source level, up to 4 boosts. Video clips on picture tracks default to 0 (silent) so their embedded audio does not leak into the mix; pass 1 to hear the source or add the clip to an audio track.'),
    eq: AudioEqSchema.optional().describe(
      'Three-band tone control on the sound: {low, mid, high in dB -24..24 (0 leaves the band alone), lowHz?, midHz?, highHz? band centres in Hz}. Omit for a flat sound.',
    ),
    pitch: z.number().finite().min(-12).max(12).optional().describe('Pitch shift in semitones, -12..12; the clip keeps its length.'),
    duck: DuckSchema.nullable()
      .optional()
      .describe(
        "Duck this clip's sound while another track plays: {by: trigger track id, amount?: dB drop 0..24 (default 12), attack?: ms 1..2000 (15), release?: ms 10..5000 (250), threshold?: dB -60..0 (-30)}. Null or omit for no ducking.",
      ),
    reverb: ReverbSchema.nullable()
      .optional()
      .describe(
        "Reverb send on the clip's sound: {send 0..1 (0.35), decay seconds 0.1..8 (1.8), predelay ms 0..200 (20)}; a wet tail of decaying echoes. Null or omit for a dry sound.",
      ),
    compressor: CompressorSchema.nullable()
      .optional()
      .describe(
        "Compressor on the clip's sound: {threshold dB -60..0 (-18), ratio 1..20 (4), attack ms 0.01..2000 (20), release ms 1..9000 (250), makeup dB 0..24 (0)}. Null or omit for no compression.",
      ),
    multiband: MultibandSchema.nullable()
      .optional()
      .describe(
        "Multiband dynamic EQ on the clip's sound: {lowHz 20..2000 (200), highHz 1000..20000 (4000), low/mid/high: {threshold dB -60..0 (-18), ratio 1..20 (3), makeup dB -12..24 (0)}}; each band is compressed on its own. Null or omit to leave the sound alone.",
      ),
    text: TextBlockArgs.optional().describe(
      'A block of words for a text clip: {value, align, fontFamily, fontSize, color, x, y, animation, runs, fill, reveal, curve, path, ...}. path is 2..64 normalized 0..1 anchors {x,y,in?,out?} (optional cubic handles) that the glyphs follow, replacing curve and x/y placement. x and y are the ASS anchor point (align left/center/right anchors the left edge / middle / right edge at x), not the box corner; omit them to use the caption track margin and position.',
    ),
    model: ModelLayerSchema.optional().describe(
      'A 3D model layer: {yaw, pitch, roll (degrees), spin (degrees per second), size (fit height as a fraction of the canvas height), color (#rrggbb), ambient (0..1), wireframe, keys [{at, yaw?, pitch?, roll?, ease}]}. The clip assetId must be an imported .obj/.gltf/.glb model asset; when assetId names a model asset and model is omitted, a default model layer is attached.',
    ),
    shape: ShapeLayerSchema.optional().describe(
      'A vector shape layer: {shapes: [{kind: "rect"|"ellipse"|"polygon"|"path", center?, size?, roundness?, points?, nodes?, closed?, fill {enabled, color, opacity, gradient?}, stroke {enabled, color, width, opacity, cap}, operators [{kind: "trim"|"repeater"|"round"|"offset"|"wiggle"|"merge", ...}], keys?}]} (1..16 shapes, bottom to top). Geometry is in canvas fractions (x across the width, y down the height); stroke width, round radius, offset distance and wiggle amplitude are fractions of the shorter canvas side. A shape clip has no asset, composition or text and sits on a video track; it keeps the usual picture fields (transform, keyframes, links, motion, grade, effects, masks, roto, matte, blend, transitions, parent, group, aboveText).',
    ),
    waveform: WaveformLayerSchema.optional().describe(
      'An audio-reactive waveform layer: {sourceClipId, style? "bars"|"dots"|"dashes"|"line", bars?, gap?, height?, minHeight?, slant?, variation?, pulse?, seed?, centerGap?, color?, color2?, opacity?, blend?, glow?}. Reads the source root-film clip\'s stored audio analysis energy envelope and draws bars, dots, slanted dashes or a line on a video track with no asset or text.',
    ),
    particles: ParticleLayerSchema.optional().describe(
      'A particle layer: {preset: "dust"|"sparks"|"snow"|"confetti"|"smoke"|"trail"|"crowd"|"bokeh"|"light-leak"|"streak", count?, seed?, emitter? {x,y,width,height}, direction? (degrees, -90 up, 90 down), spread?, speed?, gravity?, wind?, turbulence?, lifetime?, size?, sizeVariance?, color?, color2?, opacity?, shape?, sprite? (project image asset id; particles draw that artwork), blend?, fade?, trail?, loop?}. A procedural picture drawn from a seeded particle system; omitted fields fall back to the preset. A particle clip has no asset, composition or text and sits on a video track; it keeps the usual picture fields (transform, keyframes, links, motion, grade, effects, masks, roto, matte, blend, transitions, parent, group, aboveText).',
    ),
    x: z
      .number()
      .finite()
      .min(0)
      .max(1)
      .optional()
      .describe('Centre of a picture layer as a fraction of the canvas width (0.5 = middle), not a corner. Text clips place their words with text.x instead.'),
    y: z
      .number()
      .finite()
      .min(0)
      .max(1)
      .optional()
      .describe('Centre of a picture layer as a fraction of the canvas height (0.5 = middle), not a corner. Text clips place their words with text.y instead.'),
    scale: z.number().finite().min(0.05).max(10).optional(),
    rotation: z.number().finite().min(-360).max(360).optional(),
    z: z.number().finite().min(-4).max(0.9).optional().describe('Depth in canvas heights: 0 sits on the canvas plane, positive moves toward the viewer, negative away. Needs the 2.5D camera (camera.set) to change the projection.'),
    rotateX: z.number().finite().min(-180).max(180).optional().describe('Tilt around the layer horizontal axis in degrees; positive tips the top away from the viewer.'),
    rotateY: z.number().finite().min(-180).max(180).optional().describe('Tilt around the layer vertical axis in degrees; positive turns the right edge away from the viewer.'),
    opacity: z.number().finite().min(0).max(1).optional(),
    blend: BlendSchema.optional().describe(
      'How the picture mixes with the layers under it: normal (default), screen, add, lighten, multiply, darken, difference, overlay, hardlight, softlight, exclusion, dodge, vividlight, linearlight, negation or phoenix. Non-normal layers fill the canvas.',
    ),
    aboveText: z
      .boolean()
      .optional()
      .describe(
        "Draw this picture layer over the film's text (titles and captions) instead of under it; true lets a fire or light leak pass over the words.",
      ),
    adjustment: z
      .boolean()
      .optional()
      .describe(
        'Make this clip an adjustment layer: no asset and no text, on a video track; its look, advanced grade, visual effects, selective key and invert apply to the composite of every layer beneath it for its duration (aboveText also grades captions). One adjustment clip edits a whole group of cuts instead of each clip.',
      ),
    nullObject: z
      .boolean()
      .optional()
      .describe(
        'Make this clip a null object: an invisible controller layer with no asset, text or sound on a video track. Its transform (x, y, scale, rotation), keyframes and motion drive every clip that names it as parent; it draws nothing itself and is shown as a controller in the editor.',
      ),
    parentId: z
      .string()
      .min(1)
      .nullable()
      .optional()
      .describe(
        'Parent clip on the same timeline (the film root tracks or the same composition): a picture, composition or null object clip on a video track whose transform (position, scale, rotation — not opacity) this clip inherits, through the whole chain. No self, cycles or chains deeper than 8. Null or omit for no parent.',
      ),
    groupId: z
      .string()
      .min(1)
      .nullable()
      .optional()
      .describe(
        'Layer group on the film timeline this clip joins: a selectable group of picture, composition and null object clips that shares one transform (position, scale, rotation, opacity) and one group-level effect. Only root-film video-track picture/comp/null clips can join; null or omit for none.',
      ),
    fadeIn: z.number().finite().min(0).max(600).optional().describe('Seconds the clip takes to fade in.'),
    fadeOut: z.number().finite().min(0).max(600).optional().describe('Seconds the clip takes to fade out.'),
    matte: MatteSchema.nullable()
      .optional()
      .describe(
        "Track matte on a picture clip: {clipId, mode?: 'alpha'|'alpha-inverted'|'luma'|'luma-inverted' (default alpha)}. clipId is another video or image clip on the same timeline (the film's root tracks or the same composition) whose alpha or luminance masks this clip; the matte layer is hidden from the picture (its sound still mixes) and cannot have a matte of its own. Null or omit for no matte.",
      ),
    transition: TransitionSchema.nullable()
      .optional()
      .describe('The way this clip arrives over the one before it: {kind (53 kinds incl. dissolve, fade, slide, flash, wipes, iris, zoom, glitch-cut, strobe, subject-reveal), duration >= 0.03 in seconds}.'),
    keyframes: ClipKeyframesSchema.optional().describe(
      "Keyframes per property over the clip's own timeline: {scale?, x?, y?, rotation?, opacity?, speed?, volume?: [{at, value, ease?, bezier?}]}. at is seconds from the clip start; ease is linear (default), ease-in, ease-out, ease-in-out or hold (hold keeps the previous value); bezier [x1, y1, x2, y2] on a key replaces its ease with a cubic-bezier curve for the segment arriving at that key (x clamped 0..1, y may overshoot 0..1; allowed on speed keys too). A property with keyframes ignores its base field; speed keyframes make a speed ramp (linear/hold or a bezier curve); volume keys ride the sound level 0..4.",
    ),
    audioFadeIn: z.number().finite().min(0).max(600).optional().describe('Seconds the sound takes to fade in. Omit to follow fadeIn.'),
    audioFadeOut: z.number().finite().min(0).max(600).optional().describe('Seconds the sound takes to fade out. Omit to follow fadeOut.'),
    motion: MotionSchema.optional()
      .describe('How the picture moves while it plays: none, zoom-in, zoom-out, pan-left, pan-right, pan-up, pan-down, shake. Picture clips only; text layers use their animation.'),
    motionStrength: z.number().finite().min(0).max(2).optional().describe('How far the motion moves the picture; 1 is the built-in travel.'),
    motionEdge: MotionEdgeSchema.optional().describe(
      "What fills the canvas edge a camera move uncovers: 'none' (background shows through), 'mirror' (reflect the picture back into the gap), 'tile' (repeat it) or 'stretch' (smear the edge pixels out). Picture clips only.",
    ),
    shutterAngle: z.number().finite().min(0).max(SHUTTER_MAX_ANGLE).optional().describe('Shutter-angle motion blur (A48): degrees of a frame the clip picture is exposed for (0 = off, 180 = half a frame). Fast moves, whip pans and speed ramps blur across the shutter. Picture clips only.'),
    shutterSamples: z.number().int().min(SHUTTER_MIN_SAMPLES).max(SHUTTER_MAX_SAMPLES).optional().describe('Sub-frame exposures averaged across the shutter interval (2..16, default 8).'),
    shutterPhase: z.number().finite().min(-360).max(360).optional().describe('Shutter phase in degrees (-360..360, default -90 centres the shutter on the frame; 0 trails it).'),
    effects: ClipEffectsSchema.optional().describe(
      'Ordered stack of up to 6 visual effects on picture clips: [{id, strength 0..2}] (glitch, light, blur, stylize, distort, film). Omit or [] for none.',
    ),
    pluginEffects: z
      .array(PluginVfxRefSchema)
      .max(MAX_CLIP_EFFECTS)
      .optional()
      .describe(
        'Ordered stack of up to 6 third-party VFX plug-in effects on picture clips (A45): [{plugin, effect, strength 0..2, params}]. The plugin must be installed and enabled; call vfx_list to see the available effects and their parameters. Omit or [] for none.',
      ),
    templateValues: TemplateValuesSchema.optional().describe(
      'Exposed template values for a comp clip whose composition has a template (A46): {propertyId: value}. Missing keys fall back to the template defaults; values must match the exposed property type and range.',
    ),
    look: LookSchema.optional().describe('A named grade: none, warm, cool, mono, vintage, cinematic, vivid.'),
    lookStrength: z.number().finite().min(0).max(1).optional().describe('How far the named look is applied.'),
    brightness: z.number().finite().min(-1).max(1).optional(),
    contrast: z.number().finite().min(-0.9).max(2).optional(),
    saturation: z.number().finite().min(-1).max(2).optional(),
    temperature: z.number().finite().min(-1).max(1).optional().describe('Negative cools the picture, positive warms it.'),
    grade: GradePatchSchema.nullable().optional().describe(
      'Full colour grade (picture clips): exposure (-4..4 EV), highlights/shadows/whites/blacks (-1..1), vibrance (-1..1), hue (-180..180), levels {inBlack, inWhite, gamma, outBlack, outWhite}, curves {master, red, green, blue: [{x,y}]}, wheels {lift, gamma, gain: {r,g,b}}, hsl {red, orange, yellow, green, aqua, blue, purple, magenta: {hue, saturation, luminance}}, split {shadows, highlights: hex, amount, balance}, lut {id, intensity} | null, effects {vignette, grain, glow, glowRadius, sharpen, blur}. Send only the sections to change (null leaves it neutral); runs after look and the four sliders.',
    ),
    invert: z
      .number()
      .finite()
      .min(0)
      .max(1)
      .optional()
      .describe('How far the picture mixes toward its negative: 0 is normal, 1 is a full negative.'),
    selective: SelectiveSchema.optional().describe(
      "Selective colour key on picture clips: {target:'#rrggbb', tolerance?, softness?, hue?, saturation?, amount?, region?:{x,y,width,height,shape:'ellipse'|'rect',feather}?}. Only pixels whose chroma is near target shift: hue in degrees (-180..180), saturation -1..1, amount 0..1. region (canvas fractions) limits the key to an ellipse or rectangle.",
    ),
    crop: CropSchema.optional(),
    bars: BarsSchema.optional().describe(
      "Frame bars drawn over the picture's edges on picture clips: {top, right, bottom, left in box fractions 0..0.45 (opposite edges sum <= 0.9), color '#rrggbb' (default #000000)}. Use top+bottom for letterbox, left+right for pillarbox; zeros clear them.",
    ),
    masks: ClipMasksSchema.optional().describe(
      "Rectangular masks over baked-in graphics on picture clips: up to 16 regions {x, y, width, height (clip-box fractions, top-left, inside the box), mode 'blur'|'paint'|'pixelate' (default blur), color '#rrggbb' (paint only, default #000000), strength 1..100 (blur radius or pixelate block px at a 1080-wide reference, default 12)}. Use paint to cover a chyron, blur or pixelate to soften a logo or watermark; [] clears them.",
    ),
    mask: RotoMasksSchema.optional().describe(
      "Shape masks (rotoscoping) on picture clips: up to 16 shapes stacked bottom to top, each {shape: 'rect'|'ellipse'|'polygon', points: [{x,y}] (clip-box fractions; rect/ellipse are 2 opposite corners, polygon 3..64 vertices), feather 0..0.5 (default 0.04, edge softness as a fraction of the shorter side), invert? (flip covered area, default false), opacity 0..1 (default 1), mode: 'hide' (cut the picture inside) | 'show' (keep only inside; default) | 'blur' (blur inside) | 'paint' (fill with color), color '#rrggbb' (paint), blurRadius 1..100 px at 1080-wide (default 12), keyframes: [{at, points, feather?, ease?}] (max 120; point/feather track over clip-local seconds, same point count as base)}. Use it to mask a subject, cut a hole, spotlight a face, cover a logo with a blob or paint over a moving object; [] clears them.",
    ),
    flipH: z.boolean().optional(),
    flipV: z.boolean().optional(),
  })
  .strict();

export type ClipAddArgs = z.infer<typeof clipAddArgs>;

function buildText(args: z.infer<typeof TextBlockArgs>): ClipText {
  const parsed = ClipTextSchema.safeParse(args);
  if (!parsed.success) {
    throw new XuemintError('INVALID_ARGS', `Invalid text block: ${parsed.error.issues.map((i) => i.message).join('; ')}`, {
      issues: parsed.error.issues,
    });
  }
  const problem = runsProblem(parsed.data.value, parsed.data.runs);
  if (problem !== null) {
    throw new XuemintError('INVALID_ARGS', `Invalid text block: ${problem}`, { runs: parsed.data.runs });
  }
  return parsed.data;
}

export const clipAdd = defineOp<ClipAddArgs>({
  name: 'clip.add',
  description:
    'Place a clip on a track: a slice of an asset at a start time, a project composition (compId: plays a reusable nested timeline as a clip on a video track; in is the comp-local offset and duration must fit the comp length), a block of text (with optional inline style runs, gradient fill, word/letter reveal timing, karaoke highlight colour, curved arc text, 34 entrance animations incl. mask reveals, and text effects: glow, double outline, frame, 3D extrude, RGB split, texture, motion blur, blend mode, stacked shadows, easing, exit and composable animators; text x/y are the ASS anchor — align left/center/right anchors the left edge/middle/right edge at x — not the box corner), a vector shape layer (shape: {shapes: [...]} — rect, ellipse, polygon and bezier path shapes with solid or gradient fills, strokes, trim paths, repeaters, round corners, offset paths, wiggle paths, boolean merge and path keys, drawn on a video track with no asset or text), a particle layer (particles: {preset: dust|sparks|snow|confetti|smoke|trail|crowd|bokeh|light-leak|streak, ...} — a seeded particle system with emitter, direction, speed, gravity, wind, turbulence, lifetime, size, colours, shape, blend, fade, trail and loop, drawn on a video track with no asset or text), an audio-reactive waveform layer (waveform: {sourceClipId, style?: bars|dots|dashes|line, ...} — draws bars, dots, slanted dashes or a line from the source audio clip stored energy envelope, on a video track with no asset or text), an adjustment layer (adjustment: true, no asset/text on a video track: its look/grade/effects/selective/invert filter the composite of every layer beneath it for its duration), or a null object (nullObject: true, no asset/text/sound on a video track: an invisible controller whose transform, keyframes and motion drive every clip that names it as parent). parentId on any picture, composition or null clip inherits the parent position, scale and rotation (not opacity) through the chain. Clips on the same track may overlap: the later-starting clip draws on top and sound clips mix. Accepts the look sliders plus an advanced colour grade (exposure, tonal ranges, levels, curves, wheels, HSL bands, split tone, LUT, vignette/grain/glow/sharpen/blur), invert, a selective colour key, frame bars, rectangular masks (blur, paint or pixelate regions over baked-in graphics), shape masks / rotoscoping (rect, ellipse and polygon shapes that hide, show, blur or paint with keyframed points), track mattes (matte: {clipId, mode: alpha|alpha-inverted|luma|luma-inverted} uses another picture clip on the same timeline as an alpha or luma matte; the matte layer is hidden and can carry roto masks to cut out a subject), above-text layering, sound EQ/pitch/ducking (duck is a sidechain under another track) and keyframes for scale, x, y, rotation, opacity, speed (a speed track is a speed ramp) and volume. snap "marker"|"beat" lands the start on a timeline marker or beat marker.',
  schema: clipAddArgs,
  readOnly: false,
  destructive: false,
  apply(project, args) {
    const track = findTrack(project, args.trackId);
    assertTrackEditable(track);
    const id = args.id ?? newId('clp');

    if (args.text && args.motion !== undefined && args.motion !== 'none') {
      throw new XuemintError(
        'INVALID_ARGS',
        'Text layers move through their animation (rise, pop, zoom, …); motion is for picture clips.',
        { motion: args.motion },
      );
    }
    if (args.text && args.motionEdge !== undefined && args.motionEdge !== 'none') {
      throw new XuemintError(
        'INVALID_ARGS',
        'Text layers move through their animation (rise, pop, zoom, …); edge fill is for picture clips.',
        { motionEdge: args.motionEdge },
      );
    }
    if (args.text && args.shutterAngle !== undefined && args.shutterAngle > 0) {
      throw new XuemintError(
        'INVALID_ARGS',
        'Text layers use their own motion blur (motionBlur); shutter angle is for picture clips.',
        { shutterAngle: args.shutterAngle },
      );
    }

    assertClipIdFree(project, id);

    const start = snapToMarkerTimes(project, args.start, args.snap);

    const asset = args.assetId === undefined || args.assetId === null ? undefined : project.assets.find((candidate) => candidate.id === args.assetId);
    let model = args.model ?? null;
    if (model === null && asset?.kind === 'model') model = ModelLayerSchema.parse({});
    if (model !== null && asset !== undefined && asset.kind !== 'model') {
      throw new XuemintError('INVALID_ARGS', `Asset ${asset.id} is ${asset.kind}, not a model; model layers play .obj/.gltf/.glb model assets.`, {
        assetId: asset.id,
      });
    }

    if (args.particles !== undefined) {
      const spriteProblem = particleSpriteProblem(args.particles, project.assets);
      if (spriteProblem !== null) {
        throw new XuemintError('INVALID_ARGS', spriteProblem, { clipId: id, sprite: args.particles.sprite });
      }
    }
    if (args.waveform !== undefined) {
      const waveformProblem = waveformLayerProblem(project, args.waveform);
      if (waveformProblem !== null) {
        throw new XuemintError('INVALID_ARGS', waveformProblem, { clipId: id, sourceClipId: args.waveform.sourceClipId });
      }
    }

    const parsed = ClipSchema.safeParse({
      id,
      assetId: args.assetId ?? null,
      compId: args.compId ?? null,
      start,
      duration: args.duration,
      in: args.in ?? 0,
      speed: args.speed ?? 1,
      volume: args.volume ?? (asset?.kind === 'video' && track.kind !== 'audio' ? 0 : 1),
      eq: args.eq,
      pitch: args.pitch,
      duck: args.duck ?? null,
      reverb: args.reverb ?? null,
      compressor: args.compressor ?? null,
      multiband: args.multiband ?? null,
      text: args.text ? buildText(args.text) : null,
      shape: args.shape ?? null,
      model,
      particles: args.particles ?? null,
      waveform: args.waveform ?? null,
      x: args.x,
      y: args.y,
      scale: args.scale,
      rotation: args.rotation,
      z: args.z,
      rotateX: args.rotateX,
      rotateY: args.rotateY,
      opacity: args.opacity,
      blend: args.blend,
      aboveText: args.aboveText,
      adjustment: args.adjustment,
      nullObject: args.nullObject,
      parentId: args.parentId ?? null,
      groupId: args.groupId ?? null,
      look: args.look,
      lookStrength: args.lookStrength,
      brightness: args.brightness,
      contrast: args.contrast,
      saturation: args.saturation,
      temperature: args.temperature,
      grade: args.grade === undefined || args.grade === null ? undefined : mergeGrade(neutralGrade(), args.grade),
      invert: args.invert,
      selective: args.selective ?? null,
      crop: args.crop,
      bars: args.bars,
      masks: args.masks,
      mask: args.mask,
      matte: args.matte ?? null,
      flipH: args.flipH,
      flipV: args.flipV,
      fadeIn: args.fadeIn,
      fadeOut: args.fadeOut,
      audioFadeIn: args.audioFadeIn,
      audioFadeOut: args.audioFadeOut,
      motion: args.motion,
      motionStrength: args.motionStrength,
      motionEdge: args.motionEdge,
      shutterAngle: args.shutterAngle,
      shutterSamples: args.shutterSamples,
      shutterPhase: args.shutterPhase,
      effects: args.effects,
      pluginEffects: args.pluginEffects,
      templateValues: args.templateValues,
      transition: args.transition ?? null,
      keyframes: args.keyframes,
    });
    if (!parsed.success) {
      throw new XuemintError('INVALID_ARGS', `Invalid clip: ${parsed.error.issues.map((i) => i.message).join('; ')}`, {
        issues: parsed.error.issues,
      });
    }
    assertClipFitsTrack(project, track, parsed.data);
    assertMatte(project, track, parsed.data);
    assertParent(project, track, parsed.data);
    assertGroup(project, track, parsed.data);
    assertDuck(project, track, parsed.data);
    assertFades(parsed.data);
    const templateIssue = clipTemplateValuesProblem(project, parsed.data.compId, parsed.data.templateValues);
    if (templateIssue !== null) {
      throw new XuemintError('INVALID_ARGS', templateIssue, { clipId: parsed.data.id });
    }

    const clips = [...track.clips, parsed.data].sort((a, b) => a.start - b.start);
    return withTrack(project, track.id, (candidate) => reconcileTransitions({ ...candidate, clips }));
  },
});
