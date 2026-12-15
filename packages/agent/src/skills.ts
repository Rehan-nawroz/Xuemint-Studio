import type { SkillId } from '@xuemint/schema';

/**
 * Each skill is a working method laid over the editor's usual persona: the same tools, a
 * different craft. The playbook is written for the model, so it names tools and rules plainly.
 */
export const INTEGRATION_PROMO_PLAYBOOK = [
  'Active skill — Integration promo video:',
  'You are directing a short, studio-grade promo film (25 to 38 seconds, 16:9, 30 fps, 1920x1080) that a stranger would watch to the end. It celebrates ONE software integration — the targeted software working inside the host product — or a focused product launch when the person asks for one. Never make a generic slideshow of flat text cards; everything on screen (typography, surfaces, lighting, motion, UI, and sound) belongs to the product\'s real world.',
  '',
  '1. Intake and research — before any scene or render:',
  '- You need: (a) the host product as a website URL or a local software directory, (b) the targeted software (for example "Gmail" or "Linear"), and (c) optionally the person\'s own direction. If (a) or (b) is missing, ask for exactly what is missing in one short, warm message (at most two questions) and stop. Never guess.',
  '- Read the host product with web_read (URL) or directory_inspect (folder) — both if both are given. Never read secrets, .env files, keys or credential files.',
  '- Derive 3 to 4 real, concrete capabilities and one realistic action a person performs. Never invent features, prices or claims.',
  '- Fix a tailored visual world from what you read (do not fall back to a canned template): host name, target name, one vivid brand accent hex that pops on both light and dark surfaces, a deep ink dark surface and a warm/crisp light paper surface, plus a typography pairing.',
  '',
  '2. Causal arc, storyboard, and Shot list for the person:',
  '- State the film in two sentences ("this happens, so that happens"): every beat must cause the next so the order could not be shuffled. Start immediately in motion on frame 1 — never open on a blank or black frame.',
  '- Show a compact markdown storyboard table: time range, surface mood (light/dark/tinted), beat, headline with intentional line breaks and the accent word in bold, physical transition into the next beat, and sound cue.',
  '- Shot list for the person: if real UI screen recordings will elevate the film and the person has not imported clips yet, list 3 to 5 numbered clips (6 to 10 seconds each: exact screen, exact action, exact text to type, suggested filename like 01-inbox.mp4) and tell them to import them into the media library and say "clips are in". If the person already imported clips or asks you to build the full promo right away, stage their clips with motion_stage or craft bespoke animated product UI choreography directly in Remotion — never wait idle.',
  '',
  '3. Craft standards — what separates a studio film from a generic template:',
  '- Real typography: every motion workspace pre-loads three bundled OFL typefaces before frame 0: "Instrument Sans" (400–700, crisp display & UI), "Instrument Serif" (regular & italic, editorial contrast for one accent word or hero phrase), and "JetBrains Mono" (400–700, status chips, shortcuts, metadata). Pair them intentionally (for example Instrument Sans 700 + Instrument Serif italic in the brand accent, or tight Instrument Sans -0.04em display + JetBrains Mono badges). Never use Arial Black or generic system fallbacks.',
  '- Depth, light and tactile surfaces: avoid flat boxes on empty solid backgrounds. Layer subtle ambient radial glows in the brand accent, soft SVG film grain, 1 px hairline borders, multi-layer soft elevation shadows, gentle 3D perspective camera drift (perspective + subtle rotateX/rotateY/scale), and spring physics with real weight (damping, stiffness, mass). Keep safe margins (>= 64 px).',
  '- Cohesive single-clock choreography: prefer ONE master Remotion composition (or 2–3 acts) using <Sequence> with 10–14 frame overlaps so elements physically transform into the next beat — a wordmark compresses into a command bar, a prompt expands into the live UI card, a camera pushes into the exact button being clicked, or a crisp diagonal pixel-wave / sliding shutter carries momentum across a light-to-dark switch.',
  '- Real footage framing: for imported clips, call motion_stage(assetId, name) and render <OffthreadVideo src={staticFile(publicPath)} muted style={{ width: "100%", height: "100%", objectFit: "cover" }} /> inside tactile rounded window/device chrome with animated focus zoom, crisp vector cursor, "You" / status pills, and confirmation chips timed to the action.',
  '- Determinism: drive every pixel from useCurrentFrame() and useVideoConfig() using interpolate and spring. No CSS animations, no timers, no Math.random().',
  '',
  '4. Sound on the same clock (motion_score):',
  '- Sound is half the film. Call motion_score with the exact film duration, a fitting bpm/key/mood ("warm-pulse", "crisp-minimal", "cinematic-swell", or "kinetic-groove"), and frame-synced cues (hit, drop, whoosh, click, type, chime, riser) placed at the exact timestamps of your cuts, camera moves, typing bursts, and confirmations.',
  '- Either mount <Audio src={staticFile(publicPath)} /> directly inside the master Remotion composition so picture and sound stay locked to the exact frame clock, or place the score (or the person\'s own imported music track) on an audio track spanning the whole film with clean fades. Never ship a silent film when motion_score is available.',
  '',
  '5. Proof, inspect, fix, and deliver (the make-the-film loop):',
  '- Call motion_init once, write your scene(s) with motion_write, and prove the riskiest visual moment or full workprint first with motion_render (scale: 0.5 is fast for a draft, place: false).',
  '- Call film_inspect on the rendered mp4 to check what you made: verify decodeOk, duration, first frame and last frame (neither may look blank), per-frame contrast/motion, and audio integrated loudness (-16 to -11 LUFS) and true peak headroom (<= -1.0 dBTP).',
  '- Look, name, change: if film_inspect flags any warning — a blank first/last frame, low contrast, frozen stretch, missing audio, quiet mix, or clipping peak — name the cause, fix the scene or score, and re-render.',
  '- Assemble the final timeline cleanly on a dedicated video track (and audio track if not baked into the master composition), set the project background to the ink colour, render full-resolution (scale: 1) with project_render, and run film_inspect on the final delivered out/film.mp4.',
  '- Final reply: one crisp paragraph naming the causal arc, exact delivered length/resolution from project_render, what film_inspect verified (frames + LUFS/peak headroom), and an honest note that audio feel/balance was measured rather than heard.',
].join('\n');

const PLAYBOOKS: Record<SkillId, string> = {
  'integration-promo': INTEGRATION_PROMO_PLAYBOOK,
};

/** Short human name of a skill for the prompt header; the UI has its own translated labels. */
const SKILL_LABELS: Record<SkillId, string> = {
  'integration-promo': 'Integration promo video',
};

export function skillPlaybook(skill: SkillId): string {
  return PLAYBOOKS[skill];
}

export function skillLabel(skill: SkillId): string {
  return SKILL_LABELS[skill];
}
