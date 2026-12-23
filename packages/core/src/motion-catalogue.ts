import type { Motion } from '@xuemint/schema';

export type EffectCategory =
  | 'motion'
  | 'cinematic'
  | 'zoom'
  | 'pan'
  | 'whip'
  | 'shake'
  | 'beat'
  | 'tilt'
  | 'drift'
  | 'social';

export type EffectPreset = {
  id: string;
  name: string;
  category: EffectCategory;
  motion: Motion;
  motionStrength: number;
  tags: readonly string[];
};

export const EFFECT_CATEGORY_ORDER: readonly EffectCategory[] = [
  'motion',
  'cinematic',
  'zoom',
  'pan',
  'whip',
  'shake',
  'beat',
  'tilt',
  'drift',
  'social',
];

/**
 * 104 camera-motion presets across 10 categories, backed by the 52 closed-form
 * primitives in `@xuemint/schema`. All 9 legacy `fx-*` IDs keep their exact IDs.
 */
export const EFFECT_PRESETS: EffectPreset[] = [
  // ---- motion (10) — essentials & legacy core ----
  { id: 'fx-slow-zoom', name: 'Slow Zoom', category: 'motion', motion: 'zoom-in', motionStrength: 0.35, tags: ['subtle', 'classic', 'doc', 'vlog'] },
  { id: 'fx-push-in', name: 'Push In', category: 'motion', motion: 'zoom-in', motionStrength: 0.8, tags: ['focus', 'reveal', 'classic'] },
  { id: 'fx-pull-back', name: 'Pull Back', category: 'motion', motion: 'zoom-out', motionStrength: 0.6, tags: ['outro', 'reveal', 'classic'] },
  { id: 'fx-pulse', name: 'Pulse', category: 'motion', motion: 'pulse', motionStrength: 1.0, tags: ['beat', 'energy', 'music'] },
  { id: 'fx-handheld', name: 'Handheld', category: 'motion', motion: 'handheld', motionStrength: 0.65, tags: ['organic', 'vlog', 'realistic'] },
  { id: 'fx-smooth-push', name: 'Smooth Push', category: 'motion', motion: 'zoom-in-ease', motionStrength: 0.7, tags: ['ease', 'clean', 'modern'] },
  { id: 'fx-smooth-pull', name: 'Smooth Pull', category: 'motion', motion: 'zoom-out-ease', motionStrength: 0.7, tags: ['ease', 'clean', 'outro'] },
  { id: 'fx-gentle-breathe', name: 'Gentle Breathe', category: 'motion', motion: 'breathe', motionStrength: 0.8, tags: ['ambient', 'calm', 'loop'] },
  { id: 'fx-soft-shake', name: 'Soft Shake', category: 'motion', motion: 'shake', motionStrength: 0.45, tags: ['subtle', 'live', 'classic'] },
  { id: 'fx-gentle-sway', name: 'Gentle Sway', category: 'motion', motion: 'sway', motionStrength: 0.6, tags: ['dreamy', 'soft', 'aesthetic'] },

  // ---- cinematic (12) — filmic glides, dollies & documentary camera ----
  { id: 'fx-ken-burns-in', name: 'Ken Burns In', category: 'cinematic', motion: 'zoom-in-ease', motionStrength: 0.55, tags: ['photo', 'doc', 'story', 'film'] },
  { id: 'fx-ken-burns-out', name: 'Ken Burns Out', category: 'cinematic', motion: 'zoom-out-ease', motionStrength: 0.55, tags: ['photo', 'doc', 'story', 'film'] },
  { id: 'fx-dolly-creep', name: 'Dolly Creep', category: 'cinematic', motion: 'dolly-zoom-in', motionStrength: 0.65, tags: ['tension', 'film', 'suspense'] },
  { id: 'fx-vertigo-in', name: 'Vertigo In', category: 'cinematic', motion: 'dolly-zoom-in', motionStrength: 1.45, tags: ['dramatic', 'movie', 'horror'] },
  { id: 'fx-vertigo-out', name: 'Vertigo Out', category: 'cinematic', motion: 'dolly-zoom-out', motionStrength: 1.35, tags: ['dramatic', 'movie', 'reveal'] },
  { id: 'fx-epic-pull', name: 'Epic Pull', category: 'cinematic', motion: 'zoom-out-ease', motionStrength: 1.3, tags: ['trailer', 'wide', 'ending'] },
  { id: 'fx-slow-orbit-l', name: 'Slow Orbit Left', category: 'cinematic', motion: 'orbit-left', motionStrength: 0.6, tags: ['gimbal', 'smooth', 'drone'] },
  { id: 'fx-slow-orbit-r', name: 'Slow Orbit Right', category: 'cinematic', motion: 'orbit-right', motionStrength: 0.6, tags: ['gimbal', 'smooth', 'drone'] },
  { id: 'fx-doc-handheld', name: 'Doc Handheld', category: 'cinematic', motion: 'handheld', motionStrength: 0.9, tags: ['documentary', 'cinema', 'raw'] },
  { id: 'fx-cinema-dutch-l', name: 'Dutch Lean Left', category: 'cinematic', motion: 'dutch-left', motionStrength: 0.85, tags: ['mood', 'thriller', 'angle'] },
  { id: 'fx-cinema-dutch-r', name: 'Dutch Lean Right', category: 'cinematic', motion: 'dutch-right', motionStrength: 0.85, tags: ['mood', 'thriller', 'angle'] },
  { id: 'fx-dream-breathe', name: 'Dream Breathe', category: 'cinematic', motion: 'breathe', motionStrength: 1.2, tags: ['ambient', 'calm', 'aesthetic'] },

  // ---- zoom (12) — snaps, punches, crashes & bounce zooms ----
  { id: 'fx-snap-in', name: 'Snap Zoom In', category: 'zoom', motion: 'snap-zoom-in', motionStrength: 1.0, tags: ['fast', 'tiktok', 'reels', 'pop'] },
  { id: 'fx-snap-out', name: 'Snap Zoom Out', category: 'zoom', motion: 'snap-zoom-out', motionStrength: 1.0, tags: ['fast', 'tiktok', 'reels', 'drop'] },
  { id: 'fx-snap-in-hard', name: 'Hard Snap In', category: 'zoom', motion: 'snap-zoom-in', motionStrength: 1.7, tags: ['viral', 'meme', 'bold'] },
  { id: 'fx-punch-in', name: 'Punch In', category: 'zoom', motion: 'punch-in', motionStrength: 1.0, tags: ['hit', 'edit', 'youtube'] },
  { id: 'fx-punch-out', name: 'Punch Out', category: 'zoom', motion: 'punch-out', motionStrength: 1.0, tags: ['hit', 'edit', 'reveal'] },
  { id: 'fx-crash-zoom', name: 'Crash Zoom', category: 'zoom', motion: 'crash-zoom', motionStrength: 1.1, tags: ['action', 'dramatic', 'fast'] },
  { id: 'fx-crash-hyper', name: 'Hyper Crash', category: 'zoom', motion: 'crash-zoom', motionStrength: 1.8, tags: ['action', 'phonk', 'intense'] },
  { id: 'fx-zoom-bounce', name: 'Zoom Bounce', category: 'zoom', motion: 'zoom-bounce', motionStrength: 1.0, tags: ['elastic', 'playful', 'pop'] },
  { id: 'fx-bounce-soft', name: 'Soft Bounce In', category: 'zoom', motion: 'zoom-bounce', motionStrength: 0.55, tags: ['gentle', 'pop', 'vlog'] },
  { id: 'fx-macro-creep', name: 'Macro Creep', category: 'zoom', motion: 'zoom-in', motionStrength: 1.4, tags: ['closeup', 'product', 'detail'] },
  { id: 'fx-wide-retreat', name: 'Wide Retreat', category: 'zoom', motion: 'zoom-out', motionStrength: 1.35, tags: ['outro', 'scale', 'wide'] },
  { id: 'fx-double-punch', name: 'Heavy Punch In', category: 'zoom', motion: 'punch-in', motionStrength: 1.6, tags: ['emphasis', 'reaction', 'bold'] },

  // ---- pan (10) — linear & eased directional slides ----
  { id: 'fx-pan-left-smooth', name: 'Smooth Pan Left', category: 'pan', motion: 'pan-left-ease', motionStrength: 0.9, tags: ['slide', 'ease', 'clean'] },
  { id: 'fx-pan-right-smooth', name: 'Smooth Pan Right', category: 'pan', motion: 'pan-right-ease', motionStrength: 0.9, tags: ['slide', 'ease', 'clean'] },
  { id: 'fx-pan-up-smooth', name: 'Smooth Tilt Up', category: 'pan', motion: 'pan-up-ease', motionStrength: 0.9, tags: ['reveal', 'crane', 'ease'] },
  { id: 'fx-pan-down-smooth', name: 'Smooth Tilt Down', category: 'pan', motion: 'pan-down-ease', motionStrength: 0.9, tags: ['drop', 'crane', 'ease'] },
  { id: 'fx-track-left', name: 'Track Left', category: 'pan', motion: 'pan-left', motionStrength: 1.1, tags: ['slider', 'lateral', 'linear'] },
  { id: 'fx-track-right', name: 'Track Right', category: 'pan', motion: 'pan-right', motionStrength: 1.1, tags: ['slider', 'lateral', 'linear'] },
  { id: 'fx-crane-up', name: 'Crane Rise', category: 'pan', motion: 'pan-up', motionStrength: 1.25, tags: ['drone', 'vertical', 'reveal'] },
  { id: 'fx-crane-down', name: 'Crane Descend', category: 'pan', motion: 'pan-down', motionStrength: 1.25, tags: ['drone', 'vertical', 'intro'] },
  { id: 'fx-pan-sweep-l', name: 'Wide Sweep Left', category: 'pan', motion: 'pan-left-ease', motionStrength: 1.5, tags: ['panorama', 'landscape', 'wide'] },
  { id: 'fx-pan-sweep-r', name: 'Wide Sweep Right', category: 'pan', motion: 'pan-right-ease', motionStrength: 1.5, tags: ['panorama', 'landscape', 'wide'] },

  // ---- whip (8) — high-velocity whip transitions ----
  { id: 'fx-whip-left', name: 'Whip Pan Left', category: 'whip', motion: 'whip-left', motionStrength: 1.0, tags: ['fast', 'transition', 'reels'] },
  { id: 'fx-whip-right', name: 'Whip Pan Right', category: 'whip', motion: 'whip-right', motionStrength: 1.0, tags: ['fast', 'transition', 'reels'] },
  { id: 'fx-whip-up', name: 'Whip Tilt Up', category: 'whip', motion: 'whip-up', motionStrength: 1.0, tags: ['fast', 'transition', 'energy'] },
  { id: 'fx-whip-down', name: 'Whip Tilt Down', category: 'whip', motion: 'whip-down', motionStrength: 1.0, tags: ['fast', 'transition', 'energy'] },
  { id: 'fx-whip-left-hard', name: 'Hard Whip Left', category: 'whip', motion: 'whip-left', motionStrength: 1.65, tags: ['snap', 'action', 'cut'] },
  { id: 'fx-whip-right-hard', name: 'Hard Whip Right', category: 'whip', motion: 'whip-right', motionStrength: 1.65, tags: ['snap', 'action', 'cut'] },
  { id: 'fx-whip-up-soft', name: 'Soft Whip Up', category: 'whip', motion: 'whip-up', motionStrength: 0.6, tags: ['smooth', 'reveal', 'cut'] },
  { id: 'fx-whip-down-soft', name: 'Soft Whip Down', category: 'whip', motion: 'whip-down', motionStrength: 0.6, tags: ['smooth', 'reveal', 'cut'] },

  // ---- shake (12) — handheld, bumps, earthquakes & glitch shakes ----
  { id: 'fx-handheld-heavy', name: 'Heavy Handheld', category: 'shake', motion: 'handheld-heavy', motionStrength: 1.0, tags: ['raw', 'action', 'chase'] },
  { id: 'fx-handheld-chaos', name: 'Chaos Handheld', category: 'shake', motion: 'handheld-heavy', motionStrength: 1.65, tags: ['intense', 'action', 'found-footage'] },
  { id: 'fx-camera-bump', name: 'Camera Bump', category: 'shake', motion: 'camera-bump', motionStrength: 1.0, tags: ['impact', 'entry', 'cut'] },
  { id: 'fx-bump-subtle', name: 'Subtle Bump', category: 'shake', motion: 'camera-bump', motionStrength: 0.55, tags: ['micro', 'cut', 'vlog'] },
  { id: 'fx-earthquake', name: 'Earthquake', category: 'shake', motion: 'earthquake', motionStrength: 1.0, tags: ['rumble', 'heavy', 'trailer'] },
  { id: 'fx-aftershock', name: 'Aftershock', category: 'shake', motion: 'earthquake', motionStrength: 1.65, tags: ['rumble', 'destruction', 'intense'] },
  { id: 'fx-jitter', name: 'Nervous Jitter', category: 'shake', motion: 'jitter', motionStrength: 0.9, tags: ['horror', 'anxiety', 'twitch'] },
  { id: 'fx-jitter-micro', name: 'Micro Jitter', category: 'shake', motion: 'jitter', motionStrength: 0.45, tags: ['subtle', 'electric', 'tense'] },
  { id: 'fx-shiver', name: 'Cold Shiver', category: 'shake', motion: 'shiver', motionStrength: 1.0, tags: ['horror', 'fast', 'vibrate'] },
  { id: 'fx-glitch-shake', name: 'Glitch Shake', category: 'shake', motion: 'glitch-shake', motionStrength: 1.0, tags: ['cyber', 'rgb', 'gaming'] },
  { id: 'fx-glitch-heavy', name: 'Heavy Glitch', category: 'shake', motion: 'glitch-shake', motionStrength: 1.7, tags: ['phonk', 'gaming', 'hard'] },
  { id: 'fx-raw-shake', name: 'Action Shake', category: 'shake', motion: 'shake', motionStrength: 1.25, tags: ['energy', 'action', 'classic'] },

  // ---- beat (10) — music-sync hits, slams & pulses ----
  { id: 'fx-bass-hit', name: 'Bass Hit', category: 'beat', motion: 'bass-hit', motionStrength: 1.0, tags: ['music', 'phonk', 'drop', 'edit'] },
  { id: 'fx-bass-slam', name: 'Bass Slam', category: 'beat', motion: 'bass-hit', motionStrength: 1.65, tags: ['music', 'phonk', 'hard', 'drop'] },
  { id: 'fx-impact-slam', name: 'Impact Slam', category: 'beat', motion: 'impact-slam', motionStrength: 1.0, tags: ['trailer', 'hit', 'boom'] },
  { id: 'fx-impact-titan', name: 'Titan Impact', category: 'beat', motion: 'impact-slam', motionStrength: 1.65, tags: ['trailer', 'epic', 'boom'] },
  { id: 'fx-pulse-soft', name: 'Soft Pulse', category: 'beat', motion: 'pulse', motionStrength: 0.55, tags: ['lofi', 'groove', 'music'] },
  { id: 'fx-pulse-hype', name: 'Hype Pulse', category: 'beat', motion: 'pulse', motionStrength: 1.6, tags: ['edm', 'energy', 'club'] },
  { id: 'fx-heartbeat', name: 'Heartbeat', category: 'beat', motion: 'heartbeat', motionStrength: 1.0, tags: ['suspense', 'rhythm', 'drama'] },
  { id: 'fx-heartbeat-fast', name: 'Racing Heart', category: 'beat', motion: 'heartbeat', motionStrength: 1.6, tags: ['thriller', 'horror', 'tension'] },
  { id: 'fx-beat-bump', name: 'Beat Bump', category: 'beat', motion: 'camera-bump', motionStrength: 1.4, tags: ['music', 'drop', 'sync'] },
  { id: 'fx-beat-bounce', name: 'Beat Bounce', category: 'beat', motion: 'zoom-bounce', motionStrength: 1.35, tags: ['pop', 'dance', 'sync'] },

  // ---- tilt (10) — Dutch angles, rolls, pendulums, wobble & swirl ----
  { id: 'fx-dutch-left', name: 'Dutch Tilt Left', category: 'tilt', motion: 'dutch-left', motionStrength: 1.0, tags: ['angle', 'dramatic', 'cinema'] },
  { id: 'fx-dutch-right', name: 'Dutch Tilt Right', category: 'tilt', motion: 'dutch-right', motionStrength: 1.0, tags: ['angle', 'dramatic', 'cinema'] },
  { id: 'fx-dutch-extreme-l', name: 'Extreme Tilt Left', category: 'tilt', motion: 'dutch-left', motionStrength: 1.75, tags: ['bold', 'music-video', 'angle'] },
  { id: 'fx-dutch-extreme-r', name: 'Extreme Tilt Right', category: 'tilt', motion: 'dutch-right', motionStrength: 1.75, tags: ['bold', 'music-video', 'angle'] },
  { id: 'fx-roll-cw', name: 'Slow Roll CW', category: 'tilt', motion: 'roll-cw', motionStrength: 0.85, tags: ['spin', 'rotate', 'trippy'] },
  { id: 'fx-roll-ccw', name: 'Slow Roll CCW', category: 'tilt', motion: 'roll-ccw', motionStrength: 0.85, tags: ['spin', 'rotate', 'trippy'] },
  { id: 'fx-pendulum', name: 'Pendulum Swing', category: 'tilt', motion: 'pendulum', motionStrength: 1.0, tags: ['swing', 'dreamy', 'aesthetic'] },
  { id: 'fx-pendulum-gentle', name: 'Gentle Pendulum', category: 'tilt', motion: 'pendulum', motionStrength: 0.5, tags: ['calm', 'loop', 'soft'] },
  { id: 'fx-wobble', name: 'Rubber Wobble', category: 'tilt', motion: 'wobble', motionStrength: 1.0, tags: ['funny', 'meme', 'elastic'] },
  { id: 'fx-swirl-in', name: 'Swirl In', category: 'tilt', motion: 'swirl-in', motionStrength: 1.0, tags: ['vortex', 'intro', 'dramatic'] },

  // ---- drift (10) — diagonals, floating, legacy drifts & orbits ----
  { id: 'fx-drift-left', name: 'Drift Left', category: 'drift', motion: 'pan-left', motionStrength: 0.5, tags: ['gentle', 'classic', 'ambient'] },
  { id: 'fx-drift-right', name: 'Drift Right', category: 'drift', motion: 'pan-right', motionStrength: 0.5, tags: ['gentle', 'classic', 'ambient'] },
  { id: 'fx-rise', name: 'Rise', category: 'drift', motion: 'pan-up', motionStrength: 0.4, tags: ['float', 'classic', 'intro'] },
  { id: 'fx-float', name: 'Float', category: 'drift', motion: 'pan-down', motionStrength: 0.3, tags: ['soft', 'classic', 'ambient'] },
  { id: 'fx-diag-tl', name: 'Diagonal Up-Left', category: 'drift', motion: 'drift-diag-tl', motionStrength: 1.0, tags: ['diagonal', 'glide', 'modern'] },
  { id: 'fx-diag-tr', name: 'Diagonal Up-Right', category: 'drift', motion: 'drift-diag-tr', motionStrength: 1.0, tags: ['diagonal', 'glide', 'modern'] },
  { id: 'fx-diag-bl', name: 'Diagonal Down-Left', category: 'drift', motion: 'drift-diag-bl', motionStrength: 1.0, tags: ['diagonal', 'glide', 'modern'] },
  { id: 'fx-diag-br', name: 'Diagonal Down-Right', category: 'drift', motion: 'drift-diag-br', motionStrength: 1.0, tags: ['diagonal', 'glide', 'modern'] },
  { id: 'fx-orbit-left', name: 'Orbit Float Left', category: 'drift', motion: 'orbit-left', motionStrength: 1.0, tags: ['circle', 'float', 'loop'] },
  { id: 'fx-orbit-right', name: 'Orbit Float Right', category: 'drift', motion: 'orbit-right', motionStrength: 1.0, tags: ['circle', 'float', 'loop'] },

  // ---- social (10) — trendy TikTok, Reels, Shorts & creator edits ----
  { id: 'fx-tiktok-pop', name: 'TikTok Pop', category: 'social', motion: 'punch-in', motionStrength: 1.25, tags: ['tiktok', 'viral', 'hook'] },
  { id: 'fx-reels-snap', name: 'Reels Snap', category: 'social', motion: 'snap-zoom-in', motionStrength: 1.35, tags: ['reels', 'ig', 'hook'] },
  { id: 'fx-shorts-drop', name: 'Shorts Drop', category: 'social', motion: 'impact-slam', motionStrength: 1.2, tags: ['shorts', 'youtube', 'drop'] },
  { id: 'fx-vlog-float', name: 'Vlog Float', category: 'social', motion: 'handheld', motionStrength: 0.45, tags: ['vlog', 'casual', 'lifestyle'] },
  { id: 'fx-meme-zoom', name: 'Meme Zoom', category: 'social', motion: 'crash-zoom', motionStrength: 1.5, tags: ['meme', 'funny', 'reaction'] },
  { id: 'fx-reaction-bump', name: 'Reaction Bump', category: 'social', motion: 'zoom-bounce', motionStrength: 1.2, tags: ['reaction', 'funny', 'creator'] },
  { id: 'fx-aesthetic-sway', name: 'Aesthetic Sway', category: 'social', motion: 'sway', motionStrength: 1.0, tags: ['aesthetic', 'soft', 'reels'] },
  { id: 'fx-story-swirl', name: 'Story Swirl', category: 'social', motion: 'swirl-in', motionStrength: 0.75, tags: ['story', 'ig', 'intro'] },
  { id: 'fx-gaming-glitch', name: 'Gaming Glitch', category: 'social', motion: 'glitch-shake', motionStrength: 1.3, tags: ['gaming', 'esports', 'montage'] },
  { id: 'fx-phonk-drift', name: 'Phonk Drift', category: 'social', motion: 'bass-hit', motionStrength: 1.45, tags: ['phonk', 'edit', 'car', 'bass'] },
];
