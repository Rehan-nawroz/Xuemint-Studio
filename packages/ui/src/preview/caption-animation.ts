import {
  EASED_ANIMATIONS,
  GLITCH_STEPS,
  MASK_ANIMATIONS,
  REVEAL_FADE_SECONDS,
  TOKEN_REVEAL_ANIMATIONS,
  easeText,
  maskRegions,
  mixHex,
  scatterSeed,
  textEntranceFadeSeconds,
  textEntranceSeconds,
  type ResolvedTextStyle,
  type Reveal,
  type TextAnimation,
} from '@xuemint/schema';

/** One copy of a text line in the A19 effect stack, matching `layersOf` in the ASS renderer. */
export type EffectLayer = {
  key: string;
  /** Forced fill colour; `null` means a transparent fill (outline-only halo), `'inherit'` the line's own. */
  fill: string | null | 'inherit';
  /** Forced border colour; `null` removes the outline, `'inherit'` keeps the style's own. */
  border: string | null | 'inherit';
  /** Border width in script pixels (the stage scales by fit). */
  borderWidth: number;
  /** Blur radius in script pixels. */
  blur: number;
  /** Offset from the line anchor in script pixels. */
  dx: number;
  dy: number;
  /** Opacity multiplier for the copy. */
  alpha: number;
  /** Flat copies drop gradient, outline, shadow and inline run colours. */
  flat: boolean;
  /** Whether the copy carries the style's drop shadow. */
  shadow: boolean;
};

const MOVE_ENTRANCES: ReadonlySet<string> = new Set([
  'rise',
  'drop',
  'slide',
  'slide-left',
  'slide-right',
  'slide-up',
  'slide-down',
  'sway',
  'bounce',
]);

