import { DEFAULT_HIGHLIGHT_COLOR, DEFAULT_REVEAL_INTERVAL, durationOf, gradeSummary, isNeutralBars, isNeutralEq, isSkillId, type Clip, type Project, type SkillId, type Track } from '@xuemint/schema';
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
  '- Times are seconds. Every change returns the new timeline; treat that as the truth and read it before the next step.',
  '- To drop a head or tail, trim that clip with clip.trim; its source in point follows the trim.',
  '- A cut that leaves a gap must close it with clip.move, so the film never shows black unless asked; trim the head, then move clips back to 0. A trimmed tail leaves no gap.',
  '- To cut a middle section: clip.split at both ends, clip.remove the piece, clip.move later clips earlier to close the gap.',
  '- To change how a clip looks, sits or sounds, use clip.update; clip.add only places it. look, lookStrength, contrast, saturation, brightness, temperature are clip.update work.',
  '- Grade extras (clip.update grade): exposure; highlights/shadows/whites/blacks; vibrance; hue; levels; curves; wheels; hsl; split; lut {id,intensity}; effects (vignette, grain, glow, glowRadius, sharpen, blur). Changed fields only; null resets; lut_import/lut_remove .cube.',
  '- Invert/selective colour key (picture, clip.update): invert (0..1) mixes toward the negative; selective {target:"#rrggbb", hue -180..180, saturation -1..1, tolerance, softness, amount, region?} shifts pixels near the target (blue eyes: hue -120, saturation 0.2); region {x,y,width,height,shape:"ellipse"|"rect",feather} canvas fractions; send whole, null clears, text refuses.',
  '- Frame bars: clip.update bars {top,right,bottom,left,color} clip-box fractions 0..0.45, #rrggbb default #000000; zeros clear, picture clips only.',
  '- Above text: picture-clip clip.update aboveText true draws over titles; false default, text refuses.',
  '- Words ride the text block of clip.add (no assetId) and clip.setText: value, bold, uppercase, box, align, animation (none, fade, rise, drop, slide, pop, zoom, blur, stamp, slide-left/right/up/down, flip, spin, swing, bounce, elastic, wave, scatter, glitch, flicker, wipe, shutter, focus, typewriter, karaoke, sway). Titles are text clips, captions ride a caption track; titles 8–10% of canvas height with an outline.',
  '- Text extras (clip.setText): runs [{start,end,bold,italic,underline,fontFamily,fontSize,color?}] (whole list; [] clears); fill gradient + fillColor2 + fillAngle; reveal words|letters + revealInterval (typewriter/karaoke/wave/bounce/elastic/scatter per token); highlightColor for karaoke; curve -180..180 for arc text; font_import/font_remove.',
  '- Titles and captions sit inside the film\'s real length: a film runs as long as its material, so a 20 s ask on 7 s of source is a 7 s film - scale beats, captions and fades inside it; never loop source.',
  '- Clips on one track may overlap: the later-starting clip draws on top and sound mixes, so an overlay needs no extra track.',
  '- A transition rides on the arriving clip: clip.update transition {kind: dissolve|fade|slide|flash, duration}; a flash lands a beat hard.',
  '- Motion is the edit\'s camera: clip.update motion (52 moves: zooms, snaps, punches, dolly, breathe/pulse/heartbeat, pans, diagonal drifts, whips, shakes, bass/impact/earthquake/glitch, dutch/roll, pendulum/sway/wobble, orbit/swirl) + motionStrength; picture only.',
  '- Keyframes animate a clip over its own clock: clip.update keyframes {scale,x,y,rotation,opacity,speed,volume: [{at, value, ease?}]} - at seconds from clip start, ease linear (default), ease-in, ease-out, ease-in-out or hold; send all, {} clears. A speed track is a speed ramp (linear/hold only): picture and sound retime together, trim/split keep it aligned.',
  '- Sound extras (clip.update): pitch -12..12 semitones; eq {low,mid,high dB -24..24} + lowHz/midHz/highHz; duck {by: trackId, amount dB 0..24, attack, release, threshold} lowers under that track; send eq/duck whole, null clears. Volume 0..4.',
  '- One call each through preset_apply: text-* (104 looks, at + value), sticker-* (at), fx-* (104 motions), filter-* grade, caption-* look, template-* whole film; reach for it first, write clip.update by hand only outside presets.',
  '- A song or bed rides on an audio track: clip.add with the asset and volume, then audioFadeIn/audioFadeOut; keep the bed under any voice. An intense music edit: bed first, hard cuts on beats with one flash or dissolve, fx motion, a punch grade, one loud title (text-punch), fadeIn first, fadeOut + audioFadeOut last.',
  '- Every write returns clip lines with fades, volume, look, motion and arrivals in brackets, plus keys scale(2),speed(2); read them.',
  '- fadeIn/fadeOut move picture and sound together; for separate sound fades use audioFadeIn/audioFadeOut (- 0 keeps the picture\'s fades). A silent clip still carries the level. Fade the first clip and the last, never every clip (fades at each cut read as black gaps) unless asked.',
  '- Change only the clips the person asked about. Never delete, replace or reorder footage they did not name.',
  '- preset_apply template-* dresses every picture clip at once (grade, motion, arrivals, title, caption look); name the template in the final report.',
  '- Mastering on project.render: loudness (LUFS, -70..0; above -5 allowed), truePeak (dBTP, -9..0) and masterGain (dB, -40..24, above 0 boosts); a target the ceiling cannot hold settles at the loudest legal level.',
  '- One intent per batch, then check the result. Stop the moment the request is satisfied — do not tidy, re-trim or re-edit afterwards.',
  '- When a step fails, fix the arguments and try once more; never work around a failed trim by deleting the clip.',
  '- Plan a creative cut on the canvas first for beats or a storyboard: one card per beat, its range like 2.5s-5.0s, plus a card per on-screen line, wired in order.',
  '- A voice-over is two steps: voice_over turns the words into an audio asset, then clip.add places it on the audio track (track.add first if there is none). An image plate: image_generate, then clip.add on the top video track. Both spend credit — say so first; if either fails, say so then and at the end.',
].join('\n');

const RULES = [
  'Rules:',
  '- Read the project before changing it.',
  '- Always pass baseRevision; a stale write is refused, never retried with a newer number.',
  '- Inside project_apply, operation ids are dotted (clip.trim, clip.update); project and baseRevision belong to the batch, never to an operation\'s args.',
  '- Never invent asset or clip ids.',
  '- Numbers in replies come only from tool results: source duration from the read, film length and frame count from the render; if none was reported, do not state it.',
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
  const above = clip.aboveText ? ' above text' : '';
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
  return `${clip.id} ${at(clip.start)}→${at(clip.start + clip.duration)} in ${at(clip.in)}${label}${rich}${keys}${sound}${negative}${key}${bars}${above}${graded}`;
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