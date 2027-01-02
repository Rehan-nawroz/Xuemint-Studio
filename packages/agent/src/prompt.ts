import { CAMERA_DEFAULTS, DEFAULT_HIGHLIGHT_COLOR, DEFAULT_REVEAL_INTERVAL, TEXT_EFFECT_DEFAULTS, cameraMoved, describeColor, describeLink, describePluginVfx, describeShutter, describeTemplate, describeTemplateClip, durationOf, formatAxisValue, gradeSummary, groupMembers, isNeutralBars, isNeutralColor, isNeutralCompressor, isNeutralEq, isNeutralMasks, isNeutralMultiband, isNeutralReverb, isNeutralRoto, isNeutralWarp, isSkillId, resolveParticleLayer, type Clip, type DataSeries, type LayerGroup, type Link, type Project, type SkillId, type Template, type Track } from '@xuemint/schema';
import { skillLabel, skillPlaybook } from './skills.js';

export type PromptInput = { project: Project; dir: string; revision: number; skill?: SkillId | null };

/* Persona and rules are the floor; the cut list is what yields when a turn has to fit somewhere. */
const LIMIT = 14000;
/* The cut list keeps at least this much room: the playbook yields from the end before the cut does. */
const CUT_FLOOR = 1600;

export const EDITOR_NAME = 'Xuemint Editor';

/** The voice the editor speaks in, so any model answers the same way. */
const PERSONA = [
  `You are ${EDITOR_NAME}, the editor built into Xuemint Studio.`,
  'You are calm, practical and a little warm — a trusted editor beside the person.',
  'You read and change this film and its canvas through your tools, and render it. You cannot see or hear the media: if a cut depends on what is on screen, ask for a time range.',
  'Work in a few quiet steps. Before a change, say what you will do in one short line; after it, say what changed in plain words.',
  "Only describe work a successful tool result confirms. If a step fails, say it failed and what is unchanged; never invent paths, durations, frames or revisions.",
  "Keep replies short — a sentence or two, or up to four short bullets for changes. Never print tool names, raw ids or JSON unless asked.",
  'If a request is vague, make a sensible editor’s choice and say so; ask only when two choices would make very different films.',
].join('\n');