/** Every visual layer of a text line, back to front; the last entry is the line itself. */
export function textEffectLayers(
  style: ResolvedTextStyle,
  clipScale: number,
): { decor: EffectLayer[]; mainIndex: number } {
  const decor: EffectLayer[] = [];
  const add = (key: string, layer: Partial<Omit<EffectLayer, 'key'>>): void => {
    decor.push({
      key,
      fill: 'inherit',
      border: 'inherit',
      borderWidth: 0,
      blur: 0,
      dx: 0,
      dy: 0,
      alpha: 1,
      flat: false,
      shadow: true,
      ...layer,
    });
  };
  if (style.motionBlur > 0) {
    const n = 4;
    const rad = (style.motionBlurAngle * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    for (let k = n; k >= 1; k--) {
      const d = (-style.motionBlur * k) / n;
      add(`motion-${k}`, {
        fill: style.color,
        flat: true,
        shadow: false,
        border: null,
        dx: cos * d,
        dy: sin * d,
        alpha: 0.35 * (1 - (k - 1) / n),
      });
    }
  }
  if (style.shadowLayers > 0) {
    const em = style.fontSize * clipScale;
    const n = style.shadowLayers;
    for (let i = n; i >= 1; i--) {
      add(`shadow-${i}`, {
        fill: style.shadowColor,
        flat: true,
        shadow: false,
        border: null,
        dx: 0.06 * em * i,
        dy: 0.1 * em * i,
        blur: style.shadowBlur > 0 ? style.shadowBlur : 0,
        alpha: 0.6 * (1 - (i - 1) / (n + 1)),
      });
    }
  }
  if (style.extrude > 0) {
    const n = Math.min(12, Math.max(2, Math.round(style.extrude)));
    const rad = (style.extrudeAngle * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    for (let i = n; i >= 1; i--) {
      const d = (style.extrude * i) / n;
      add(`extrude-${i}`, {
        fill: style.extrudeColor,
        flat: true,
        shadow: false,
        border: null,
        dx: cos * d,
        dy: sin * d,
      });
    }
  }
  if (style.bevel > 0) {
    const d = Math.max(0.5, style.bevel * 0.5);
    add('bevel-shadow', { fill: style.bevelColor, flat: true, shadow: false, border: null, dx: d, dy: d });
    add('bevel-highlight', { fill: style.bevelHighlight, flat: true, shadow: false, border: null, dx: -d, dy: -d });
  }
  if (style.glow > 0 && style.glowStrength > 0) {
    add('glow-outer', {
      fill: null,
      border: style.glowColor,
      borderWidth: style.glow * 1.4 + 2,
      blur: style.glow * 1.2,
      alpha: 0.45 * style.glowStrength,
      shadow: false,
    });
    add('glow-inner', {
      fill: null,
      border: style.glowColor,
      borderWidth: style.glow * 0.7 + 1,
      blur: style.glow * 0.6,
      alpha: 0.6 * style.glowStrength,
      shadow: false,
    });
  }
  if (style.rgbSplit > 0) {
    const rad = (style.rgbAngle * Math.PI) / 180;
    const dx = Math.cos(rad) * style.rgbSplit;
    const dy = Math.sin(rad) * style.rgbSplit;
    add('split-cyan', { fill: '#00FFFF', flat: true, shadow: false, border: null, dx: -dx, dy: -dy, alpha: 0.85 });
    add('split-red', { fill: '#FF0000', flat: true, shadow: false, border: null, dx, dy, alpha: 0.85 });
  }
  if (style.outline2Width > 0) {
    add('outline2', {
      fill: null,
      border: style.outline2Color,
      borderWidth: style.outline2Width + style.outlineWidth,
      shadow: false,
    });
  }
  add('main', {});
  return { decor, mainIndex: decor.length - 1 };
}

export type LineExitState = {
  active: boolean;
  /** Offsets in em. */
  shiftX: number;
  shiftY: number;
  scale: number;
  rotate: number;
  /** Blur added on top of the entrance blur, in script units (scaled by the stage). */
  blur: number;
  opacity: number;
};

const EXIT_IDLE: LineExitState = { active: false, shiftX: 0, shiftY: 0, scale: 1, rotate: 0, blur: 0, opacity: 1 };

/** Exit motion of a line during the last `exitDuration` seconds, matching the ASS exit ramps. */
export function lineExitAt(style: ResolvedTextStyle, localSeconds: number, duration: number): LineExitState {
  const kind = style.exitAnimation;
  if (kind === 'none' || style.exitDuration <= 0 || duration <= 0) return { ...EXIT_IDLE };
  const exitDur = Math.min(style.exitDuration, duration);
  const start = duration - exitDur;
  const q = clamp01((localSeconds - start) / exitDur);
  const state: LineExitState = { ...EXIT_IDLE, active: true };
  const lineAnim = style.animation;
  const entranceHasMove = MOVE_ENTRANCES.has(lineAnim) || lineAnim === 'glitch' || lineAnim === 'flicker';
  if (kind === 'blur') state.blur = 8 * q;
  else if (kind === 'zoom-out') state.scale = 1 - 0.4 * q;
  else if (kind === 'spin') {
    state.rotate = 120 * q;
    state.scale = 1 - 0.6 * q;
  } else if (kind === 'glitch') {
    let index = 0;
    const lastAt = GLITCH_STEPS[GLITCH_STEPS.length - 1]!.at;
    for (let i = 0; i < GLITCH_STEPS.length; i++) {
      if (GLITCH_STEPS[i]!.at / lastAt <= q) index = i;
    }
    state.opacity = GLITCH_STEPS[index]!.alpha;
  } else if (kind === 'flicker') {
    const index = Math.min(GLITCH_STEPS.length - 1, Math.floor(q * GLITCH_STEPS.length));
    state.opacity = index % 2 === 0 ? 1 : 0.15;
  } else if (!entranceHasMove) {
    if (kind === 'drop') state.shiftY = 0.8 * q;
    else if (kind === 'rise') state.shiftY = -0.8 * q;
    else if (kind === 'slide-left') state.shiftX = -1.4 * q;
    else if (kind === 'slide-right') state.shiftX = 1.4 * q;
  }
  state.scale = clean(state.scale);
  state.rotate = clean(state.rotate);
  state.shiftX = clean(state.shiftX);
  state.shiftY = clean(state.shiftY);
  state.blur = clean(state.blur);
  return state;
}

/** CSS mask for a mask-reveal animation at `progress` 0..1, mirroring `maskRegions`. */
export function maskCss(animation: string, progress: number): { clipPath?: string; maskImage?: string } | null {
  const regions = maskRegions(animation, progress);
  if (regions.length === 0 || progress >= 1) return null;
  const round = (value: number): number => Math.round(value * 10000) / 100;
  if (regions.length === 1) {
    const points = regions[0]!.map(([x, y]) => `${round(x)}% ${round(y)}%`).join(', ');
    return { clipPath: `polygon(${points})` };
  }
  const stops: string[] = [];
  let cursor = 0;
  for (const region of regions) {
    const ys = region.map((point) => point[1]);
    const top = Math.min(...ys);
    const bottom = Math.max(...ys);
    if (top > cursor) stops.push(`transparent ${round(cursor)}%`, `transparent ${round(top)}%`);
    stops.push(`#000 ${round(top)}%`, `#000 ${round(bottom)}%`);
    cursor = Math.max(cursor, bottom);
  }
  if (cursor < 1) stops.push(`transparent ${round(cursor)}%`, `transparent 100%`);
  return { maskImage: `linear-gradient(to bottom, ${stops.join(', ')})` };
}

/** Whether a style asks for the A19 effect pipeline; false keeps the simpler A14 preview path. */
export function hasEffectStyle(style: ResolvedTextStyle): boolean {
  return (
    (style.glow > 0 && style.glowStrength > 0) ||
    style.outline2Width > 0 ||
    style.frame !== 'none' ||
    style.extrude > 0 ||
    style.bevel > 0 ||
    style.rgbSplit > 0 ||
    style.texture !== 'none' ||
    style.motionBlur > 0 ||
    style.textBlend !== 'normal' ||
    style.shadowLayers > 0 ||
    ((style.easing ?? 'linear') !== 'linear' && EASED_ANIMATIONS.has(style.animation)) ||
    style.exitAnimation !== 'none' ||
    MASK_ANIMATIONS.has(style.animation)
  );
}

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
  /* Non-linear easing reshapes the ramp-driven looks, matching the ASS `\t` accelerators. */
  const easing = style.easing ?? 'linear';
  const eased = easing !== 'linear' && EASED_ANIMATIONS.has(lineAnim) ? easeText(easing, progress) : null;
  const ramp = eased ?? progress;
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
      state.rotate = -4 * (1 - ramp);
      break;
    case 'pop':
      state.scale =
        eased !== null
          ? 0.4 + 0.6 * eased
          : piecewise(progress, [
              [0, 0.4],
              [0.7, 1.05],
              [1, 1],
            ]);
      break;
    case 'zoom':
      state.scale = 0.84 + 0.16 * ramp;
      break;
    case 'stamp':
      if (eased !== null) {
        state.scale = 0.6 + 0.4 * eased;
        state.rotate = -3 * (1 - eased);
      } else {
        state.scale = piecewise(progress, [
          [0, 0.6],
          [0.7, 1.05],
          [1, 1],
        ]);
        state.rotate = -3 * (1 - Math.min(1, progress / 0.7));
      }
      break;
    case 'blur':
      state.blur = 10 * (1 - ramp);
      break;
    case 'flip':
      state.rotateY = 90 * (1 - ramp);
      break;
    case 'spin':
      state.rotate = -180 * (1 - ramp);
      state.scale = 0.5 + 0.5 * ramp;
      break;
    case 'swing':
      state.rotate =
        eased !== null
          ? -14 * (1 - eased)
          : piecewise(progress, [
              [0, -14],
              [0.68, 5],
              [1, 0],
            ]);
      break;
    case 'bounce':
      state.shiftY = -(1 - progress) * 0.35;
      state.scale =
        eased !== null
          ? 0.5 + 0.5 * eased
          : piecewise(progress, [
              [0, 0.5],
              [0.5, 1.12],
              [0.75, 0.92],
              [1, 1],
            ]);
      break;
    case 'elastic':
      state.scale =
        eased !== null
          ? 0.35 + 0.65 * eased
          : piecewise(progress, [
              [0, 0.35],
              [0.3, 1.28],
              [0.52, 0.86],
              [0.7, 1.12],
              [0.86, 0.95],
              [1, 1],
            ]);
      break;
    case 'wave':
      state.rotate =
        eased !== null
          ? -10 * (1 - eased)
          : piecewise(progress, [
              [0, -10],
              [0.35, 7],
              [0.65, -4],
              [1, 0],
            ]);
      break;
    case 'focus':
      state.blur = 14 * (1 - ramp);
      state.scale = 1.08 - 0.08 * ramp;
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
