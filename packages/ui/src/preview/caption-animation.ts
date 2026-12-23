import {
  GLITCH_STEPS,
  REVEAL_FADE_SECONDS,
  TOKEN_REVEAL_ANIMATIONS,
  mixHex,
  scatterSeed,
  textEntranceFadeSeconds,
  textEntranceSeconds,
  type ResolvedTextStyle,
  type Reveal,
  type TextAnimation,
} from '@xuemint/schema';

/**
 * The line-level entrance motion for a text layer, in the same units and curves the ASS
 * renderer uses. Offsets are in `em`, rotation in degrees relative to the clip's own rotation.
 * `null` when the curved-text path takes over or no animation applies.
 */
export type LineAnimationState = {
  shiftX: number;
  shiftY: number;
  scale: number;
  rotate: number;
  rotateY: number;
  blur: number;
  opacity: number;
  clip: 'wipe' | 'shutter' | null;
  clipProgress: number;
  /** Karaoke sweep over a whole line, when there is no per-word reveal. */
  color: string | null;
};

export type TokenAnimationState = {
  opacity: number;
  rotation: number;
  scale: number;
  /** 0..1 blend from the token's base colour to the highlight colour. */
  karaoke: number;
};

/** Animations that animate each token when reveal is on; the line itself stays still. */
export function tokenAnimationFor(animation: TextAnimation, reveal: Reveal): TextAnimation | null {
  return reveal !== 'none' && TOKEN_REVEAL_ANIMATIONS.has(animation) ? animation : null;
}