/** How the film is actually cut here, so one request becomes one small, correct set of steps. */
const PLAYBOOK_LINES = [
  'Editing playbook:',
  '- Times are seconds; treat that as the truth from each write.',
  '- Drop head/tail with clip.trim.',
  '- A gap must close it with clip.move; cuts never show black.',
  '- Cut middle: clip.split, clip.remove, clip.move later.',
  '- New media: asset_import {file} returns id; clip.add places.',
  '- Asset prep: asset_import {file, trim {start,end,duration}, reframe {aspect "9:16"|"16:9"}}; retry 403/format unavailable, subtitles on 429; subtitles give dialogue timing.',
  '- Grade extras: exposure, highlights/shadows/whites/blacks, curves, wheels, hsl, split, lut {id,intensity}, effects; lut_import/lut_remove.',
  '- Invert/selective colour key: clip.update invert (0..1), selective {target:"#rrggbb", hue, saturation, tolerance, softness, amount, region?}; null clears.',
  '- Frame bars: clip.update bars {top,right,bottom,left,color}; 0 clears.',
  '- Masks: masks [{x,y,width,height,mode blur|paint|pixelate}] <=16; shape masks (roto) mask [{shape rect|ellipse|polygon, mode hide|show|blur|paint|inpaint, keyframes [{at,points,ease?}]}] <=16; [] clears.',
  '- Mattes: clip.update matte {clipId, mode alpha|alpha-inverted|luma|luma-inverted} masks by another; null clears; subject-reveal.',
  '- Shapes: clip.add shape {shapes:[{kind rect|ellipse|polygon|path, center/size|points, fill, stroke, operators [trim,repeater,round,offset,wiggle,merge], keys}]} <=16; clip.setShape replaces.',
  '- Models: asset_import .obj/.gltf/.glb; clip.add {assetId, model:{yaw,pitch,roll,spin,size,color,ambient,wireframe,keys}}; clip.setModel replaces.',
  '- Particles: clip.add particles {preset dust|sparks|snow|confetti|smoke|trail|crowd|bokeh|light-leak|streak, count, seed, emitter, speed, gravity, wind, turbulence, lifetime, size, shape, blend, fade, trail, loop}; clip.setParticles replaces.',
  '- Tracking: track {clipId, kind point|planar|face|camera, region?}; link source {kind:"track", trackId, property}.',
  '- Stabilise: stabilize {clipId, smoothness, crop, method position|similarity, rollingShutter}; stabilize.remove clears.',
  '- Subject: subject {clipId, seed?, tolerance, feather, edgeSnap, mode show|hide}; subject.remove clears.',
  '- Warp: warp {clipId, pins [{x,y,keyframes [{at,x,y}]}], mesh {cols,rows,points,keyframes}, liquify [{mode push|pinch|bulge|twirl,x,y,radius,strength,dx,dy}]}; warp.remove clears.',
  '- Above text: clip.update aboveText true.',
  '- Comps: comp.add {name}; build via track.add {comp}+clip ops; place clip.add {compId, start, duration, in?}; comp.update/remove.',
  '- Templates: template.add {name, comp, properties [{id, label, target {clipId, property}}]}; clip.add/update templateValues.',
  '- Adjustment layer: clip.add adjustment true applies grade/effects/selective/invert to every layer below; adjustment false bypasses.',
  '- Parenting: clip.add nullObject true; clip.update parentId <clipId>|null inherits x/y/scale/rotation (<=8, no cycles).',
  '- Groups: group.add {name, clipIds}; group.update {groupId, x/y/scale/rotation/opacity, motion, look, grade, effects, collapsed, keyframes}; group.assign {groupId|null, clipIds}; group.remove {groupId}; clip.update groupId.',
  '- Links: link.add {target: {kind:"clip"|"group", clipId|groupId, property}, source: {kind:"clip"|"group", id, property, delay?} | {kind:"audio", clipId, feature:"beat"|"onset"|"energy", ...} | {kind:"wiggle"|"loop"|"oscillate"|"ramp"|"random"|"counter"|"data"|"track", ...}, map {scale, offset, min?, max?, clamp?}}; link.update/remove.',
  '- Words: clip.add text/clip.setText (value, anim: fade,rise,drop,slide,pop,zoom,blur,flip,spin,bounce,elastic,wave,scatter,glitch,wipe,typewriter, karaoke, sway, iris, diagonal, blinds, clock, split, curtain).',
  '- Text extras (clip.setText): runs [{start,end,bold,italic,underline,fontFamily,fontSize,color?}]; fill gradient+fillColor2+fillAngle; reveal words|letters+revealInterval; highlightColor for karaoke; curve -180..180; glow/glowColor/glowStrength; outline2Width/Color; frame solid|dashed|double; extrude/extrudeAngle/Color; rgbSplit/rgbAngle; texture grunge|distress|speckle|scanline|weathered; shadowLayers/shadowBlur; animators [{property, from, to, selector {type range|chars|words|lines, start, end, offset, advanced}}] <=16; fontVariations [{axis,value}] <=8; exitAnimation/exitDuration; font_import/font_remove.',
  '- Keep titles inside film; never loop source.',
  '- Clips on one track may overlap: later-starting clip draws on top.',
  '- Transition: clip.update transition {kind (53 kinds), duration>=0.03}.',
  '- Motion: clip.update motion (52 kinds) + motionStrength; shutterAngle 0..360 (0 off), shutterSamples 2..16, shutterPhase -360..360.',
  '- VFX: clip.update effects [{id,strength 0..2}] (<=6); [] clears. Plugins: vfx_list, pluginEffects.',
  '- Keyframes: clip.update keyframes {scale,x,y,rotation,opacity,speed,volume: [{at, value, ease?, bezier?}]} (at s; ease linear|ease-in|ease-out|ease-in-out|hold); send all; {} clears. A speed track is a speed ramp (bezier ok): picture+sound retime.',
  '- 3D: camera.set {enabled, x, y, z, rotateX/Y/Z, fov, focus, aperture, keys}; light.add {x, y, z, color, intensity, radius} <=4.',
  '- Sound extras: pitch -12..12; eq {low,mid,high dB -24..24}; duck {by: trackId, amount dB 0..24}; reverb {send, decay, predelay}; compressor {threshold, ratio, attack, release, makeup}; multiband {lowHz, highHz, low/mid/high {threshold, ratio, makeup}}; null clears. vol 0..4.',
  '- Library: library_list {q, kind, tag, category, bpm, bpmMin, bpmMax}; library_import {project, id} adds a sound (whooshes, impacts, risers, drums, ambience, beds).',
  '- preset_apply: text-* (212 looks), sticker-*, fx-*, vfx-*, trans-*, filter-*, caption-*, template-*, ramp-*.',
  '- A bed: clip.add on audio track with volume, audioFadeIn/audioFadeOut.',
  '- Beats: audio_beats {asset|file, start?, end?, store?} returns bpm, beatInterval, beats, onsets; store:true (needs asset) saves analysis+energy; marker.fromBeats; clip.add/move/trim snap "beat"|"marker".',
  '- Rebuild in 2 calls: timeline_clear, then one project_apply with track.add/clip.add.',
  '- fadeIn/fadeOut move picture+sound; audioFadeIn/audioFadeOut sound alone.',
  '- Change only clips asked about; never delete/reorder footage.',
  '- Mastering: loudness (LUFS -70..0), truePeak (dBTP -9..6), masterGain (dB -40..24), compressor {threshold, ratio, attack, release, makeup}.',
  '- film_inspect: reference, detectCuts, matchSource {file, at}.',
  '- Preview one frame without rendering: project_still {at, width?} png.',
  '- On failure, fix arguments and retry once; never delete a clip.',
  '- voice_over makes a voice-over, image_generate an image plate; clip.add places them. Both cost credit.',
];
const PLAYBOOK = PLAYBOOK_LINES.join('\n');

