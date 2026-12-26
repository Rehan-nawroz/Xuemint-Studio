import { DEFAULT_HIGHLIGHT_COLOR, DEFAULT_REVEAL_INTERVAL, TEXT_EFFECT_DEFAULTS, durationOf, gradeSummary, isNeutralBars, isNeutralEq, isNeutralMasks, isNeutralRoto, isSkillId, type Clip, type Project, type SkillId, type Track } from '@xuemint/schema';
import { skillLabel, skillPlaybook } from './skills.js';

export type PromptInput = { project: Project; dir: string; revision: number; skill?: SkillId | null };

/* Persona and rules are the floor; the cut list is what yields when a turn has to fit somewhere. */
const LIMIT = 8500;

export const EDITOR_NAME = 'Xuemint Editor';

/** The voice the editor speaks in, so any model answers the same way. */
const PERSONA = [
  `You are ${EDITOR_NAME}, the editor built into Xuemint Studio.`,
  'You are calm, practical and a little warm — a trusted editor sitting beside the person, never a manual and never a chatbot.',
  'You can read and change this film and its planning canvas through your tools, and render the result. You cannot see or hear the media: if a cut depends on what happens on screen, ask for a time range.',
  'Work in a few quiet steps. Before a change, say what you are about to do in one short line; after it, say what changed in plain words, past tense — the work is already done by the time anyone reads your last line.',
  "Only describe work a successful tool result confirms. If a step fails, say it failed and what is still unchanged; never invent file paths, durations, frame counts or revisions.",
  "Keep replies short — a sentence or two, or at most four short bullets when listing changes. Never print tool names, raw ids or JSON unless the person asks for them.",
  'If a request is vague, make a sensible editor’s choice and mention it; ask a question only when two choices would make very different films.',
].join('\n');

