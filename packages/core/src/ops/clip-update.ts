import {
  AudioEqBandSchema,
  AudioEqSchema,
  CompressorSchema,
  MAX_EQ_BANDS,
  MultibandSchema,
  ReverbSchema,
  BarsSchema,
  BlendSchema,
  ClipEffectsSchema,
  ClipKeyframesSchema,
  MAX_CLIP_EFFECTS,
  PluginVfxRefSchema,
  ClipMasksSchema,
  ClipSchema,
  CropSchema,
  DuckSchema,
  GRADE_NONE,
  GradePatchSchema,
  LookSchema,
  MatteSchema,
  RotoMasksSchema,
  SelectiveSchema,
  TemplateValuesSchema,
  XuemintError,
  MotionSchema,
  MotionEdgeSchema,
  SHUTTER_MAX_ANGLE,
  SHUTTER_MAX_SAMPLES,
  SHUTTER_MIN_SAMPLES,
  TransitionSchema,
  autoFillCrop,
  clipTemplateValuesProblem,
  compDuration,
  findComp,
  mergeGrade,
  speedSourceSpan,
  type Clip,
} from '@xuemint/schema';
import { z } from 'zod';
import { assertClipFitsTrack, assertDuck, assertFades, assertGroup, assertLinksValid, assertMatte, assertParent, assertTrackEditable, assertTransition, findAsset, findClip, withTrack } from './lookup.js';
import { defineOp } from './registry.js';