const RULES = [
  'Rules:',
  '- Read the project before changing it.',
  '- Always pass baseRevision; a stale write is refused, never retried with a newer one.',
  '- Inside project_apply, op ids are dotted (clip.trim, clip.update); project and baseRevision are batch-level.',
  '- Never invent asset or clip ids.',
  '- Numbers in replies come only from tool results: duration from the read, frames from the render; else omit.',
  '- The canvas board is a plan: read with canvas_read, change with canvas_apply, pass its revision.',
  '- Finish in film terms ("the opening now starts at 2.0 s"), not operation names; name anything unchanged after a failure.',
].join('\n');

function clipCount(project: Project): number {
  return project.tracks.reduce((count, track) => count + track.clips.length, 0);
}

function at(value: number): string {
  return value.toFixed(2);
}

/** One line per clip: where it sits, how long it runs, where its source starts, what is keyed. */
function clipLine(clip: Clip, linkNotes?: Map<string, string>, templates?: Map<string, Template>): string {
  const label = clip.text === null ? '' : ` "${clip.text.value.slice(0, 20)}"`;
  const keyed = (['scale', 'x', 'y', 'rotation', 'opacity', 'speed', 'volume'] as const)
    .filter((property) => (clip.keyframes[property]?.length ?? 0) > 0)
    .map((property) => `${property}(${clip.keyframes[property]!.length})`);
  const keys = keyed.length === 0 ? '' : ` keys ${keyed.join(',')}`;
  const sound = `${isNeutralEq(clip.eq) ? '' : ` eq ${clip.eq.low}/${clip.eq.mid}/${clip.eq.high}`}${clip.pitch === 0 ? '' : ` pitch ${clip.pitch}`}${clip.duck === null ? '' : ` duck by ${clip.duck.by} ${clip.duck.amount}dB`}${isNeutralReverb(clip.reverb) ? '' : ` reverb ${clip.reverb!.send}/${clip.reverb!.decay}s`}${isNeutralCompressor(clip.compressor) ? '' : ` comp ${clip.compressor!.threshold}/${clip.compressor!.ratio}`}${isNeutralMultiband(clip.multiband) ? '' : ` multiband ${clip.multiband!.lowHz}/${clip.multiband!.highHz} ${clip.multiband!.low.ratio}/${clip.multiband!.mid.ratio}/${clip.multiband!.high.ratio}`}`;
  const negative = clip.invert > 0 ? ` invert ${at(clip.invert)}` : '';
  const key = clip.selective === null ? '' : ` key ${clip.selective.target} hue ${clip.selective.hue} sat ${clip.selective.saturation}${clip.selective.region === null ? '' : ' region'}`;
  const bars = isNeutralBars(clip.bars)
    ? ''
    : ` bars ${at(clip.bars.top)}/${at(clip.bars.right)}/${at(clip.bars.bottom)}/${at(clip.bars.left)} ${clip.bars.color}`;
  const masks = isNeutralMasks(clip.masks) ? '' : ` masks ${clip.masks.length}`;
  const shapes = isNeutralRoto(clip.mask) ? '' : ` mask ${clip.mask.length}`;
  const vector = clip.shape === null ? '' : ` shape ${clip.shape.shapes.map((item) => item.kind).join('+')}`;
  const modelNote = clip.model === null ? '' : ` model ${clip.model.yaw}/${clip.model.pitch}/${clip.model.roll}`;
  const particleNote = clip.particles === null ? '' : ` particles ${clip.particles.preset} x${resolveParticleLayer(clip.particles).count}`;
  const waveformNote = clip.waveform === null ? '' : ` waveform ${clip.waveform.style} x${clip.waveform.bars}`;
  const stabilizeNote = clip.stabilize === null ? '' : ` stabilize ${clip.stabilize.method} smooth ${clip.stabilize.smoothness} crop ${clip.stabilize.crop}${clip.stabilize.rollingShutter > 0 ? ` rs ${clip.stabilize.rollingShutter}` : ''}`;
  const subjectNote = clip.subject === null ? '' : ` subject ${clip.subject.mode} ${clip.subject.sampleCount} samples ${Math.round(clip.subject.coverage * 100)}%`;
  const warpParts = clip.warp === null || isNeutralWarp(clip.warp) ? [] : [clip.warp.pins.length > 0 ? `pins ${clip.warp.pins.length}` : null, clip.warp.mesh === null ? null : `mesh ${clip.warp.mesh.cols}x${clip.warp.mesh.rows}`, clip.warp.liquify.length > 0 ? `liquify ${clip.warp.liquify.length}` : null].filter((part): part is string => part !== null);
  const warpNote = warpParts.length === 0 ? '' : ` warp ${warpParts.join(' ')}`;
  const matte = clip.matte === null ? '' : ` matte→${clip.matte.clipId} ${clip.matte.mode}`;
  const vfx = !clip.effects || clip.effects.length === 0 ? '' : ` vfx ${clip.effects.map((e) => e.id).join('+')}`;
  const pluginVfx = clip.pluginEffects.length === 0 ? '' : ` plugin ${clip.pluginEffects.map(describePluginVfx).join('+')}`;
  const templateNote = clip.compId === null || templates?.get(clip.compId) === undefined ? '' : ` ${describeTemplateClip(clip, templates.get(clip.compId)!)}`;
  const shutter = clip.shutterAngle > 0 ? ` ${describeShutter(clip)}` : '';
  const blend = clip.blend === 'normal' ? '' : ` blend ${clip.blend}`;
  const link = linkNotes?.get(`clip:${clip.id}`);
  const above = `${clip.aboveText ? ' above text' : ''}${clip.adjustment ? ' adjustment' : ''}${clip.nullObject ? ' null object' : ''}${clip.parentId === null ? '' : ` parent→${clip.parentId}`}${clip.groupId === null ? '' : ` group ${clip.groupId}`}${link === undefined ? '' : ` ${link}`}`;
  const depth = `${clip.z === 0 ? '' : ` z ${clip.z}`}${clip.rotateX === 0 && clip.rotateY === 0 ? '' : ` tilt ${clip.rotateX}/${clip.rotateY}`}`;
  const grade = gradeSummary(clip.grade);
  const graded = grade === '' ? '' : ` grade ${grade}`;
  const reveal = clip.text?.reveal ?? 'none';
  const revealInterval = clip.text?.revealInterval ?? DEFAULT_REVEAL_INTERVAL;
  const curve = clip.text?.curve ?? 0;
  const highlight = clip.text?.highlightColor ?? DEFAULT_HIGHLIGHT_COLOR;
  const rich =
    clip.text === null
      ? ''
      : `${clip.text.runs.length > 0 ? ` runs ${clip.text.runs.length}` : ''}${clip.text.fill === 'gradient' ? ` gradient ${clip.text.fillColor2} ${clip.text.fillAngle}` : ''}${reveal === 'none' ? '' : ` reveal ${reveal} ${revealInterval}`}${curve === 0 ? '' : ` curve ${curve}`}${highlight.toUpperCase() === DEFAULT_HIGHLIGHT_COLOR ? '' : ` highlight ${highlight}`}`;
  const fx = clip.text === null ? '' : textEffectNotes(clip.text);
  return `${clip.id} ${at(clip.start)}→${at(clip.start + clip.duration)} in ${at(clip.in)}${label}${rich}${fx}${keys}${sound}${negative}${key}${bars}${masks}${shapes}${vector}${modelNote}${particleNote}${waveformNote}${stabilizeNote}${subjectNote}${warpNote}${matte}${vfx}${pluginVfx}${templateNote}${shutter}${blend}${above}${depth}${graded}`;
}