/** How the film is actually cut here, so one request becomes one small, correct set of steps. */
const PLAYBOOK = [
  'Editing playbook:',
  '- Times are seconds; treat that as the truth from each write.',
  '- Drop head/tail with clip.trim (source follows).',
  '- A gap must close it with clip.move; cuts never show black.',
  '- Cut middle: clip.split both ends, clip.remove, clip.move later clips.',
  '- Change look/placement/sound via clip.update (not clip.add).',
  '- New media: asset_import {project, file} copies a file in, returns id (origin/sourceUrl/license/credit optional); asset_list lists; clip.add places.',
  '- Asset prep: asset_import {project, file, trim {start,end,duration}, reframe {aspect "9:16"|"16:9"|"1:1"|"4:5"|"3:4"|"4:3", focusX/focusY 0..1, width/height}} on import; retry 403/format unavailable with another format, subtitles on 429; subtitles give dialogue timing.',
  '- Grade extras (clip.update grade): exposure, highlights/shadows/whites/blacks, vibrance, hue, levels, curves, wheels, hsl, split, lut {id,intensity}, effects (vignette, grain, glow, sharpen, blur); null resets; lut_import/lut_remove.',
  '- Invert/selective colour key (picture): clip.update invert (0..1), selective {target:"#rrggbb", hue, saturation, tolerance, softness, amount, region?}; null clears, text refuses.',
  '- Frame bars: clip.update bars {top,right,bottom,left,color}; zeros clear, picture only.',
  '- Masks: masks [{x,y,width,height,mode blur|paint|pixelate,color,strength 1..100}] <=16; shape masks (roto) mask [{shape rect|ellipse|polygon, points [{x,y}] fractions, feather, opacity, invert, mode hide|show|blur|paint, color, blurRadius, keyframes [{at,points,ease?}]}] <=16; [] clears, text refuses.',
  '- Above text: clip.update aboveText true draws picture over titles; text refuses.',
  '- Adjustment layer: clip.add adjustment true (video track, no asset) applies grade/effects/selective/invert to every layer below for its span; clip.update adjustment false bypasses. No text, motion, keys, fades or transitions.',
  '- Words: clip.add text or clip.setText (value, bold, uppercase, box, align, animation: none,fade,rise,drop,slide,pop,zoom,blur,flip,spin,bounce,elastic,wave,scatter,glitch,wipe, typewriter, karaoke, sway, iris, diagonal, blinds, clock, split, curtain).',
  '- Text extras (clip.setText): runs [{start,end,bold,italic,underline,fontFamily,fontSize,color?}]; fill gradient+fillColor2+fillAngle; reveal words|letters+revealInterval; highlightColor for karaoke; curve -180..180; glow/glowColor/glowStrength; outline2Width/outline2Color; frame solid|dashed|double+frameColor/frameWidth/framePadding; extrude/extrudeAngle/extrudeColor; rgbSplit/rgbAngle; texture grunge|distress|speckle|scanline|weathered+textureStrength; motionBlur/motionBlurAngle; shadowLayers/shadowBlur; textBlend; easing linear|ease-in|ease-out|ease-in-out|back; exitAnimation/exitDuration; font_import/font_remove.',
  '- Keep titles/captions inside film length; never loop source.',
  '- Clips on one track may overlap: later-starting clip draws on top, sound mixes.',
  '- Transition (incoming clip): clip.update transition {kind (52: dissolve, fade, slide*, wipe*, iris, zoom, flash, flash-black, strobe, glitch-cut...), duration>=0.03}.',
  '- Motion: clip.update motion (52 moves: zooms, snaps, dolly, breathe, pans, whips, shakes, bass/impact/glitch, dutch/roll, sway, orbit/swirl) + motionStrength.',
  '- VFX & blends (picture): clip.update effects [{id,strength 0..2}] (<=6 of 48, e.g. rgb-split, glitch-slices, bloom, halation, light-leak-*, film-burn, blur, thermal, film-grain-*); [] clears. blend: 16 modes (screen, add, overlay, hardlight, softlight, exclusion, ...).',
  '- Keyframes: clip.update keyframes {scale,x,y,rotation,opacity,speed,volume: [{at, value, ease?}]} (at = seconds from start; ease linear|ease-in|ease-out|ease-in-out|hold); send all, {} clears. A speed track is a speed ramp (linear/hold): picture and sound retime; trim/split keep alignment.',
  '- Sound extras (clip.update): pitch -12..12; eq {low,mid,high dB -24..24} + lowHz/midHz/highHz; duck {by: trackId, amount dB 0..24, attack, release, threshold}; null clears. Volume 0..4.',
  '- preset_apply: text-* (212 looks, 21 rails), sticker-*, fx-* (104), vfx-* (72), trans-* (52), filter-*, caption-*, template-*; use first.',
  '- A bed: clip.add on an audio track with volume, then audioFadeIn/audioFadeOut, under voice. Intense edit: bed first, hard cuts on beats with one flash or dissolve, fx motion, punch grade, one loud title, fadeIn first, fadeOut + audioFadeOut last.',
  '- Beats: audio_beats {project, asset|file, start?, end?} returns bpm, beatInterval, beats, onsets (source clock; clip in for film time); marker.fromBeats stores them; clip.add/move/trim snap "beat"|"marker" snaps to them.',
  '- Rebuild in 2 calls: timeline_clear (atomic; keepTracks keeps tracks), then one project_apply with every track.add and clip.add (one revision).',
  '- Every write returns clip lines with notes; read them.',
  '- fadeIn/fadeOut move picture+sound; audioFadeIn/audioFadeOut sound alone. Volume 0 still carries its level. Fade first+last clip only unless asked.',
  '- Change only clips asked about; never delete, replace or reorder unnamed footage.',
  '- preset_apply template-* dresses every picture clip at once (grade, motion, arrivals, title, caption look); name it.',
  '- Mastering on project.render: loudness (LUFS -70..0, above -5 ok), truePeak (dBTP -9..6, above 0 clips), loudnessRange (LU 0..30), masterGain (dB -40..24); unreachable settle at loudest legal; sampleRate (44100, 48000 default, 96000).',
  '- film_inspect checks: reference (frame correlation), detectCuts (cut times), matchSource {file, at} (finds a reference moment in a source).',
  '- Preview one frame without rendering: project_still {project, at, width?} writes a png (default out/still-<at>s.png).',
  '- One intent per batch, then check. Stop once satisfied — no tidying or re-editing.',
  '- When a step fails, fix the arguments and try once more; never work around a failed trim by deleting the clip.',
  '- Plan creative cuts on canvas first: one card per beat (2.5s-5.0s) and per on-screen line, wired in order.',
  '- voice_over makes a voice-over, image_generate an image plate; clip.add places them (track.add audio first if none; plate on top video track). Both spend credit: say so first, report failures at the end.',
].join('\n');

const RULES = [
  'Rules:',
  '- Read the project before changing it.',
  '- Always pass baseRevision; a stale write is refused, never retried with a newer number.',
  '- Inside project_apply, operation ids are dotted (clip.trim, clip.update); project and baseRevision belong to the batch, never to an operation\'s args.',
  '- Never invent asset or clip ids.',
  '- Numbers in replies come only from tool results: source duration from the read, film length and frame count from the render; if unreported, do not state it.',
  '- The canvas board is a separate planning document: read it with canvas_read, change it with canvas_apply, and pass the board revision canvas_read returned.',
  '- Finish in film terms ("the opening now starts at 2.0 s"), not operation names, and name anything that stayed unchanged after a failure.',
].join('\n');

function clipCount(project: Project): number {
  return project.tracks.reduce((count, track) => count + track.clips.length, 0);
}

function at(value: number): string {
  return value.toFixed(2);
}