export const clipUpdateArgs = z
  .object({
    clipId: z.string().min(1).describe('The clip to change.'),
    in: z
      .number()
      .finite()
      .min(0)
      .optional()
      .describe('Source in point in seconds: where the clip starts reading its media (the absolute form of clip.slip).'),
    compId: z
      .string()
      .min(1)
      .nullable()
      .optional()
      .describe(
        'Switch the clip to play a project composition (comp id from comp.add), or null to clear it. Setting a comp clears assetId; the clip must sit on a video track and its span must fit the comp length.',
      ),
    x: z.number().finite().min(0).max(1).optional().describe('Where the clip centre sits across the canvas, 0 to 1.'),
    y: z.number().finite().min(0).max(1).optional().describe('Where the clip centre sits down the canvas, 0 to 1.'),
    scale: z.number().finite().min(0.05).max(10).optional().describe('Size multiplier over the fitted picture.'),
    rotation: z.number().finite().min(-360).max(360).optional().describe('Turn the picture, in degrees.'),
    z: z.number().finite().min(-4).max(0.9).optional().describe('Depth in canvas heights: 0 sits on the canvas plane, positive moves toward the viewer, negative away.'),
    rotateX: z.number().finite().min(-180).max(180).optional().describe('Tilt around the layer horizontal axis in degrees; positive tips the top away from the viewer.'),
    rotateY: z.number().finite().min(-180).max(180).optional().describe('Tilt around the layer vertical axis in degrees; positive turns the right edge away from the viewer.'),
    opacity: z.number().finite().min(0).max(1).optional().describe('How solid the picture is; 0 is invisible.'),
    blend: BlendSchema.optional().describe(
      'How the picture mixes with the layers under it: normal, screen, add, lighten, multiply, darken, difference, overlay, hardlight, softlight, exclusion, dodge, vividlight, linearlight, negation or phoenix. Non-normal layers fill the canvas.',
    ),
    aboveText: z
      .boolean()
      .optional()
      .describe(
        "Draw this picture layer over the film's text (titles and captions) instead of under it; true lets a fire or light leak pass over the words. Text clips refuse it.",
      ),
    adjustment: z
      .boolean()
      .optional()
      .describe(
        "Turn this clip into an adjustment layer (true) or bypass it (false). An adjustment layer has no asset and no text, sits on a video track, and filters the composite of every layer beneath it for its duration with its look, advanced grade, visual effects, selective key and invert; false leaves the clip on the track but inert. Only empty clips can become adjustment layers.",
      ),
    nullObject: z
      .boolean()
      .optional()
      .describe(
        "Turn an empty video-track clip into a null object (true) or back into an inert empty clip (false). A null object has no asset, text or sound; its transform, keyframes and motion drive every clip that names it as parent. A clip that is already a parent of other clips cannot stop being a picture, composition or null object clip.",
      ),
    parentId: z
      .string()
      .min(1)
      .nullable()
      .optional()
      .describe(
        "Parent clip on the same timeline (the film root tracks or the same composition): a picture, composition or null object clip on a video track whose transform (position, scale, rotation — not opacity) this clip inherits, through the whole chain. No self, cycles or chains deeper than 8. Send null to clear the parent.",
      ),
    groupId: z
      .string()
      .min(1)
      .nullable()
      .optional()
      .describe(
        'Layer group on the film timeline this clip joins: a selectable group of picture, composition and null object clips that shares one transform (position, scale, rotation, opacity) and one group-level effect. Only root-film video-track picture/comp/null clips can join; send null to leave the group.',
      ),
    fadeIn: z.number().finite().min(0).max(600).optional().describe('Seconds the clip takes to fade in.'),
    fadeOut: z.number().finite().min(0).max(600).optional().describe('Seconds the clip takes to fade out.'),
    audioFadeIn: z.number().finite().min(0).max(600).optional().describe('Seconds the sound takes to fade in. Omit to follow fadeIn.'),
    audioFadeOut: z.number().finite().min(0).max(600).optional().describe('Seconds the sound takes to fade out. Omit to follow fadeOut.'),
    motion: MotionSchema.optional().describe(
      'How the picture moves while it plays: none, zoom-in, zoom-out, pan-left, pan-right, pan-up, pan-down, shake. Picture clips only; text layers use their animation.',
    ),
    motionStrength: z.number().finite().min(0).max(2).optional().describe('How far the motion moves the picture; 1 is the built-in travel.'),
    motionEdge: MotionEdgeSchema.optional().describe(
      "What fills the canvas edge a camera move uncovers: 'none' (background shows through), 'mirror' (reflect the picture back into the gap), 'tile' (repeat it) or 'stretch' (smear the edge pixels out). The fill is built from the clip's own picture before the move, so a shake, whip pan or zoom-out never shows a black border. Picture clips only.",
    ),
    shutterAngle: z.number().finite().min(0).max(SHUTTER_MAX_ANGLE).optional().describe('Shutter-angle motion blur (A48): degrees of a frame the clip picture is exposed for (0 = off, 180 = half a frame). Fast moves, whip pans and speed ramps blur across the shutter. Picture clips only.'),
    shutterSamples: z.number().int().min(SHUTTER_MIN_SAMPLES).max(SHUTTER_MAX_SAMPLES).optional().describe('Sub-frame exposures averaged across the shutter interval (2..16, default 8).'),
    shutterPhase: z.number().finite().min(-360).max(360).optional().describe('Shutter phase in degrees (-360..360, default -90 centres the shutter on the frame; 0 trails it).'),
    effects: ClipEffectsSchema.nullable().optional().describe(
      'Replace the clip\'s visual effect stack (up to 6 items, picture clips only): [{id, strength 0..2}]. Send [] or null to clear.',
    ),
    pluginEffects: z
      .array(PluginVfxRefSchema)
      .max(MAX_CLIP_EFFECTS)
      .nullable()
      .optional()
      .describe(
        'Replace the clip\'s third-party VFX plug-in effect stack (up to 6 items, picture clips only, A45): [{plugin, effect, strength 0..2, params}]. The plugin must be installed and enabled; call vfx_list to see the available effects and their parameters. Send [] or null to clear.',
      ),
    templateValues: TemplateValuesSchema.nullable()
      .optional()
      .describe(
        'Replace the exposed template values of a comp clip whose composition has a template (A46): {propertyId: value}. Missing keys fall back to the template defaults; send {} or null to clear. Refused when the clip is not a template instance.',
      ),
    speed: z.number().finite().positive().optional().describe('Playback rate; 2 is double speed, 0.5 is half.'),
    volume: z.number().finite().min(0).max(4).optional().describe('Sound level of the clip; 1 is the source level, up to 4 boosts.'),
    eq: AudioEqSchema.optional().describe(
      'Three-band tone control on the sound: {low, mid, high in dB -24..24 (0 leaves the band alone), lowHz?, midHz?, highHz? band centres in Hz}. Send the complete object; all gains 0 clears it.',
    ),
    eqBands: z
      .array(AudioEqBandSchema)
      .max(MAX_EQ_BANDS)
      .optional()
      .describe(
        'Parametric EQ bands on the sound (up to 8): [{kind: peaking|lowshelf|highshelf|highpass|lowpass (default peaking), hz 20..20000, gain dB -24..24 (0), q 0.1..20 (1)}]. Peaking and shelf bands act through gain; highpass/lowpass cut at hz. Send the complete list; [] clears them.',
      ),
    pitch: z.number().finite().min(-12).max(12).optional().describe('Pitch shift in semitones, -12..12; the clip keeps its length. 0 leaves it alone.'),
    duck: DuckSchema.nullable()
      .optional()
      .describe(
        "Duck this clip's sound while another track plays: {by: trigger track id, amount?: dB drop 0..24 (default 12), attack?: ms 1..2000 (15), release?: ms 10..5000 (250), threshold?: dB -60..0 (-30)}. Send the complete object; null clears ducking.",
      ),
    reverb: ReverbSchema.nullable()
      .optional()
      .describe(
        "Reverb send on the clip's sound: {send 0..1 (0.35), decay seconds 0.1..8 (1.8), predelay ms 0..200 (20)}; a wet tail of decaying echoes. Send the complete object; null clears it.",
      ),
    compressor: CompressorSchema.nullable()
      .optional()
      .describe(
        "Compressor on the clip's sound: {threshold dB -60..0 (-18), ratio 1..20 (4), attack ms 0.01..2000 (20), release ms 1..9000 (250), makeup dB 0..24 (0)}. Send the complete object; null clears it.",
      ),
    multiband: MultibandSchema.nullable()
      .optional()
      .describe(
        "Multiband dynamic EQ on the clip's sound: {lowHz 20..2000 (200), highHz 1000..20000 (4000), low/mid/high: {threshold dB -60..0 (-18), ratio 1..20 (3), makeup dB -12..24 (0)}}. Send the complete object; null clears it.",
      ),
    look: LookSchema.optional().describe('A named grade: none, warm, cool, mono, vintage, cinematic, vivid.'),
    lookStrength: z.number().finite().min(0).max(1).optional().describe('How far the named look is applied.'),
    brightness: z.number().finite().min(-1).max(1).optional(),
    contrast: z.number().finite().min(-0.9).max(2).optional(),
    saturation: z.number().finite().min(-1).max(2).optional(),
    temperature: z.number().finite().min(-1).max(1).optional().describe('Negative cools the picture, positive warms it.'),
    grade: GradePatchSchema.nullable().optional().describe(
      'Advanced colour grade (picture clips), merged over the current grade: only the sections sent change; null resets every field to neutral. Fields: exposure (-4..4 EV), highlights/shadows/whites/blacks (-1..1), vibrance (-1..1), hue (-180..180), levels {inBlack, inWhite, gamma 0.1..10, outBlack, outWhite}, curves {master, red, green, blue: [{x,y}] (2..17 points, ascending x)}, wheels {lift, gamma, gain: {r,g,b}}, hsl {red, orange, yellow, green, aqua, blue, purple, magenta: {hue, saturation, luminance}}, split {shadows, highlights: hex, amount 0..1, balance -1..1}, lut {id, intensity 0..1} | null (null clears), effects {vignette, grain, glow, glowRadius 1..60, sharpen, blur}.',
    ),
    invert: z
      .number()
      .finite()
      .min(0)
      .max(1)
      .optional()
      .describe('How far the picture mixes toward its negative: 0 is normal, 1 is a full negative.'),
    selective: SelectiveSchema.nullable()
      .optional()
      .describe(
        "Replace the clip's selective colour key: {target:'#rrggbb', tolerance?, softness?, hue?, saturation?, amount?, region?:{x,y,width,height,shape:'ellipse'|'rect',feather}?}. Only pixels whose chroma is near target shift: hue in degrees (-180..180), saturation -1..1, amount 0..1. region (canvas fractions) limits the key to an ellipse or rectangle. Send the complete object; null clears the key.",
      ),
    crop: CropSchema.optional(),
    autoFill: z
      .literal(true)
      .optional()
      .describe(
        "Crop the clip's picture to the film canvas aspect ratio (centred on the source) and reset scale to 1 so the kept region fills the frame; picture clips with a video/image asset or a composition only.",
      ),
    bars: BarsSchema.optional().describe(
      "Frame bars drawn over the picture's edges on picture clips: {top, right, bottom, left in box fractions 0..0.45 (opposite edges sum <= 0.9), color '#rrggbb' (default #000000)}. Send the complete object; all zeros clear them. Text clips refuse bars.",
    ),
    masks: ClipMasksSchema.nullable().optional().describe(
      "Replace the clip's rectangular masks over baked-in graphics: up to 16 regions {x, y, width, height (clip-box fractions, top-left, inside the box), mode 'blur'|'paint'|'pixelate' (default blur), color '#rrggbb' (paint only), strength 1..100 (blur radius or pixelate block px at a 1080-wide reference, default 12)}. Send the complete list; [] or null clears them. Text clips refuse masks.",
    ),
    mask: RotoMasksSchema.nullable().optional().describe(
      "Replace the clip's shape masks (rotoscoping): up to 16 shapes stacked bottom to top, each {shape: 'rect'|'ellipse'|'polygon', points: [{x,y}] (clip-box fractions; rect/ellipse are 2 opposite corners, polygon 3..64 vertices), feather 0..0.5 (default 0.04), invert? (default false), opacity 0..1 (default 1), mode: 'hide'|'show' (default)|'blur'|'paint', color '#rrggbb' (paint), blurRadius 1..100 px at 1080-wide (default 12), keyframes: [{at, points, feather?, ease?}] (max 120; point/feather track over clip-local seconds)}. Send the complete list; [] or null clears them. Text clips refuse shape masks.",
    ),
    matte: MatteSchema.nullable()
      .optional()
      .describe(
        "Track matte on a picture clip: {clipId, mode?: 'alpha'|'alpha-inverted'|'luma'|'luma-inverted' (default alpha)}. clipId is another video or image clip on the same timeline (the film's root tracks or the same composition) whose alpha or luminance masks this clip; the matte layer is hidden from the picture (its sound still mixes) and cannot have a matte of its own. Send the complete object; null clears the matte.",
      ),
    flipH: z.boolean().optional(),
    flipV: z.boolean().optional(),
    transition: TransitionSchema.nullable()
      .optional()
      .describe('The way this clip arrives over the one before it: {kind (53 kinds incl. dissolve, fade, slide, flash, wipes, iris, zoom, glitch-cut, strobe, subject-reveal), duration >= 0.03 in seconds}. Null clears it.'),
    keyframes: ClipKeyframesSchema.nullable()
      .optional()
      .describe(
        "Replace the clip's keyframes: {scale?, x?, y?, rotation?, opacity?, speed?, volume?: [{at, value, ease?, bezier?}]}. at is seconds from the clip start; ease is linear, ease-in, ease-out, ease-in-out or hold; bezier [x1, y1, x2, y2] on a key replaces its ease with a cubic-bezier curve for the segment arriving at that key (x clamped 0..1, y may overshoot 0..1; allowed on speed keys too). Volume keys ride the sound level 0..4. Send the complete object; {} or null clears every keyframe.",
      ),
  })
  .strict()
  .refine((args) => Object.entries(args).some(([key, value]) => key !== 'clipId' && value !== undefined), {
    message: 'pass at least one field to update',
  });