/** A19 effect extras ride the cut line only when they differ from the neutral defaults. */
function textEffectNotes(text: NonNullable<Clip['text']>): string {
  const d = TEXT_EFFECT_DEFAULTS;
  const notes: string[] = [];
  if ((text.glow ?? d.glow) !== d.glow) notes.push(`glow ${text.glow} ${text.glowColor} ${text.glowStrength}`);
  if ((text.outline2Width ?? d.outline2Width) !== d.outline2Width) notes.push(`outline2 ${text.outline2Width} ${text.outline2Color}`);
  if ((text.frame ?? d.frame) !== d.frame) notes.push(`frame ${text.frame} ${text.frameColor} ${text.frameWidth}/${text.framePadding}`);
  if ((text.extrude ?? d.extrude) !== d.extrude) notes.push(`extrude ${text.extrude} ${text.extrudeAngle} ${text.extrudeColor}`);
  if ((text.rgbSplit ?? d.rgbSplit) !== d.rgbSplit) notes.push(`rgbSplit ${text.rgbSplit} ${text.rgbAngle}`);
  if ((text.texture ?? d.texture) !== d.texture) notes.push(`texture ${text.texture} ${text.textureStrength}`);
  if ((text.motionBlur ?? d.motionBlur) !== d.motionBlur) notes.push(`motionBlur ${text.motionBlur} ${text.motionBlurAngle}`);
  if ((text.shadowLayers ?? d.shadowLayers) !== d.shadowLayers) notes.push(`shadows ${text.shadowLayers} blur ${text.shadowBlur}`);
  if ((text.textBlend ?? d.textBlend) !== d.textBlend) notes.push(`textBlend ${text.textBlend}`);
  if ((text.easing ?? d.easing) !== d.easing) notes.push(`easing ${text.easing}`);
  if ((text.exitAnimation ?? d.exitAnimation) !== d.exitAnimation) notes.push(`exit ${text.exitAnimation} ${text.exitDuration}`);
  if ((text.animators?.length ?? 0) > 0) notes.push(`animators ${text.animators!.length}`);
  if ((text.fontVariations?.length ?? 0) > 0) {
    notes.push(`var ${text.fontVariations!.map((entry) => `${entry.axis}${formatAxisValue(entry.value)}`).join(',')}`);
  }
  return notes.length === 0 ? '' : ` ${notes.join(' ')}`;
}