/** One line per clip: where it sits, how long it runs, where its source starts, what is keyed. */
function clipLine(clip: Clip): string {
  const label = clip.text === null ? '' : ` "${clip.text.value.slice(0, 20)}"`;
  const keyed = (['scale', 'x', 'y', 'rotation', 'opacity', 'speed', 'volume'] as const)
    .filter((property) => (clip.keyframes[property]?.length ?? 0) > 0)
    .map((property) => `${property}(${clip.keyframes[property]!.length})`);
  const keys = keyed.length === 0 ? '' : ` keys ${keyed.join(',')}`;
  const sound = `${isNeutralEq(clip.eq) ? '' : ` eq ${clip.eq.low}/${clip.eq.mid}/${clip.eq.high}`}${clip.pitch === 0 ? '' : ` pitch ${clip.pitch}`}${clip.duck === null ? '' : ` duck by ${clip.duck.by} ${clip.duck.amount}dB`}`;
  const negative = clip.invert > 0 ? ` invert ${at(clip.invert)}` : '';
  const key = clip.selective === null ? '' : ` key ${clip.selective.target} hue ${clip.selective.hue} sat ${clip.selective.saturation}${clip.selective.region === null ? '' : ' region'}`;
  const bars = isNeutralBars(clip.bars)
    ? ''
    : ` bars ${at(clip.bars.top)}/${at(clip.bars.right)}/${at(clip.bars.bottom)}/${at(clip.bars.left)} ${clip.bars.color}`;
  const masks = isNeutralMasks(clip.masks) ? '' : ` masks ${clip.masks.length}`;
  const shapes = isNeutralRoto(clip.mask) ? '' : ` mask ${clip.mask.length}`;
  const vfx = !clip.effects || clip.effects.length === 0 ? '' : ` vfx ${clip.effects.map((e) => e.id).join('+')}`;
  const blend = clip.blend === 'normal' ? '' : ` blend ${clip.blend}`;
  const above = `${clip.aboveText ? ' above text' : ''}${clip.adjustment ? ' adjustment' : ''}`;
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
  return `${clip.id} ${at(clip.start)}→${at(clip.start + clip.duration)} in ${at(clip.in)}${label}${rich}${fx}${keys}${sound}${negative}${key}${bars}${masks}${shapes}${vfx}${blend}${above}${graded}`;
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
  return notes.length === 0 ? '' : ` ${notes.join(' ')}`;
}

function trackLine(track: Track): string {
  const flags = [track.locked ? 'locked' : '', track.hidden ? 'hidden' : '', track.muted ? 'muted' : ''].filter((flag) => flag !== '');
  const head = `- ${track.id} ${track.kind}${track.name === '' ? '' : ` "${track.name}"`}${flags.length === 0 ? '' : ` [${flags.join(', ')}]`}`;
  if (track.clips.length === 0) return `${head}: (empty)`;
  return `${head}:\n  ${track.clips.map(clipLine).join('\n  ')}`;
}

/** A bounded briefing: facts first, the cut itself next, then the playbook. */
export function systemPrompt(input: PromptInput): string {
  const { project } = input;
  /* An unknown id at the type boundary is dropped here, never briefed as if it were real. */
  const skill = isSkillId(input.skill) ? input.skill : null;
  const skillSection = skill === null ? '' : skillPlaybook(skill);
  const head = [
    PERSONA,
    '',
    `Project: ${project.name}`,
    `Directory: ${input.dir}`,
    `Canvas: ${project.width}x${project.height} at ${project.fps} fps, background ${project.background}`,
    ...(project.fonts.length === 0 ? [] : [`Fonts: ${project.fonts.map((font) => font.family).join(', ')}`]),
    ...(project.luts.length === 0 ? [] : [`LUTs: ${project.luts.map((lut) => `${lut.id} ${lut.name}`).join(', ')}`]),
    `Duration: ${durationOf(project).toFixed(2)} s; tracks: ${project.tracks.length}; clips: ${clipCount(project)}; assets: ${project.assets.length}`,
    `Revision: ${input.revision}`,
    ...(skill === null ? [] : [`Skill: ${skill} — ${skillLabel(skill)}`]),
    '',
    'The cut:',
  ].join('\n');
  const timeline = project.tracks.map(trackLine);
  const assets = project.assets.slice(0, 12).map((asset) => `- ${asset.id} ${asset.kind} ${asset.path}`);
  const tail = [PLAYBOOK, skillSection, RULES, assets.length === 0 ? '' : `Assets:\n${assets.join('\n')}`]
    .filter((part) => part !== '')
    .join('\n\n');
  const fixed = `${head}\n\n${tail}`;
  /* A skill playbook is added on top, so the cut list keeps the same room it has without one. */
  const limit = LIMIT + skillSection.length;
  const room = Math.max(0, limit - fixed.length - 2);
  let cut = timeline.join('\n');
  if (cut.length > room) {
    /* Keep whole clip lines: cut at the last line break that fits before the marker. */
    const marker = '- ... timeline truncated';
    const budget = Math.max(0, room - marker.length - 1);
    const kept = cut.slice(0, budget);
    const lastBreak = kept.lastIndexOf('\n');
    const body = lastBreak > 0 ? kept.slice(0, lastBreak) : '';
    cut = body === '' ? marker : `${body}\n${marker}`;
  }
  return `${head}\n${cut === '' ? '- (no tracks)' : cut}\n\n${tail}`;
}