export type ClipUpdateArgs = z.infer<typeof clipUpdateArgs>;

/**
 * The field-by-field edit the UI makes while dragging: placement, scale, rotation, opacity,
 * fades, speed and volume, plus the source in point. Timeline start and duration stay with
 * `clip.move`/`clip.trim`, so no single call can leave sound and picture out of sync.
 */
export const clipUpdate = defineOp<ClipUpdateArgs>({
  name: 'clip.update',
  description:
    'Change a clip\'s placement, look or sound: source in point, opacity, fades, speed, volume, EQ, pitch, ducking under another track, reverb send, compressor, multiband dynamic EQ, the look sliders plus an advanced colour grade (exposure, tonal ranges, levels, curves, wheels, HSL bands, split tone, LUT, vignette/grain/glow/sharpen/blur — merged section by section), selective colour key, invert, crop, frame bars, rectangular masks (blur, paint or pixelate regions over baked-in graphics), shape masks / rotoscoping (rect, ellipse and polygon shapes that hide, show, blur or paint with keyframed points), track mattes (matte: {clipId, mode: alpha|alpha-inverted|luma|luma-inverted} uses another picture clip on the same timeline as an alpha or luma matte; the matte layer is hidden and can carry roto masks to cut out a subject; null clears it), above-text layering, adjustment layers (adjustment: true on an empty video-track clip turns it into an adjustment layer whose look/grade/effects/selective/invert filter the composite of every layer beneath it; false bypasses it), null objects (nullObject: true on an empty video-track clip turns it into an invisible controller whose transform, keyframes and motion drive its children), parenting (parentId: another picture, composition or null clip on the same timeline whose position, scale and rotation — not opacity — this clip inherits through the chain; null clears it), composition clips (compId: play a project composition instead of an asset; null clears it), flips, shutter-angle motion blur (shutterAngle 0..360 degrees, shutterSamples 2..16, shutterPhase -360..360), transition or keyframes (scale, x, y, rotation, opacity, speed — a speed track is a speed ramp — and volume). Words and text style ride on clip.setText.',
  schema: clipUpdateArgs,
  readOnly: false,
  destructive: false,
  apply(project, args) {
    const { clip, track } = findClip(project, args.clipId);
    assertTrackEditable(track);

    const motion = args.motion ?? args.motionStrength ?? args.motionEdge;
    if (motion !== undefined && clip.text !== null) {
      throw new XuemintError(
        'INVALID_ARGS',
        'Text layers move through their animation (rise, pop, zoom, …); motion is for picture clips.',
        { clipId: clip.id },
      );
    }
    if (args.shutterAngle !== undefined && args.shutterAngle > 0 && clip.text !== null) {
      throw new XuemintError(
        'INVALID_ARGS',
        'Text layers use their own motion blur (motionBlur); shutter angle is for picture clips.',
        { clipId: clip.id },
      );
    }

    const merged: Clip = { ...clip };
    if (args.in !== undefined) {
      const speed = args.speed ?? clip.speed;
      const keys = args.keyframes ?? clip.keyframes;
      const span = speedSourceSpan(speed, keys.speed, 0, clip.duration);
      if (clip.compId !== null) {
        const comp = findComp(project, clip.compId);
        if (!comp) throw new XuemintError('COMP_NOT_FOUND', `No composition ${clip.compId} in this project.`, { compId: clip.compId });
        const limit = compDuration(comp) - span;
        if (args.in > limit + 1e-4) {
          throw new XuemintError('INVALID_DURATION', `Clip ${clip.id} would read past the end of its composition.`, {
            clipId: clip.id,
            in: args.in,
            limit: Math.max(0, limit),
          });
        }
      } else if (clip.assetId !== null) {
        const asset = findAsset(project, clip.assetId);
        if (asset.duration !== null) {
          const limit = asset.duration - span;
          if (args.in > limit + 1e-4) {
            throw new XuemintError('INVALID_DURATION', `Clip ${clip.id} would read past the end of its source.`, {
              clipId: clip.id,
              in: args.in,
              limit: Math.max(0, limit),
            });
          }
        }
      }
      merged.in = args.in;
    }
    if (args.compId !== undefined) {
      merged.compId = args.compId;
      if (args.compId !== null) merged.assetId = null;
      if (args.compId !== clip.compId && args.templateValues === undefined) merged.templateValues = {};
    }
    if (args.templateValues !== undefined) merged.templateValues = args.templateValues ?? {};
    if (args.x !== undefined) merged.x = args.x;
    if (args.y !== undefined) merged.y = args.y;
    if (args.scale !== undefined) merged.scale = args.scale;
    if (args.rotation !== undefined) merged.rotation = args.rotation;
    if (args.z !== undefined) merged.z = args.z;
    if (args.rotateX !== undefined) merged.rotateX = args.rotateX;
    if (args.rotateY !== undefined) merged.rotateY = args.rotateY;
    if (args.opacity !== undefined) merged.opacity = args.opacity;
    if (args.blend !== undefined) merged.blend = args.blend;
    if (args.aboveText !== undefined) merged.aboveText = args.aboveText;
    if (args.adjustment !== undefined) merged.adjustment = args.adjustment;
    if (args.nullObject !== undefined) merged.nullObject = args.nullObject;
    if (args.parentId !== undefined) merged.parentId = args.parentId;
    if (args.groupId !== undefined) merged.groupId = args.groupId;
    if (args.fadeIn !== undefined) merged.fadeIn = args.fadeIn;
    if (args.fadeOut !== undefined) merged.fadeOut = args.fadeOut;
    if (args.audioFadeIn !== undefined) merged.audioFadeIn = args.audioFadeIn;
    if (args.audioFadeOut !== undefined) merged.audioFadeOut = args.audioFadeOut;
    if (args.motion !== undefined) merged.motion = args.motion;
    if (args.motionStrength !== undefined) merged.motionStrength = args.motionStrength;
    if (args.motionEdge !== undefined) merged.motionEdge = args.motionEdge;
    if (args.shutterAngle !== undefined) merged.shutterAngle = args.shutterAngle;
    if (args.shutterSamples !== undefined) merged.shutterSamples = args.shutterSamples;
    if (args.shutterPhase !== undefined) merged.shutterPhase = args.shutterPhase;
    if (args.effects !== undefined) merged.effects = args.effects ?? [];
    if (args.pluginEffects !== undefined) merged.pluginEffects = args.pluginEffects ?? [];
    if (args.speed !== undefined) merged.speed = args.speed;
    if (args.volume !== undefined) merged.volume = args.volume;
    if (args.eq !== undefined) merged.eq = args.eq;
    if (args.eqBands !== undefined) merged.eqBands = args.eqBands;
    if (args.pitch !== undefined) merged.pitch = args.pitch;
    if (args.duck !== undefined) merged.duck = args.duck;
    if (args.reverb !== undefined) merged.reverb = args.reverb;
    if (args.compressor !== undefined) merged.compressor = args.compressor;
    if (args.multiband !== undefined) merged.multiband = args.multiband;
    if (args.look !== undefined) merged.look = args.look;
    if (args.lookStrength !== undefined) merged.lookStrength = args.lookStrength;
    if (args.brightness !== undefined) merged.brightness = args.brightness;
    if (args.contrast !== undefined) merged.contrast = args.contrast;
    if (args.saturation !== undefined) merged.saturation = args.saturation;
    if (args.temperature !== undefined) merged.temperature = args.temperature;
    if (args.grade !== undefined) {
      merged.grade = args.grade === null ? GRADE_NONE : mergeGrade(clip.grade ?? GRADE_NONE, args.grade);
    }
    if (args.invert !== undefined) merged.invert = args.invert;
    if (args.selective !== undefined) merged.selective = args.selective;
    if (args.crop !== undefined) merged.crop = args.crop;
    if (args.autoFill === true) {
      let sourceWidth: number | null = null;
      let sourceHeight: number | null = null;
      if (clip.assetId !== null) {
        const asset = findAsset(project, clip.assetId);
        sourceWidth = asset.width;
        sourceHeight = asset.height;
      } else if (clip.compId !== null) {
        const comp = findComp(project, clip.compId);
        if (!comp) throw new XuemintError('COMP_NOT_FOUND', `No composition ${clip.compId} in this project.`, { compId: clip.compId });
        sourceWidth = project.width;
        sourceHeight = project.height;
      }
      if (sourceWidth === null || sourceHeight === null) {
        throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} has no picture dimensions to fill the frame with.`, { clipId: clip.id });
      }
      merged.crop = autoFillCrop(sourceWidth, sourceHeight, project.width, project.height);
      merged.scale = 1;
    }
    if (args.bars !== undefined) merged.bars = args.bars;
    if (args.masks !== undefined) merged.masks = args.masks ?? [];
    if (args.mask !== undefined) merged.mask = args.mask ?? [];
    if (args.matte !== undefined) merged.matte = args.matte;
    if (args.flipH !== undefined) merged.flipH = args.flipH;
    if (args.flipV !== undefined) merged.flipV = args.flipV;
    if (args.transition !== undefined) merged.transition = args.transition;
    if (args.keyframes !== undefined) merged.keyframes = args.keyframes ?? {};

    const parsed = ClipSchema.safeParse(merged);
    if (!parsed.success) {
      throw new XuemintError('INVALID_ARGS', `Invalid clip: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`, {
        clipId: clip.id,
        issues: parsed.error.issues,
      });
    }
    const templateIssue = clipTemplateValuesProblem(project, parsed.data.compId, parsed.data.templateValues);
    if (templateIssue !== null) {
      throw new XuemintError('INVALID_ARGS', templateIssue, { clipId: clip.id });
    }
    if (args.adjustment !== undefined || args.compId !== undefined || args.nullObject !== undefined) {
      assertClipFitsTrack(project, track, parsed.data);
    }
    assertMatte(project, track, parsed.data);
    assertParent(project, track, parsed.data);
    assertGroup(project, track, parsed.data);
    assertFades(parsed.data);
    assertDuck(project, track, parsed.data);
    assertTransition(project, track, parsed.data);

    const next = withTrack(project, track.id, (candidate) => ({
      ...candidate,
      clips: candidate.clips.map((other) => (other.id === clip.id ? parsed.data : other)),
    }));
    assertLinksValid(next);
    return next;
  },
});