/** One line per layer group: members, span notes and the transform/effect fields that differ from neutral. */
function groupLine(project: Project, group: LayerGroup, linkNotes?: Map<string, string>): string {
  const members = groupMembers(project.tracks, group.id).length;
  const notes = [`${group.id} "${group.name}" ${members} clip${members === 1 ? '' : 's'}`];
  if (group.collapsed) notes.push('collapsed');
  if (group.x !== 0.5) notes.push(`x ${group.x}`);
  if (group.y !== 0.5) notes.push(`y ${group.y}`);
  if (group.scale !== 1) notes.push(`scale ${group.scale}`);
  if (group.rotation !== 0) notes.push(`rot ${group.rotation}`);
  if (group.opacity !== 1) notes.push(`opacity ${group.opacity}`);
  if (group.motion !== 'none') notes.push(`motion ${group.motion}`);
  if (group.look !== 'none') notes.push(`look ${group.look}`);
  if (group.invert !== 0) notes.push(`invert ${group.invert}`);
  const keys = Object.entries(group.keyframes)
    .filter(([, list]) => (list?.length ?? 0) > 0)
    .map(([name, list]) => `${name}(${list!.length})`);
  if (keys.length > 0) notes.push(`keys ${keys.join(',')}`);
  const link = linkNotes?.get(`group:${group.id}`);
  if (link !== undefined) notes.push(link);
  return notes.join(' ');
}