/** Entrance time, including the longer sweep a plain karaoke line needs to read. */
export function lineEntranceSeconds(animation: TextAnimation, fadeIn: number, reveal: Reveal): number {
  if (animation === 'karaoke' && reveal === 'none' && fadeIn === 0) return 0.45;
  return textEntranceSeconds(animation, fadeIn);
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/** -0 is equal to 0 but not `Object.is`-equal, and it prints as "-0deg" in a transform. */
function clean(value: number): number {
  return value === 0 ? 0 : value;
}

function cleanLine(state: LineAnimationState): LineAnimationState {
  state.shiftX = clean(state.shiftX);
  state.shiftY = clean(state.shiftY);
  state.rotate = clean(state.rotate);
  state.rotateY = clean(state.rotateY);
  state.blur = clean(state.blur);
  return state;
}

/** Piecewise-linear keyframes, matching the ASS \t runs between each pair of points. */
function piecewise(time: number, points: readonly (readonly [number, number])[]): number {
  const first = points[0]!;
  if (time <= first[0]) return first[1];
  for (let index = 1; index < points.length; index++) {
    const [to, value] = points[index]!;
    const [from, previous] = points[index - 1]!;
    if (time <= to) {
      if (to <= from) return value;
      return previous + (value - previous) * ((time - from) / (to - from));
    }
  }
  return points[points.length - 1]![1];
}

export function lineAnimationAt(
  animation: TextAnimation,
  style: ResolvedTextStyle,
  localSeconds: number,
  fadeInInput: number,
  align: 'left' | 'center' | 'right',
): LineAnimationState {
  const reveal = style.reveal;
  const tokenAnim = tokenAnimationFor(animation, reveal);
  const lineAnim: TextAnimation = tokenAnim !== null ? 'none' : animation;
  const fadeIn = textEntranceFadeSeconds(animation, fadeInInput, reveal);
  const entrance = lineEntranceSeconds(animation, fadeInInput, reveal);
  const local = Math.max(0, localSeconds);
  const progress = entrance > 0 ? Math.min(1, local / entrance) : 1;
  const state: LineAnimationState = {
    shiftX: 0,
    shiftY: 0,
    scale: 1,
    rotate: 0,
    rotateY: 0,
    blur: 0,
    opacity: fadeIn > 0 ? Math.min(1, local / fadeIn) : 1,
    clip: null,
    clipProgress: 1,
    color: null,
  };

  if (animation === 'glitch') {
    /* Stepped jitter: each step holds its offset until the next one starts. */
    let step = GLITCH_STEPS[0]!;
    for (const candidate of GLITCH_STEPS) {
      if (candidate.at <= progress) step = candidate;
      else break;
    }
    state.shiftX = step.dx;
    state.shiftY = step.dy;
    state.opacity = step.alpha;
    return state;
  }
  if (animation === 'flicker') {
    const entranceMs = Math.round(entrance * 1000);
    const stepTime = Math.max(1, Math.round((entranceMs * 0.6) / Math.max(1, GLITCH_STEPS.length - 1)));
    const index = Math.min(GLITCH_STEPS.length - 1, Math.floor(Math.max(0, local * 1000) / stepTime));
    state.opacity = GLITCH_STEPS[index]!.alpha;
    return state;
  }

  switch (lineAnim) {
    case 'rise':
      state.shiftY = (1 - progress) * 0.24;
      break;
    case 'drop':
      state.shiftY = -(1 - progress) * 0.24;
      break;
    case 'slide':
      state.shiftX = (1 - progress) * 0.28 * (align === 'right' ? 1 : -1);
      break;
    case 'slide-left':
      state.shiftX = (1 - progress) * 0.6;
      break;
    case 'slide-right':
      state.shiftX = -(1 - progress) * 0.6;
      break;
    case 'slide-up':
      state.shiftY = (1 - progress) * 0.5;
      break;
    case 'slide-down':
      state.shiftY = -(1 - progress) * 0.5;
      break;
    case 'sway':
      state.shiftX = -(1 - progress) * 0.18;
      state.rotate = -4 * (1 - progress);
      break;
    case 'pop':
      state.scale = piecewise(progress, [
        [0, 0.4],
        [0.7, 1.05],
        [1, 1],
      ]);
      break;
    case 'zoom':
      state.scale = 0.84 + 0.16 * progress;
      break;
    case 'stamp':
      state.scale = piecewise(progress, [
        [0, 0.6],
        [0.7, 1.05],
        [1, 1],
      ]);
      state.rotate = -3 * (1 - Math.min(1, progress / 0.7));
      break;
    case 'blur':
      state.blur = 10 * (1 - progress);
      break;
    case 'flip':
      state.rotateY = 90 * (1 - progress);
      break;
    case 'spin':
      state.rotate = -180 * (1 - progress);
      state.scale = 0.5 + 0.5 * progress;
      break;
    case 'swing':
      state.rotate = piecewise(progress, [
        [0, -14],
        [0.68, 5],
        [1, 0],
      ]);
      break;
    case 'bounce':
      state.shiftY = -(1 - progress) * 0.35;
      state.scale = piecewise(progress, [
        [0, 0.5],
        [0.5, 1.12],
        [0.75, 0.92],
        [1, 1],
      ]);
      break;
    case 'elastic':
      state.scale = piecewise(progress, [
        [0, 0.35],
        [0.3, 1.28],
        [0.52, 0.86],
        [0.7, 1.12],
        [0.86, 0.95],
        [1, 1],
      ]);
      break;
    case 'wave':
      state.rotate = piecewise(progress, [
        [0, -10],
        [0.35, 7],
        [0.65, -4],
        [1, 0],
      ]);
      break;
    case 'focus':
      state.blur = 14 * (1 - progress);
      state.scale = 1.08 - 0.08 * progress;
      break;
    case 'wipe':
      state.clip = progress < 1 ? 'wipe' : null;
      state.clipProgress = progress;
      break;
    case 'shutter':
      state.clip = progress < 1 ? 'shutter' : null;
      state.clipProgress = progress;
      break;
    case 'karaoke':
      if (entrance > 0 && reveal === 'none') {
        state.color = mixHex(style.highlightColor ?? '#FFD166', style.color, clamp01(local / (0.35 * entrance)));
      }
      break;
    default:
      break;
  }
  return cleanLine(state);
}

/**
 * Per-token visibility and motion for a reveal. `token` is the chunk's token index and
 * `interval` its reveal interval; the timing mirrors `tokenRevealTags` in the ASS renderer.
 */
export function tokenAnimationAt(
  animation: TextAnimation | null,
  token: number,
  localSeconds: number,
  interval: number,
): TokenAnimationState {
  const stepMs = Math.round(interval * 1000);
  const delayMs = token * stepMs;
  const nowMs = Math.max(0, localSeconds * 1000);
  const delta = nowMs - delayMs;
  const idle: TokenAnimationState = { opacity: 1, rotation: 0, scale: 1, karaoke: 0 };

  if (animation === 'typewriter') {
    return { ...idle, opacity: clamp01(delta / 10) };
  }
  if (animation === 'karaoke') {
    return { ...idle, karaoke: clamp01(delta / 10) };
  }
  if (animation === 'wave') {
    return {
      opacity: clamp01(delta / 150),
      rotation: piecewise(delta, [
        [0, -10],
        [150, 7],
        [330, -4],
        [540, 0],
      ]),
      scale: piecewise(delta, [
        [0, 0.84],
        [150, 1.08],
        [330, 0.96],
        [540, 1],
      ]),
      karaoke: 0,
    };
  }
  if (animation === 'bounce') {
    return {
      opacity: clamp01(delta / 90),
      rotation: 0,
      scale: piecewise(delta, [
        [0, 0.3],
        [90, 1.18],
        [190, 0.88],
        [310, 1.05],
        [430, 1],
      ]),
      karaoke: 0,
    };
  }
  if (animation === 'elastic') {
    return {
      opacity: clamp01(delta / 120),
      rotation: 0,
      scale: piecewise(delta, [
        [0, 0.4],
        [120, 1.32],
        [240, 0.86],
        [360, 1.1],
        [470, 0.95],
        [580, 1],
      ]),
      karaoke: 0,
    };
  }
  if (animation === 'scatter') {
    const seedA = scatterSeed(token * 2);
    const seedB = scatterSeed(token * 2 + 1);
    const seedC = scatterSeed(token * 2 + 7);
    const angle = Math.round((seedA * 2 - 1) * 48);
    const startScale = Math.round(42 + seedB * 26) / 100;
    const settle = Math.round(320 + seedC * 160);
    const settled = clamp01(delta / settle);
    return {
      opacity: clamp01(delta / 130),
      rotation: clean(angle * (1 - settled)),
      scale: startScale + (1 - startScale) * settled,
      karaoke: 0,
    };
  }
  return { ...idle, opacity: clamp01(delta / Math.round(REVEAL_FADE_SECONDS * 1000)) };
}