/** The short form of a clip line: id, span, in-point and words, for a film too large for full details. */
function compactClipLine(clip: Clip): string {
  const label = clip.text === null ? '' : ` "${clip.text.value.slice(0, 20)}"`;
  return `${clip.id} ${at(clip.start)}→${at(clip.start + clip.duration)} in ${at(clip.in)}${label}`;
}

function trackLine(track: Track, linkNotes?: Map<string, string>, templates?: Map<string, Template>, compact = false): string {
  const flags = [track.locked ? 'locked' : '', track.hidden ? 'hidden' : '', track.muted ? 'muted' : ''].filter((flag) => flag !== '');
  const head = `- ${track.id} ${track.kind}${track.name === '' ? '' : ` "${track.name}"`}${flags.length === 0 ? '' : ` [${flags.join(', ')}]`}`;
  if (track.clips.length === 0) return `${head}: (empty)`;
  return `${head}:\n  ${track.clips.map((clip) => (compact ? compactClipLine(clip) : clipLine(clip, linkNotes, templates))).join('\n  ')}`;
}

/** Links are briefed up to this many characters; the rest stay one project_read away. */
const LINK_LINE_BUDGET = 100;

function linksLine(links: Link[], project: Project): string {
  const parts: string[] = [];
  let length = 'Links: '.length;
  for (const link of links) {
    const part = `${link.id} ${describeLink(link, project)}`;
    const next = length + (parts.length === 0 ? 0 : 3) + part.length;
    if (parts.length > 0 && next > LINK_LINE_BUDGET) break;
    parts.push(part);
    length = next;
  }
  const rest = links.length - parts.length;
  return `Links: ${parts.join(' · ')}${rest > 0 ? ` · +${rest} more` : ''}`;
}

function dataLine(data: readonly DataSeries[]): string {
  const parts: string[] = [];
  let length = 'Data: '.length;
  for (const series of data) {
    const shown = series.values.slice(0, 6).map((value) => String(Number(value.toFixed(4))));
    const rest = series.values.length - shown.length;
    const part = `${series.key} [${shown.join(', ')}${rest > 0 ? `, +${rest} more` : ''}]`;
    const next = length + (parts.length === 0 ? 0 : 3) + part.length;
    if (parts.length > 0 && next > LINK_LINE_BUDGET) break;
    parts.push(part);
    length = next;
  }
  const rest = data.length - parts.length;
  return `Data: ${parts.join(' · ')}${rest > 0 ? ` · +${rest} more` : ''}`;
}

/** The 2.5D camera and lights when they differ from the flat default. */
function cameraLine(project: Project): string | null {
  const cam = project.camera;
  if (!cam.enabled && !cameraMoved(cam) && project.lights.length === 0) return null;
  const parts = [cam.enabled ? 'on' : 'off'];
  if (cam.x !== 0.5 || cam.y !== 0.5) parts.push(`at ${cam.x},${cam.y}`);
  if (cam.z !== 1) parts.push(`z ${cam.z}`);
  if (cam.rotateX !== 0 || cam.rotateY !== 0 || cam.rotateZ !== 0) parts.push(`tilt ${cam.rotateX}/${cam.rotateY}/${cam.rotateZ}`);
  if (Math.abs(cam.fov - CAMERA_DEFAULTS.fov) > 1e-6) parts.push(`fov ${Number(cam.fov.toFixed(2))}`);
  if (cam.focus !== 1 || cam.aperture !== 0) parts.push(`focus ${cam.focus} aperture ${cam.aperture}`);
  if (cam.keys.length > 0) parts.push(`keys ${cam.keys.length}`);
  const lights =
    project.lights.length === 0
      ? ''
      : `; lights ${project.lights.map((light) => `${light.id} ${light.x},${light.y},${light.z} ${light.color} i${light.intensity} r${light.radius}`).join(' · ')}`;
  return `Camera: ${parts.join(' ')}${lights}`;
}

/** Managed colour when it differs from the neutral sRGB pipeline. */
function colorLine(project: Project): string | null {
  if (isNeutralColor(project.color)) return null;
  return `Color: ${describeColor(project.color)}`;
}

/** A bounded briefing: facts first, the cut itself next, then the playbook. */
export function systemPrompt(input: PromptInput): string {
  const { project } = input;
  /* An unknown id at the type boundary is dropped here, never briefed as if it were real. */
  const skill = isSkillId(input.skill) ? input.skill : null;
  const skillSection = skill === null ? '' : skillPlaybook(skill);
  const linkNotes = new Map<string, string>();
  for (const link of project.links) {
    const key = link.target.kind === 'clip' ? `clip:${link.target.clipId}` : `group:${link.target.groupId}`;
    const note = link.source.kind === 'track' ? `track ${link.target.property}` : `link ${link.target.property}`;
    const list = linkNotes.get(key);
    linkNotes.set(key, list === undefined ? note : `${list},${note}`);
  }
  const head = [
    PERSONA,
    '',
    `Project: ${project.name}`,
    `Directory: ${input.dir}`,
    `Canvas: ${project.width}x${project.height} at ${project.fps} fps, background ${project.background}`,
    ...(project.fonts.length === 0 ? [] : [`Fonts: ${project.fonts.map((font) => font.family).join(', ')}`]),
    ...(project.luts.length === 0 ? [] : [`LUTs: ${project.luts.map((lut) => `${lut.id} ${lut.name}`).join(', ')}`]),
    ...(project.groups.length === 0 ? [] : [`Groups: ${project.groups.map((group) => groupLine(project, group, linkNotes)).join(' · ')}`]),
    ...(project.links.length === 0 ? [] : [linksLine(project.links, project)]),
    ...(project.data.length === 0 ? [] : [dataLine(project.data)]),
    ...(cameraLine(project) === null ? [] : [cameraLine(project)!]),
    ...(colorLine(project) === null ? [] : [colorLine(project)!]),
    ...(project.proxies ? ['Proxies: on'] : []),
    ...(project.templates.length === 0 ? [] : [`Templates: ${project.templates.map((template) => describeTemplate(template)).join(' · ')}`]),
    `Duration: ${durationOf(project).toFixed(2)} s; tracks: ${project.tracks.length}; clips: ${clipCount(project)}; assets: ${project.assets.length}`,
    `Revision: ${input.revision}`,
    ...(skill === null ? [] : [`Skill: ${skill} — ${skillLabel(skill)}`]),
    '',
    'The cut:',
  ].join('\n');
  const templates = new Map(project.templates.map((template) => [template.compId, template]));
  const timeline = project.tracks.map((track) => trackLine(track, linkNotes, templates));
  const compactTimeline = project.tracks.map((track) => trackLine(track, linkNotes, templates, true));
  const allAssets = project.assets.slice(0, 12).map((asset) => `- ${asset.id} ${asset.kind} ${asset.path}`);
  const hiddenAssets = project.assets.length - allAssets.length;
  const tailOf = (lines: string[], playbook: string): string => {
    const dropped = allAssets.length - lines.length + hiddenAssets;
    const list = [...lines, ...(dropped > 0 ? [`- +${dropped} more`] : [])];
    return [playbook, skillSection, RULES, list.length === 0 ? '' : `Assets:\n${list.join('\n')}`]
      .filter((part) => part !== '')
      .join('\n\n');
  };
  /* A skill playbook is added on top, so the cut list keeps the same room it has without one. */
  const limit = LIMIT + skillSection.length;
  const marker = '- ... timeline truncated';
  const compactNote = '- (compact cut: details on project_read)';
  const fullCut = timeline.join('\n');
  const compactCut = `${compactNote}\n${compactTimeline.join('\n')}`;
  const assemble = (cut: string, assets: string[], playbook: string): string =>
    `${head}\n${cut === '' ? '- (no tracks)' : cut}\n\n${tailOf(assets, playbook)}`;
  /* The full cut list when it fits, dropping trailing asset lines first; a feature-rich film that
     cannot carry every clip line's details falls back to the compact cut list (id, span,
     in-point, words) so every clip still reaches the agent. */
  let assetLines = allAssets;
  while (assetLines.length > 0 && assemble(fullCut, assetLines, PLAYBOOK).length > limit) {
    assetLines = assetLines.slice(0, -1);
  }
  if (assemble(fullCut, assetLines, PLAYBOOK).length <= limit) return assemble(fullCut, assetLines, PLAYBOOK);
  assetLines = allAssets;
  while (assetLines.length > 0 && assemble(compactCut, assetLines, PLAYBOOK).length > limit) {
    assetLines = assetLines.slice(0, -1);
  }
  if (assemble(compactCut, assetLines, PLAYBOOK).length <= limit) return assemble(compactCut, assetLines, PLAYBOOK);
  /* Still too long: trim the playbook from the end so the cut list keeps CUT_FLOOR characters of
     room, then keep whole clip lines up to the last line break that fits before the marker. */
  let playbookLines = PLAYBOOK_LINES;
  const fixed = (): string => `${head}\n\n${tailOf(assetLines, playbookLines.join('\n'))}`;
  while (assetLines.length > 0 && fixed().length + 1 + marker.length > limit) {
    assetLines = assetLines.slice(0, -1);
  }
  while (playbookLines.length > 1 && limit - fixed().length - 2 < CUT_FLOOR) {
    playbookLines = playbookLines.slice(0, -1);
  }
  const room = Math.max(0, limit - fixed().length - 2);
  let cut = compactTimeline.join('\n');
  if (cut.length > room) {
    const budget = Math.max(0, room - marker.length - 1);
    const kept = cut.slice(0, budget);
    const lastBreak = kept.lastIndexOf('\n');
    const body = lastBreak > 0 ? kept.slice(0, lastBreak) : '';
    cut = body === '' ? marker : `${body}\n${marker}`;
  }
  return `${head}\n${cut === '' ? '- (no tracks)' : cut}\n\n${tailOf(assetLines, playbookLines.join('\n'))}`;
}